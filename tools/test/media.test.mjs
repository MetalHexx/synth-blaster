import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { sha256File } from '../lib/download.mjs';
import { FLOPPY_BYTES } from '../lib/media.mjs';
import { alive, seedEnv, snapshotTree, waitFor, writeFile } from './vmenv.mjs';

let s;
beforeEach(() => {
  s = seedEnv('synblast-media-');
});
afterEach(() => s.cleanup());

const DISKS = ['DISK1.IMA', 'DISK2.IMA', 'DISK3.IMA'];
const floppy = (fill, bytes = FLOPPY_BYTES) => Buffer.alloc(bytes, fill);
const source = (name = 'src') => path.join(s.tmp, name);

/** Three images that sort a, b, C by lower-cased name (not by raw code unit), each filled with its disk number. */
function makeSource(dir = source()) {
  writeFile(path.join(dir, 'b.IMG'), floppy(2));
  writeFile(path.join(dir, 'a.ima'), floppy(1));
  writeFile(path.join(dir, 'C.Img'), floppy(3));
  writeFile(path.join(dir, 'readme.txt'), 'ignored');
  return dir;
}
const imported = (name) => path.join(s.paths.media.msdos622, name);
const addArgs = (dir, ...more) => ['media', 'add', 'msdos622', dir, ...more];
const isFilledWith = (file, byte) => fs.readFileSync(file).every((b) => b === byte);
const stop = async (name) => {
  const { pid } = JSON.parse(fs.readFileSync(s.paths.vm(name).pid, 'utf8'));
  process.kill(pid);
  await waitFor(() => !alive(pid), { what: 'the fake to exit' });
};

describe('media add', () => {
  test('help shows --preview and --yes', () => {
    const help = s.synblast('media', 'add', '--help');
    assert.equal(help.code, 0, help.stderr);
    assert.match(help.stdout, /--preview/);
    assert.match(help.stdout, /--yes/);
  });

  test('the help examples keep the backslashes of their Windows path', () => {
    const { stdout } = s.synblast('media', 'add', '--help');
    const example = 'synblast media add msdos622 C:\\isos\\msdos622';
    for (const line of [`${example} --preview`, example]) assert.ok(stdout.split(/\r?\n/).includes(`  ${line}`), stdout);
  });

  test('imports the three images in file-name order as DISK1 to DISK3 and leaves the sources alone', () => {
    const dir = makeSource();
    const before = snapshotTree(dir);
    const result = s.json(...addArgs(dir));
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(
      result.envelope.data.files.map((f) => [path.basename(f.source), f.name, f.bytes]),
      [['a.ima', 'DISK1.IMA', FLOPPY_BYTES], ['b.IMG', 'DISK2.IMA', FLOPPY_BYTES], ['C.Img', 'DISK3.IMA', FLOPPY_BYTES]],
    );
    assert.equal(result.envelope.data.replaced, false);
    assert.deepEqual(fs.readdirSync(s.paths.media.msdos622).sort(), DISKS);
    DISKS.forEach((name, i) => assert.ok(isFilledWith(imported(name), i + 1), name));
    assert.deepEqual(snapshotTree(dir), before);
    assert.deepEqual(fs.readdirSync(s.paths.media.dir), ['msdos622']);
  });

  test('an unknown kind is a usage error listing the kinds', () => {
    const result = s.synblast('media', 'add', 'msdos7', makeSource());
    assert.equal(result.code, 2);
    assert.match(result.stderr, /msdos622/);
  });

  test('a wrong count, a wrong size and an unreadable folder fail and leave the home unchanged', () => {
    const before = snapshotTree(s.home);

    const two = source('two');
    writeFile(path.join(two, 'a.ima'), floppy(1));
    writeFile(path.join(two, 'b.ima'), floppy(2));
    const count = s.synblast(...addArgs(two));
    assert.equal(count.code, 1);
    assert.match(count.stderr, /found 2.*a\.ima.*b\.ima/);

    const small = makeSource(source('small'));
    writeFile(path.join(small, 'b.IMG'), floppy(2, 1000));
    const size = s.synblast(...addArgs(small));
    assert.equal(size.code, 1);
    assert.match(size.stderr, /b\.IMG.*1000.*1474560/);

    const missing = s.synblast(...addArgs(source('nope')));
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /cannot read/);

    assert.deepEqual(snapshotTree(s.home), before);
  });

  test('--preview validates and writes nothing, for a first import and a replacement', () => {
    const dir = makeSource();
    const empty = snapshotTree(s.home);
    const first = s.json(...addArgs(dir, '--preview'));
    assert.equal(first.code, 0, first.stderr);
    assert.equal(first.envelope.data.replaced, false);
    assert.deepEqual(snapshotTree(s.home), empty);

    assert.equal(s.synblast(...addArgs(dir)).code, 0);
    const full = snapshotTree(s.home);
    const again = s.json(...addArgs(dir, '--preview'));
    assert.equal(again.code, 0, again.stderr);
    assert.equal(again.envelope.data.replaced, true);
    assert.deepEqual(snapshotTree(s.home), full);

    const bad = makeSource(source('bad'));
    fs.rmSync(path.join(bad, 'a.ima'));
    assert.equal(s.synblast(...addArgs(bad, '--preview')).code, 1);
    assert.deepEqual(snapshotTree(s.home), full);
  });

  test('replacing an imported set needs --yes, and the old set stays until then', () => {
    assert.equal(s.synblast(...addArgs(makeSource())).code, 0);
    const next = source('next');
    writeFile(path.join(next, '1.ima'), floppy(7));
    writeFile(path.join(next, '2.ima'), floppy(8));
    writeFile(path.join(next, '3.ima'), floppy(9));

    const before = snapshotTree(s.home);
    const refused = s.synblast(...addArgs(next));
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /--yes/);
    assert.deepEqual(snapshotTree(s.home), before);

    const result = s.json(...addArgs(next, '--yes'));
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.envelope.data.replaced, true);
    DISKS.forEach((name, i) => assert.ok(isFilledWith(imported(name), i + 7), name));
    assert.deepEqual(fs.readdirSync(s.paths.media.dir), ['msdos622']);
  });

  test("importing from the lab's own folder keeps the files", async () => {
    assert.equal(s.synblast(...addArgs(makeSource())).code, 0);
    const hashes = () => Promise.all(DISKS.map((name) => sha256File(imported(name))));
    const before = await hashes();
    const result = s.synblast(...addArgs(s.paths.media.msdos622, '--yes'));
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(await hashes(), before);
    assert.deepEqual(fs.readdirSync(s.paths.media.dir), ['msdos622']);
  });
});

describe('vm run --install', () => {
  const vm = () => s.paths.vm('mirror-msdos');
  const importFloppies = () => assert.equal(s.synblast(...addArgs(makeSource())).code, 0);

  test('--help shows --install', () => {
    assert.match(s.synblast('vm', 'run', '--help').stdout, /--install/);
  });

  test('boots on a blank C: of the profile size with DISK1 in A:, no D: and no MIDI', async () => {
    importFloppies();
    s.env.FAKEMIDI_INPUTS = JSON.stringify(['synblast']);
    const result = s.json('vm', 'run', 'mirror-msdos', '--install');
    assert.equal(result.code, 0, result.stderr);
    const record = await s.fakeRecord();
    const data = result.envelope.data;
    assert.equal(data.install, true);
    assert.equal(data.midiIn, null);
    assert.equal(data.pid, record.pid);
    assert.deepEqual(data.floppies, DISKS.map((name) => path.join(vm().floppy, name)));
    assert.ok(result.stderr.includes('let it reach C:\\>.'), result.stderr);

    assert.equal(fs.statSync(vm().cImg).size, 260 * 16 * 63 * 512);
    const head = Buffer.alloc(4096);
    const fd = fs.openSync(vm().cImg, 'r');
    fs.readSync(fd, head, 0, head.length, 0);
    fs.closeSync(fd);
    assert.ok(head.every((b) => b === 0));
    assert.equal(fs.existsSync(vm().dImg), false);
    assert.ok(fs.statSync(vm().nvr).isDirectory());
    data.floppies.forEach((file, i) => assert.ok(isFilledWith(file, i + 1), file));

    const cfg = fs.readFileSync(vm().cfg, 'utf8');
    assert.match(cfg, /^fdd_01_fn = floppy\/DISK1\.IMA$/m);
    assert.match(cfg, /^hdd_01_fn = c\.img$/m);
    assert.doesNotMatch(cfg, /hdd_02|midi_input/);
  });

  test('an existing C: keeps its bytes', async () => {
    assert.equal(s.synblast('vm', 'create', 'mirror-msdos').code, 0);
    importFloppies();
    const before = await sha256File(vm().cImg);
    const result = s.synblast('vm', 'run', 'mirror-msdos', '--install');
    assert.equal(result.code, 0, result.stderr);
    await s.fakeRecord();
    assert.equal(await sha256File(vm().cImg), before);
  });

  test('a second run keeps an altered floppy copy and warns', async () => {
    importFloppies();
    assert.equal(s.synblast('vm', 'run', 'mirror-msdos', '--install').code, 0);
    await s.fakeRecord();
    await stop('mirror-msdos');

    const copy = path.join(vm().floppy, 'DISK2.IMA');
    fs.writeFileSync(copy, floppy(99));
    const again = s.synblast('vm', 'run', 'mirror-msdos', '--install');
    assert.equal(again.code, 0, again.stderr);
    assert.match(again.stderr, /DISK2\.IMA/);
    assert.doesNotMatch(again.stderr, /DISK1\.IMA|DISK3\.IMA/);
    assert.ok(isFilledWith(copy, 99));
  });

  test('is refused for another machine, with no floppies, with --midi, and while the machine runs', async () => {
    const other = s.synblast('vm', 'run', 'sb15-msdos', '--install');
    assert.equal(other.code, 1);
    assert.match(other.stderr, /mirror-msdos/);

    const none = s.synblast('vm', 'run', 'mirror-msdos', '--install');
    assert.equal(none.code, 1);
    assert.match(none.stderr, /synblast media add msdos622 <folder>/);
    assert.equal(fs.existsSync(vm().dir), false);

    importFloppies();
    const midi = s.synblast('vm', 'run', 'mirror-msdos', '--install', '--midi', 'x');
    assert.equal(midi.code, 2);
    assert.equal(fs.existsSync(vm().dir), false);

    assert.equal(s.synblast('vm', 'run', 'mirror-msdos', '--install').code, 0);
    await s.fakeRecord();
    const running = s.synblast('vm', 'run', 'mirror-msdos', '--install');
    assert.equal(running.code, 1);
    assert.match(running.stderr, /is running/);
  });
});
