import fs from 'node:fs';
import path from 'node:path';
import { CliError } from './cli.mjs';
import { readImage } from './fat.mjs';
import { importedFloppies, INSTALL_VM } from './media.mjs';
import { listProfiles, loadProfile } from './profiles.mjs';

/** Read-only questions about the lab. Nothing here writes, so `vmcreate` and `seed` can both use it. */

/** Where the operator is told how to give a machine its BIOS settings by hand. */
export const FIRST_BOOT_DOC = 'docs/lab/86box-setup.md';

const SECTOR = 512;

/**
 * What a finished MS-DOS 6.22 Setup leaves on C:. `DOS/COMMAND.COM` is the proof Setup finished: it is
 * the last entry written to `DOS\`, after everything from the third floppy, so an interrupted Setup lacks it.
 */
const REQUIRED = ['IO.SYS', 'MSDOS.SYS', 'COMMAND.COM', 'WINA20.386', 'DOS', 'DOS/HIMEM.SYS', 'DOS/EMM386.EXE', 'DOS/COMMAND.COM'];
/** Allowed in the root besides `REQUIRED`: the lab's own files and the one MS-DOS may or may not leave. */
const ALLOWED_ROOT = ['CONFIG.SYS', 'AUTOEXEC.BAT', 'JEMM', 'DRVSPACE.BIN'];

/** The master disk's `meta.json`, or `null` when there is none. Throws when it is unreadable. */
export function readSeedMeta(ctx) {
  try {
    return JSON.parse(fs.readFileSync(ctx.paths.seed.meta, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw new CliError(`cannot read ${ctx.paths.seed.meta}: ${err.message}`, { hint: 'Run `synblast env setup --force` to redo the master disk.' });
  }
}

/** Whether the lab has a master disk (`seed/c.img`). */
export const hasMasterDisk = (ctx) => fs.existsSync(ctx.paths.seed.cImg);

/** Whether `dir` holds a file, at any depth. A missing folder holds none. */
export function holdsFile(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return false;
    throw err;
  }
  return entries.some((e) => e.isFile() || (e.isDirectory() && holdsFile(path.join(dir, e.name))));
}

/**
 * Reads a C: image and says whether MS-DOS 6.22 is installed on it. Returns
 * `{ state, missing, unexpected, problem }`: `blank` (first sector all zero), `unrecognized` (no
 * readable FAT16 file system, in which case `problem` says why; or something required is `missing` or
 * the root holds something `unexpected`), or `installed`. Names compare upper-case.
 */
export function inspectInstall(image) {
  const result = (state, extra = {}) => ({ state, missing: [], unexpected: [], problem: null, ...extra });
  if (image.subarray(0, SECTOR).every((byte) => byte === 0)) return result('blank');
  let listing;
  try {
    listing = readImage(image).list();
  } catch (err) {
    return result('unrecognized', { problem: err.message });
  }
  const upper = new Set(listing.map((e) => e.path.toUpperCase()));
  const missing = REQUIRED.filter((name) => !upper.has(name));
  const known = new Set([...REQUIRED, ...ALLOWED_ROOT].filter((name) => !name.includes('/')));
  const unexpected = listing.filter((e) => !e.path.includes('/') && !known.has(e.path.toUpperCase())).map((e) => e.path);
  return result(missing.length || unexpected.length ? 'unrecognized' : 'installed', { missing, unexpected });
}

/** Sentences for what `inspectInstall` found wrong, empty when nothing is. */
export function describeProblems({ missing = [], unexpected = [], problem = null }) {
  return [
    ...(problem ? [problem] : []),
    ...(missing.length ? [`missing from C: ${missing.join(', ')}`] : []),
    ...(unexpected.length ? [`not MS-DOS's own files, in the root of C: ${unexpected.join(', ')}`] : []),
  ];
}

/** The rig copy's C: as `inspectInstall` sees it, or `{ state: 'absent' }` when it is not created. Never throws. */
export function rigState(ctx) {
  const file = ctx.paths.vm(INSTALL_VM).cImg;
  if (!fs.existsSync(file)) return { state: 'absent' };
  try {
    return inspectInstall(fs.readFileSync(file));
  } catch (err) {
    return { state: 'unrecognized', missing: [], unexpected: [], problem: `cannot read ${file}: ${err.message}` };
  }
}

/** Whether a machine is created but still has no BIOS settings saved, and a first boot by hand would give it some. */
export function needsFirstBoot(ctx, name) {
  const vm = ctx.paths.vm(name);
  if (!fs.existsSync(vm.cImg) || holdsFile(vm.nvr)) return false;
  return loadProfile(ctx.repo, name).c.route === 'build' || hasMasterDisk(ctx);
}

/** The profiles' machines for which `needsFirstBoot` is true. */
export const firstBootList = (ctx) => listProfiles(ctx.repo).filter((name) => needsFirstBoot(ctx, name));

/** The sentence that names machines needing a first boot and where the steps are. */
export const firstBootNote = (names) =>
  `${names.join(', ')} still need a first boot by hand to save their BIOS settings: see ${FIRST_BOOT_DOC}`;

/** The command that gets MS-DOS installed on the rig copy: import the floppies, then boot the installer. */
export const installStep = (ctx) =>
  importedFloppies(ctx.paths) ? `synblast vm run ${INSTALL_VM} --install` : 'synblast media add msdos622 <folder>';

/**
 * What the operator does next (a command or a sentence), or `null` when the lab is done. A caller that
 * already holds `rigState`'s result passes it as `rig`, so the rig image is not read again.
 */
export function nextStep(ctx, rig) {
  if (!hasMasterDisk(ctx)) return (rig ?? rigState(ctx)).state === 'installed' ? 'synblast env setup' : installStep(ctx);
  if (listProfiles(ctx.repo).some((name) => !fs.existsSync(ctx.paths.vm(name).cImg))) return 'synblast env setup';
  const waiting = firstBootList(ctx);
  return waiting.length ? firstBootNote(waiting) : null;
}
