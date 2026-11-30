import fs from 'node:fs';
import path from 'node:path';
import { CliError, UsageError } from '../lib/cli.mjs';
import { deployDisk } from '../lib/delivery.mjs';
import { sha256File } from '../lib/download.mjs';
import { copyAtomic, emptyDir, formatBytes, replaceDir, writeAtomic } from '../lib/fsx.mjs';
import { launch86Box, requireRoms } from '../lib/launch.mjs';
import { manifestFor, resolveTool } from '../lib/manifest.mjs';
import { holdsFile } from '../lib/labstate.mjs';
import { DISK_NAMES, importedFloppies, INSTALL_VM } from '../lib/media.mjs';
import { inputIndex, labPortName, listPorts, midiSupported } from '../lib/midi.mjs';
import { listProfiles, loadProfile } from '../lib/profiles.mjs';
import { assertNotRunning, isRunning } from '../lib/proc.mjs';
import { createVm, requireMasterDisk } from '../lib/vmcreate.mjs';

const vmArg = { name: 'vm', required: true, description: 'Machine name' };

const sameGeometry = (a, b) =>
  a?.cylinders === b.cylinders && a?.heads === b.heads && a?.sectorsPerTrack === b.sectorsPerTrack;
const geometryText = (g) => `${g?.cylinders}/${g?.heads}/${g?.sectorsPerTrack}`;
const sizeOf = (file) => (fs.existsSync(file) ? fs.statSync(file).size : null);

function readMeta(baseline) {
  try {
    return JSON.parse(fs.readFileSync(baseline.meta, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw new CliError(`cannot read ${baseline.meta}: ${err.message}`);
  }
}

/** What is wrong with a baseline's `meta.json`, or `null` when it is usable. */
function metaProblem(meta) {
  if (meta === null || typeof meta !== 'object') return 'not an object';
  if (typeof meta.sha256 !== 'string' || !meta.sha256) return "no 'sha256'";
  if (!meta.geometry || typeof meta.geometry !== 'object') return "no 'geometry'";
  if (typeof meta.createdAt !== 'string' || Number.isNaN(Date.parse(meta.createdAt))) return "no valid 'createdAt'";
  return null;
}

/** Puts a baseline back if a snapshot died between moving the old one aside and the new one in. */
function recoverBaseline(baseline) {
  const old = `${baseline.dir}.old`;
  if (!fs.existsSync(baseline.dir) && fs.existsSync(old)) fs.renameSync(old, baseline.dir);
}

/** The baseline's meta, `null` when there is none. Throws when it is unreadable or incomplete. */
function loadBaseline(paths, name) {
  const baseline = paths.baseline(name);
  const meta = readMeta(baseline);
  if (meta === null) return null;
  const problem = metaProblem(meta);
  if (problem) {
    throw new CliError(`the ${name} baseline's meta.json is unusable (${problem})`, {
      hint: `Take a new baseline with \`synblast vm snapshot ${name}\`.`,
    });
  }
  return meta;
}

/** The baseline as `list` shows it: its meta, `null`, or `{ invalid: true }`. Never throws. */
function baselineState(baseline) {
  try {
    const meta = readMeta(baseline);
    const problem = meta === null ? null : metaProblem(meta);
    return problem ? { invalid: true, problem } : meta;
  } catch (err) {
    return { invalid: true, problem: err.message };
  }
}

/** `2026-11-18`, `-` for none, `invalid` for a damaged meta.json. */
function baselineLabel(baseline) {
  if (!baseline) return '-';
  return baseline.invalid ? 'invalid' : baseline.createdAt.slice(0, 10);
}

/** State of one machine for `list` and `show`. Changes nothing. */
function describeVm(ctx, name) {
  const profile = loadProfile(ctx.repo, name);
  const vm = ctx.paths.vm(name);
  return {
    name,
    description: profile.description,
    dos: profile.dos,
    created: fs.existsSync(vm.cImg),
    c: { present: fs.existsSync(vm.cImg), bytes: sizeOf(vm.cImg) },
    d: { present: fs.existsSync(vm.dImg), bytes: sizeOf(vm.dImg) },
    baseline: baselineState(ctx.paths.baseline(name)),
    running: isRunning(vm.pid, { readonly: true }),
  };
}

/** A baseline's c.img must still match its meta.json. */
async function checkBaselineImage(baseline, meta, name) {
  if ((await sha256File(baseline.cImg)) !== meta.sha256) {
    throw new CliError(`the ${name} baseline c.img does not match its meta.json`, {
      hint: `Take a new baseline with \`synblast vm snapshot ${name}\`.`,
    });
  }
}

/**
 * `create` as a verb: refused while a machine that needs the master disk has none; a forced
 * replacement of an existing C: is previewed and confirmed.
 */
async function createVerb(ctx) {
  const name = ctx.args.vm;
  const profile = loadProfile(ctx.repo, name);
  requireMasterDisk(ctx, profile);
  const vm = ctx.paths.vm(name);
  assertNotRunning(vm, name, { readonly: ctx.preview });
  const exists = fs.existsSync(vm.cImg);
  const replacing = Boolean(ctx.opts.force) && exists;
  if (ctx.preview) {
    const empty = !holdsFile(ctx.paths.seed.nvr(profile.nvrFrom))
      ? `; its BIOS settings would be empty (the master disk has none for ${profile.nvrFrom}), so it would need a first boot by hand`
      : '';
    ctx.log.info(
      replacing
        ? `would replace ${vm.cImg} and ${vm.nvr} with a fresh ${profile.c.route} C: and BIOS settings, and rebuild D:${empty}`
        : exists
          ? `would keep ${vm.cImg} and rebuild D:, dropping the files DOS wrote to it`
          : `would create ${name} (C: ${profile.c.route}, then D:)${empty}`,
    );
    return { preview: true, vm: name, replaces: replacing ? [vm.cImg, vm.nvr] : [] };
  }
  if (replacing && !(await ctx.confirm(`Replace the C: disk and BIOS settings of ${name}?`))) {
    return { vm: name, cancelled: true };
  }
  return createVm(ctx, name, { force: Boolean(ctx.opts.force) });
}

/**
 * The 86Box `midi_input` index for this launch (it moves when a device is plugged in). `--midi`
 * names an input and a missing one is refused, because 86Box would quietly use input 0. Without
 * it, the lab's port is used when it is there; otherwise warns and returns `undefined`. Where MIDI
 * is not supported (not Windows, no helper override) `--midi` is refused and a plain start has none.
 */
async function midiInputFor(ctx) {
  if (!midiSupported(ctx)) {
    if (ctx.opts.midi) throw new CliError('MIDI input selection runs on Windows only so far');
    return undefined;
  }
  if (ctx.opts.midi) return inputIndex(ctx, ctx.opts.midi);
  const port = labPortName(ctx);
  try {
    const { inputs } = await listPorts(ctx);
    const index = inputs.findIndex((n) => n.toLowerCase() === port.toLowerCase());
    if (index >= 0) return index;
    ctx.log.warn(`no MIDI input named ${port}; starting with no MIDI input (install loopMIDI and add a port named ${port})`);
  } catch (err) {
    if (!(err instanceof CliError)) throw err;
    ctx.log.warn(`starting with no MIDI input: ${err.message}`);
  }
  return undefined;
}

/** Starts a machine in 86Box, with the MIDI input `midiInputFor` picks, or boots the installer with `--install`. Returns `{ vm, pid, cfg, midiIn }`. */
async function runVm(ctx, name) {
  if (ctx.opts.install) return installVm(ctx, name);
  const profile = loadProfile(ctx.repo, name);
  const vm = ctx.paths.vm(name);
  assertNotRunning(vm, name);
  if (!fs.existsSync(vm.cImg)) throw new CliError(`${name} has no C: disk`, { hint: `synblast vm create ${name}` });
  const midiIn = await midiInputFor(ctx);
  if (!fs.existsSync(vm.dImg)) {
    const deploy = deployDisk(ctx, name);
    for (const warning of deploy.warnings) ctx.log.warn(warning);
  }
  fs.mkdirSync(vm.floppy, { recursive: true });
  const { pid, cfg } = await launch86Box(ctx, { profile, dir: vm.dir, pidFile: vm.pid, midiIn });
  ctx.log.ok(`started ${name} (pid ${pid}), config ${cfg}${midiIn === undefined ? '' : `, MIDI input ${midiIn}`}`);
  return { vm: name, pid, cfg, midiIn: midiIn ?? null };
}

/** A blank C: of the profile's size, written sparse so the image is never held in memory. */
function writeBlankC(file, { cylinders, heads = 16, sectorsPerTrack = 63 }) {
  writeAtomic(file, (tmp) => {
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.ftruncateSync(fd, cylinders * heads * sectorsPerTrack * 512);
    } finally {
      fs.closeSync(fd);
    }
  });
}

/**
 * Boots the installer: the rig copy with the imported MS-DOS 6.22 floppies in `floppy/`, a blank C:
 * when it has none (an existing C: is never written) and no D:. Copies kept from an earlier
 * attempt are not overwritten, so an install can be resumed. Returns `{ vm, pid, cfg, midiIn, install, floppies }`.
 */
async function installVm(ctx, name) {
  if (name !== INSTALL_VM) throw new CliError(`--install only runs on ${INSTALL_VM}, not ${name}`);
  if (ctx.opts.midi) throw new UsageError('--midi cannot be used with --install: the installer has no MIDI');
  const profile = loadProfile(ctx.repo, name);
  const vm = ctx.paths.vm(name);
  assertNotRunning(vm, name);
  const imported = importedFloppies(ctx.paths);
  if (!imported) {
    throw new CliError('no MS-DOS 6.22 floppies are imported', { hint: 'synblast media add msdos622 <folder>' });
  }
  for (const tool of profile.tools) resolveTool(ctx, tool);
  requireRoms(ctx, profile);

  fs.mkdirSync(vm.nvr, { recursive: true });
  fs.mkdirSync(vm.floppy, { recursive: true });
  if (!fs.existsSync(vm.cImg)) writeBlankC(vm.cImg, profile.c.geometry);

  const floppies = DISK_NAMES.map((diskName) => path.join(vm.floppy, diskName));
  for (const [i, copy] of floppies.entries()) {
    if (!fs.existsSync(copy)) copyAtomic(imported[i], copy);
    else if ((await sha256File(copy)) !== (await sha256File(imported[i]))) {
      ctx.log.warn(`kept ${copy}, which differs from the imported image; delete it to use the imported one`);
    }
  }

  const { pid, cfg } = await launch86Box(ctx, { profile, dir: vm.dir, pidFile: vm.pid, floppy: DISK_NAMES[0], attachD: false });
  ctx.log.ok(`started ${name} (pid ${pid}) with the MS-DOS 6.22 setup disk, config ${cfg}`);
  ctx.log.info('When Setup asks for the next disk, use Media > Floppy 1 > Existing image... in 86Box, in this order:');
  for (const copy of floppies) ctx.log.info(`  ${copy}`);
  ctx.log.info('At the end, eject the floppy, press Enter and let it reach C:\\>. Then close 86Box and run `synblast env setup`.');
  return { vm: name, pid, cfg, midiIn: null, install: true, floppies };
}

/**
 * Plans a reset: `restore` from the baseline, or `rebuild` when there is none (refused for a machine
 * that needs the master disk while there is none, so C: is never lost to a reset that cannot finish).
 * Reads and checks; in a preview it changes nothing.
 */
function planReset(ctx, name) {
  const profile = loadProfile(ctx.repo, name);
  const vm = ctx.paths.vm(name);
  const baseline = ctx.paths.baseline(name);
  assertNotRunning(vm, name, { readonly: ctx.preview });
  if (!ctx.preview) recoverBaseline(baseline);
  const meta = loadBaseline(ctx.paths, name);
  const replaces = [vm.cImg, vm.nvr, vm.floppy, vm.dImg];
  if (meta) {
    if (!fs.existsSync(baseline.cImg)) throw new CliError(`the ${name} baseline has no c.img`, { hint: `synblast vm snapshot ${name}` });
    if (!sameGeometry(meta.geometry, profile.c.geometry)) {
      throw new CliError(
        `the ${name} baseline has geometry ${geometryText(meta.geometry)}, but the profile says ${geometryText(profile.c.geometry)}`,
        { hint: 'The profile changed since the snapshot. Take a new baseline with `synblast vm snapshot`.' },
      );
    }
    return {
      vm: name,
      action: 'restore',
      meta,
      replaces,
      description: `restore c.img and nvr/ from the baseline of ${meta.createdAt}, empty floppy/, redeploy D:`,
    };
  }
  requireMasterDisk(ctx, profile);
  const settings = holdsFile(ctx.paths.seed.nvr(profile.nvrFrom))
    ? "the master disk's BIOS settings in nvr/"
    : 'empty BIOS settings in nvr/ (the master disk has none, so it needs a first boot by hand again)';
  return {
    vm: name,
    action: 'rebuild',
    replaces,
    description: `no baseline, rebuilding: new ${profile.c.route} c.img and ${settings}, empty floppy/, redeploy D:`,
  };
}

/** Carries out a plan from `planReset`. The caller has already confirmed. */
async function applyReset(ctx, plan) {
  const name = plan.vm;
  const vm = ctx.paths.vm(name);
  if (plan.action === 'restore') {
    const baseline = ctx.paths.baseline(name);
    await checkBaselineImage(baseline, plan.meta, name);
    assertNotRunning(vm, name);
    fs.mkdirSync(vm.dir, { recursive: true });
    copyAtomic(baseline.cImg, vm.cImg);
    replaceDir(baseline.nvr, vm.nvr);
    emptyDir(vm.floppy);
    const deploy = deployDisk(ctx, name);
    for (const warning of deploy.warnings) ctx.log.warn(warning);
  } else {
    assertNotRunning(vm, name);
    await createVm(ctx, name, { force: true });
    emptyDir(vm.floppy);
  }
  ctx.log.ok(`${name} reset (${plan.action})`);
  return { vm: name, action: plan.action };
}

async function resetVm(ctx, name) {
  const plan = planReset(ctx, name);
  if (ctx.preview) {
    ctx.log.info(`${plan.description}\nwould replace:\n${plan.replaces.map((p) => `  ${p}`).join('\n')}`);
    return { preview: true, vm: name, action: plan.action, replaces: plan.replaces };
  }
  if (plan.action === 'rebuild') ctx.log.info(`${name}: no baseline, rebuilding`);
  if (plan.action === 'restore') await checkBaselineImage(ctx.paths.baseline(name), plan.meta, name);
  if (!(await ctx.confirm(`Reset ${name} to ${plan.action === 'restore' ? 'its baseline' : 'a fresh C:'}? Its c.img, nvr/ and floppy/ are replaced.`))) {
    return { vm: name, action: plan.action, cancelled: true };
  }
  return applyReset(ctx, plan);
}

/**
 * Stages the new baseline in `<baseline>.new` (c.img, nvr, meta), then swaps it in by renames, so
 * the old baseline stays whole and findable if anything fails part-way.
 */
async function snapshotVm(ctx, name) {
  const profile = loadProfile(ctx.repo, name);
  const vm = ctx.paths.vm(name);
  const baseline = ctx.paths.baseline(name);
  assertNotRunning(vm, name, { readonly: ctx.preview });
  if (!fs.existsSync(vm.cImg)) throw new CliError(`${name} has no C: disk`, { hint: `synblast vm create ${name}` });
  if (!ctx.preview) recoverBaseline(baseline);
  const existing = baselineState(baseline);
  const size = fs.statSync(vm.cImg).size;
  const replaced = existing && !existing.invalid ? existing.createdAt : existing ? 'an unusable meta.json' : null;

  if (ctx.preview) {
    ctx.log.info(
      `would save ${vm.cImg} (${formatBytes(size)}) and ${vm.nvr} as the baseline in ${baseline.dir}` +
        (existing ? `\nwould replace the baseline of ${replaced}` : ''),
    );
    return { preview: true, vm: name, saved: false, replaces: replaced };
  }
  if (existing && !(await ctx.confirm(`Replace the existing baseline of ${name}?`))) {
    return { vm: name, saved: false, cancelled: true };
  }

  assertNotRunning(vm, name);
  const staging = `${baseline.dir}.new`;
  const old = `${baseline.dir}.old`;
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });
  let meta;
  try {
    const stagedImage = path.join(staging, 'c.img');
    copyAtomic(vm.cImg, stagedImage);
    replaceDir(vm.nvr, path.join(staging, 'nvr'));
    const manifest = manifestFor(ctx);
    meta = {
      vm: name,
      createdAt: new Date().toISOString(),
      geometry: profile.c.geometry,
      size,
      sha256: await sha256File(stagedImage),
      tools: Object.fromEntries(profile.tools.map((t) => [t, manifest.tools[t]?.version ?? 'unknown'])),
    };
    writeAtomic(path.join(staging, 'meta.json'), (tmp) => fs.writeFileSync(tmp, `${JSON.stringify(meta, null, 2)}\n`));

    assertNotRunning(vm, name);
    fs.rmSync(old, { recursive: true, force: true });
    const hadOld = fs.existsSync(baseline.dir);
    if (hadOld) fs.renameSync(baseline.dir, old);
    try {
      fs.renameSync(staging, baseline.dir);
    } catch (err) {
      if (hadOld) fs.renameSync(old, baseline.dir);
      throw err;
    }
    fs.rmSync(old, { recursive: true, force: true });
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  ctx.log.ok(`saved the baseline of ${name} (${formatBytes(size)})`);
  return { vm: name, saved: true, meta };
}

/** For verbs that report as they go: nothing is left to print from their data. */
const reported = () => {};

const diskText = (d) => (d.present ? formatBytes(d.bytes) : 'missing');

export default {
  name: 'vm',
  summary: 'Create, run, snapshot and reset the 86Box machines',
  verbs: [
    {
      name: 'list',
      summary: 'List the machines and their state',
      args: [],
      options: [],
      destructive: false,
      examples: ['synblast vm list'],
      run: async (ctx) => ({ vms: listProfiles(ctx.repo).map((n) => describeVm(ctx, n)) }),
      render: (data, log) =>
        log.table(
          data.vms.map((v) => ({
            name: v.name,
            description: v.description,
            dos: v.dos,
            c: diskText(v.c),
            d: diskText(v.d),
            baseline: baselineLabel(v.baseline),
            running: v.running ? 'yes' : 'no',
          })),
          [
            { key: 'name', label: 'NAME' },
            { key: 'description', label: 'DESCRIPTION' },
            { key: 'dos', label: 'DOS' },
            { key: 'c', label: 'C:' },
            { key: 'd', label: 'D:' },
            { key: 'baseline', label: 'BASELINE' },
            { key: 'running', label: 'RUNNING' },
          ],
        ),
    },
    {
      name: 'show',
      summary: "Show a machine's profile, disks and baseline",
      args: [vmArg],
      options: [],
      destructive: false,
      examples: ['synblast vm show mirror-msdos'],
      run: async (ctx) => {
        const name = ctx.args.vm;
        const profile = loadProfile(ctx.repo, name);
        const state = describeVm(ctx, name);
        return {
          profile,
          paths: { ...ctx.paths.vm(name), baseline: ctx.paths.baseline(name).dir, globalCfg: ctx.paths.globalCfg },
          baseline: state.baseline ?? 'none',
          disks: { c: state.c, d: state.d },
          running: state.running,
        };
      },
    },
    {
      name: 'create',
      summary: "Create a machine from the lab's master disk",
      description:
        "Copies the master disk's C: and the BIOS settings the profile takes from it (empty when it has none: the machine then needs a first boot by hand), then deploys D:. An MS-DOS machine is refused until there is a master disk (`env setup` makes it from your own install); mirror-freedos builds its own C: and needs none. An existing c.img is kept. --force replaces it and its nvr/, which needs --yes or a confirm.",
      args: [vmArg],
      options: [{ name: 'force', type: 'boolean', description: 'Replace an existing c.img and nvr/' }],
      destructive: true,
      examples: ['synblast vm create mirror-msdos', 'synblast vm create sb15-msdos --force --preview'],
      run: createVerb,
      render: reported,
    },
    {
      name: 'run',
      summary: 'Start a machine in 86Box',
      description:
        "Gives 86Box the lab's MIDI port (SYNBLAST) as its MIDI input when it is there; otherwise warns and starts with none. --midi names another input and refuses a missing one. --install boots the MS-DOS 6.22 installer on mirror-msdos instead: the imported floppies in floppy/, a blank C: when it has none, no D: and no MIDI.",
      args: [vmArg],
      options: [
        { name: 'midi', type: 'string', valueName: 'INPUT', description: 'MIDI input name for the machine (default: the lab port)' },
        { name: 'install', type: 'boolean', description: 'Boot the MS-DOS 6.22 installer (mirror-msdos only; import the floppies with `media add` first)' },
      ],
      destructive: false,
      examples: ['synblast vm run mirror-msdos', 'synblast vm run mirror-msdos --midi "ARTURIA MIDI In"', 'synblast vm run mirror-msdos --install'],
      run: (ctx) => runVm(ctx, ctx.args.vm),
      render: reported,
    },
    {
      name: 'snapshot',
      summary: "Save C: and the BIOS settings as the machine's baseline",
      description: 'Replaces any existing baseline for this machine. The old baseline is kept until the new one is complete.',
      args: [vmArg],
      options: [],
      destructive: true,
      examples: ['synblast vm snapshot mirror-msdos --yes'],
      run: (ctx) => snapshotVm(ctx, ctx.args.vm),
      render: reported,
    },
    {
      name: 'reset',
      summary: 'Restore a machine to its baseline',
      description:
        "Restores C: and nvr/ from the baseline. With no baseline, rebuilds C: from the master disk (or the builder) and copies the master disk's BIOS settings into nvr/ again, or leaves nvr/ empty when it has none. An MS-DOS machine with no baseline is refused while there is no master disk, so its C: is never lost.",
      args: [vmArg],
      options: [],
      destructive: true,
      examples: ['synblast vm reset mirror-msdos --preview', 'synblast vm reset mirror-msdos --yes'],
      run: (ctx) => resetVm(ctx, ctx.args.vm),
      render: reported,
    },
  ],
};
