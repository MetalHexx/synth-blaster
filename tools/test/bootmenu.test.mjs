import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { setBootDefault } from '../lib/bootmenu.mjs';
import { buildImage, readImage, toCrlf } from '../lib/fat.mjs';
import { repoLayout } from '../lib/paths.mjs';

const GEOMETRY = { cylinders: 30, heads: 16, sectorsPerTrack: 63 };

const diskWith = (name, text) =>
  buildImage({ geometry: GEOMETRY, clusterSize: 2048, label: 'TEST', files: [{ path: name, bytes: toCrlf(Buffer.from(text, 'latin1')) }] }).image;
const textOf = (disk, name) => readImage(disk).readFile(name).toString('latin1');

const MSDOS = fs.readFileSync(path.join(repoLayout().dos, 'msdos622', 'CONFIG.SYS'), 'latin1');
const FREEDOS = ['MENU 1 - none', 'MENU 2 - Jemm', 'MENUDEFAULT=1,3', '', '1?DEVICE=C:\FDOS\HIMEM.EXE', ''].join('\n');

describe('setBootDefault', () => {
  test('MS-DOS: each boot rewrites only the MENUDEFAULT line, with no wait, keeping CRLF', () => {
    for (const boot of ['none', 'emm386', 'jemm']) {
      const disk = diskWith('CONFIG.SYS', MSDOS);
      const before = textOf(disk, 'CONFIG.SYS');
      const result = setBootDefault(disk, 'msdos622', boot);
      assert.deepEqual(result, { file: 'CONFIG.SYS', line: `MENUDEFAULT=${boot.toUpperCase()},0` });
      assert.equal(textOf(disk, 'CONFIG.SYS'), before.replace(/^MENUDEFAULT=.*$/m, result.line));
    }
  });

  test('FreeDOS: FDCONFIG.SYS takes 1 for none and 2 for Jemm', () => {
    const disk = diskWith('FDCONFIG.SYS', FREEDOS);
    assert.equal(setBootDefault(disk, 'freedos', 'jemm').line, 'MENUDEFAULT=2,0');
    assert.match(textOf(disk, 'FDCONFIG.SYS'), /^MENUDEFAULT=2,0\r$/m);
    assert.equal(setBootDefault(disk, 'freedos', 'none').line, 'MENUDEFAULT=1,0');
  });

  test('FreeDOS has no EMM386 boot', () => {
    assert.throws(() => setBootDefault(diskWith('FDCONFIG.SYS', FREEDOS), 'freedos', 'emm386'), /no 'emm386' boot/);
  });

  test('a missing or a duplicate MENUDEFAULT line throws and leaves the image alone', () => {
    const none = diskWith('CONFIG.SYS', 'FILES=40\n');
    const twice = diskWith('CONFIG.SYS', 'MENUDEFAULT=NONE,5\nMENUDEFAULT=JEMM,5\n');
    for (const disk of [none, twice]) {
      const copy = Buffer.from(disk);
      assert.throws(() => setBootDefault(disk, 'msdos622', 'jemm'), /exactly one MENUDEFAULT= line/);
      assert.ok(disk.equals(copy));
    }
  });

  test('a disk without the menu file throws', () => {
    assert.throws(() => setBootDefault(diskWith('CONFIG.SYS', MSDOS), 'freedos', 'none'), /FDCONFIG\.SYS is not on the disk/);
  });
});
