import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CliError } from '../lib/cli.mjs';
import { assetFile, isCached, keptCopy, sha256File } from '../lib/download.mjs';
import { formatBytes, treeSize } from '../lib/fsx.mjs';
import { manifestFor, pickAsset, platformKey, probeSystemTool, readRecord, strategyOf } from '../lib/manifest.mjs';
import { labPortName, listPorts, midiSupported } from '../lib/midi.mjs';
import { describeProblems, FIRST_BOOT_DOC, firstBootList, firstBootNote, hasMasterDisk, nextStep, readSeedMeta, rigState } from '../lib/labstate.mjs';
import { importedFloppies, INSTALL_VM } from '../lib/media.mjs';
import { listProfiles, loadProfile } from '../lib/profiles.mjs';
import { assertNotRunning } from '../lib/proc.mjs';
import { planSetup, setupSeed } from '../lib/seed.mjs';

const MIN_NODE_MAJOR = 22;
const MIN_FREE_BYTES = 1024 ** 3;

const check = (name, status, detail) => ({ name, status, detail });

function homeWritable(home) {
  try {
    fs.mkdirSync(home, { recursive: true });
    const probe = path.join(home, `.synblast-write-test-${process.pid}`);
    fs.writeFileSync(probe, 'ok');
    fs.rmSync(probe, { force: true });
    return check('home writable', 'ok', home);
  } catch (err) {
    return check('home writable', 'fail', `${home}: ${err.message}`);
  }
}

function freeSpace(home) {
  try {
    const stat = fs.statfsSync(home);
    const free = Number(stat.bavail) * Number(stat.bsize);
    const gb = (free / 1024 ** 3).toFixed(1);
    return free < MIN_FREE_BYTES
      ? check('free space', 'warn', `${gb} GB free; 1 GB or more is recommended`)
      : check('free space', 'ok', `${gb} GB free`);
  } catch (err) {
    return check('free space', 'info', `could not read free space: ${err.message}`);
  }
}

async function toolCheck(ctx, tool) {
  const label = `tool ${tool.name}`;
  const asset = pickAsset(tool);
  const strategy = strategyOf(asset);
  if (strategy === 'unsupported') return check(label, 'info', `no build for ${platformKey()}`);
  if (strategy === 'system') {
    const probe = probeSystemTool(asset.system, ctx.env);
    if (probe.ok) return check(label, 'ok', `system, found ${probe.version}`);
    const what = probe.found
      ? `version ${probe.version ?? 'unknown'} is older than ${asset.system.minVersion}`
      : 'not found on PATH';
    return check(label, 'warn', `${what}. ${asset.system.hint}`);
  }
  if (!readRecord(ctx.paths, tool.name, tool.version)) return check(label, 'info', 'not fetched');
  if (!fs.existsSync(path.join(ctx.paths.cache, assetFile(asset)))) {
    return check(label, 'info', 'cache cleared (use `tool verify` to check the extracted files)');
  }
  return (await isCached(ctx.paths, asset))
    ? check(label, 'ok', `fetched ${tool.version}, cached download matches the pin`)
    : check(label, 'fail', `cached download ${assetFile(asset)} does not match the pinned SHA-256`);
}

async function keptCheck(ctx, tool) {
  const label = `kept ${tool.name}`;
  const asset = pickAsset(tool);
  if (strategyOf(asset) !== 'download') return null;
  const file = keptCopy(ctx.paths, asset);
  if (!fs.existsSync(file)) return check(label, 'info', 'no kept copy yet');
  return (await sha256File(file)) === asset.sha256.toLowerCase()
    ? check(label, 'ok', 'kept copy matches the pin')
    : check(label, 'warn', `kept copy ${file} does not match the pin; the next download replaces it`);
}

/** How many of the profiles' machines exist, counted from the profiles so a new profile is counted. */
function machinesCheck(ctx) {
  const names = listProfiles(ctx.repo);
  const created = names.filter((n) => fs.existsSync(ctx.paths.vm(n).cImg)).length;
  return check('machines', 'info', `${created} of ${names.length} created`);
}

/** The rig copy's line, from `rigState`'s result: whether MS-DOS is installed on it, and why not when its C: is not recognized. */
function rigCheck(rig) {
  switch (rig.state) {
    case 'absent':
      return check('rig copy', 'info', 'not created');
    case 'blank':
      return check('rig copy', 'info', 'nothing installed');
    case 'installed':
      return check('rig copy', 'ok', 'MS-DOS installed');
    default:
      return check('rig copy', 'warn', `not recognized: ${describeProblems(rig).join('; ')}`);
  }
}

/** The master disk's line: its date, `info` when there is none, `fail` when its meta.json cannot be read. */
function masterDiskCheck(ctx) {
  let meta;
  try {
    meta = readSeedMeta(ctx);
  } catch (err) {
    return check('master disk', 'fail', err.message);
  }
  if (meta) return check('master disk', 'ok', `made ${String(meta.createdAt).slice(0, 10)}`);
  return check('master disk', 'info', hasMasterDisk(ctx) ? 'seed/c.img has no meta.json' : 'none yet');
}

function nextStepCheck(ctx, rig) {
  try {
    return check('next step', 'info', nextStep(ctx, rig) ?? 'nothing is left to set up');
  } catch (err) {
    return check('next step', 'info', `could not tell: ${err.message}`);
  }
}

/** What the lab can do now: the imported floppies, the rig copy, the master disk and the next step. Only an unreadable meta.json fails. */
function labChecks(ctx) {
  const imported = importedFloppies(ctx.paths) !== null;
  const rig = rigState(ctx);
  return [
    check('floppies', imported ? 'ok' : 'info', imported ? 'imported' : 'not imported'),
    rigCheck(rig),
    masterDiskCheck(ctx),
    nextStepCheck(ctx, rig),
  ];
}

/** `midi helper` (PowerShell answers `list`) and `midi cable` (the lab port is both an input and an output). Warnings only: building needs no MIDI. */
async function midiChecks(ctx) {
  if (!midiSupported(ctx)) return [check('midi', 'info', 'MIDI runs on Windows only so far')];
  const port = labPortName(ctx).toLowerCase();
  const fix = `Install loopMIDI (https://www.tobias-erichsen.de/software/loopmidi.html) and add a port named ${labPortName(ctx)}.`;
  let ports;
  try {
    ports = await listPorts(ctx);
  } catch (err) {
    return [check('midi helper', 'warn', err.message), check('midi cable', 'warn', fix)];
  }
  const has = (names) => names.some((n) => n.toLowerCase() === port);
  return [
    check('midi helper', 'ok', `${ports.inputs.length} inputs, ${ports.outputs.length} outputs`),
    has(ports.inputs) && has(ports.outputs)
      ? check('midi cable', 'ok', `${labPortName(ctx)} is both an input and an output`)
      : check('midi cable', 'warn', fix),
  ];
}

function renderChecks(data, log) {
  log.table(data.checks, [
    { key: 'status', label: 'STATUS' },
    { key: 'name', label: 'CHECK' },
    { key: 'detail', label: 'DETAIL' },
  ]);
}

async function runCheck(ctx) {
  const checks = [];
  const major = Number(process.versions.node.split('.')[0]);
  checks.push(
    major >= MIN_NODE_MAJOR
      ? check('node', 'ok', process.versions.node)
      : check('node', 'fail', `${process.versions.node}; Node ${MIN_NODE_MAJOR} or newer is required`),
  );

  let manifest;
  try {
    manifest = manifestFor(ctx);
    checks.push(check('manifest', 'ok', ctx.env?.SYNBLAST_MANIFEST ?? ctx.repo.manifest));
  } catch (err) {
    checks.push(check('manifest', 'fail', err.message));
  }
  checks.push(homeWritable(ctx.paths.home), freeSpace(ctx.paths.home));
  if (manifest) {
    for (const [name, tool] of Object.entries(manifest.tools)) {
      checks.push(await toolCheck(ctx, { name, ...tool }));
      if (tool.keep) {
        const kept = await keptCheck(ctx, { name, ...tool });
        if (kept) checks.push(kept);
      }
    }
  }

  checks.push(...labChecks(ctx), machinesCheck(ctx), ...(await midiChecks(ctx)));

  const failed = checks.filter((c) => c.status === 'fail');
  if (failed.length) {
    if (!ctx.json) renderChecks({ checks }, ctx.log);
    throw new CliError(`${failed.length} check${failed.length === 1 ? '' : 's'} failed`, { data: { checks } });
  }
  return { checks };
}

/** What `env clean` deletes. `seed`, `baselines` and `media` go only with `--all`. `kept` is never deleted. */
const CLEAN_ALWAYS = ['tools', 'cache', 'vms', 'runs', '86box'];
const CLEAN_WITH_ALL = ['seed', 'baselines', 'media'];
const KEPT = ['kept'];

const samePath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const realOrResolved = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};

/** Why the home folder must never be cleaned (a filesystem root, your home folder, or a folder holding the repo or the working folder), or `null`. */
function unsafeHome(ctx) {
  const home = realOrResolved(ctx.paths.home);
  if (samePath(path.parse(home).root, home)) return 'it is a filesystem root';
  if (samePath(home, realOrResolved(os.homedir()))) return 'it is your home folder';
  for (const [what, target] of [['the current folder', process.cwd()], ['the repo', ctx.repo.root]]) {
    const inside = path.relative(home, realOrResolved(target));
    if (inside !== '..' && !inside.startsWith(`..${path.sep}`) && !path.isAbsolute(inside)) return `it is, or contains, ${what}`;
  }
  return null;
}

async function cleanEnv(ctx) {
  const { home, vms } = ctx.paths;
  const unsafe = unsafeHome(ctx);
  if (unsafe) {
    throw new CliError(`refusing to clean ${home}: ${unsafe}`, {
      hint: 'env clean only runs on a synblast home folder (the default is ~/.synblast). Check --home and $SYNBLAST_HOME.',
    });
  }
  if (fs.existsSync(vms)) {
    for (const name of fs.readdirSync(vms)) {
      const dir = path.join(vms, name);
      assertNotRunning(
        { dir, pid: path.join(dir, 'synblast.pid'), cImg: path.join(dir, 'c.img'), dImg: path.join(dir, 'd.img') },
        name,
        { readonly: ctx.preview },
      );
    }
  }

  const present = fs.existsSync(home) ? fs.readdirSync(home).sort() : [];
  const doomed = [...CLEAN_ALWAYS, ...(ctx.opts.all ? CLEAN_WITH_ALL : [])].filter((n) => present.includes(n));
  const entries = present.map((name) => {
    const action = doomed.includes(name)
      ? 'delete'
      : CLEAN_WITH_ALL.includes(name)
        ? 'kept (use --all)'
        : KEPT.includes(name)
          ? 'kept'
          : 'not ours, left alone';
    const known = [...CLEAN_ALWAYS, ...CLEAN_WITH_ALL, ...KEPT].includes(name);
    return { name, action, bytes: known ? treeSize(path.join(home, name)) : null };
  });
  if (ctx.preview || !doomed.length) return { home, entries, doomed, removed: [], preview: ctx.preview };

  const question = `Delete ${doomed.join(', ')} from ${home}${ctx.opts.all ? ', including your seed, baselines and imported floppies' : ''}?`;
  if (!(await ctx.confirm(question))) return { home, entries, doomed, removed: [], cancelled: true };
  for (const name of doomed) fs.rmSync(path.join(home, name), { recursive: true, force: true });
  ctx.log.ok(`deleted ${doomed.join(', ')} from ${home}`);
  return { home, entries, doomed, removed: doomed };
}

function renderClean(data, log) {
  if (data.entries.length) {
    log.table(
      data.entries.map((e) => ({ name: e.name, size: e.bytes === null ? '-' : formatBytes(e.bytes), action: e.action })),
      [
        { key: 'name', label: 'ENTRY' },
        { key: 'size', label: 'SIZE' },
        { key: 'action', label: 'ACTION' },
      ],
    );
  }
  if (data.cancelled) return log.info('cancelled; nothing was deleted');
  if (data.preview) return log.info(data.doomed.length ? `would delete ${data.doomed.join(', ')}` : 'nothing to delete');
  if (!data.doomed.length) log.info('nothing to delete');
}

const CASES = {
  incremental: 'the master disk exists: only the machines that are missing are created',
  free: `nothing is installed on ${INSTALL_VM}: only the machines that need no master disk are created`,
  unrecognized: `${INSTALL_VM}'s C: is not a finished MS-DOS 6.22 install: only the machines that need no master disk are created`,
  adopt: `MS-DOS is installed on ${INSTALL_VM}: its C: becomes the master disk`,
  redo: `--force: the master disk is redone from ${INSTALL_VM}'s current C:`,
};

/** The `--preview` text: which case applies, what would be replaced and created, and any problems. */
function previewSetup(ctx, plan) {
  ctx.log.info(`${plan.mode}: ${CASES[plan.mode]}`);
  for (const problem of plan.problems ?? []) ctx.log.info(`  problem: ${problem}`);
  if (plan.replaces.length) {
    ctx.log.info(`would replace:\n${plan.replaces.map((p) => `  ${p}`).join('\n')}`);
    ctx.log.info(`  (on ${INSTALL_VM}'s C: only CONFIG.SYS, AUTOEXEC.BAT and JEMM change)`);
  }
  if (plan.machines.length) ctx.log.info(`would create machines: ${plan.machines.join(', ')}`);
  else if (plan.mode === 'incremental') ctx.log.info('nothing is missing: the master disk and every machine are already set up');
  else ctx.log.info('no machine to create');
}

/** What to say once setup has acted: the machines waiting for a first boot, then the next step. */
function reportSetup(ctx, plan, created, firstBoot, next) {
  if (plan.mode === 'incremental' && !created.length) ctx.log.info('nothing is missing: the master disk and every machine are already set up');
  const waiting = firstBoot.length ? firstBootNote(firstBoot) : null;
  if (waiting) ctx.log.info(waiting);
  if (plan.mode === 'free') {
    const count = listProfiles(ctx.repo).filter((name) => loadProfile(ctx.repo, name).c.route === 'seed').length;
    ctx.log.info(`the ${count} MS-DOS machines need the floppies and the MS-DOS 6.22 install first`);
  }
  if (next === null) ctx.log.info('next: run `synblast build run --deploy`, then `synblast midi check`');
  else if (next !== waiting) ctx.log.info(`next: ${next}`);
}

/**
 * `env setup`: previews or runs `setupSeed`. Making or redoing the master disk replaces files on the
 * rig copy, so it is confirmed first. With an unrecognized rig copy the machines that need no master
 * disk are still created, then the command fails naming what is wrong.
 */
async function setupEnv(ctx) {
  const plan = planSetup(ctx, { force: Boolean(ctx.opts.force) });
  const summary = { mode: plan.mode, machines: plan.machines, ...(plan.problems ? { problems: plan.problems } : {}) };
  if (ctx.preview) {
    previewSetup(ctx, plan);
    return { preview: true, ...summary, replaces: plan.replaces };
  }
  if (plan.mode === 'adopt' || plan.mode === 'redo') {
    const rig = ctx.paths.vm(INSTALL_VM).cImg;
    const effect = `${INSTALL_VM}'s CONFIG.SYS, AUTOEXEC.BAT and JEMM folder are replaced`;
    const question =
      plan.mode === 'adopt'
        ? `Make the master disk from ${rig}? ${effect}.`
        : `Replace the master disk in ${ctx.paths.seed.dir} with ${rig}? ${effect}, and the master disk is replaced. The other machines keep their disks.`;
    if (!(await ctx.confirm(question))) return { cancelled: true, ...summary };
  }

  const { created } = await setupSeed(ctx, { plan });
  const firstBoot = firstBootList(ctx);
  const next = nextStep(ctx);
  const data = { ...summary, created, firstBoot, next };
  if (plan.mode === 'unrecognized') {
    throw new CliError(`${INSTALL_VM}'s C: is not a finished MS-DOS 6.22 install: ${plan.problems.join('; ')}`, {
      hint: `Finish the install with \`synblast vm run ${INSTALL_VM} --install\`, or remove what is listed and run \`synblast env setup\` again.`,
      data,
    });
  }
  reportSetup(ctx, plan, created, firstBoot, next);
  return data;
}

export default {
  name: 'env',
  summary: 'Check the dev environment and clean it',
  verbs: [
    {
      name: 'check',
      summary: "Check host prerequisites and fetched tools' checksums",
      args: [],
      options: [],
      destructive: false,
      examples: ['synblast env check'],
      run: runCheck,
      render: renderChecks,
    },
    {
      name: 'setup',
      summary: "Turn the MS-DOS installed on mirror-msdos into the lab's master disk and create the machines",
      description: `Builds the lab from your own MS-DOS 6.22 install. When MS-DOS is installed on mirror-msdos (\`vm run mirror-msdos --install\`), its C: becomes the master disk: SYNTH-BLASTER's CONFIG.SYS, AUTOEXEC.BAT and the pinned Jemm replace the ones on it, and its BIOS settings are saved with the master disk. Then every machine not created yet is created from it; ${FIRST_BOOT_DOC} says how to give the rest their BIOS settings. With nothing installed it creates only the machines that need no master disk and says what to do next. With a master disk already there it adds only the machines that are missing. --force redoes the master disk from mirror-msdos's current C: and keeps the BIOS settings saved for the other machines. Making or redoing the master disk needs --yes or a confirm.`,
      args: [],
      options: [{ name: 'force', type: 'boolean', description: "Redo the master disk from mirror-msdos's current C:" }],
      destructive: true,
      examples: ['synblast env setup --preview', 'synblast env setup --yes', 'synblast env setup --force --yes'],
      run: setupEnv,
      render: () => {},
    },
    {
      name: 'clean',
      summary: 'Delete the tools, caches, machines and 86Box config; keep kept/, seed/, baselines/ and media/',
      description:
        'Deletes tools/, cache/, vms/, runs/ and 86box/ from the home folder. Keeps kept/, seed/, baselines/ and media/ (the imported floppies); --all also deletes seed/, baselines/ and media/, never kept/. Refuses while any machine runs. Entries it does not know are left alone.',
      args: [],
      options: [{ name: 'all', type: 'boolean', description: 'Also delete seed/, baselines/ and media/' }],
      destructive: true,
      examples: ['synblast env clean --preview', 'synblast env clean --yes', 'synblast env clean --all --yes'],
      run: cleanEnv,
      render: renderClean,
    },
  ],
};
