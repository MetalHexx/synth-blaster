import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildFloppy, checkImage, readImage, to83, toCrlf } from '../lib/fat.mjs';

const SECTOR = 512;
const CLUSTERS = 2847;
const FAT_START = SECTOR;
const FAT_SECTORS = 9;
const ROOT_START = FAT_START + 2 * FAT_SECTORS * SECTOR;
const DATA_START = ROOT_START + 224 * 32;

const build = (extra = {}) => buildFloppy(extra);

function pattern(length, seed) {
  const out = Buffer.alloc(length);
  for (let i = 0; i < length; i++) out[i] = (i * 31 + seed * 7 + (i >> 8)) & 0xff;
  return out;
}

/** The tree every round-trip test uses, with the expected result worked out by hand. */
function fixture() {
  const files = [
    { path: 'AUTOEXEC.BAT', bytes: toCrlf(Buffer.from('@echo off\nPATH C:\\DOS\nsynblast\n')) },
    { path: 'GAMES/ONE/TWO/DEEP.DAT', bytes: pattern(5000, 1) },
    { path: 'DATA/MULTI.BIN', bytes: pattern(SECTOR * 3 + 100, 2) },
    { path: 'DATA/ONE.BIN', bytes: pattern(SECTOR, 3) },
    { path: 'DATA/TWO.BIN', bytes: pattern(SECTOR * 2, 4) },
    { path: 'EMPTY.TXT', bytes: Buffer.alloc(0) },
    { path: 'lower\\case.txt', read: () => pattern(10, 5) },
  ];
  const expectedFiles = new Map([
    ['AUTOEXEC.BAT', files[0].bytes],
    ['GAMES/ONE/TWO/DEEP.DAT', files[1].bytes],
    ['DATA/MULTI.BIN', files[2].bytes],
    ['DATA/ONE.BIN', files[3].bytes],
    ['DATA/TWO.BIN', files[4].bytes],
    ['EMPTY.TXT', files[5].bytes],
    ['LOWER/CASE.TXT', pattern(10, 5)],
  ]);
  for (let i = 0; i < 70; i++) {
    const bytes = Buffer.from(`file ${i}`);
    files.push({ path: `BIG/F${String(i).padStart(3, '0')}.TXT`, bytes });
    expectedFiles.set(`BIG/F${String(i).padStart(3, '0')}.TXT`, bytes);
  }
  const dirs = ['EMPTYDIR', 'games/zed'];
  const expectedDirs = new Set([
    'GAMES', 'GAMES/ONE', 'GAMES/ONE/TWO', 'GAMES/ZED', 'DATA', 'BIG', 'LOWER', 'EMPTYDIR',
  ]);
  return { files, dirs, expectedFiles, expectedDirs };
}

function assertClean(image) {
  assert.deepEqual(checkImage(image).errors, []);
}

/** FAT12 entry `n` (copy 0), unpacked the long way: three bytes hold two entries. */
function fat(image, n) {
  const at = FAT_START + Math.floor((n * 3) / 2);
  const pair = image[at] | (image[at + 1] << 8);
  return n % 2 === 0 ? pair & 0xfff : pair >> 4;
}

const clusterAt = (cluster) => DATA_START + (cluster - 2) * SECTOR;

function rootEntries(image) {
  const out = [];
  for (let at = ROOT_START; image[at] !== 0; at += 32) {
    out.push({
      at,
      name: image.toString('latin1', at, at + 11),
      attr: image[at + 11],
      cluster: image.readUInt16LE(at + 26),
      size: image.readUInt32LE(at + 28),
    });
  }
  return out;
}

function setFat(image, cluster, value, copies = [0, 1]) {
  for (const copy of copies) {
    const at = FAT_START + copy * FAT_SECTORS * SECTOR + ((cluster * 3) >> 1);
    const word = image.readUInt16LE(at);
    image.writeUInt16LE(cluster & 1 ? (word & 0x000f) | (value << 4) : (word & 0xf000) | value, at);
  }
}

describe('round trip', () => {
  const { files, dirs, expectedFiles, expectedDirs } = fixture();
  const { image } = build({ files, dirs, label: 'synblast d' });

  it('lists exactly the tree and every file reads back byte for byte', () => {
    const disk = readImage(image);
    const listing = disk.list();
    assert.deepEqual(
      listing.filter((e) => e.isDir).map((e) => e.path).sort(),
      [...expectedDirs].sort(),
    );
    assert.deepEqual(
      listing.filter((e) => !e.isDir).map((e) => e.path).sort(),
      [...expectedFiles.keys()].sort(),
    );
    for (const [path, bytes] of expectedFiles) {
      const entry = listing.find((e) => e.path === path);
      assert.equal(entry.size, bytes.length, path);
      assert.equal(entry.attr, 0x20, path);
      assert.ok(disk.readFile(path).equals(bytes), path);
    }
    for (const dir of expectedDirs) assert.equal(listing.find((e) => e.path === dir).attr, 0x10, dir);
  });

  it('is clean, including a directory that spans several clusters', () => {
    assertClean(image);
    const big = rootEntries(image).find((e) => e.name.startsWith('BIG'));
    assert.deepEqual([0, 1, 2, 3, 4].map((i) => fat(image, big.cluster + i)),
      [big.cluster + 1, big.cluster + 2, big.cluster + 3, big.cluster + 4, 0xfff]);
  });

  it('keeps empty files at cluster 0 and exact multiples of the cluster size at exact lengths', () => {
    const empty = rootEntries(image).find((e) => e.name.startsWith('EMPTY'));
    assert.equal(empty.cluster, 0);
    assert.equal(empty.size, 0);
    const disk = readImage(image);
    assert.equal(disk.readFile('DATA/ONE.BIN').length, SECTOR);
    assert.equal(disk.readFile('DATA/TWO.BIN').length, SECTOR * 2);
  });

  it('lists depth first in input order', () => {
    const { image: small } = build({
      files: [
        { path: 'B/X.TXT', bytes: Buffer.from('x') },
        { path: 'A.TXT', bytes: Buffer.from('a') },
        { path: 'B/Y/Z.TXT', bytes: Buffer.from('z') },
        { path: 'C.TXT', bytes: Buffer.from('c') },
      ],
      dirs: ['E'],
    });
    assert.deepEqual(readImage(small).list().map((e) => e.path), [
      'B', 'B/X.TXT', 'B/Y', 'B/Y/Z.TXT', 'A.TXT', 'C.TXT', 'E',
    ]);
  });

  it('looks files up without regard to case or separator style', () => {
    const disk = readImage(image);
    assert.ok(disk.readFile('games\\one/two\\deep.dat').equals(expectedFiles.get('GAMES/ONE/TWO/DEEP.DAT')));
    assert.equal(disk.exists('data'), true);
    assert.equal(disk.exists('Data/One.Bin'), true);
    assert.equal(disk.exists('DATA/NOPE.BIN'), false);
    assert.equal(disk.exists('AUTOEXEC.BAT/X'), false);
    assert.throws(() => disk.readFile('NOPE.TXT'), /not found/);
    assert.throws(() => disk.readFile('DATA'), /directory/);
  });

  it('reports sensible stats', () => {
    const { stats, image: img } = build({ files: [
      { path: 'TWO.BIN', bytes: pattern(3000, 1) },
      { path: 'SUB/ONE.BIN', bytes: pattern(1, 2) },
    ] });
    assert.equal(stats.usedClusters, 8);
    assert.equal(stats.freeClusters, stats.clusterCount - 8);
    let allocated = 0;
    for (let c = 2; c < stats.clusterCount + 2; c++) if (fat(img, c) !== 0) allocated++;
    assert.equal(allocated, stats.usedClusters);
    assert.equal(stats.sectorsPerCluster, 1);
    assert.equal(stats.totalSectors, 2880);
  });
});

describe('checkImage', () => {
  const { image: baseline } = build({
    files: [
      { path: 'A.BIN', bytes: pattern(SECTOR * 2 + 5, 1) },
      { path: 'B.BIN', bytes: pattern(SECTOR + 5, 2) },
      { path: 'SUB/C.BIN', bytes: pattern(100, 3) },
    ],
  });
  const find = (image, prefix) => rootEntries(image).find((e) => e.name.startsWith(prefix));
  const corrupt = (mutate) => {
    const image = Buffer.from(baseline);
    mutate(image);
    return checkImage(image);
  };

  it('accepts the untouched baseline', () => assertClean(baseline));

  it('catches a cross-link', () => {
    const result = corrupt((img) => setFat(img, find(img, 'B').cluster + 1, find(img, 'A').cluster + 1));
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /cross-linked/);
  });

  it('catches a chain that loops', () => {
    const result = corrupt((img) => setFat(img, find(img, 'A').cluster + 2, find(img, 'A').cluster));
    assert.match(result.errors.join('\n'), /loops/);
  });

  it('catches FATs that differ', () => {
    const result = corrupt((img) => setFat(img, 3000, 0xfff, [1]));
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /FAT 2 differs/);
  });

  it('catches a truncated chain and the clusters it orphans', () => {
    const result = corrupt((img) => setFat(img, find(img, 'A').cluster + 1, 0xfff));
    const text = result.errors.join('\n');
    assert.match(text, /A\.BIN: size \d+ needs 3 cluster\(s\) but the chain has 2/);
    assert.match(text, /1 lost cluster/);
  });

  it('catches a chain that runs into a free cluster or out of range', () => {
    assert.match(corrupt((img) => setFat(img, find(img, 'A').cluster, 0)).errors.join('\n'), /free cluster/);
    assert.match(corrupt((img) => setFat(img, find(img, 'A').cluster, 0xff0)).errors.join('\n'), /outside the data area/);
  });

  it('catches a size that disagrees with the chain', () => {
    const result = corrupt((img) => img.writeUInt32LE(SECTOR * 10, find(img, 'B').at + 28));
    assert.match(result.errors.join('\n'), /B\.BIN: size 5120 needs 10 cluster/);
  });

  it('catches a bad "." or ".." entry', () => {
    const sub = find(baseline, 'SUB').cluster;
    const dotdot = corrupt((img) => img.writeUInt16LE(sub + 40, clusterAt(sub) + 32 + 26));
    assert.match(dotdot.errors.join('\n'), /"\.\." entry/);
    const dot = corrupt((img) => img.writeUInt16LE(sub + 40, clusterAt(sub) + 26));
    assert.match(dot.errors.join('\n'), /"\." entry/);
  });

  it('catches a directory entry with a non-zero size', () => {
    const result = corrupt((img) => img.writeUInt32LE(4096, find(img, 'SUB').at + 28));
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /SUB: directory entry has non-zero size 4096/);
  });

  it('catches duplicate names in a directory, ignoring case', () => {
    const result = corrupt((img) => img.write('a       bin', find(img, 'B').at, 11, 'latin1'));
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /\/: duplicate name a\.bin/);
  });

  describe('timestamps', () => {
    const word = (year, month, day) => ((year - 1980) << 9) | (month << 5) | day;
    const CREATE = 16;
    const ACCESS = 18;
    const WRITE = 24;
    const check = (offset, value) => corrupt((img) => img.writeUInt16LE(value, find(img, 'A').at + offset));

    it('catches an invalid month or day in any date field', () => {
      assert.match(check(WRITE, word(2001, 13, 1)).errors.join('\n'), /A\.BIN: invalid write date \(month 13, day 1\)/);
      assert.match(check(CREATE, word(2001, 5, 0)).errors.join('\n'), /A\.BIN: invalid create date \(month 5, day 0\)/);
      assert.match(check(ACCESS, word(2001, 2, 30)).errors.join('\n'), /A\.BIN: invalid access date/);
      assert.match(check(ACCESS, word(2001, 2, 29)).errors.join('\n'), /A\.BIN: invalid access date/);
      assert.match(check(ACCESS, word(2001, 0, 1)).errors.join('\n'), /A\.BIN: invalid access date/);
      assert.match(check(ACCESS, word(2001, 4, 31)).errors.join('\n'), /A\.BIN: invalid access date/);
    });

    it('also checks the "." and ".." entries of a subdirectory', () => {
      const sub = find(baseline, 'SUB').cluster;
      const result = corrupt((img) => img.writeUInt16LE(word(2001, 14, 1), clusterAt(sub) + 24));
      assert.match(result.errors.join('\n'), /SUB\/\.: invalid write date/);
    });

    it('accepts unset dates and real days such as 29 February in a leap year', () => {
      for (const offset of [CREATE, ACCESS, WRITE]) {
        assert.deepEqual(check(offset, 0).errors, []);
        assert.deepEqual(check(offset, word(2000, 2, 29)).errors, []);
        assert.deepEqual(check(offset, word(2001, 12, 31)).errors, []);
      }
    });
  });

  it('catches a damaged FAT[0], signature and BPB', () => {
    assert.match(corrupt((img) => setFat(img, 0, 0xfe0)).errors.join('\n'), /FAT\[0\]/);
    assert.match(corrupt((img) => { img[510] = 0; }).errors.join('\n'), /oot sector signature/);
    assert.match(corrupt((img) => img.writeUInt32LE(1, 0x1c)).errors.join('\n'), /hidden sectors/);
    assert.match(corrupt((img) => img.writeUInt16LE(1, 0x16)).errors.join('\n'), /cannot cover/);
  });

  it('reports an image that is too short instead of throwing', () => {
    assert.equal(checkImage(baseline.subarray(0, baseline.length - 4096)).ok, false);
    assert.equal(checkImage(Buffer.alloc(100)).ok, false);
  });
});

describe('labels', () => {
  it('defaults the label to NO NAME and derives a stable volume ID from the label', () => {
    const plain = build().image;
    assert.equal(plain.toString('latin1', 0x2b, 0x36), 'NO NAME    ');
    assert.equal(rootEntries(plain).length, 0);
    const a = build({ label: 'ONE' }).image.readUInt32LE(0x27);
    const b = build({ label: 'one' }).image.readUInt32LE(0x27);
    const c = build({ label: 'TWO' }).image.readUInt32LE(0x27);
    assert.equal(a, b);
    assert.notEqual(a, c);
  });

  it('rejects labels DOS would not accept', () => {
    assert.throws(() => build({ label: 'TWELVE CHARS' }), /11 characters/);
    assert.throws(() => build({ label: 'BAD.LABEL' }), /characters/);
  });

  it('writes the label as the first root entry', () => {
    const root = rootEntries(build({ label: 'synblast' }).image);
    assert.equal(root.length, 1);
    assert.equal(root[0].name, 'SYNBLAST   ');
    assert.equal(root[0].attr, 0x08);
  });
});

describe('capacity is enforced without reading every lazy file', () => {
  const MIB = 1 << 20;
  const lazyFiles = (count, bytesEach, { declare }) => {
    const state = { reads: 0 };
    const files = Array.from({ length: count }, (_, i) => ({
      path: `L${i}.BIN`,
      ...(declare ? { size: bytesEach } : {}),
      read: () => {
        state.reads++;
        return Buffer.alloc(bytesEach);
      },
    }));
    return { files, state };
  };

  it('uses a declared size to fail before any read', () => {
    const { files, state } = lazyFiles(6, 8 * MIB, { declare: true });
    assert.throws(() => build({ files }), /need at least \d+ clusters of 512 bytes but the volume has/);
    assert.equal(state.reads, 0);
  });

  it('stops reading as soon as the running total no longer fits', () => {
    const perFile = MIB;
    const { files, state } = lazyFiles(6, perFile, { declare: false });
    assert.throws(() => build({ files }), /need at least/);
    assert.equal(state.reads, Math.floor(CLUSTERS / (perFile / SECTOR)) + 1);
    assert.ok(state.reads < 6);
  });

  it('counts files whose bytes are known before it reads a lazy file', () => {
    const { files, state } = lazyFiles(1, 1, { declare: false });
    assert.throws(
      () => build({ files: [{ path: 'BIG.BIN', bytes: Buffer.alloc(SECTOR * CLUSTERS + 1) }, ...files] }),
      /need at least/,
    );
    assert.equal(state.reads, 0);
  });

  it('reads each declared file once when it fits and checks the declared size', () => {
    const { files, state } = lazyFiles(3, 5000, { declare: true });
    const { image } = build({ files });
    assert.equal(state.reads, 3);
    assert.equal(readImage(image).readFile('L1.BIN').length, 5000);
    assertClean(image);
    assert.throws(
      () => build({ files: [{ path: 'A.BIN', size: 10, read: () => Buffer.alloc(11) }] }),
      /read\(\) returned 11 bytes but size is 10/,
    );
    assert.throws(
      () => build({ files: [{ path: 'A.BIN', size: 10, bytes: Buffer.alloc(11) }] }),
      /size is 10 but bytes holds 11/,
    );
    for (const size of [-1, 1.5, '10']) {
      assert.throws(() => build({ files: [{ path: 'A.BIN', size, read: () => Buffer.alloc(0) }] }), /non-negative integer/);
    }
  });
});

describe('names', () => {
  it('uppercases names', () => {
    const { image } = build({ files: [{ path: 'dos/autoexec.bat', bytes: Buffer.from('x') }] });
    assert.deepEqual(readImage(image).list().map((e) => e.path), ['DOS', 'DOS/AUTOEXEC.BAT']);
  });

  const bad = [
    'LONGFILENAME.TXT', 'A.TOOLONG', 'CON', 'nul.txt', 'BAD*.TXT', 'COM1.DAT', 'LPT3', 'CLOCK$',
    'A.B.C', '.HIDDEN', 'DOT.', 'SP ACE.TXT', 'DIR/', '/ROOT.TXT', 'A//B.TXT', 'A/./B.TXT', '..', 'CAF\u00c9.TXT',
  ];
  for (const path of bad) {
    it(`rejects ${JSON.stringify(path)}`, () => {
      assert.throws(() => build({ files: [{ path, bytes: Buffer.alloc(1) }] }), (err) => err.message.includes(path));
    });
  }

  it('lists every bad path in one error', () => {
    assert.throws(
      () => build({ files: [
        { path: 'GOOD.TXT', bytes: Buffer.alloc(1) },
        { path: 'LONGFILENAME.TXT', bytes: Buffer.alloc(1) },
        { path: 'nul.txt', bytes: Buffer.alloc(1) },
      ] }),
      (err) => err.message.includes('LONGFILENAME.TXT') && err.message.includes('nul.txt') && !err.message.includes('GOOD'),
    );
    assert.throws(() => build({ dirs: ['TOOLONGDIRNAME'] }), /TOOLONGDIRNAME/);
  });

  it('rejects two inputs that collide after uppercasing', () => {
    const f = (path) => ({ path, bytes: Buffer.alloc(1) });
    assert.throws(() => build({ files: [f('dir/file.txt'), f('DIR/FILE.TXT')] }), /conflicts with dir\/file\.txt/);
    assert.throws(() => build({ files: [f('X'), f('x/y.txt')] }), /conflicts/);
    assert.throws(() => build({ files: [f('a')], dirs: ['A'] }), /conflicts/);
    assert.throws(() => build({ files: [f('A/B.TXT')], dirs: ['a/b.txt'] }), /conflicts/);
  });

  it('accepts a listed directory that already exists', () => {
    const { image } = build({ files: [{ path: 'GAMES/A.TXT', bytes: Buffer.alloc(1) }], dirs: ['games', 'GAMES'] });
    assert.deepEqual(readImage(image).list().map((e) => e.path), ['GAMES', 'GAMES/A.TXT']);
  });

  it('rejects files with neither bytes nor read()', () => {
    assert.throws(() => build({ files: [{ path: 'A.TXT' }] }), /bytes or a read/);
  });

  it('to83 uppercases and validates one segment', () => {
    assert.equal(to83('boot.bat'), 'BOOT.BAT');
    assert.equal(to83('A'), 'A');
    assert.equal(to83('~1_{x}.@!#'), '~1_{X}.@!#');
    for (const name of ['', '.', '..', 'a/b', 'con', 'toolongname.txt']) assert.throws(() => to83(name), /Invalid 8\.3 name/);
  });
});

describe('root directory', () => {
  const entries = (n) => Array.from({ length: n }, (_, i) => ({ path: `F${i}.TXT`, bytes: Buffer.alloc(0) }));

  it('holds 224 entries including the label and no more', () => {
    const full = build({ label: 'FULL', files: entries(223) }).image;
    assert.equal(rootEntries(full).length, 224);
    assertClean(full);
    assert.throws(() => build({ label: 'FULL', files: entries(224) }), /224/);
    assert.equal(rootEntries(build({ files: entries(224) }).image).length, 224);
    assert.throws(() => build({ files: entries(225) }), /225 entries/);
  });

  it('counts root directories toward the limit', () => {
    assert.throws(() => build({ files: entries(224), dirs: ['SUB'] }), /225 entries/);
  });
});

describe('timestamps and reproducibility', () => {
  const stampOf = (image, index) => {
    const { at } = rootEntries(image)[index];
    return {
      createTime: image.readUInt16LE(at + 14),
      createDate: image.readUInt16LE(at + 16),
      accessDate: image.readUInt16LE(at + 18),
      writeTime: image.readUInt16LE(at + 22),
      writeDate: image.readUInt16LE(at + 24),
    };
  };

  it('defaults to 1996-01-01 12:00:00 in every date field', () => {
    const { image } = build({ files: [{ path: 'A.TXT', bytes: Buffer.from('a') }], label: 'L' });
    for (const index of [0, 1]) {
      assert.deepEqual(stampOf(image, index), {
        createTime: 0x6000, createDate: 0x2021, accessDate: 0x2021, writeTime: 0x6000, writeDate: 0x2021,
      });
    }
  });

  it('encodes a supplied Date', () => {
    const date = new Date(2001, 8, 9, 10, 20, 30);
    const { image } = build({ files: [{ path: 'A.TXT', bytes: Buffer.from('a') }], date });
    const expectedDate = ((2001 - 1980) << 9) | (9 << 5) | 9;
    const expectedTime = (10 << 11) | (20 << 5) | 15;
    assert.deepEqual(stampOf(image, 0), {
      createTime: expectedTime, createDate: expectedDate, accessDate: expectedDate,
      writeTime: expectedTime, writeDate: expectedDate,
    });
    assert.throws(() => build({ date: new Date(1975, 0, 1) }), /1980/);
    assert.throws(() => build({ date: new Date('nope') }), /valid Date/);
  });

  it('builds identical bytes from identical input', () => {
    const make = () => {
      const { files, dirs } = fixture();
      return build({ files, dirs, label: 'REPRO' }).image;
    };
    assert.ok(make().equals(make()));
  });
});

describe('readImage on images it did not write', () => {
  const files = [
    { path: 'A.TXT', bytes: Buffer.from('aaa') },
    { path: 'B.TXT', bytes: Buffer.from('bbb') },
    { path: 'C.TXT', bytes: Buffer.from('ccc') },
    { path: 'D.TXT', bytes: Buffer.from('ddd') },
  ];
  const base = () => Buffer.from(build({ files }).image);

  it('skips long-name and deleted entries and stops at the first empty entry', () => {
    const image = base();
    image[ROOT_START + 11] = 0x0f;
    image[ROOT_START + 32] = 0xe5;
    image.copy(image, ROOT_START + 4 * 32, ROOT_START + 3 * 32, ROOT_START + 4 * 32);
    image.fill(0, ROOT_START + 3 * 32, ROOT_START + 4 * 32);
    const names = readImage(image).list().map((e) => e.path);
    assert.deepEqual(names, ['C.TXT']);
  });

  it('refuses FAT32 and volumes with too many clusters for FAT12', () => {
    const fat32 = base();
    fat32.writeUInt16LE(0, 0x11);
    assert.throws(() => readImage(fat32), /FAT32.*not supported/);
    const big = base();
    big.writeUInt16LE(8000, 0x13);
    assert.throws(() => readImage(big), /not FAT12/);
  });

  it('refuses other sector sizes, short images and truncated images', () => {
    const wide = base();
    wide.writeUInt16LE(1024, 0x0b);
    assert.throws(() => readImage(wide), /sector size/);
    assert.throws(() => readImage(Buffer.alloc(10)), /smaller than one sector/);
    const image = base();
    assert.throws(() => readImage(image.subarray(0, image.length - SECTOR * 100)), /truncated/);
  });

  it('refuses to read a file whose chain is shorter than its size', () => {
    const image = base();
    image.writeUInt32LE(100000, rootEntries(image)[0].at + 28);
    assert.throws(() => readImage(image).readFile('A.TXT'), /shorter than the file size/);
  });
});

describe('toCrlf', () => {
  const crlf = (text) => toCrlf(Buffer.from(text, 'latin1')).toString('latin1');

  it('converts LF to CRLF and leaves CRLF alone', () => {
    assert.equal(crlf('a\nb\n'), 'a\r\nb\r\n');
    assert.equal(crlf('a\r\nb\r\n'), 'a\r\nb\r\n');
  });

  it('normalises mixed input', () => {
    assert.equal(crlf('a\nb\r\nc\n\nd'), 'a\r\nb\r\nc\r\n\r\nd');
    assert.equal(crlf('\nx'), '\r\nx');
  });

  it('is idempotent and leaves a lone CR untouched', () => {
    const once = toCrlf(Buffer.from('a\nb\rc\r\r\nd\n'));
    assert.equal(once.toString('latin1'), 'a\r\nb\rc\r\r\nd\r\n');
    assert.ok(toCrlf(once).equals(once));
    assert.equal(toCrlf(Buffer.alloc(0)).length, 0);
  });

  it('does not modify its input', () => {
    const input = Buffer.from('a\nb');
    toCrlf(input);
    assert.equal(input.toString(), 'a\nb');
  });
});

describe('buildFloppy', () => {
  /** Entry `n` of a FAT12 table, unpacked the long way: three bytes hold two entries. */
  function fat12(image, n) {
    const at = SECTOR + Math.floor((n * 3) / 2);
    const pair = image[at] | (image[at + 1] << 8);
    return n % 2 === 0 ? pair & 0xfff : pair >> 4;
  }

  const floppyTree = () => [
    { path: 'MULTI.BIN', bytes: pattern(512 * 5 + 7, 1) },
    { path: 'SUB/ONE.TXT', bytes: pattern(300, 2) },
    { path: 'EMPTY.TXT', bytes: Buffer.alloc(0) },
  ];

  it('writes the 1.44 MB geometry and an extended BPB', () => {
    const { image, stats } = buildFloppy({ label: 'synblast', volumeId: 0x12345678 });
    assert.equal(image.length, 1474560);
    assert.deepEqual([...image.subarray(0, 3)], [0xeb, 0x3c, 0x90]);
    assert.equal(image.toString('latin1', 3, 11), 'MSDOS5.0');
    assert.equal(image.readUInt16LE(0x0b), 512);
    assert.equal(image[0x0d], 1);
    assert.equal(image.readUInt16LE(0x0e), 1);
    assert.equal(image[0x10], 2);
    assert.equal(image.readUInt16LE(0x11), 224);
    assert.equal(image.readUInt16LE(0x13), 2880);
    assert.equal(image[0x15], 0xf0);
    assert.equal(image.readUInt16LE(0x16), 9);
    assert.equal(image.readUInt16LE(0x18), 18);
    assert.equal(image.readUInt16LE(0x1a), 2);
    assert.equal(image.readUInt32LE(0x1c), 0);
    assert.equal(image[0x24], 0);
    assert.equal(image[0x26], 0x29);
    assert.equal(image.readUInt32LE(0x27), 0x12345678);
    assert.equal(image.toString('latin1', 0x2b, 0x36), 'SYNBLAST   ');
    assert.equal(image.toString('latin1', 0x36, 0x3e), 'FAT12   ');
    assert.equal(image.readUInt16LE(510), 0xaa55);
    assert.deepEqual([...image.subarray(0x3e, 0x40)], [0xcd, 0x18]);
    assert.deepEqual([...image.subarray(SECTOR, SECTOR + 3)], [0xf0, 0xff, 0xff]);
    assert.equal(stats.clusterCount, 2847);
  });

  it('packs FAT12 chains for even and odd clusters, and keeps both FATs equal', () => {
    const { image } = buildFloppy({ files: floppyTree() });
    // MULTI.BIN is the first file in the tree: 6 clusters, 2..7.
    assert.deepEqual([2, 3, 4, 5, 6, 7].map((n) => fat12(image, n)), [3, 4, 5, 6, 7, 0xfff]);
    assert.equal(fat12(image, 0), 0xff0);
    assert.equal(fat12(image, 1), 0xfff);
    assert.equal(fat12(image, 2000), 0);
    const fat1 = image.subarray(SECTOR, SECTOR + 9 * SECTOR);
    assert.equal(Buffer.compare(fat1, image.subarray(SECTOR + 9 * SECTOR, SECTOR + 18 * SECTOR)), 0);
  });

  it('round-trips through readImage and passes checkImage', () => {
    const files = floppyTree();
    const { image, stats } = buildFloppy({ files, label: 'TEST', date: new Date(2026, 5, 1, 8, 30, 10) });
    assert.deepEqual(checkImage(image), { ok: true, errors: [] });
    const read = readImage(image);
    assert.equal(read.bpb.fsType, 'FAT12');
    for (const f of files) assert.deepEqual(read.readFile(f.path), f.bytes);
    assert.ok(read.exists('sub'));
    assert.equal(stats.usedClusters, 6 + 1 + 1);
  });

  it('is reproducible', () => {
    const a = buildFloppy({ files: floppyTree(), label: 'X' }).image;
    const b = buildFloppy({ files: floppyTree(), label: 'X' }).image;
    assert.equal(Buffer.compare(a, b), 0);
  });

  it('patches the BPB into a boot sector template and keeps its code and signature', () => {
    const template = Buffer.alloc(SECTOR, 0x90);
    template.set([0xeb, 0x3c, 0x90]);
    template.set([0xde, 0xad, 0xbe, 0xef], 0x3e);
    template.writeUInt16LE(0xaa55, 510);
    template[0x1fd] = 0x77;
    const { image } = buildFloppy({ bootSectorTemplate: template, label: 'T' });
    assert.deepEqual([...image.subarray(0x3e, 0x42)], [0xde, 0xad, 0xbe, 0xef]);
    assert.deepEqual([...image.subarray(0x42, 0x44)], [0x90, 0x90]);
    assert.equal(image[0x1fd], 0x77);
    assert.equal(image.readUInt16LE(510), 0xaa55);
    assert.equal(image.readUInt16LE(0x13), 2880);
    assert.equal(image.toString('latin1', 0x36, 0x3e), 'FAT12   ');
    assert.throws(() => buildFloppy({ bootSectorTemplate: Buffer.alloc(100) }), /512 bytes/);
  });

  it('throws a clear error when the files do not fit', () => {
    const capacity = 2847 * SECTOR;
    assert.doesNotThrow(() => buildFloppy({ files: [{ path: 'FULL.BIN', bytes: Buffer.alloc(capacity) }] }));
    assert.throws(
      () => buildFloppy({ files: [{ path: 'BIG.BIN', bytes: Buffer.alloc(capacity + 1) }] }),
      /need at least 2848 clusters of 512 bytes but the volume has 2847/,
    );
  });

  it('rejects names that are not 8.3', () => {
    assert.throws(() => buildFloppy({ files: [{ path: 'TOOLONGNAME.TXT', bytes: Buffer.alloc(1) }] }), /8\.3/);
  });

  it('checkImage reports a damaged floppy FAT', () => {
    const { image } = buildFloppy({ files: floppyTree() });
    image[SECTOR + 3] ^= 0xff;
    assert.equal(checkImage(image).ok, false);
  });

  const fsck = ['fsck.fat', 'dosfsck'].find((name) => !spawnSync(name, ['--help']).error);

  it('is clean under fsck.fat', (t) => {
    if (!fsck) {
      t.skip('fsck.fat (or dosfsck) is not on PATH');
      return;
    }
    const { files, dirs } = fixture();
    const { image } = buildFloppy({ files, dirs, label: 'SYNBLAST' });
    const dir = mkdtempSync(join(tmpdir(), 'synblast-fat-'));
    try {
      const file = join(dir, 'floppy.img');
      writeFileSync(file, image);
      const result = spawnSync(fsck, ['-n', file], { encoding: 'utf8' });
      assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
