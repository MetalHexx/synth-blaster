import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { editImage, readImage } from '../lib/fat.mjs';
import { alive, seedEnv, waitFor } from './vmenv.mjs';

let s;
beforeEach(() => {
  s = seedEnv('synblast-disk-');
});
afterEach(() => s.cleanup());

const dOf = (name) => s.paths.vm(name).dImg;
const dImage = (name) => readImage(fs.readFileSync(dOf(name)));
const readD = (name, where) => dImage(name).readFile(where);
const dHash = (name) => crypto.createHash('sha256').update(fs.readFileSync(dOf(name))).digest('hex');
const hostFile = (name, bytes) => {
  const file = path.join(s.tmp, name);
  fs.writeFileSync(file, bytes);
  return file;
};

const create = (name) => {
  const result = s.synblast('vm', 'create', name);
  assert.equal(result.code, 0, result.stderr);
};

async function startVm(name) {
  const result = s.synblast('vm', 'run', name);
  assert.equal(result.code, 0, result.stderr);
  await s.fakeRecord();
}

async function stopVm(name) {
  const { pid } = JSON.parse(fs.readFileSync(s.paths.vm(name).pid, 'utf8'));
  process.kill(pid);
  await waitFor(() => !alive(pid), { what: `pid ${pid} to exit` });
}

/** Writes a file on D: the way DOS would, straight into the image. */
function dosWrites(name, where, bytes) {
  const buf = fs.readFileSync(dOf(name));
  editImage(buf).writeFile(where, bytes);
  fs.writeFileSync(dOf(name), buf);
}

describe('disk help', () => {
  test('the noun and each verb describe themselves', () => {
    const noun = s.synblast('disk');
    assert.equal(noun.code, 0, noun.stderr);
    for (const verb of ['deploy', 'show', 'fetch', 'add']) {
      assert.match(noun.stdout, new RegExp(`^  ${verb} `, 'm'), verb);
      const help = s.synblast('disk', verb, '--help');
      assert.equal(help.code, 0, `${verb}: ${help.stderr}`);
      assert.match(help.stdout, new RegExp(`Usage: synblast disk ${verb}`), verb);
    }
    assert.match(s.synblast('disk', 'add', '--help').stdout, /--to <DIR>/);
    assert.match(s.synblast('disk', 'fetch', '--help').stdout, /--out <DIR>/);
  });
});

describe('disk deploy', () => {
  test('a named machine must be created; a created one gets its D: with its own BLASTER', () => {
    const before = s.synblast('disk', 'deploy', 'sb15-msdos');
    assert.equal(before.code, 1);
    assert.match(before.stderr, /sb15-msdos is not created/);
    assert.match(before.stderr, /synblast vm create sb15-msdos/);

    create('sb15-msdos');
    fs.rmSync(dOf('sb15-msdos'));
    const result = s.synblast('disk', 'deploy', 'sb15-msdos');
    assert.equal(result.code, 0, result.stderr);
    assert.match(readD('sb15-msdos', 'ENV/BOOT.BAT').toString('latin1'), /SET BLASTER=A220 I5 D1 T1\r\n/);
  });

  test('deploying every machine rebuilds each D:, dropping files added by hand', () => {
    create('sb15-msdos');
    create('sb20-msdos');
    assert.equal(s.synblast('disk', 'add', 'sb20-msdos', hostFile('hello.txt', 'hi')).code, 0);
    const result = s.synblast('disk', 'deploy');
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout + result.stderr, /deployed D: for sb15-msdos/);
    assert.equal(dImage('sb20-msdos').exists('HELLO.TXT'), false);
    assert.match(readD('sb20-msdos', 'ENV/BOOT.BAT').toString('latin1'), /SET BLASTER=A220 I5 D1 T3\r\n/);
  });

  test('a running machine is refused when named and skipped with a warning when deploying all', async () => {
    create('sb15-msdos');
    create('sb20-msdos');
    await startVm('sb15-msdos');
    const running = dHash('sb15-msdos');

    const named = s.synblast('disk', 'deploy', 'sb15-msdos');
    assert.equal(named.code, 1);
    assert.match(named.stderr, /sb15-msdos is running\. Quit 86Box first\./);

    assert.equal(s.synblast('disk', 'add', 'sb20-msdos', hostFile('hello.txt', 'hi')).code, 0);
    const all = s.synblast('disk', 'deploy');
    assert.equal(all.code, 0, all.stderr);
    assert.match(all.stdout + all.stderr, /sb15-msdos is running, so its D: was not deployed/);
    assert.equal(dHash('sb15-msdos'), running, 'the running machine keeps its D:');
    assert.equal(dImage('sb20-msdos').exists('HELLO.TXT'), false, 'the stopped machine was deployed');
    await stopVm('sb15-msdos');
  });
});

describe('disk show', () => {
  test('lists D: as it is, DOS writes included, and takes a folder or a file', () => {
    create('sb15-msdos');
    dosWrites('sb15-msdos', 'LAB/RESULT.TXT', Buffer.from('from dos'));
    const all = s.json('disk', 'show', 'sb15-msdos').envelope.data.entries.map((e) => e.path);
    assert.ok(all.includes('ENV/BOOT.BAT'));
    assert.ok(all.includes('LAB/RESULT.TXT'));

    const folder = s.json('disk', 'show', 'sb15-msdos', 'D:\\LAB').envelope.data.entries.map((e) => e.path);
    assert.ok(folder.includes('LAB/RESULT.TXT'));
    assert.ok(folder.every((p) => p === 'LAB' || p.startsWith('LAB/')));

    const missing = s.synblast('disk', 'show', 'sb15-msdos', 'NOPE');
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /NOPE is not on sb15-msdos's D:/);
  });

  test('refuses while the machine runs', async () => {
    create('sb15-msdos');
    await startVm('sb15-msdos');
    const result = s.synblast('disk', 'show', 'sb15-msdos');
    assert.equal(result.code, 1);
    assert.match(result.stderr, /sb15-msdos is running/);
    await stopVm('sb15-msdos');
  });
});

describe('disk add', () => {
  test('puts a host file on D: in a folder it creates, keeping what DOS wrote', () => {
    create('sb15-msdos');
    dosWrites('sb15-msdos', 'LAB/RESULT.TXT', Buffer.from('from dos'));
    const boot = readD('sb15-msdos', 'ENV/BOOT.BAT');

    const added = s.json('disk', 'add', 'sb15-msdos', hostFile('run.bat', '@ECHO OFF\r\n'), '--to', 'env');
    assert.equal(added.code, 0, added.stderr);
    assert.deepEqual(added.envelope.data, { vm: 'sb15-msdos', path: 'ENV/RUN.BAT', size: 11, replaced: false });
    assert.equal(readD('sb15-msdos', 'ENV/RUN.BAT').toString('latin1'), '@ECHO OFF\r\n');
    assert.ok(readD('sb15-msdos', 'ENV/BOOT.BAT').equals(boot));
    assert.equal(readD('sb15-msdos', 'LAB/RESULT.TXT').toString(), 'from dos');

    const nested = s.synblast('disk', 'add', 'sb15-msdos', hostFile('hello.txt', 'hi'), '--to', 'D:\\LAB\\TOOLS');
    assert.equal(nested.code, 0, nested.stderr);
    assert.equal(readD('sb15-msdos', 'LAB/TOOLS/HELLO.TXT').toString(), 'hi');
  });

  test('replacing a file of the same name keeps one copy with the new bytes', () => {
    create('sb15-msdos');
    s.synblast('disk', 'add', 'sb15-msdos', hostFile('run.bat', 'old'), '--to', 'ENV');
    const again = s.json('disk', 'add', 'sb15-msdos', hostFile('run.bat', 'new bytes'), '--to', 'ENV');
    assert.equal(again.code, 0, again.stderr);
    assert.equal(again.envelope.data.replaced, true);
    assert.equal(readD('sb15-msdos', 'ENV/RUN.BAT').toString(), 'new bytes');
    assert.equal(dImage('sb15-msdos').list().filter((e) => e.path === 'ENV/RUN.BAT').length, 1);
  });

  test('refuses names that are not 8.3, folder traversal, and a full D: which stays unchanged', () => {
    create('sb15-msdos');
    const before = dHash('sb15-msdos');

    const longName = s.synblast('disk', 'add', 'sb15-msdos', hostFile('longername.text', 'x'));
    assert.equal(longName.code, 1);
    assert.match(longName.stderr, /8\.3/);

    const dots = s.synblast('disk', 'add', 'sb15-msdos', hostFile('run.bat', 'x'), '--to', '..');
    assert.equal(dots.code, 1);
    assert.match(dots.stderr, /\.\. are not allowed on D:/);

    const full = s.synblast('disk', 'add', 'sb15-msdos', hostFile('big.bin', Buffer.alloc(70 * 1024 * 1024, 1)));
    assert.equal(full.code, 1);
    assert.match(full.stderr, /cannot add BIG\.BIN to sb15-msdos's D:/);
    assert.equal(dHash('sb15-msdos'), before, 'D: is unchanged');
    assert.deepEqual(fs.readdirSync(path.dirname(dOf('sb15-msdos'))).filter((n) => n.endsWith('.tmp')), []);
  });

  test('refuses while the machine runs', async () => {
    create('sb15-msdos');
    await startVm('sb15-msdos');
    const before = dHash('sb15-msdos');
    const result = s.synblast('disk', 'add', 'sb15-msdos', hostFile('run.bat', 'x'));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /sb15-msdos is running/);
    assert.equal(dHash('sb15-msdos'), before);
    await stopVm('sb15-msdos');
  });
});

describe('disk fetch', () => {
  test('copies a file or a folder off D:, with the D: path kept below --out, in either path form', () => {
    create('sb15-msdos');
    dosWrites('sb15-msdos', 'LAB/RESULT.TXT', Buffer.from('from dos'));
    const out = path.join(s.tmp, 'out');

    const file = s.json('disk', 'fetch', 'sb15-msdos', 'D:\\LAB\\RESULT.TXT', '--out', out);
    assert.equal(file.code, 0, file.stderr);
    assert.equal(fs.readFileSync(path.join(out, 'LAB', 'RESULT.TXT'), 'utf8'), 'from dos');

    const folder = s.synblast('disk', 'fetch', 'sb15-msdos', 'env', '--out', path.join(s.tmp, 'folder'));
    assert.equal(folder.code, 0, folder.stderr);
    assert.ok(fs.existsSync(path.join(s.tmp, 'folder', 'ENV', 'BOOT.BAT')));
  });

  test('skips a name on D: that would leave the output folder, and copies the rest', () => {
    create('sb15-msdos');
    dosWrites('sb15-msdos', 'LAB/RESULT.TXT', Buffer.from('from dos'));
    dosWrites('sb15-msdos', 'LAB/AAAAAAAA.TXT', Buffer.from('escaped'));
    // DOS refuses this name, so it goes straight into the directory entry.
    const buf = fs.readFileSync(dOf('sb15-msdos'));
    buf.write('..\\..\\X TXT', buf.indexOf('AAAAAAAATXT'), 'latin1');
    fs.writeFileSync(dOf('sb15-msdos'), buf);

    const out = path.join(s.tmp, 'out');
    const result = s.synblast('disk', 'fetch', 'sb15-msdos', 'LAB', '--out', out);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stderr, /skipped .*X\.TXT/);
    assert.equal(fs.readFileSync(path.join(out, 'LAB', 'RESULT.TXT'), 'utf8'), 'from dos');
    assert.equal(fs.existsSync(path.join(s.tmp, 'X.TXT')), false);
  });

  test('refuses a path that is missing, the whole disk, or a traversal, and refuses while running', async () => {
    create('sb15-msdos');
    const out = path.join(s.tmp, 'out');
    assert.match(s.synblast('disk', 'fetch', 'sb15-msdos', 'NOPE.TXT', '--out', out).stderr, /NOPE\.TXT is not on sb15-msdos's D:/);
    assert.match(s.synblast('disk', 'fetch', 'sb15-msdos', 'D:', '--out', out).stderr, /not the whole disk/);
    assert.match(s.synblast('disk', 'fetch', 'sb15-msdos', '../ENV', '--out', out).stderr, /\.\. are not allowed/);
    assert.equal(fs.existsSync(out), false);

    await startVm('sb15-msdos');
    const running = s.synblast('disk', 'fetch', 'sb15-msdos', 'ENV', '--out', out);
    assert.equal(running.code, 1);
    assert.match(running.stderr, /sb15-msdos is running/);
    await stopVm('sb15-msdos');
  });
});
