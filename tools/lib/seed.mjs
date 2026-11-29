import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createVm } from '../commands/vm.mjs';
import { CliError } from './cli.mjs';
import { sha256Buffer } from './download.mjs';
import { checkImage, editImage, readImage, toCrlf } from './fat.mjs';
import { replaceDir, writeAtomic } from './fsx.mjs';
import { resolveTool } from './manifest.mjs';
import { listProfiles, loadProfile } from './profiles.mjs';

/** The lab's tools that go into the seed's metadata; the first run needs all of them fetched. */
const SEED_TOOLS = ['86box', '86box-roms', 'jemm'];
const GEOMETRY = { cylinders: 260, heads: 16, sectorsPerTrack: 63 };
const SOURCE_DISK = 'mirror-msdos';
const SOURCE_HINT =
  "Setup copies ReBeep's saved MS-DOS 6.22 disk. Without it, installing MS-DOS by hand is the operator's decision.";

/** What MS-DOS 6.22 puts in the root of C:, and what setup adds. `DRVSPACE.BIN` may or may not be there. */
const MSDOS_ROOT = ['IO.SYS', 'MSDOS.SYS', 'COMMAND.COM', 'WINA20.386', 'DOS'];
const OUR_ROOT = ['JEMM', 'CONFIG.SYS', 'AUTOEXEC.BAT'];
const OPTIONAL_ROOT = ['DRVSPACE.BIN'];
const REBEEP_LEFTOVERS = ['CONFIG.ORG', 'AUTOEXEC.ORG'];
const JEMM_FILES = ['JEMMEX.EXE', 'JEMM386.EXE'];

/** ReBeep's home folder: where `env setup` looks unless `--from` says otherwise. */
export const rebeepHome = () => path.join(os.homedir(), '.rebeep');

/** Whether ReBeep's saved MS-DOS disk is at `from` (`~/.rebeep` by default). */
export const rebeepDiskFound = (from = rebeepHome()) =>
  fs.existsSync(path.join(from, 'baselines', SOURCE_DISK, 'c.img'));

const refuse = (message, hint = SOURCE_HINT) => new CliError(message, { hint });

/** The seed's `meta.json`, or `null` when there is no seed (or none that finished). */
export function readSeedMeta(ctx) {
  try {
    return JSON.parse(fs.readFileSync(ctx.paths.seed.meta, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw new CliError(`cannot read ${ctx.paths.seed.meta}: ${err.message}`, { hint: 'Run `synblast env setup --force` to redo the seed.' });
  }
}

/** The BIOS-settings folders the profiles ask the seed for, sorted. */
export function neededNvr(ctx) {
  return [...new Set(listProfiles(ctx.repo).map((n) => loadProfile(ctx.repo, n).nvrFrom))].sort();
}

const sourceNvr = (from, name) => path.join(from, 'baselines', name, 'nvr');

/** First file called `name` (any case) in `dir` or below it, shallowest first, or `null`. */
function findFile(dir, name) {
  const wanted = name.toLowerCase();
  let level = [dir];
  while (level.length) {
    const next = [];
    for (const current of level) {
      const entries = fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      const hit = entries.find((e) => e.isFile() && e.name.toLowerCase() === wanted);
      if (hit) return path.join(current, hit.name);
      next.push(...entries.filter((e) => e.isDirectory()).map((e) => path.join(current, e.name)));
    }
    level = next;
  }
  return null;
}

/** Reads ReBeep's saved disk and checks it against its `meta.json`. Reads only. */
function readSource(from, nvrNames) {
  const baseline = path.join(from, 'baselines', SOURCE_DISK);
  const cImg = path.join(baseline, 'c.img');
  const metaFile = path.join(baseline, 'meta.json');
  if (!fs.existsSync(cImg)) throw refuse(`ReBeep's saved MS-DOS disk is missing: ${cImg}`);
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  } catch (err) {
    throw refuse(`cannot read ReBeep's disk metadata ${metaFile}: ${err.code === 'ENOENT' ? 'missing' : err.message}`);
  }
  const geometry = meta?.geometry;
  if (!geometry || Object.keys(GEOMETRY).some((k) => geometry[k] !== GEOMETRY[k])) {
    throw refuse(`ReBeep's disk metadata says geometry ${JSON.stringify(geometry)}; setup needs 260/16/63`);
  }
  const image = fs.readFileSync(cImg);
  const sha256 = sha256Buffer(image);
  if (typeof meta.sha256 !== 'string' || meta.sha256.toLowerCase() !== sha256) {
    throw refuse(`ReBeep's saved MS-DOS disk ${cImg} does not match its meta.json (sha256 ${sha256})`);
  }
  if (meta.size !== undefined && meta.size !== image.length) {
    throw refuse(`ReBeep's saved MS-DOS disk ${cImg} is ${image.length} bytes, its meta.json says ${meta.size}`);
  }
  for (const name of nvrNames) requireNvr(from, name);
  return { image, sha256 };
}

function requireNvr(from, name) {
  const dir = sourceNvr(from, name);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw refuse(`ReBeep's saved BIOS settings for ${name} are missing: ${dir}`);
  }
  return dir;
}

/** Removes what ReBeep added, puts ours in, and checks the result. Works on `image` in memory; throws before anything is written to disk. */
function cleanImage(ctx, image, jemmDir) {
  const jemmFiles = JEMM_FILES.map((name) => {
    const file = findFile(jemmDir, name);
    if (!file) throw new CliError(`the jemm tool has no ${name}`, { hint: 'synblast tool fetch jemm --force' });
    return { name, bytes: fs.readFileSync(file) };
  });
  const dosDir = path.join(ctx.repo.dos, 'msdos622');
  try {
    const disk = editImage(image);
    if (disk.exists('JEMM')) disk.removeTree('JEMM');
    for (const name of REBEEP_LEFTOVERS) if (disk.exists(name)) disk.remove(name);
    for (const name of ['CONFIG.SYS', 'AUTOEXEC.BAT']) disk.writeFile(name, toCrlf(fs.readFileSync(path.join(dosDir, name))));
    disk.mkdir('JEMM');
    for (const { name, bytes } of jemmFiles) disk.writeFile(`JEMM/${name}`, bytes);
  } catch (err) {
    throw new CliError(`cannot clean the copied disk: ${err.message}`, { hint: SOURCE_HINT });
  }
  verifyImage(image);
}

/** Throws, naming what it found, unless the disk is MS-DOS's own files plus ours and passes `checkImage`. */
function verifyImage(image) {
  const listing = readImage(image).list();
  const root = listing.filter((e) => !e.path.includes('/'));
  const names = root.map((e) => e.path.toUpperCase());
  const known = new Set([...MSDOS_ROOT, ...OUR_ROOT, ...OPTIONAL_ROOT]);
  const unexpected = root.filter((e) => !known.has(e.path.toUpperCase())).map((e) => e.path);
  const missing = [...MSDOS_ROOT, ...OUR_ROOT].filter((n) => !names.includes(n));
  if (unexpected.length) {
    throw refuse(`the copied disk has files in its root that are not MS-DOS's: ${unexpected.join(', ')}. Nothing was changed.`);
  }
  if (missing.length) throw refuse(`the copied disk is missing from its root: ${missing.join(', ')}. Nothing was changed.`);
  if (names[0] !== 'IO.SYS' || names[1] !== 'MSDOS.SYS') {
    throw refuse(`the copied disk's root must start with IO.SYS and MSDOS.SYS, it starts with ${names.slice(0, 2).join(', ')}. Nothing was changed.`);
  }
  const inJemm = listing.filter((e) => e.path.toUpperCase().startsWith('JEMM/')).map((e) => e.path.slice(5).toUpperCase()).sort();
  if (inJemm.join() !== [...JEMM_FILES].sort().join()) {
    throw refuse(`JEMM on the copied disk holds ${inJemm.join(', ') || 'nothing'}, expected ${JEMM_FILES.join(' and ')}. Nothing was changed.`);
  }
  const check = checkImage(image);
  if (!check.ok) throw refuse(`the cleaned disk fails its check: ${check.errors.join('; ')}. Nothing was changed.`);
}

/** Puts a seed back if a swap died between moving the old one aside and the new one in. */
function recoverSeed(seedDir) {
  const old = `${seedDir}.old`;
  if (!fs.existsSync(seedDir) && fs.existsSync(old)) fs.renameSync(old, seedDir);
}

const jsonFile = (file, value) => writeAtomic(file, (tmp) => fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`));

/** Which of the profiles' machines still have no C: disk. */
const uncreated = (ctx) => listProfiles(ctx.repo).filter((n) => !fs.existsSync(ctx.paths.vm(n).cImg));

/**
 * Works out what `setupSeed` would do and checks everything it can without writing: the tools, the
 * source (read only) and the cleaned disk (in memory). Returns `{ mode, from, nvr, missingNvr, machines, image?, sourceSha?, tools }`
 * where `mode` is `full` (copy and clean the disk) or `incremental` (add what is missing).
 */
export function planSetup(ctx, { from, force }) {
  const tools = Object.fromEntries(SEED_TOOLS.map((name) => [name, resolveTool(ctx, name)]));
  const seed = ctx.paths.seed;
  if (!ctx.preview) recoverSeed(seed.dir);
  const nvr = neededNvr(ctx);
  const existing = force ? null : readSeedMeta(ctx);
  const machines = uncreated(ctx);

  if (!force && !existing && fs.existsSync(seed.dir) && fs.readdirSync(seed.dir).length) {
    throw new CliError(`the seed at ${seed.dir} has no meta.json: an earlier setup did not finish`, {
      hint: 'Run `synblast env setup --force` to redo it.',
    });
  }
  if (existing) {
    if (!fs.existsSync(seed.cImg)) {
      throw new CliError(`the seed has a meta.json but no ${seed.cImg}`, { hint: 'Run `synblast env setup --force` to redo it.' });
    }
    const missingNvr = nvr.filter((n) => !fs.existsSync(seed.nvr(n)));
    for (const name of missingNvr) requireNvr(from, name);
    return { mode: 'incremental', from, nvr, missingNvr, machines, tools, replaces: false };
  }

  const { image, sha256 } = readSource(from, nvr);
  cleanImage(ctx, image, tools.jemm.dir);
  return {
    mode: 'full',
    from,
    nvr,
    missingNvr: nvr,
    machines,
    tools,
    image,
    sourceSha: sha256,
    replaces: fs.existsSync(seed.dir),
  };
}

/** Stages the new seed beside `seed/` and swaps it in; the old one stays as `seed.old` until the swap works. */
function writeSeed(ctx, plan) {
  const { seed } = ctx.paths;
  const staging = `${seed.dir}.new`;
  const old = `${seed.dir}.old`;
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(path.join(staging, 'nvr'), { recursive: true });
  const meta = {
    createdAt: new Date().toISOString(),
    source: { sha256: plan.sourceSha },
    sha256: sha256Buffer(plan.image),
    geometry: GEOMETRY,
    nvr: plan.nvr,
    tools: Object.fromEntries(SEED_TOOLS.map((name) => [name, plan.tools[name].version])),
  };
  try {
    writeAtomic(path.join(staging, 'c.img'), (tmp) => fs.writeFileSync(tmp, plan.image));
    for (const name of plan.nvr) fs.cpSync(sourceNvr(plan.from, name), path.join(staging, 'nvr', name), { recursive: true });
    jsonFile(path.join(staging, 'meta.json'), meta);

    fs.rmSync(old, { recursive: true, force: true });
    const hadOld = fs.existsSync(seed.dir);
    if (hadOld) fs.renameSync(seed.dir, old);
    try {
      fs.renameSync(staging, seed.dir);
    } catch (err) {
      if (hadOld) fs.renameSync(old, seed.dir);
      throw err;
    }
    fs.rmSync(old, { recursive: true, force: true });
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  return meta;
}

/** Adds the `nvr/` folders the seed lacks and records them in its meta. The disk is not touched. */
function addNvr(ctx, plan) {
  const meta = readSeedMeta(ctx);
  for (const name of plan.missingNvr) replaceDir(sourceNvr(plan.from, name), ctx.paths.seed.nvr(name));
  const updated = { ...meta, nvr: [...new Set([...(meta.nvr ?? []), ...plan.nvr])].sort() };
  jsonFile(ctx.paths.seed.meta, updated);
  return updated;
}

/** Creates the machines the plan lists; one whose C: builder is not there yet is skipped with a warning. */
async function createMachines(ctx, plan, warnings) {
  const created = [];
  for (const name of plan.machines) {
    try {
      await createVm(ctx, name);
      created.push(name);
    } catch (err) {
      if (!err?.data?.builderMissing) throw err;
      const message = `${name} was not created: ${err.message}`;
      warnings.push(message);
      ctx.log.warn(message);
    }
  }
  return created;
}

/**
 * Copies ReBeep's MS-DOS disk and saved BIOS settings once into `seed/`, cleaned of everything
 * ReBeep added and carrying our startup files and the pinned Jemm, then creates the machines that
 * do not exist yet. ReBeep's files are only read. With a seed already there and no `force`, it
 * adds only the missing `nvr/` folders and machines. The caller has already confirmed a `force`.
 *
 * @param {object} ctx The command context.
 * @param {{from: string, force?: boolean, plan?: object}} options `from` is ReBeep's home folder; `plan` is a result of `planSetup`.
 * @returns {Promise<{seed: object, created: string[], warnings: string[], changed: boolean}>}
 */
export async function setupSeed(ctx, { from, force = false, plan = planSetup(ctx, { from, force }) }) {
  const warnings = [];
  let seed;
  let changed = true;
  if (plan.mode === 'full') {
    ctx.log.step('copying and cleaning ReBeep\'s MS-DOS disk');
    seed = writeSeed(ctx, plan);
    ctx.log.ok(`seed written to ${ctx.paths.seed.dir}`);
  } else if (plan.missingNvr.length) {
    seed = addNvr(ctx, plan);
    ctx.log.ok(`added BIOS settings to the seed: ${plan.missingNvr.join(', ')}`);
  } else {
    seed = readSeedMeta(ctx);
    changed = false;
  }
  const created = await createMachines(ctx, plan, warnings);
  if (!changed && !plan.machines.length) ctx.log.info('nothing is missing: the seed and every machine are already set up');
  return { seed, created, warnings, changed: changed || created.length > 0 };
}
