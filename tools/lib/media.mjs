import fs from 'node:fs';
import path from 'node:path';
import { CliError } from './cli.mjs';
import { replaceDir } from './fsx.mjs';

/** The rig copy: the only machine MS-DOS is installed on. */
export const INSTALL_VM = 'mirror-msdos';
/** A 1.44 MB floppy image. */
export const FLOPPY_BYTES = 1474560;
/** The names the three MS-DOS 6.22 disks are kept under, in disk order. */
export const DISK_NAMES = ['DISK1.IMA', 'DISK2.IMA', 'DISK3.IMA'];

const IMAGE_EXTENSION = /\.(ima|img)$/i;
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const sizeOrNull = (file) => {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() ? stat.size : null;
  } catch {
    return null;
  }
};

/** The imported floppies' absolute paths in disk order when all three exist at `FLOPPY_BYTES`, else `null`. */
export function importedFloppies(paths) {
  const files = DISK_NAMES.map((name) => path.join(paths.media.msdos622, name));
  return files.every((file) => sizeOrNull(file) === FLOPPY_BYTES) ? files : null;
}

/**
 * Checks `folder` for exactly three floppy images (regular files or links to them, ending `.ima`
 * or `.img` in any case) of `FLOPPY_BYTES`, ordered by lower-cased name, and says how they would be
 * kept. Reads only. Returns `{ files: [{ source, name, bytes }], replaces }`; throws a `CliError`.
 */
export function planImport(paths, folder) {
  let entries;
  try {
    entries = fs.readdirSync(folder);
  } catch (err) {
    throw new CliError(`cannot read ${folder}: ${err.message}`);
  }
  const found = entries
    .filter((name) => IMAGE_EXTENSION.test(name))
    .map((name) => ({ name, source: path.join(folder, name), bytes: sizeOrNull(path.join(folder, name)) }))
    .filter((file) => file.bytes !== null)
    .sort((a, b) => byName(a.name.toLowerCase(), b.name.toLowerCase()) || byName(a.name, b.name));
  if (found.length !== DISK_NAMES.length) {
    const which = found.length ? `: ${found.map((f) => f.name).join(', ')}` : '';
    throw new CliError(`expected exactly ${DISK_NAMES.length} floppy images (.ima or .img) in ${folder}, found ${found.length}${which}`);
  }
  for (const file of found) {
    if (file.bytes !== FLOPPY_BYTES) {
      throw new CliError(`${file.name} is ${file.bytes} bytes, but a floppy image is ${FLOPPY_BYTES} bytes`);
    }
  }
  return {
    files: found.map((file, i) => ({ source: file.source, name: DISK_NAMES[i], bytes: file.bytes })),
    replaces: fs.existsSync(paths.media.msdos622),
  };
}

/**
 * Copies a plan's images into a staging folder beside `media/msdos622`, then swaps it in, so a
 * failure leaves the old set. The sources are only read, and may be the old set itself.
 */
export function importFloppies(paths, plan) {
  const target = paths.media.msdos622;
  const staging = `${target}.staging-${process.pid}`;
  const remove = () => fs.rmSync(staging, { recursive: true, force: true });
  try {
    remove();
    fs.mkdirSync(staging, { recursive: true });
    for (const file of plan.files) {
      const copy = path.join(staging, file.name);
      fs.copyFileSync(file.source, copy);
      if (fs.statSync(copy).size !== file.bytes) throw new CliError(`${file.source} changed while it was being copied`);
    }
    replaceDir(staging, target);
  } finally {
    remove();
  }
}
