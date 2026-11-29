import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { sha256Buffer } from '../lib/download.mjs';
import { buildFloppy, buildImage, checkImage, editImage, readImage, to83, toCrlf } from '../lib/fat.mjs';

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
    assert.match(corrupt((img) => { img[510] = 0; }).errors.join('\n'), /signature/);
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

  it('refuses volumes with too many clusters for FAT12', () => {
    const big = base();
    big.writeUInt16LE(8000, 0x13);
    assert.throws(() => readImage(big), /not FAT12/);
  });

  it('refuses short images and truncated images', () => {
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

// ---------------------------------------------------------------------------------------------
// FAT16 hard disks

const PART = 63 * SECTOR;
const HD_GEOMETRY = { cylinders: 30 };
const D_GEOMETRY = { cylinders: 130 };
const C_GEOMETRY = { cylinders: 260 };

const buildHd = (extra = {}) => buildImage({ geometry: HD_GEOMETRY, clusterSize: 2048, ...extra });

/** Independent decoding of the partition layout, straight from the boot sector bytes. */
function layoutOf(image) {
  const spc = image[PART + 0x0d];
  const reserved = image.readUInt16LE(PART + 0x0e);
  const fats = image[PART + 0x10];
  const rootEntries = image.readUInt16LE(PART + 0x11);
  const spf = image.readUInt16LE(PART + 0x16);
  const fatStart = PART + reserved * SECTOR;
  const rootStart = fatStart + fats * spf * SECTOR;
  const dataStart = rootStart + rootEntries * 32;
  const clusterBytes = spc * SECTOR;
  return {
    spc,
    spf,
    fatStart,
    rootStart,
    dataStart,
    clusterBytes,
    fatAt: (copy, cluster) => fatStart + copy * spf * SECTOR + cluster * 2,
    clusterAt: (cluster) => dataStart + (cluster - 2) * clusterBytes,
    fat: (cluster) => image.readUInt16LE(fatStart + cluster * 2),
  };
}

/** Every root slot up to the first never-used one, deleted entries and the label included. */
function diskRoot(image) {
  const { rootStart, dataStart } = layoutOf(image);
  const out = [];
  for (let at = rootStart; at < dataStart && image[at] !== 0; at += 32) {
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

function setDiskFat(image, cluster, value, copies = [0, 1]) {
  const layout = layoutOf(image);
  for (const copy of copies) image.writeUInt16LE(value, layout.fatAt(copy, cluster));
}

/** Smallest FAT that covers the clusters, by brute force. */
function expectedSizing(cylinders, clusterSize) {
  const partition = cylinders * 16 * 63 - 63;
  const spc = clusterSize / SECTOR;
  for (let spf = 1; ; spf++) {
    const clusters = Math.floor((partition - 1 - 2 * spf - 32) / spc);
    if (Math.ceil(((clusters + 2) * 2) / SECTOR) <= spf) return { spf, spc, clusters, partition };
  }
}

describe('hard disk round trip', () => {
  const { files, dirs, expectedFiles, expectedDirs } = fixture();
  const { image, skipped } = buildHd({ files, dirs, label: 'synblast d' });

  it('lists exactly the tree and every file reads back byte for byte', () => {
    const disk = readImage(image);
    const listing = disk.list();
    assert.deepEqual(skipped, []);
    assert.deepEqual(
      listing.filter((e) => e.isDir).map((e) => e.path).sort(),
      [...expectedDirs].sort(),
    );
    assert.deepEqual(
      listing.filter((e) => !e.isDir).map((e) => e.path).sort(),
      [...expectedFiles.keys()].sort(),
    );
    for (const [path, bytes] of expectedFiles) {
      assert.equal(listing.find((e) => e.path === path).size, bytes.length, path);
      assert.ok(disk.readFile(path).equals(bytes), path);
    }
  });

  it('is clean, including a directory that spans two clusters', () => {
    assertClean(image);
    const layout = layoutOf(image);
    const big = diskRoot(image).find((e) => e.name.startsWith('BIG'));
    assert.equal(layout.fat(big.cluster), big.cluster + 1);
    assert.equal(layout.fat(big.cluster + 1), 0xffff);
  });

  it('keeps empty files at cluster 0 and exact multiples of the cluster size at exact lengths', () => {
    const empty = diskRoot(image).find((e) => e.name.startsWith('EMPTY'));
    assert.equal(empty.cluster, 0);
    assert.equal(empty.size, 0);
    const { image: exact } = buildHd({ files: [
      { path: 'ONE.BIN', bytes: pattern(2048, 1) },
      { path: 'TWO.BIN', bytes: pattern(4096, 2) },
    ] });
    assert.equal(readImage(exact).readFile('ONE.BIN').length, 2048);
    assert.equal(readImage(exact).readFile('TWO.BIN').length, 4096);
    assertClean(exact);
  });

  it('reports sensible stats', () => {
    const { stats, image: img } = buildHd({ files: [
      { path: 'TWO.BIN', bytes: pattern(3000, 1) },
      { path: 'SUB/ONE.BIN', bytes: pattern(1, 2) },
    ] });
    const layout = layoutOf(img);
    assert.equal(stats.usedClusters, 4);
    assert.equal(stats.freeClusters, stats.clusterCount - 4);
    let allocated = 0;
    for (let c = 2; c < stats.clusterCount + 2; c++) if (layout.fat(c) !== 0) allocated++;
    assert.equal(allocated, stats.usedClusters);
    assert.equal(stats.sectorsPerCluster, 4);
    assert.equal(stats.totalSectors, 30 * 16 * 63);
    assert.equal(stats.partitionSectors, stats.totalSectors - 63);
  });

  it('is reproducible', () => {
    const make = () => {
      const { files, dirs } = fixture();
      return buildHd({ files, dirs, label: 'REPRO' }).image;
    };
    assert.ok(make().equals(make()));
  });
});

describe('checkImage on a hard disk', () => {
  const { image: baseline } = buildHd({
    files: [
      { path: 'A.BIN', bytes: pattern(2048 * 2 + 5, 1) },
      { path: 'B.BIN', bytes: pattern(2048 + 5, 2) },
      { path: 'SUB/C.BIN', bytes: pattern(100, 3) },
    ],
  });
  const find = (image, prefix) => diskRoot(image).find((e) => e.name.startsWith(prefix));
  const corrupt = (mutate) => {
    const image = Buffer.from(baseline);
    mutate(image);
    return checkImage(image).errors.join('\n');
  };

  it('accepts the untouched baseline', () => assertClean(baseline));

  it('catches FATs that differ, a cross-link and a chain that leaves the data area', () => {
    assert.match(corrupt((img) => setDiskFat(img, 3000, 0xffff, [1])), /FAT 2 differs/);
    assert.match(corrupt((img) => setDiskFat(img, find(img, 'B').cluster + 1, find(img, 'A').cluster + 1)), /cross-linked/);
    assert.match(corrupt((img) => setDiskFat(img, find(img, 'A').cluster, 0xfff0)), /outside the data area/);
  });

  it('catches a truncated chain and the clusters it orphans', () => {
    const text = corrupt((img) => setDiskFat(img, find(img, 'A').cluster + 1, 0xffff));
    assert.match(text, /A\.BIN: size \d+ needs 3 cluster\(s\) but the chain has 2/);
    assert.match(text, /1 lost cluster/);
  });

  it('catches a damaged FAT[0], both signatures and the BPB', () => {
    assert.match(corrupt((img) => setDiskFat(img, 0, 0xfff0)), /FAT\[0\]/);
    assert.match(corrupt((img) => { img[510] = 0; }), /MBR signature/);
    assert.match(corrupt((img) => { img[PART + 510] = 0; }), /boot sector signature/);
    assert.match(corrupt((img) => img.writeUInt32LE(0, PART + 0x1c)), /hidden sectors/);
    assert.match(corrupt((img) => img.writeUInt16LE(1, PART + 0x16)), /cannot cover/);
  });

  it('reports an image that is too short instead of throwing', () => {
    assert.equal(checkImage(baseline.subarray(0, baseline.length - 4096)).ok, false);
    assert.equal(checkImage(Buffer.alloc(100)).ok, false);
  });
});

describe('MBR', () => {
  it('describes one active type-06 partition at LBA 63', () => {
    const { image, stats } = buildImage({ geometry: D_GEOMETRY, clusterSize: 2048 });
    assert.equal(image.length, 131040 * SECTOR);
    assert.equal(image.readUInt16LE(510), 0xaa55);
    const entry = 0x1be;
    assert.equal(image[entry], 0x80);
    assert.deepEqual([...image.subarray(entry + 1, entry + 4)], [1, 1, 0]);
    assert.equal(image[entry + 4], 0x06);
    assert.deepEqual([...image.subarray(entry + 5, entry + 8)], [15, 63, 129]);
    assert.equal(image.readUInt32LE(entry + 8), 63);
    assert.equal(image.readUInt32LE(entry + 12), 131040 - 63);
    assert.equal(stats.partitionSectors, 131040 - 63);
    for (const slot of [1, 2, 3]) {
      assert.ok(image.subarray(entry + slot * 16, entry + slot * 16 + 16).every((b) => b === 0));
    }
    assert.ok(image.subarray(0, 446).every((b) => b === 0));
    assertClean(image);
  });

  it('packs high cylinder bits into the end CHS and clamps beyond cylinder 1023', () => {
    const geometry = (cylinders) => ({ cylinders, heads: 1, sectorsPerTrack: 63 });
    const high = buildImage({ geometry: geometry(300), clusterSize: 512 }).image;
    assert.deepEqual([...high.subarray(0x1be + 5, 0x1be + 8)], [0, 63 | 0x40, 299 & 0xff]);
    assertClean(high);
    const clamped = buildImage({ geometry: geometry(1100), clusterSize: 1024 }).image;
    assert.deepEqual([...clamped.subarray(0x1be + 5, 0x1be + 8)], [0, 0xff, 0xff]);
    assert.equal(readImage(clamped).mbr.partitions[0].sectors, 1100 * 63 - 63);
  });

  it('copies the boot code when given and zero-pads it', () => {
    const code = pattern(300, 9);
    const { image } = buildHd({ mbrBootCode: code });
    assert.ok(image.subarray(0, 300).equals(code));
    assert.ok(image.subarray(300, 446).every((b) => b === 0));
    assert.ok(readImage(image).mbr.bootCode.subarray(0, 300).equals(code));
    assert.throws(() => buildHd({ mbrBootCode: Buffer.alloc(447) }), /446/);
  });

  it('reads back through readImage', () => {
    assert.deepEqual(readImage(buildHd().image).mbr.partitions, [
      { index: 0, active: true, type: 6, startLba: 63, sectors: 30 * 1008 - 63 },
    ]);
  });
});

describe('boot sector and BPB of a hard disk', () => {
  for (const clusterSize of [1024, 2048]) {
    it(`writes every field with ${clusterSize}-byte clusters`, () => {
      const { image, stats } = buildHd({ clusterSize, label: 'synblast d', volumeId: 0x1234abcd });
      const sizing = expectedSizing(30, clusterSize);
      const bs = image.subarray(PART, PART + SECTOR);
      assert.deepEqual([...bs.subarray(0, 3)], [0xeb, 0x3c, 0x90]);
      assert.equal(bs.toString('latin1', 3, 11), 'MSDOS5.0');
      assert.equal(bs.readUInt16LE(0x0b), 512);
      assert.equal(bs[0x0d], sizing.spc);
      assert.equal(bs.readUInt16LE(0x0e), 1);
      assert.equal(bs[0x10], 2);
      assert.equal(bs.readUInt16LE(0x11), 512);
      assert.equal(bs[0x15], 0xf8);
      assert.equal(bs.readUInt16LE(0x16), sizing.spf);
      assert.equal(bs.readUInt16LE(0x18), 63);
      assert.equal(bs.readUInt16LE(0x1a), 16);
      assert.equal(bs.readUInt32LE(0x1c), 63);
      assert.equal(bs[0x24], 0x80);
      assert.equal(bs[0x26], 0x29);
      assert.equal(bs.readUInt32LE(0x27), 0x1234abcd);
      assert.equal(bs.toString('latin1', 0x2b, 0x36), 'SYNBLAST D ');
      assert.equal(bs.toString('latin1', 0x36, 0x3e), 'FAT16   ');
      assert.deepEqual([...bs.subarray(0x3e, 0x42)], [0xcd, 0x18, 0xeb, 0xfe]);
      assert.equal(bs.readUInt16LE(510), 0xaa55);
      assert.equal(stats.clusterCount, sizing.clusters);
      assert.equal(stats.sectorsPerFat, sizing.spf);

      const layout = layoutOf(image);
      assert.equal(layout.fat(0), 0xfff8);
      assert.equal(layout.fat(1), 0xffff);
      const fatBytes = sizing.spf * SECTOR;
      assert.ok(image.subarray(layout.fatStart, layout.fatStart + fatBytes)
        .equals(image.subarray(layout.fatStart + fatBytes, layout.fatStart + 2 * fatBytes)));
      assert.equal(layout.dataStart, PART + (1 + 2 * sizing.spf + 32) * SECTOR);
      assert.deepEqual(diskRoot(image).map((e) => [e.name, e.attr]), [['SYNBLAST D ', 0x08]]);
      assertClean(image);

      assert.deepEqual(readImage(image).bpb, {
        bytesPerSector: 512, sectorsPerCluster: sizing.spc, reservedSectors: 1, fatCount: 2, rootEntries: 512,
        totalSectors: sizing.partition, media: 0xf8, sectorsPerFat: sizing.spf, sectorsPerTrack: 63, heads: 16,
        hiddenSectors: 63, volumeId: 0x1234abcd, label: 'SYNBLAST D', fsType: 'FAT16',
      });
    });
  }

  it('keeps a template boot sector outside the BPB area and overwrites the BPB area', () => {
    const template = pattern(SECTOR, 11);
    template.set([0xeb, 0x58, 0x90]);
    template.write('FRDOS4.1', 3, 8, 'latin1');
    template.writeUInt16LE(0xaa55, 510);
    const { image } = buildHd({ bootSectorTemplate: template, label: 'TPL' });
    const bs = image.subarray(PART, PART + SECTOR);
    assert.ok(bs.subarray(0, 0x0b).equals(template.subarray(0, 0x0b)));
    assert.ok(bs.subarray(0x3e).equals(template.subarray(0x3e)));
    assert.ok(!bs.subarray(0x0b, 0x3e).equals(template.subarray(0x0b, 0x3e)));
    assert.equal(bs.readUInt16LE(0x0b), 512);
    assert.equal(bs[0x0d], 4);
    assert.equal(bs.toString('latin1', 0x36, 0x3e), 'FAT16   ');
    assertClean(image);
    assert.throws(() => buildHd({ bootSectorTemplate: Buffer.alloc(100) }), /512/);
  });

  it('uses the 16-bit sector count only for partitions below 65536 sectors', () => {
    const { image } = buildImage({ geometry: { cylinders: 10 }, clusterSize: 512 });
    assert.equal(image.readUInt16LE(PART + 0x13), 10 * 1008 - 63);
    assert.equal(image.readUInt32LE(PART + 0x20), 0);
    assertClean(image);
    assert.equal(readImage(image).bpb.totalSectors, 10 * 1008 - 63);
  });
});

describe('hard disk sizing', () => {
  it('rejects too few clusters, too many clusters and bad cluster sizes', () => {
    assert.throws(
      () => buildImage({ geometry: D_GEOMETRY, clusterSize: 32768 }),
      /130 cylinders.*32768-byte clusters.*below the FAT16 minimum/s,
    );
    assert.throws(
      () => buildImage({ geometry: C_GEOMETRY, clusterSize: 512 }),
      /260 cylinders.*512-byte clusters.*above the FAT16 maximum/s,
    );
    for (const size of [0, 256, 3000, 65536, '2048']) assert.throws(() => buildHd({ clusterSize: size }), /clusterSize/);
  });

  it('rejects contents that do not fit', () => {
    assert.throws(() => buildHd({ files: [{ path: 'BIG.BIN', bytes: Buffer.alloc(2048 * 8000) }] }), /clusters/);
  });
});

describe('bootFiles', () => {
  it('puts boot files first in the root and contiguously from cluster 2', () => {
    const kernel = pattern(5000, 1);
    const command = pattern(3000, 2);
    const { image } = buildHd({
      label: 'TEST',
      files: [
        { path: 'AUTOEXEC.BAT', bytes: Buffer.from('echo') },
        { path: 'DOS/X.TXT', bytes: Buffer.from('x') },
        { path: 'COMMAND.COM', bytes: command },
        { path: 'KERNEL.SYS', bytes: kernel },
        { path: 'ZZZ.TXT', bytes: Buffer.from('z') },
      ],
      bootFiles: ['kernel.sys', 'COMMAND.COM'],
    });
    const root = diskRoot(image);
    assert.deepEqual(root.map((e) => e.name.trimEnd()), [
      'TEST', 'KERNEL  SYS', 'COMMAND COM', 'AUTOEXECBAT', 'DOS', 'ZZZ     TXT',
    ]);
    assert.equal(root[1].cluster, 2);
    assert.equal(root[2].cluster, 5);
    const layout = layoutOf(image);
    assert.deepEqual([2, 3, 4, 5, 6].map((c) => layout.fat(c)), [3, 4, 0xffff, 6, 0xffff]);
    const disk = readImage(image);
    assert.ok(disk.readFile('KERNEL.SYS').equals(kernel));
    assert.ok(disk.readFile('COMMAND.COM').equals(command));
    assertClean(image);
  });

  it('rejects boot files that are missing, nested or repeated', () => {
    const files = [{ path: 'DOS/X.TXT', bytes: Buffer.from('x') }, { path: 'A.TXT', bytes: Buffer.from('a') }];
    assert.throws(() => buildHd({ files, bootFiles: ['NOPE.SYS'] }), /NOPE\.SYS/);
    assert.throws(() => buildHd({ files, bootFiles: ['DOS/X.TXT'] }), /root directory/);
    assert.throws(() => buildHd({ files, bootFiles: ['DOS'] }), /root directory/);
    assert.throws(() => buildHd({ files, bootFiles: ['A.TXT', 'a.txt'] }), /more than once/);
  });
});

describe('buildImage names', () => {
  it('skips bad paths and reports them when onInvalid is "skip"', () => {
    let reads = 0;
    const kept = Buffer.from('kept');
    const { image, skipped } = buildHd({
      onInvalid: 'skip',
      files: [
        { path: 'LONGFILENAME.TXT', read: () => { reads++; return kept; } },
        { path: 'NEWDIR/A.TOOLONG', bytes: kept },
        { path: 'OK.TXT', read: () => { reads++; return kept; } },
        { path: 'nul.txt', bytes: kept },
      ],
      dirs: ['BAD*DIR'],
    });
    assert.deepEqual(skipped, ['LONGFILENAME.TXT', 'NEWDIR/A.TOOLONG', 'nul.txt', 'BAD*DIR']);
    assert.equal(reads, 1);
    assert.deepEqual(readImage(image).list().map((e) => e.path), ['OK.TXT']);
    assertClean(image);
    assert.throws(() => buildHd({ files: [{ path: 'LONGFILENAME.TXT', bytes: kept }] }), /LONGFILENAME\.TXT/);
  });

  it('holds 512 root entries including the label and no more', () => {
    const entries = (n) => Array.from({ length: n }, (_, i) => ({ path: `F${i}.TXT`, bytes: Buffer.alloc(0) }));
    const full = buildHd({ label: 'FULL', files: entries(511) }).image;
    assert.equal(diskRoot(full).length, 512);
    assertClean(full);
    assert.throws(() => buildHd({ label: 'FULL', files: entries(512) }), /512/);
    assert.throws(() => buildHd({ files: entries(513) }), /513 entries/);
  });
});

describe('readImage on a hard disk it did not write', () => {
  const files = [
    { path: 'A.TXT', bytes: Buffer.from('aaa') },
    { path: 'B.TXT', bytes: Buffer.from('bbb') },
    { path: 'C.TXT', bytes: Buffer.from('ccc') },
    { path: 'D.TXT', bytes: Buffer.from('ddd') },
  ];
  const base = () => Buffer.from(buildHd({ files }).image);

  it('opens FAT16 partitions of type 0x04, 0x06 and 0x0E', () => {
    for (const type of [0x04, 0x06, 0x0e]) {
      const image = base();
      image[0x1be + 4] = type;
      const disk = readImage(image);
      assert.equal(disk.mbr.partitions[0].type, type);
      assert.ok(disk.readFile('A.TXT').equals(Buffer.from('aaa')));
    }
  });

  it('skips long-name and deleted entries and stops at the first empty entry', () => {
    const image = base();
    const { rootStart } = layoutOf(image);
    image[rootStart + 11] = 0x0f;
    image[rootStart + 32] = 0xe5;
    image.copy(image, rootStart + 4 * 32, rootStart + 3 * 32, rootStart + 4 * 32);
    image.fill(0, rootStart + 3 * 32, rootStart + 4 * 32);
    assert.deepEqual(readImage(image).list().map((e) => e.path), ['C.TXT']);
  });

  it('refuses FAT12, FAT32, other partition types and other sector sizes with a clear error', () => {
    const fat12 = base();
    fat12[PART + 0x0d] = 64;
    assert.throws(() => readImage(fat12), /FAT12.*not supported/);
    const fat32 = base();
    fat32.writeUInt16LE(0, PART + 0x11);
    assert.throws(() => readImage(fat32), /FAT32.*not supported/);
    const ntfs = base();
    ntfs[0x1be + 4] = 0x07;
    assert.throws(() => readImage(ntfs), /unsupported/);
    const wide = base();
    wide.writeUInt16LE(1024, PART + 0x0b);
    assert.throws(() => readImage(wide), /sector size/);
    assert.throws(() => readImage(base(), { partition: 1 }), /not defined/);
  });

  it('refuses images that are not disks', () => {
    const noMbr = base();
    noMbr[511] = 0;
    assert.throws(() => readImage(noMbr), /MBR signature/);
    assert.throws(() => readImage(Buffer.alloc(10)), /smaller than one sector/);
    const image = base();
    assert.throws(() => readImage(image.subarray(0, image.length - SECTOR * 100)), /truncated/);
  });

  it('refuses to read a file whose chain is shorter than its size', () => {
    const image = base();
    image.writeUInt32LE(100000, diskRoot(image)[0].at + 28);
    assert.throws(() => readImage(image).readFile('A.TXT'), /shorter than the file size/);
  });
});

describe('fsck.fat on a hard disk partition', () => {
  const tool = ['fsck.fat', 'dosfsck'].find((name) => !spawnSync(name, ['--help']).error);

  /** Runs `fsck.fat -n` over the partition of `image`; returns its exit status and output. */
  const fsckPartition = (image) => {
    const dir = mkdtempSync(join(tmpdir(), 'synblast-fat-'));
    try {
      const slice = join(dir, 'partition.img');
      writeFileSync(slice, image.subarray(PART));
      const result = spawnSync(tool, ['-n', slice], { encoding: 'utf8' });
      return { status: result.status, output: `${result.stdout}${result.stderr}` };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it('finds a built partition clean', (t) => {
    if (!tool) {
      t.skip('fsck.fat (or dosfsck) is not on PATH');
      return;
    }
    const { files, dirs } = fixture();
    const result = fsckPartition(buildHd({ files, dirs, label: 'SYNBLAST D' }).image);
    assert.equal(result.status, 0, result.output);
  });

  it('finds an edited partition clean', (t) => {
    if (!tool) {
      t.skip('fsck.fat (or dosfsck) is not on PATH');
      return;
    }
    const { image } = dosDisk();
    const disk = editImage(image);
    disk.removeTree('JEMM');
    disk.remove('CONFIG.ORG');
    disk.writeFile('CONFIG.SYS', pattern(5000, 8));
    disk.mkdir('BIG');
    for (let i = 0; i < 100; i++) disk.writeFile(`BIG/F${i}.TXT`, Buffer.from(`file ${i}`));
    const result = fsckPartition(image);
    assert.equal(result.status, 0, result.output);
  });
});

// ---------------------------------------------------------------------------------------------
// editImage

/** The files an MS-DOS 6.22 disk is made of that matter here: IO.SYS and MSDOS.SYS come first. */
function dosDisk({ rootFiller = 0 } = {}) {
  const template = pattern(SECTOR, 21);
  template.set([0xeb, 0x3c, 0x90]);
  template.writeUInt16LE(0xaa55, 510);
  const files = [
    { path: 'COMMAND.COM', bytes: pattern(4500, 3) },
    { path: 'CONFIG.SYS', bytes: Buffer.from('FILES=30\r\n') },
    { path: 'CONFIG.ORG', bytes: Buffer.from('FILES=20\r\n') },
    { path: 'AUTOEXEC.ORG', bytes: Buffer.from('PATH C:\r\n') },
    { path: 'AUTOEXEC.BAT', bytes: Buffer.from('@ECHO OFF\r\n') },
    { path: 'JEMM/JEMMEX.EXE', bytes: pattern(9000, 4) },
    { path: 'JEMM/JEMM386.EXE', bytes: pattern(6000, 5) },
    { path: 'JEMM/DOCS/README.TXT', bytes: pattern(300, 6) },
    { path: 'DOS/EDIT.COM', bytes: pattern(5000, 7) },
    { path: 'DOS/MEM.EXE', bytes: pattern(100, 8) },
    { path: 'IO.SYS', bytes: pattern(3000, 1) },
    { path: 'MSDOS.SYS', bytes: pattern(5000, 2) },
  ];
  for (let i = 0; i < rootFiller; i++) files.push({ path: `Z${i}.TXT`, bytes: Buffer.alloc(0) });
  const built = buildHd({
    files,
    mbrBootCode: pattern(300, 9),
    bootSectorTemplate: template,
    bootFiles: ['IO.SYS', 'MSDOS.SYS'],
  });
  return { image: built.image, clusterCount: built.stats.clusterCount };
}

/** Follows a cluster chain in the FAT, independently of the library. */
function chainOf(image, first) {
  const layout = layoutOf(image);
  const clusters = [];
  for (let c = first; c >= 2 && c < 0xfff0; c = layout.fat(c)) clusters.push(c);
  return clusters;
}

/** Live entries of a directory (the root when `cluster` is 0), with `.` and `..` included. */
function dirEntries(image, cluster = 0) {
  const layout = layoutOf(image);
  const bytes = cluster === 0
    ? image.subarray(layout.rootStart, layout.dataStart)
    : Buffer.concat(chainOf(image, cluster).map((c) => image.subarray(layout.clusterAt(c), layout.clusterAt(c) + layout.clusterBytes)));
  const out = [];
  for (let at = 0; at < bytes.length && bytes[at] !== 0; at += 32) {
    const attr = bytes[at + 11];
    if (bytes[at] === 0xe5 || attr === 0x0f || (attr & 0x08)) continue;
    const base = bytes.toString('latin1', at, at + 8).trimEnd();
    const ext = bytes.toString('latin1', at + 8, at + 11).trimEnd();
    out.push({
      name: ext ? `${base}.${ext}` : base,
      attr,
      cluster: bytes.readUInt16LE(at + 26),
      size: bytes.readUInt32LE(at + 28),
      stamps: [14, 16, 18, 22, 24].map((offset) => bytes.readUInt16LE(at + offset)),
    });
  }
  return out;
}

function entryOf(image, path) {
  let cluster = 0;
  let entry;
  for (const name of path.split('/')) {
    entry = dirEntries(image, cluster).find((e) => e.name === name);
    cluster = entry.cluster;
  }
  return entry;
}

function freeClusters(image, clusterCount) {
  const layout = layoutOf(image);
  let free = 0;
  for (let c = 2; c < clusterCount + 2; c++) if (layout.fat(c) === 0) free++;
  return free;
}

/** What booting MS-DOS depends on: the MBR, the partition boot sector, IO.SYS and MSDOS.SYS. */
function bootFacts(image) {
  const layout = layoutOf(image);
  const [io, dos] = diskRoot(image);
  return {
    mbr: sha256Buffer(image.subarray(0, SECTOR)),
    bootSector: sha256Buffer(image.subarray(PART, PART + SECTOR)),
    firstTwo: [io, dos].map((e) => ({ ...e, raw: image.toString('hex', e.at, e.at + 32) })),
    firstClusters: sha256Buffer(image.subarray(layout.clusterAt(2), layout.clusterAt(2) + 5 * layout.clusterBytes)),
  };
}

/** After an edit: fsck-clean, both FATs identical, and the boot files and sectors as they were. */
function assertEdited(image, before) {
  assertClean(image);
  const layout = layoutOf(image);
  const fatBytes = layout.spf * SECTOR;
  assert.ok(image.subarray(layout.fatStart, layout.fatStart + fatBytes)
    .equals(image.subarray(layout.fatStart + fatBytes, layout.fatStart + 2 * fatBytes)), 'FAT copies differ');
  assert.deepEqual(bootFacts(image), before);
}

describe('editImage', () => {
  it('replaces a file in its directory slot with bigger content, then smaller', () => {
    const { image, clusterCount } = dosDisk();
    const before = bootFacts(image);
    const disk = editImage(image);
    const names = diskRoot(image).map((e) => e.name);
    const free = freeClusters(image, clusterCount);

    const bigger = pattern(2048 * 5 + 7, 31);
    disk.writeFile('config.sys', bigger);
    assert.ok(disk.readFile('CONFIG.SYS').equals(bigger));
    assert.deepEqual(diskRoot(image).map((e) => e.name), names);
    assert.equal(entryOf(image, 'CONFIG.SYS').size, bigger.length);
    assert.equal(chainOf(image, entryOf(image, 'CONFIG.SYS').cluster).length, 6);
    assert.equal(freeClusters(image, clusterCount), free - 5);
    assertEdited(image, before);

    const smaller = Buffer.from('FILES=40\r\n');
    disk.writeFile('CONFIG.SYS', smaller);
    assert.ok(disk.readFile('CONFIG.SYS').equals(smaller));
    const entry = entryOf(image, 'CONFIG.SYS');
    assert.equal(entry.size, smaller.length);
    assert.equal(chainOf(image, entry.cluster).length, 1);
    assert.equal(freeClusters(image, clusterCount), free);
    const layout = layoutOf(image);
    assert.ok(image.subarray(layout.clusterAt(entry.cluster) + smaller.length, layout.clusterAt(entry.cluster) + 2048).every((b) => b === 0));
    assert.deepEqual(diskRoot(image).map((e) => e.name), names);
    assertEdited(image, before);

    disk.writeFile('CONFIG.SYS', Buffer.alloc(0));
    assert.equal(entryOf(image, 'CONFIG.SYS').cluster, 0);
    assert.equal(freeClusters(image, clusterCount), free + 1);
    assertEdited(image, before);
  });

  it('removes a tree, then makes the folder again and writes into it', () => {
    const { image, clusterCount } = dosDisk();
    const before = bootFacts(image);
    const disk = editImage(image);
    const jemm = entryOf(image, 'JEMM');
    const slot = diskRoot(image).findIndex((e) => e.name.startsWith('JEMM'));
    const owned = [
      ...chainOf(image, jemm.cluster),
      ...chainOf(image, entryOf(image, 'JEMM/JEMMEX.EXE').cluster),
      ...chainOf(image, entryOf(image, 'JEMM/JEMM386.EXE').cluster),
      ...chainOf(image, entryOf(image, 'JEMM/DOCS').cluster),
      ...chainOf(image, entryOf(image, 'JEMM/DOCS/README.TXT').cluster),
    ];
    const free = freeClusters(image, clusterCount);

    disk.removeTree('jemm');
    assert.equal(disk.exists('JEMM'), false);
    assert.equal(disk.list().some((e) => e.path.startsWith('JEMM')), false);
    assert.equal(diskRoot(image)[slot].name.charCodeAt(0), 0xe5);
    const layout = layoutOf(image);
    for (const cluster of owned) {
      assert.equal(image.readUInt16LE(layout.fatAt(0, cluster)), 0, `FAT 1 cluster ${cluster}`);
      assert.equal(image.readUInt16LE(layout.fatAt(1, cluster)), 0, `FAT 2 cluster ${cluster}`);
    }
    assert.equal(freeClusters(image, clusterCount), free + owned.length);
    assertEdited(image, before);

    disk.mkdir('Jemm');
    const note = pattern(2500, 12);
    disk.writeFile('JEMM/NOTE.TXT', note);
    assert.ok(disk.readFile('jemm\\note.txt').equals(note));
    assert.equal(diskRoot(image)[slot].name, 'JEMM       ');
    assert.equal(entryOf(image, 'JEMM').cluster, jemm.cluster);
    assertEdited(image, before);
  });

  it('gives a new directory "." and ".." entries, with ".." 0 under the root', () => {
    const { image } = dosDisk();
    const disk = editImage(image);
    disk.mkdir('NEW');
    disk.mkdir('NEW/INNER');
    const nested = (cluster) => dirEntries(image, cluster).filter((e) => e.name.startsWith('.'));
    const outer = entryOf(image, 'NEW');
    const inner = entryOf(image, 'NEW/INNER');
    assert.deepEqual(nested(outer.cluster).map((e) => [e.name, e.cluster]), [['.', outer.cluster], ['..', 0]]);
    assert.deepEqual(nested(inner.cluster).map((e) => [e.name, e.cluster]), [['.', inner.cluster], ['..', outer.cluster]]);
    assertClean(image);
  });

  it('grows a subdirectory by a zeroed cluster when it fills, even over stale data', () => {
    const { image, clusterCount } = dosDisk();
    const before = bootFacts(image);
    const disk = editImage(image);
    const free = freeClusters(image, clusterCount);
    disk.writeFile('STALE.BIN', Buffer.alloc(2048 * 6, 0xaa));
    disk.remove('STALE.BIN');
    assert.equal(freeClusters(image, clusterCount), free);

    // Empty files take no clusters, so the directory and its growth land on the stale ones.
    disk.mkdir('BIG');
    for (let i = 0; i < 150; i++) disk.writeFile(`BIG/F${String(i).padStart(3, '0')}.TXT`, Buffer.alloc(0));
    disk.writeFile('BIG/LAST.TXT', Buffer.from('last'));
    const big = entryOf(image, 'BIG');
    assert.equal(chainOf(image, big.cluster).length, 3);
    assert.equal(dirEntries(image, big.cluster).filter((e) => e.name.endsWith('.TXT')).length, 151);
    assert.equal(disk.list().filter((e) => e.path.startsWith('BIG/')).length, 151);
    assert.ok(disk.readFile('BIG/LAST.TXT').equals(Buffer.from('last')));
    assertEdited(image, before);
  });

  it('reuses the clusters it frees, lowest first', () => {
    const { image } = dosDisk();
    const disk = editImage(image);
    const old = chainOf(image, entryOf(image, 'DOS/EDIT.COM').cluster);
    assert.equal(old.length, 3);
    disk.remove('DOS/EDIT.COM');
    disk.writeFile('NEXT.BIN', pattern(2048 * 3, 13));
    assert.deepEqual(chainOf(image, entryOf(image, 'NEXT.BIN').cluster), old);

    const own = entryOf(image, 'COMMAND.COM');
    disk.writeFile('COMMAND.COM', pattern(2048 * 3, 14));
    assert.deepEqual(chainOf(image, entryOf(image, 'COMMAND.COM').cluster).slice(0, 1), [own.cluster]);
    assertClean(image);
  });

  it('refuses when there is no space and leaves the buffer as it was', () => {
    const { image, clusterCount } = dosDisk();
    const before = bootFacts(image);
    const disk = editImage(image);
    const free = freeClusters(image, clusterCount);
    const hash = sha256Buffer(image);

    assert.throws(() => disk.writeFile('HUGE.BIN', Buffer.alloc(free * 2048 + 1)), /no space/);
    assert.equal(sha256Buffer(image), hash);
    assert.throws(() => disk.writeFile('CONFIG.SYS', Buffer.alloc((free + 2) * 2048)), /no space/);
    assert.equal(sha256Buffer(image), hash);
    assert.ok(disk.readFile('CONFIG.SYS').equals(Buffer.from('FILES=30\r\n')));

    disk.writeFile('FULL.BIN', Buffer.alloc(free * 2048, 0x55));
    assert.equal(freeClusters(image, clusterCount), 0);
    assertEdited(image, before);

    const full = sha256Buffer(image);
    assert.throws(() => disk.mkdir('NOROOM'), /no space/);
    assert.throws(() => disk.writeFile('MORE.BIN', Buffer.alloc(1)), /no space/);
    assert.equal(sha256Buffer(image), full);
  });

  it('refuses to grow a full subdirectory when the disk is full', () => {
    const { image, clusterCount } = dosDisk();
    const disk = editImage(image);
    disk.mkdir('SUB');
    for (let i = 0; i < 62; i++) disk.writeFile(`SUB/F${i}.TXT`, Buffer.alloc(0));
    disk.writeFile('FULL.BIN', Buffer.alloc(freeClusters(image, clusterCount) * 2048));
    const hash = sha256Buffer(image);
    assert.throws(() => disk.writeFile('SUB/LAST.TXT', Buffer.alloc(0)), /no space/);
    assert.throws(() => disk.mkdir('SUB/DEEPER'), /no space/);
    assert.equal(sha256Buffer(image), hash);
    assertClean(image);
  });

  it('refuses when the root directory is full and leaves the buffer as it was', () => {
    const { image } = dosDisk({ rootFiller: 503 });
    assert.equal(diskRoot(image).length, 512);
    const before = bootFacts(image);
    const disk = editImage(image);
    const hash = sha256Buffer(image);

    assert.throws(() => disk.writeFile('NEW.TXT', Buffer.from('x')), /root directory is full/);
    assert.throws(() => disk.mkdir('NEWDIR'), /root directory is full/);
    assert.equal(sha256Buffer(image), hash);

    disk.writeFile('Z0.TXT', pattern(100, 15));
    assert.ok(disk.readFile('Z0.TXT').equals(pattern(100, 15)));
    disk.writeFile('JEMM/NEW.TXT', Buffer.from('x'));
    const slot = diskRoot(image).findIndex((e) => e.name.startsWith('Z7'));
    disk.remove('Z7.TXT');
    disk.writeFile('NEW.TXT', Buffer.from('x'));
    assert.equal(diskRoot(image)[slot].name, 'NEW     TXT');
    assertEdited(image, before);
  });

  it('keeps IO.SYS and MSDOS.SYS first, and the boot sectors untouched, through a cleanup like setup', () => {
    const { image } = dosDisk();
    const before = bootFacts(image);
    const disk = editImage(image);
    disk.removeTree('JEMM');
    disk.remove('CONFIG.ORG');
    disk.remove('AUTOEXEC.ORG');
    disk.writeFile('CONFIG.SYS', Buffer.from('DEVICE=HIMEM.SYS\r\nFILES=40\r\n'));
    disk.mkdir('JEMM');
    disk.writeFile('JEMM/CONFIG.SYS', pattern(7000, 16));
    assert.deepEqual(diskRoot(image).slice(0, 2).map((e) => e.name), ['IO      SYS', 'MSDOS   SYS']);
    assert.deepEqual(disk.list().map((e) => e.path).filter((p) => !p.includes('/') && !p.startsWith('DOS')).sort(),
      ['AUTOEXEC.BAT', 'COMMAND.COM', 'CONFIG.SYS', 'IO.SYS', 'JEMM', 'MSDOS.SYS']);
    assertEdited(image, before);
  });

  it('never rewrites an entry it was not asked about', () => {
    const { image } = dosDisk();
    const disk = editImage(image);
    const slots = () => diskRoot(image).map((e) => image.toString('hex', e.at, e.at + 32));
    const slotOf = (name) => diskRoot(image).findIndex((e) => e.name === name);
    const contents = () => new Map(disk.list().filter((e) => !e.isDir).map((e) => [e.path, sha256Buffer(disk.readFile(e.path))]));
    const before = slots();
    const filesBefore = contents();
    const named = [slotOf('CONFIG  SYS'), slotOf('AUTOEXECORG'), before.length];

    disk.writeFile('CONFIG.SYS', pattern(4000, 17));
    disk.mkdir('ADDED');
    disk.remove('AUTOEXEC.ORG');

    const after = slots();
    const changed = after.flatMap((raw, i) => (i >= before.length || raw !== before[i] ? [i] : []));
    assert.deepEqual(changed, named.sort((a, b) => a - b));
    const filesAfter = contents();
    for (const [path, hash] of filesBefore) {
      if (path === 'CONFIG.SYS' || path === 'AUTOEXEC.ORG') continue;
      assert.equal(filesAfter.get(path), hash, path);
    }
    assertClean(image);
  });

  it('deletes the long-name entries just before a deleted short entry, and only its own', () => {
    const { image } = buildHd({ files: [
      { path: 'ONE.TXT', bytes: Buffer.from('one') },
      { path: 'TWO.TXT', bytes: Buffer.from('two') },
      { path: 'THREE.TXT', bytes: Buffer.from('three') },
    ] });
    const layout = layoutOf(image);
    const slot = (i) => layout.rootStart + i * 32;
    const [one, two, three] = [0, 1, 2].map((i) => Buffer.from(image.subarray(slot(i), slot(i) + 32)));
    const checksum = (name11) => {
      let sum = 0;
      for (const c of Buffer.from(name11, 'latin1')) sum = (((sum & 1) ? 0x80 : 0) + (sum >> 1) + c) & 0xff;
      return sum;
    };
    const lfn = (order, sum) => {
      const entry = Buffer.alloc(32);
      entry[0] = order;
      entry[11] = 0x0f;
      entry[13] = sum;
      return entry;
    };
    const stray = lfn(0x41, checksum('NOTTHREE   '));
    const crafted = [one, lfn(0x42, checksum('TWO     TXT')), lfn(0x01, checksum('TWO     TXT')), two, stray, three];
    crafted.forEach((entry, i) => entry.copy(image, slot(i)));
    assert.deepEqual(readImage(image).list().map((e) => e.path), ['ONE.TXT', 'TWO.TXT', 'THREE.TXT']);

    const disk = editImage(image);
    disk.remove('two.txt');
    assert.deepEqual([1, 2, 3].map((i) => image[slot(i)]), [0xe5, 0xe5, 0xe5]);
    assert.equal(image[slot(4)], 0x41);
    disk.remove('THREE.TXT');
    assert.equal(image[slot(4)], 0x41, 'a long-name entry for another name stays');
    assert.equal(image[slot(5)], 0xe5);
    assert.equal(image[slot(0)], one[0]);
    assert.deepEqual(disk.list().map((e) => e.path), ['ONE.TXT']);
    assertClean(image);
  });

  it('stamps new entries from `date`, and keeps a replaced entry\'s creation date', () => {
    const word = (year, month, day) => ((year - 1980) << 9) | (month << 5) | day;
    const stampsOf = (e) => ({ create: e.stamps.slice(0, 2), access: e.stamps[2], write: e.stamps.slice(3) });

    const plain = dosDisk().image;
    editImage(plain).writeFile('PLAIN.TXT', Buffer.from('p'));
    assert.deepEqual(entryOf(plain, 'PLAIN.TXT').stamps, [0x6000, 0x2021, 0x2021, 0x6000, 0x2021]);

    const { image } = dosDisk();
    const when = new Date(2001, 8, 9, 10, 20, 30);
    const date = word(2001, 9, 9);
    const time = (10 << 11) | (20 << 5) | 15;
    const disk = editImage(image, { date: when });
    disk.mkdir('STAMPED');
    disk.writeFile('STAMPED/A.TXT', Buffer.from('a'));
    assert.deepEqual(entryOf(image, 'STAMPED').stamps, [time, date, date, time, date]);
    assert.deepEqual(entryOf(image, 'STAMPED/A.TXT').stamps, [time, date, date, time, date]);

    const created = stampsOf(entryOf(image, 'CONFIG.SYS')).create;
    disk.writeFile('CONFIG.SYS', Buffer.from('FILES=99\r\n'));
    assert.deepEqual(stampsOf(entryOf(image, 'CONFIG.SYS')), { create: created, access: date, write: [time, date] });
    assert.throws(() => editImage(image, { date: new Date('nope') }), /valid Date/);
    assert.throws(() => editImage(image, { date: new Date(1975, 0, 1) }), /1980/);
  });

  it('rejects bad names, missing parents and wrong kinds of target without changing a byte', () => {
    const { image } = dosDisk();
    const disk = editImage(image);
    const hash = sha256Buffer(image);
    const bytes = Buffer.from('x');
    const cases = [
      [() => disk.writeFile('LONGFILENAME.TXT', bytes), /Invalid 8\.3 name "LONGFILENAME\.TXT"/],
      [() => disk.writeFile('JEMM/BAD*.TXT', bytes), /Invalid 8\.3 name/],
      [() => disk.writeFile('DOS//A.TXT', bytes), /empty path segment/],
      [() => disk.writeFile('', bytes), /empty path segment/],
      [() => disk.writeFile('..', bytes), /reserved name/],
      [() => disk.writeFile('NOPE/A.TXT', bytes), /directory NOPE not found/],
      [() => disk.writeFile('CONFIG.SYS/A.TXT', bytes), /CONFIG\.SYS is not a directory/],
      [() => disk.writeFile('DOS', bytes), /is a directory/],
      [() => disk.writeFile('A.TXT', 'text'), /must be a Buffer/],
      [() => disk.writeFile(null, bytes), /path must be a string/],
      [() => disk.mkdir('NOPE/SUB'), /directory NOPE not found/],
      [() => disk.mkdir('DOS'), /already exists/],
      [() => disk.mkdir('CONFIG.SYS'), /already exists/],
      [() => disk.mkdir('TOOLONGNAME'), /Invalid 8\.3 name/],
      [() => disk.remove('NOPE.TXT'), /not found/],
      [() => disk.remove('JEMM'), /directory is not empty/],
      [() => disk.remove('JEMM/DOCS'), /directory is not empty/],
      [() => disk.remove('NOPE/A.TXT'), /directory NOPE not found/],
      [() => disk.removeTree('NOPE'), /not found/],
      [() => disk.removeTree('CONFIG.SYS'), /is not a directory/],
      [() => disk.removeTree('JEMM/BAD*'), /Invalid 8\.3 name/],
    ];
    for (const [call, message] of cases) {
      assert.throws(call, message);
      assert.equal(sha256Buffer(image), hash, String(message));
    }
  });

  it('removes an empty directory with remove', () => {
    const { image, clusterCount } = dosDisk();
    const before = bootFacts(image);
    const disk = editImage(image);
    const free = freeClusters(image, clusterCount);
    disk.mkdir('EMPTY');
    disk.remove('empty');
    assert.equal(disk.exists('EMPTY'), false);
    assert.equal(freeClusters(image, clusterCount), free);
    assertEdited(image, before);
  });

  it('reads the current state, and writes through the buffer it was given', () => {
    const { image } = dosDisk();
    const disk = editImage(new Uint8Array(image.buffer, image.byteOffset, image.length));
    assert.equal(disk.exists('NEW.TXT'), false);
    disk.writeFile('NEW.TXT', Buffer.from('new'));
    assert.equal(disk.exists('new.txt'), true);
    assert.equal(readImage(image).readFile('NEW.TXT').toString(), 'new');
    assert.ok(disk.list().some((e) => e.path === 'NEW.TXT' && e.size === 3));
    disk.remove('NEW.TXT');
    assert.equal(disk.exists('NEW.TXT'), false);
    assertClean(image);
  });

  it('needs a FAT16 hard-disk image', () => {
    const floppy = buildFloppy({ files: [{ path: 'A.TXT', bytes: Buffer.from('a') }] }).image;
    const floppyHash = sha256Buffer(floppy);
    assert.throws(() => editImage(floppy), /editImage needs a FAT16 hard-disk image/);
    assert.equal(sha256Buffer(floppy), floppyHash);

    const { image } = dosDisk();
    const fat32 = Buffer.from(image);
    fat32.writeUInt16LE(0, PART + 0x11);
    assert.throws(() => editImage(fat32), /editImage needs a FAT16 hard-disk image/);
    const fat32Type = Buffer.from(image);
    fat32Type[0x1be + 4] = 0x0b;
    assert.throws(() => editImage(fat32Type), /editImage needs a FAT16 hard-disk image/);
    assert.throws(() => editImage(image, { partition: 1 }), /editImage needs a FAT16 hard-disk image/);
    assert.throws(() => editImage('not a buffer'), /must be a Buffer/);
  });
});
