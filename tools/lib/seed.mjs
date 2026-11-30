import fs from 'node:fs';
import path from 'node:path';
import { CliError } from './cli.mjs';
import { deployDisk } from './delivery.mjs';
import { sha256Buffer } from './download.mjs';
import { checkImage, editImage, readImage, toCrlf } from './fat.mjs';
import { replaceDir, writeAtomic } from './fsx.mjs';
import { describeProblems, hasMasterDisk, holdsFile, inspectInstall, installStep, readSeedMeta, rigState } from './labstate.mjs';
import { resolveTool } from './manifest.mjs';
import { INSTALL_VM } from './media.mjs';
import { listProfiles, loadProfile } from './profiles.mjs';
import { assertNotRunning } from './proc.mjs';
import { createVm } from './vmcreate.mjs';

/** The lab's tools that go into the master disk's metadata; `adopt` and `redo` need all of them fetched. */
const SEED_TOOLS = ['86box', '86box-roms', 'jemm'];
const GEOMETRY = { cylinders: 260, heads: 16, sectorsPerTrack: 63 };
const JEMM_FILES = ['JEMMEX.EXE', 'JEMM386.EXE'];
const REDO_HINT = 'Run `synblast env setup --force` to redo the master disk.';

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

/** The problem with an image after preparing, or `null` when it is MS-DOS's own files plus the lab's and passes `checkImage`. */
function verifyPrepared(image) {
  const found = inspectInstall(image);
  if (found.state !== 'installed') return describeProblems(found).join('; ');
  const listing = readImage(image).list();
  const root = listing.filter((e) => !e.path.includes('/')).map((e) => e.path.toUpperCase());
  if (root[0] !== 'IO.SYS' || root[1] !== 'MSDOS.SYS') {
    return `the root of C: must start with IO.SYS and MSDOS.SYS, it starts with ${root.slice(0, 2).join(', ')}`;
  }
  const inJemm = listing.filter((e) => e.path.toUpperCase().startsWith('JEMM/')).map((e) => e.path.slice(5).toUpperCase()).sort();
  if (inJemm.join() !== [...JEMM_FILES].sort().join()) {
    return `JEMM holds ${inJemm.join(', ') || 'nothing'}, expected ${JEMM_FILES.join(' and ')}`;
  }
  const check = checkImage(image);
  return check.ok ? null : `the prepared C: fails its check: ${check.errors.join('; ')}`;
}

/**
 * Prepares `image` (the rig copy's C:, edited in place in memory): ours replace its startup files and
 * its `JEMM` folder, then the result is verified. Returns `{ image }` or `{ problem }`; a file missing
 * from the jemm tool or the repo is an ordinary error. Writes nothing to disk.
 */
function prepareImage(ctx, image, jemmDir) {
  const jemmFiles = JEMM_FILES.map((name) => {
    const file = findFile(jemmDir, name);
    if (!file) throw new CliError(`the jemm tool has no ${name}`, { hint: 'synblast tool fetch jemm --force' });
    return { name, bytes: fs.readFileSync(file) };
  });
  const dosDir = path.join(ctx.repo.dos, 'msdos622');
  const startup = ['CONFIG.SYS', 'AUTOEXEC.BAT'].map((name) => ({ name, bytes: toCrlf(fs.readFileSync(path.join(dosDir, name))) }));
  try {
    const disk = editImage(image);
    if (disk.exists('JEMM')) disk.removeTree('JEMM');
    for (const { name, bytes } of startup) disk.writeFile(name, bytes);
    disk.mkdir('JEMM');
    for (const { name, bytes } of jemmFiles) disk.writeFile(`JEMM/${name}`, bytes);
  } catch (err) {
    return { problem: `cannot prepare the rig copy's C: ${err.message}` };
  }
  const problem = verifyPrepared(image);
  return problem ? { problem } : { image };
}

/** Puts the master disk folder back if a swap died between moving the old one aside and the new one in. */
function recoverSeed(seedDir) {
  const old = `${seedDir}.old`;
  if (!fs.existsSync(seedDir) && fs.existsSync(old)) fs.renameSync(old, seedDir);
}

const jsonFile = (file, value) => writeAtomic(file, (tmp) => fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`));

/** Which of the profiles' machines still have no C: disk. */
const uncreated = (ctx) => listProfiles(ctx.repo).filter((n) => !fs.existsSync(ctx.paths.vm(n).cImg));

/** The uncreated machines that build their own C:, which need no master disk. */
const uncreatedBuilt = (ctx) => uncreated(ctx).filter((n) => loadProfile(ctx.repo, n).c.route === 'build');

/** Resolves (fails when not fetched) the tools of the machines to create plus `extra`, by name. */
function resolveAll(ctx, machines, extra = []) {
  const names = new Set(extra);
  for (const machine of machines) for (const tool of loadProfile(ctx.repo, machine).tools) names.add(tool);
  return Object.fromEntries([...names].map((name) => [name, resolveTool(ctx, name)]));
}

/**
 * Works out what `setupSeed` would do and checks everything it can without writing: the tools, the
 * rig copy's C: (read only) and the prepared disk (in memory). Returns
 * `{ mode, machines, replaces, image?, sourceSha?, tools, problems? }` where `mode` is
 *
 * - `incremental`: a master disk exists, so only machines with no C: are added;
 * - `free`: nothing is installed on the rig copy, so only machines that build their own C: are created;
 * - `unrecognized`: the rig copy's C: is not a finished MS-DOS 6.22 install (`problems` says what),
 *   so only the machines that build their own C: are created;
 * - `adopt`: MS-DOS is installed on the rig copy and there is no master disk: `image` becomes it;
 * - `redo`: as `adopt`, asked for with `force`, and an existing master disk is replaced.
 *
 * `replaces` lists the paths that would be replaced. Throws a `CliError` when the master disk folder
 * is damaged, when `force` has nothing installed to work from, or when a tool is not fetched.
 */
export function planSetup(ctx, { force = false } = {}) {
  const seed = ctx.paths.seed;
  if (!ctx.preview) recoverSeed(seed.dir);
  const existing = force ? null : readSeedMeta(ctx);

  if (!force && !existing && fs.existsSync(seed.dir) && fs.readdirSync(seed.dir).length) {
    throw new CliError(`the master disk folder ${seed.dir} has no meta.json: an earlier setup did not finish`, { hint: REDO_HINT });
  }
  if (existing) {
    if (!hasMasterDisk(ctx)) throw new CliError(`the master disk folder has a meta.json but no ${seed.cImg}`, { hint: REDO_HINT });
    const machines = uncreated(ctx);
    return { mode: 'incremental', machines, replaces: [], tools: resolveAll(ctx, machines) };
  }

  const rig = ctx.paths.vm(INSTALL_VM);
  if (fs.existsSync(rig.cImg)) assertNotRunning(rig, INSTALL_VM, { readonly: ctx.preview });
  const state = rigState(ctx);
  if (state.state === 'absent' || state.state === 'blank') {
    if (force) {
      throw new CliError(`${INSTALL_VM} has no MS-DOS installed on its C:, so there is nothing to redo the master disk from`, {
        hint: installStep(ctx),
      });
    }
    const machines = uncreatedBuilt(ctx);
    return { mode: 'free', machines, replaces: [], tools: resolveAll(ctx, machines) };
  }

  const unrecognized = (problems) => {
    const machines = uncreatedBuilt(ctx);
    return { mode: 'unrecognized', machines, replaces: [], tools: resolveAll(ctx, machines), problems };
  };
  if (state.state === 'unrecognized') return unrecognized(describeProblems(state));

  const machines = uncreated(ctx);
  const tools = resolveAll(ctx, machines, SEED_TOOLS);
  const original = fs.readFileSync(rig.cImg);
  const sourceSha = sha256Buffer(original);
  const prepared = prepareImage(ctx, original, tools.jemm.dir);
  if (prepared.problem) return unrecognized([prepared.problem]);
  const replacesSeed = fs.existsSync(seed.dir) && fs.readdirSync(seed.dir).length > 0;
  return {
    mode: force ? 'redo' : 'adopt',
    machines,
    replaces: [rig.cImg, ...(replacesSeed ? [seed.dir] : [])],
    tools,
    image: prepared.image,
    sourceSha,
  };
}

/** Builds the new master disk folder in `staging` and returns its metadata. Does not touch `seed/` or the rig copy. */
function stageMaster(ctx, plan, staging) {
  const { seed } = ctx.paths;
  const rig = ctx.paths.vm(INSTALL_VM);
  const nvrRoot = path.join(staging, 'nvr');
  fs.mkdirSync(nvrRoot, { recursive: true });
  writeAtomic(path.join(staging, 'c.img'), (tmp) => fs.writeFileSync(tmp, plan.image));
  const saved = path.join(seed.dir, 'nvr');
  if (fs.existsSync(saved)) fs.cpSync(saved, nvrRoot, { recursive: true });
  if (holdsFile(rig.nvr)) replaceDir(rig.nvr, path.join(nvrRoot, loadProfile(ctx.repo, INSTALL_VM).nvrFrom));
  const meta = {
    createdAt: new Date().toISOString(),
    source: { sha256: plan.sourceSha },
    sha256: sha256Buffer(plan.image),
    geometry: GEOMETRY,
    nvr: fs.readdirSync(nvrRoot, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(),
    tools: Object.fromEntries(SEED_TOOLS.map((name) => [name, plan.tools[name].version])),
  };
  jsonFile(path.join(staging, 'meta.json'), meta);
  return meta;
}

/**
 * Writes the master disk. Stages `seed.new/` completely, checks the rig copy is still stopped, writes
 * the prepared image over the rig copy's C:, then swaps `seed.new` into `seed/`, keeping the old folder
 * as `seed.old` until the rename works. A failure before the rig write changes nothing; one after it
 * leaves the rig copy prepared and `seed/` as it was, and running the same command again finishes the job.
 */
function writeMaster(ctx, plan) {
  const { seed } = ctx.paths;
  const rig = ctx.paths.vm(INSTALL_VM);
  const staging = `${seed.dir}.new`;
  const old = `${seed.dir}.old`;
  fs.rmSync(staging, { recursive: true, force: true });
  try {
    const meta = stageMaster(ctx, plan, staging);
    assertNotRunning(rig, INSTALL_VM);
    writeAtomic(rig.cImg, (tmp) => fs.writeFileSync(tmp, plan.image));

    fs.rmSync(old, { recursive: true, force: true });
    const hadOld = fs.existsSync(seed.dir);
    try {
      if (hadOld) fs.renameSync(seed.dir, old);
      try {
        fs.renameSync(staging, seed.dir);
      } catch (err) {
        if (hadOld) fs.renameSync(old, seed.dir);
        throw err;
      }
    } catch (err) {
      const again = plan.mode === 'redo' ? 'synblast env setup --force' : 'synblast env setup';
      throw new CliError(
        `the rig copy's C: is prepared, but the master disk was not saved: ${err.message}. Run \`${again}\` again to finish.`,
      );
    }
    fs.rmSync(old, { recursive: true, force: true });
    return meta;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * Carries out a plan from `planSetup`: in `adopt` and `redo` turns the rig copy's prepared C: into the
 * master disk and saves its BIOS settings, then creates the machines the plan lists (and deploys the
 * rig copy's D: when it has none). An existing machine other than the rig copy's C: is never rewritten.
 * The caller has already confirmed. Returns `{ seed, created, changed }` where `seed` is the master
 * disk's metadata (`null` when there is none).
 *
 * @param {object} ctx The command context.
 * @param {{plan: object}} options `plan` is a result of `planSetup`.
 * @returns {Promise<{seed: object|null, created: string[], changed: boolean}>}
 */
export async function setupSeed(ctx, { plan }) {
  let seed;
  if (plan.image) {
    ctx.log.step(`preparing ${INSTALL_VM}'s C: and writing the master disk`);
    seed = writeMaster(ctx, plan);
    ctx.log.ok(`master disk written to ${ctx.paths.seed.dir}`);
  } else {
    seed = readSeedMeta(ctx);
  }
  const created = [];
  for (const name of plan.machines) {
    await createVm(ctx, name);
    created.push(name);
  }
  if (plan.image && !fs.existsSync(ctx.paths.vm(INSTALL_VM).dImg)) {
    const deploy = deployDisk(ctx, INSTALL_VM);
    for (const warning of deploy.warnings) ctx.log.warn(warning);
    ctx.log.ok(`deployed D: for ${INSTALL_VM} (${deploy.files} files)`);
  }
  return { seed, created, changed: Boolean(plan.image) || created.length > 0 };
}
