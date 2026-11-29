import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CliError } from './cli.mjs';
import { deployDisk } from './delivery.mjs';
import { buildFreedosC } from './freedos.mjs';
import { copyAtomic, formatBytes, replaceDir, writeAtomic } from './fsx.mjs';
import { requireRoms } from './launch.mjs';
import { resolveTool } from './manifest.mjs';
import { loadProfile } from './profiles.mjs';
import { assertNotRunning } from './proc.mjs';

const SETUP_HINT = 'synblast env setup';

/**
 * `buildFreedosC`, or the one exported by the module `SYNBLAST_FREEDOS_BUILDER` names (so tests
 * need no fetched FreeDOS). A module that cannot be loaded is a fault and is reported as it is.
 */
async function loadFreedosBuilder(ctx) {
  const override = ctx.env?.SYNBLAST_FREEDOS_BUILDER;
  if (!override) return buildFreedosC;
  const mod = await import(pathToFileURL(path.resolve(override)).href);
  if (typeof mod.buildFreedosC !== 'function') throw new CliError(`${override} does not export buildFreedosC`);
  return mod.buildFreedosC;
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
