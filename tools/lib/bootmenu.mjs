import { editImage } from './fat.mjs';

/** Each DOS kind's boot menu file, and the value its `MENUDEFAULT=` line takes for each boot choice. */
const MENUS = {
  msdos622: { file: 'CONFIG.SYS', values: { none: 'NONE', emm386: 'EMM386', jemm: 'JEMM' } },
  freedos: { file: 'FDCONFIG.SYS', values: { none: '1', jemm: '2' } },
};

const MENUDEFAULT = /^[ \t]*MENUDEFAULT[ \t]*=[^\r\n]*/gim;

/**
 * Makes the machine boot `boot` without asking: rewrites the single `MENUDEFAULT=` line of the
 * boot menu file in `buf`, a FAT16 C: image, to that choice with a 0-second timeout. The file is
 * `CONFIG.SYS` on MS-DOS (`NONE`, `EMM386`, `JEMM`) and `FDCONFIG.SYS` on FreeDOS (`1` for none,
 * `2` for Jemm). Edits `buf` in place and returns `{ file, line }`.
 * @throws {Error} for a boot the DOS has no menu entry for, a missing menu file, or anything but
 *   exactly one `MENUDEFAULT=` line (the image is then untouched)
 */
export function setBootDefault(buf, dos, boot) {
  const menu = MENUS[dos];
  if (!menu) throw new Error(`no boot menu is known for DOS '${dos}'`);
  const value = menu.values[boot];
  if (value === undefined) throw new Error(`${dos} has no '${boot}' boot (choices: ${Object.keys(menu.values).join(', ')})`);

  const image = editImage(buf);
  if (!image.exists(menu.file)) throw new Error(`${menu.file} is not on the disk`);
  const text = image.readFile(menu.file).toString('latin1');
  const found = text.match(MENUDEFAULT)?.length ?? 0;
  if (found !== 1) throw new Error(`${menu.file} must have exactly one MENUDEFAULT= line (found ${found})`);

  const line = `MENUDEFAULT=${value},0`;
  image.writeFile(menu.file, Buffer.from(text.replace(MENUDEFAULT, line), 'latin1'));
  return { file: menu.file, line };
}
