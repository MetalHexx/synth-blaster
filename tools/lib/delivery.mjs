import fs from 'node:fs';
import path from 'node:path';
import { CliError } from './cli.mjs';
import { buildImage, checkImage, to83, toCrlf } from './fat.mjs';
import { readMouseDriver } from './freedos.mjs';
import { writeAtomic } from './fsx.mjs';
import { loadProfile } from './profiles.mjs';
import { assertNotRunning } from './proc.mjs';
import { renderTemplate } from './vmcfg.mjs';

const DIRS = ['ENV', 'SYNBLAST', 'LAB'];
const MAIN_TARGET = 'SYNBLAST.EXE';
/** Where the mouse driver lands; `BOOT.BAT` loads it from there. */
const MOUSE_FILE = 'ENV/CTMOUSE.EXE';

/** The first segment of `relPath` that is not a valid 8.3 name, as a message; `null` when the path is fine. */
function nameProblem(relPath) {
  for (const segment of relPath.split('/')) {
    try {
      to83(segment);
    } catch (err) {
      return err.message;
    }
  }
  return null;
}

function crlfFile(target, text) {
  const bytes = toCrlf(Buffer.from(text, 'latin1'));
  return { path: target, bytes, size: bytes.length };
}

/** The mouse driver, or nothing and a warning that says why: a deploy still works without it. */
function mouseFiles(ctx, warnings) {
  try {
    const bytes = readMouseDriver(ctx);
    return [{ path: MOUSE_FILE, bytes, size: bytes.length }];
  } catch (err) {
    if (!(err instanceof CliError)) throw err;
    warnings.push(`the mouse driver is left out: ${err.message}${err.hint ? ` (${err.hint})` : ''}`);
    return [];
  }
}

/** Everything `build/build.json` lists, from `build/`: the main program under `SYNBLAST/`, any other target under `LAB/`. */
function buildFiles(ctx, warnings, skipped) {
  const manifestFile = path.join(ctx.repo.build, 'build.json');
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  } catch (err) {
    warnings.push(
      err.code === 'ENOENT'
        ? 'nothing built yet, so SYNBLAST\\ and LAB\\ are empty: run synblast build run'
        : `build/build.json is unreadable (${err.message}), so SYNBLAST\\ and LAB\\ are empty: run synblast build run`,
    );
    return [];
  }
  const files = [];
  for (const target of Array.isArray(manifest.targets) ? manifest.targets : []) {
    const name = String(target.name);
    const where = `${name.toUpperCase() === MAIN_TARGET ? 'SYNBLAST' : 'LAB'}/${name}`;
    const source = path.join(ctx.repo.build, name);
    if (/[\\/]/.test(name) || nameProblem(where)) {
      skipped.push(where);
      warnings.push(`build target ${name} skipped: ${where} is not a valid 8.3 path`);
    } else if (!fs.existsSync(source)) {
      warnings.push(`build target ${name} is listed in build.json but missing from build/: run synblast build run`);
    } else {
      files.push({ path: where, read: () => fs.readFileSync(source), size: fs.statSync(source).size });
    }
  }
  return files;
}

/**
 * Composes one machine's D: delivery: `README.TXT`, `ENV/BOOT.BAT` rendered with this profile's
 * `BLASTER` (CRLF), the mouse driver read from the fetched FreeDOS image, and the latest build. D: is
 * composed per machine because `BOOT.BAT` differs.
 * Returns `{ files, dirs, skipped, warnings }`; `files` and `dirs` go straight to `buildImage`.
 * With no build it warns, and the composition is still valid.
 */
export function composeDelivery(ctx, profile) {
  const warnings = [];
  const skipped = [];
  const common = path.join(ctx.repo.dos, 'common');
  const readme = crlfFile('README.TXT', fs.readFileSync(path.join(common, 'README.TXT'), 'latin1'));
  const boot = crlfFile(
    'ENV/BOOT.BAT',
    renderTemplate(fs.readFileSync(path.join(common, 'BOOT.BAT'), 'latin1'), { BLASTER: profile.card.blaster }),
  );
  return { files: [readme, boot, ...mouseFiles(ctx, warnings), ...buildFiles(ctx, warnings, skipped)], dirs: [...DIRS], skipped, warnings };
}

function build(profile, composition) {
  let built;
  try {
    built = buildImage({
      geometry: profile.d.geometry,
      clusterSize: profile.d.clusterSize,
      label: profile.d.label,
      files: composition.files,
      dirs: composition.dirs,
      onInvalid: 'skip',
    });
  } catch (err) {
    throw new CliError(`cannot build D: for ${profile.name}: ${err.message}`);
  }
  const check = checkImage(built.image);
  if (!check.ok) throw new Error(`internal error: the D: image for ${profile.name} failed its check:\n${check.errors.join('\n')}`);
  return built;
}

/** Builds the D: disk image of `profile` from `composition`. Throws when the files do not fit or the image fails its check. */
export function buildDeliveryImage(profile, composition) {
  return build(profile, composition).image;
}

/**
 * Builds a machine's D: and swaps it in as its `d.img`. Refuses while the machine runs. Returns
 * `{ vm, path, files, bytesUsed, warnings }`.
 */
export function deployDisk(ctx, name) {
  const profile = loadProfile(ctx.repo, name);
  const vm = ctx.paths.vm(name);
  assertNotRunning(vm, name);
  const composition = composeDelivery(ctx, profile);
  const built = build(profile, composition);
  fs.mkdirSync(vm.dir, { recursive: true });
  writeAtomic(vm.dImg, (tmp) => fs.writeFileSync(tmp, built.image));
  return {
    vm: name,
    path: vm.dImg,
    files: composition.files.length - built.skipped.length,
    bytesUsed: built.stats.usedClusters * profile.d.clusterSize,
    warnings: [...composition.warnings, ...built.skipped.map((p) => `${p} skipped: not a valid 8.3 name`)],
  };
}
