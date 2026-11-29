import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CliError } from '../lib/cli.mjs';
import { deployDisk } from '../lib/delivery.mjs';
import { sha256File } from '../lib/download.mjs';
import { copyAtomic, emptyDir, formatBytes, replaceDir, writeAtomic } from '../lib/fsx.mjs';
import { launch86Box, requireRoms } from '../lib/launch.mjs';
import { manifestFor, resolveTool } from '../lib/manifest.mjs';
import { inputIndex, labPortName, listPorts } from '../lib/midi.mjs';
import { listProfiles, loadProfile } from '../lib/profiles.mjs';
import { assertNotRunning, isRunning } from '../lib/proc.mjs';

const vmArg = { name: 'vm', required: true, description: 'Machine name' };
const SETUP_HINT = 'synblast env setup';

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
export function baselineLabel(baseline) {
  if (!baseline) return '-';
  return baseline.invalid ? 'invalid' : baseline.createdAt.slice(0, 10);
}

/** State of one machine for `list` and `show`. Changes nothing. */
export function describeVm(ctx, name) {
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

const BUILDER_MESSAGE = 'The FreeDOS C: builder is not available yet';

/**
 * Loads `buildFreedosC`. Only a missing builder module counts as "not there" (`data.builderMissing`);
 * a syntax error, a failing import inside the builder or a missing export is a real fault and
 * is reported as it is.
 */
async function loadFreedosBuilder(ctx) {
  const override = ctx.env?.SYNBLAST_FREEDOS_BUILDER;
  const target = override ? path.resolve(override) : fileURLToPath(new URL('../lib/freedos.mjs', import.meta.url));
  let mod;
  try {
    mod = await import(pathToFileURL(target).href);
  } catch (err) {
    const missing = err.code === 'ERR_MODULE_NOT_FOUND' ? /Cannot find module '([^']+)'/.exec(err.message)?.[1] : null;
    const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
    if (missing && same(missing, target)) {
      throw new CliError(BUILDER_MESSAGE, { hint: `no module at ${target}`, data: { builderMissing: true } });
    }
    throw err;
  }
  if (typeof mod.buildFreedosC !== 'function') throw new CliError(BUILDER_MESSAGE, { hint: 'the module does not export buildFreedosC' });
  return mod.buildFreedosC;
}

/** A baseline's c.img must still match its meta.json. */
async function checkBaselineImage(baseline, meta, name) {
  if ((await sha256File(baseline.cImg)) !== meta.sha256) {
    throw new CliError(`the ${name} baseline c.img does not match its meta.json`, {
      hint: `Take a new baseline with \`synblast vm snapshot ${name}\`.`,
    });
  }
}

/** The seed's BIOS settings folder for this machine; throws with the setup hint when the seed lacks it. */
function seedNvr(ctx, profile) {
  const nvr = ctx.paths.seed.nvr(profile.nvrFrom);
  if (!fs.existsSync(nvr)) {
    throw new CliError(`the seed has no BIOS settings for ${profile.nvrFrom}`, { hint: SETUP_HINT });
  }
  return nvr;
}

/**
 * Produces C: for a machine and its fresh BIOS settings: returns `{ nvr, produce }`, where
 * `produce` writes `c.img`. Everything that can fail (seed, builder) is settled here, before any
 * file of the machine is touched.
 */
async function sourceC(ctx, profile, vm) {
  const nvr = seedNvr(ctx, profile);
  if (profile.c.route === 'seed') {
    if (!fs.existsSync(ctx.paths.seed.cImg)) throw new CliError('there is no seed disk', { hint: SETUP_HINT });
    return { nvr, produce: () => copyAtomic(ctx.paths.seed.cImg, vm.cImg), warnings: [] };
  }
  if (profile.c.builder !== 'freedos') throw new CliError(`unknown C: builder '${profile.c.builder}'`);
  const buildFreedosC = await loadFreedosBuilder(ctx);
  ctx.log.step(`building the FreeDOS C: for ${profile.name}`);
  const built = await buildFreedosC(ctx, profile);
  return {
    nvr,
    produce: () => writeAtomic(vm.cImg, (tmp) => fs.writeFileSync(tmp, built.image)),
    warnings: built.warnings ?? [],
  };
}

/**
 * Creates a machine: C: from the seed (or the builder), the BIOS settings the profile takes from
 * the seed, `floppy/`, and D:. An existing `c.img` is kept (and its `nvr/`) unless `force`; the
 * caller confirms a forced replacement. Returns `{ vm, c, warnings, deploy }` where `c` is
 * `created` or `kept`.
 */
export async function createVm(ctx, name, { force = false } = {}) {
  const profile = loadProfile(ctx.repo, name);
  const vm = ctx.paths.vm(name);
  for (const tool of profile.tools) resolveTool(ctx, tool);
  requireRoms(ctx, profile);
  assertNotRunning(vm, name);

  const warnings = [];
  const writeC = force || !fs.existsSync(vm.cImg);
  const source = writeC ? await sourceC(ctx, profile, vm) : null;

  for (const dir of [vm.dir, vm.floppy]) fs.mkdirSync(dir, { recursive: true });
  if (source) {
    replaceDir(source.nvr, vm.nvr);
    source.produce();
    warnings.push(...source.warnings);
    ctx.log.ok(`created ${vm.cImg} (${formatBytes(fs.statSync(vm.cImg).size)})`);
  } else {
    fs.mkdirSync(vm.nvr, { recursive: true });
    ctx.log.info(`${name}: c.img already exists, kept (use --force to replace it)`);
  }
  for (const warning of warnings) ctx.log.warn(warning);

  const deploy = deployDisk(ctx, name);
  for (const warning of deploy.warnings) ctx.log.warn(warning);
  ctx.log.ok(`deployed D: (${deploy.files} files, ${formatBytes(deploy.bytesUsed)})`);
  return { vm: name, c: source ? 'created' : 'kept', warnings: [...warnings, ...deploy.warnings], deploy };
}

/** `create` as a verb: a forced replacement of an existing C: is previewed and confirmed. */
async function createVerb(ctx) {
  const name = ctx.args.vm;
  const profile = loadProfile(ctx.repo, name);
  const vm = ctx.paths.vm(name);
  assertNotRunning(vm, name, { readonly: ctx.preview });
  const replacing = Boolean(ctx.opts.force) && fs.existsSync(vm.cImg);
  if (ctx.preview) {
    ctx.log.info(
      replacing
        ? `would replace ${vm.cImg} and ${vm.nvr} with a fresh ${profile.c.route} C: and BIOS settings`
        : `would create ${name} (C: ${profile.c.route}, then D:)`,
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
 * it, the lab's port is used when it is there; otherwise warns and returns `undefined`.
 */
async function midiInputFor(ctx) {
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

/** Starts a machine in 86Box, with the MIDI input `midiInputFor` picks. Returns `{ vm, pid, cfg, midiIn }`. */
async function runVm(ctx, name) {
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

/**
 * Plans a reset: `restore` from the baseline, or `rebuild` when there is none. Reads and checks;
 * in a preview it changes nothing.
 */
export function planReset(ctx, name) {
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
  return {
    vm: name,
    action: 'rebuild',
    replaces,
    description: `no baseline, rebuilding: new ${profile.c.route} c.img and the seed's BIOS settings in nvr/, empty floppy/, redeploy D:`,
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
      summary: 'Create a machine from the lab seed',
      description:
        "Copies the seed's C: disk and the BIOS settings the profile takes from the seed, then deploys D:. An existing c.img is kept. --force replaces it and its nvr/, which needs --yes or a confirm.",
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
        "Gives 86Box the lab's MIDI port (SYNBLAST) as its MIDI input when it is there; otherwise warns and starts with none. --midi names another input and refuses a missing one.",
      args: [vmArg],
      options: [{ name: 'midi', type: 'string', valueName: 'INPUT', description: 'MIDI input name for the machine (default: the lab port)' }],
      destructive: false,
      examples: ['synblast vm run mirror-msdos', 'synblast vm run mirror-msdos --midi "ARTURIA MIDI In"'],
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
        "Restores C: and nvr/ from the baseline. With no baseline, rebuilds C: from the seed (or the builder) and copies the seed's BIOS settings into nvr/ again.",
      args: [vmArg],
      options: [],
      destructive: true,
      examples: ['synblast vm reset mirror-msdos --preview', 'synblast vm reset mirror-msdos --yes'],
      run: (ctx) => resetVm(ctx, ctx.args.vm),
      render: reported,
    },
  ],
};
