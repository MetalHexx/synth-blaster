import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { sha256Buffer } from '../lib/download.mjs';
import { buildImage, checkImage, readImage, toCrlf } from '../lib/fat.mjs';
import { repoRoot } from '../lib/paths.mjs';
import { seedEnv, snapshotTree, writeFile } from './vmenv.mjs';

const NVR = ['mirror-msdos', 'mirror-freedos', 'slow-386sx', 'ega-msdos', 'hercules-msdos'];
const MACHINES = ['ega-msdos', 'hercules-msdos', 'mirror-freedos', 'mirror-msdos', 'sb15-msdos', 'sb20-msdos', 'sbpro2-msdos', 'slow-386sx'];
const GEOMETRY = { cylinders: 260, heads: 16, sectorsPerTrack: 63 };
const dosFile = (name) => fs.readFileSync(path.join(repoRoot(), 'env', 'dos', 'msdos622', name));

/** ReBeep's saved MS-DOS disk as it is today: MS-DOS's files plus ReBeep's Jemm, startup files and `.ORG` copies. */
function reBeepDisk(extra = []) {
  const text = (name) => ({ path: name, bytes: Buffer.from(`rebeep ${name}`) });
  const { image } = buildImage({
    geometry: { cylinders: 20 },
    clusterSize: 512,
    label: 'MSDOS622',
    bootFiles: ['IO.SYS', 'MSDOS.SYS'],
    files: [
      text('IO.SYS'),
      text('MSDOS.SYS'),
      text('COMMAND.COM'),
      text('WINA20.386'),
      text('DOS/EDIT.COM'),
      text('JEMM/JEMMEX.EXE'),
      text('JEMM/JEMM386.EXE'),
      text('JEMM/JLOAD.EXE'),
      text('JEMM/QPIEMU.DLL'),
      text('CONFIG.SYS'),
      text('AUTOEXEC.BAT'),
      text('CONFIG.ORG'),
      text('AUTOEXEC.ORG'),
      ...extra.map(text),
    ],
  });
  return image;
}

/** Writes a fake ReBeep home and gives every file a fixed old mtime. Returns its disk image. */
function makeRebeep(root, { image = reBeepDisk(), nvr = NVR } = {}) {
  const baseline = path.join(root, 'baselines', 'mirror-msdos');
  writeFile(path.join(baseline, 'c.img'), image);
  writeFile(
    path.join(baseline, 'meta.json'),
    JSON.stringify({ vm: 'mirror-msdos', createdAt: '2026-11-18T13:42:31.857Z', geometry: GEOMETRY, size: image.length, sha256: sha256Buffer(image) }),
  );
  for (const name of nvr) writeFile(path.join(root, 'baselines', name, 'nvr', `${name}.nvr`), `rebeep-bios-${name}`);
  const old = new Date('2026-01-01T00:00:00Z');
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, e.name);
      if (e.isDirectory()) walk(file);
      else fs.utimesSync(file, old, old);
    }
  };
  walk(root);
  return image;
}

/** Hash and mtime of every file under `dir`. */
function stamps(dir) {
  const out = {};
  const walk = (abs, rel) => {
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const next = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(abs, e.name), next);
      else {
        const file = path.join(abs, e.name);
        out[next] = { sha: sha256Buffer(fs.readFileSync(file)), mtime: fs.statSync(file).mtimeMs };
      }
    }
  };
  walk(dir, '');
  return out;
}

let s;
let rebeep;
const seedFile = (...parts) => path.join(s.paths.seed.dir, ...parts);
const setup = (...args) => s.json('env', 'setup', '--from', rebeep, ...args);
const plain = (...args) => s.synblast('env', 'setup', '--from', rebeep, ...args);

beforeEach(() => {
  s = seedEnv('synblast-setup-');
  fs.rmSync(s.paths.seed.dir, { recursive: true, force: true });
  const jemm = s.paths.tool('jemm', '5.87');
  writeFile(path.join(jemm, 'JEMMEX.EXE'), 'pinned jemmex');
  writeFile(path.join(jemm, 'extras', 'jemm386.exe'), 'pinned jemm386');
  rebeep = path.join(s.tmp, 'rebeep');
  const builder = path.join(s.tmp, 'freedos-builder.mjs');
  fs.writeFileSync(builder, 'export async function buildFreedosC() { return { image: Buffer.from("built freedos c"), warnings: [] }; }\n');
  s.env.SYNBLAST_FREEDOS_BUILDER = builder;
});
afterEach(() => s.cleanup());

describe('env setup', () => {
  test('the verb describes itself and its options', () => {
    const help = s.synblast('env', 'setup', '--help');
    assert.equal(help.code, 0, help.stderr);
    for (const flag of ['--from', '--force', '--preview', '--yes']) assert.match(help.stdout, new RegExp(flag));
  });

  test('copies the disk without touching ReBeep, cleans it, adds ours and creates every machine', () => {
    const source = reBeepDisk();
    makeRebeep(rebeep, { image: source });
    const before = stamps(rebeep);

    const result = setup();
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(stamps(rebeep), before, 'every file of ReBeep keeps its bytes and its mtime');

    const image = fs.readFileSync(s.paths.seed.cImg);
    assert.equal(checkImage(image).ok, true);
    const disk = readImage(image);
    const paths = disk.list().map((e) => e.path);
    for (const gone of ['CONFIG.ORG', 'AUTOEXEC.ORG', 'JEMM/JLOAD.EXE', 'JEMM/QPIEMU.DLL']) assert.ok(!paths.includes(gone), `${gone} is gone`);
    assert.deepEqual(paths.slice(0, 2), ['IO.SYS', 'MSDOS.SYS']);
    assert.deepEqual(disk.list().filter((e) => e.path.startsWith('JEMM/')).map((e) => e.path).sort(), ['JEMM/JEMM386.EXE', 'JEMM/JEMMEX.EXE']);
    assert.deepEqual(disk.readFile('CONFIG.SYS'), toCrlf(dosFile('CONFIG.SYS')));
    assert.deepEqual(disk.readFile('AUTOEXEC.BAT'), toCrlf(dosFile('AUTOEXEC.BAT')));
    assert.equal(disk.readFile('JEMM/JEMMEX.EXE').toString(), 'pinned jemmex');
    assert.equal(disk.readFile('JEMM/JEMM386.EXE').toString(), 'pinned jemm386');
    assert.equal(disk.readFile('COMMAND.COM').toString(), 'rebeep COMMAND.COM', "MS-DOS's own files are kept");

    const meta = JSON.parse(fs.readFileSync(s.paths.seed.meta, 'utf8'));
    assert.equal(meta.source.sha256, sha256Buffer(source));
    assert.equal(meta.sha256, sha256Buffer(image));
    assert.deepEqual(meta.geometry, GEOMETRY);
    assert.deepEqual(meta.nvr, [...NVR].sort());
    assert.deepEqual(meta.tools, { '86box': '6.0', '86box-roms': '6.0', jemm: '5.87' });
    assert.ok(!JSON.stringify(meta).includes(s.tmp), 'no host paths in the meta');
    for (const name of NVR) assert.equal(fs.readFileSync(seedFile('nvr', name, `${name}.nvr`), 'utf8'), `rebeep-bios-${name}`);
    assert.ok(!fs.existsSync(`${s.paths.seed.dir}.new`) && !fs.existsSync(`${s.paths.seed.dir}.old`));

    assert.deepEqual([...result.envelope.data.created].sort(), MACHINES);
    for (const name of MACHINES.filter((n) => n !== 'mirror-freedos')) {
      assert.deepEqual(fs.readFileSync(s.paths.vm(name).cImg), image, `${name} starts from the seed disk`);
    }
    assert.equal(fs.readFileSync(s.paths.vm('mirror-freedos').cImg, 'utf8'), 'built freedos c', 'mirror-freedos is built, not copied from the seed');
    assert.equal(fs.readFileSync(path.join(s.paths.vm('slow-386sx').nvr, 'slow-386sx.nvr'), 'utf8'), 'rebeep-bios-slow-386sx');
  });

  test('--preview changes nothing', () => {
    makeRebeep(rebeep);
    const homeBefore = snapshotTree(s.home);
    const sourceBefore = stamps(rebeep);
    const result = s.synblast('env', 'setup', '--from', rebeep, '--preview');
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /would copy/);
    assert.deepEqual(snapshotTree(s.home), homeBefore);
    assert.deepEqual(stamps(rebeep), sourceBefore);
  });

  describe('refuses, leaving no seed and no machines', () => {
    const nothingChanged = () => {
      assert.ok(!fs.existsSync(s.paths.seed.dir));
      assert.ok(!fs.existsSync(`${s.paths.seed.dir}.new`));
      assert.ok(!fs.existsSync(s.paths.vms));
    };

    test('when ReBeep has no saved disk', () => {
      const result = plain();
      assert.equal(result.code, 1);
      assert.match(result.stderr, /saved MS-DOS disk is missing/);
      assert.match(result.stderr, /installing MS-DOS by hand is the operator's decision/);
      nothingChanged();
    });

    test('when a needed BIOS settings folder is missing', () => {
      makeRebeep(rebeep, { nvr: ['mirror-msdos', 'slow-386sx', 'ega-msdos'] });
      const result = plain();
      assert.equal(result.code, 1);
      assert.match(result.stderr, /BIOS settings for hercules-msdos are missing/);
      nothingChanged();
    });

    test('when the disk does not match its meta.json', () => {
      makeRebeep(rebeep);
      const image = path.join(rebeep, 'baselines', 'mirror-msdos', 'c.img');
      const bytes = fs.readFileSync(image);
      bytes[bytes.length - 1] ^= 0xff;
      fs.writeFileSync(image, bytes);
      const result = plain();
      assert.equal(result.code, 1);
      assert.match(result.stderr, /does not match its meta\.json/);
      nothingChanged();
    });

    test('when the disk has a root file that is not MS-DOS\'s, and names it', () => {
      makeRebeep(rebeep, { image: reBeepDisk(['SOUND.COM']) });
      const before = stamps(rebeep);
      const result = plain();
      assert.equal(result.code, 1);
      assert.match(result.stderr, /not MS-DOS's: SOUND\.COM/);
      assert.deepEqual(stamps(rebeep), before);
      nothingChanged();
    });

    test('when the jemm tool lacks a pinned file', () => {
      makeRebeep(rebeep);
      fs.rmSync(path.join(s.paths.tool('jemm', '5.87'), 'extras'), { recursive: true });
      const result = plain();
      assert.equal(result.code, 1);
      assert.match(result.stderr, /no JEMM386\.EXE/);
      nothingChanged();
    });

    test('when a tool is not fetched', () => {
      makeRebeep(rebeep);
      fs.rmSync(s.paths.tool('jemm', '5.87'), { recursive: true });
      const result = plain();
      assert.equal(result.code, 1);
      assert.match(result.stderr, /synblast tool fetch/);
      nothingChanged();
    });
  });

  describe('a second run', () => {
    beforeEach(() => {
      makeRebeep(rebeep);
      assert.equal(setup().code, 0);
    });

    test('with nothing missing says so and changes nothing, not even reading ReBeep', () => {
      const before = snapshotTree(s.home);
      const result = s.synblast('env', 'setup', '--from', path.join(s.tmp, 'no-such-rebeep'));
      assert.equal(result.code, 0, result.stderr);
      assert.match(result.stdout, /nothing is missing/);
      assert.deepEqual(snapshotTree(s.home), before);
    });

    test('adds only a missing BIOS settings folder and a missing machine, leaving the seed disk alone', () => {
      const disk = stamps(s.paths.seed.dir)['c.img'];
      fs.rmSync(s.paths.seed.nvr('hercules-msdos'), { recursive: true });
      fs.rmSync(s.paths.vm('sb20-msdos').dir, { recursive: true });
      const kept = fs.readFileSync(s.paths.vm('mirror-msdos').cImg);
      fs.writeFileSync(s.paths.vm('mirror-msdos').cImg, Buffer.concat([kept.subarray(0, 100), Buffer.from('mine')]));
      const mine = stamps(s.paths.vm('mirror-msdos').dir);

      const result = setup();
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(result.envelope.data.created, ['sb20-msdos']);
      assert.deepEqual(stamps(s.paths.seed.dir)['c.img'], disk, 'the seed disk is untouched, bytes and mtime');
      assert.equal(fs.readFileSync(seedFile('nvr', 'hercules-msdos', 'hercules-msdos.nvr'), 'utf8'), 'rebeep-bios-hercules-msdos');
      assert.ok(fs.existsSync(s.paths.vm('sb20-msdos').cImg));
      assert.deepEqual(stamps(s.paths.vm('mirror-msdos').dir), mine, 'an existing machine is not touched');
      assert.deepEqual(JSON.parse(fs.readFileSync(s.paths.seed.meta, 'utf8')).nvr, [...NVR].sort());
    });

    test("a seed from before mirror-freedos gets its BIOS settings and machine without ReBeep's disk, and keeps its own disk", () => {
      const disk = stamps(s.paths.seed.dir)['c.img'];
      fs.rmSync(s.paths.seed.nvr('mirror-freedos'), { recursive: true });
      fs.rmSync(s.paths.vm('mirror-freedos').dir, { recursive: true });
      const meta = JSON.parse(fs.readFileSync(s.paths.seed.meta, 'utf8'));
      fs.writeFileSync(s.paths.seed.meta, JSON.stringify({ ...meta, nvr: meta.nvr.filter((n) => n !== 'mirror-freedos') }));
      fs.rmSync(path.join(rebeep, 'baselines', 'mirror-msdos'), { recursive: true });
      const others = stamps(path.join(rebeep, 'baselines', 'slow-386sx'));

      const result = setup();
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(result.envelope.data.created, ['mirror-freedos']);
      assert.deepEqual(stamps(s.paths.seed.dir)['c.img'], disk, 'the seed disk is untouched, bytes and mtime');
      assert.equal(fs.readFileSync(seedFile('nvr', 'mirror-freedos', 'mirror-freedos.nvr'), 'utf8'), 'rebeep-bios-mirror-freedos');
      assert.deepEqual(JSON.parse(fs.readFileSync(s.paths.seed.meta, 'utf8')).nvr, [...NVR].sort());
      assert.deepEqual(stamps(path.join(rebeep, 'baselines', 'slow-386sx')), others);
    });

    test('--force needs --yes, and with it redoes the seed but not the machines', () => {
      const machines = stamps(s.paths.vms);
      const refused = plain('--force');
      assert.equal(refused.code, 2);
      const old = fs.readFileSync(s.paths.seed.meta, 'utf8');

      const result = setup('--force', '--yes');
      assert.equal(result.code, 0, result.stderr);
      assert.notEqual(fs.readFileSync(s.paths.seed.meta, 'utf8'), old);
      assert.equal(checkImage(fs.readFileSync(s.paths.seed.cImg)).ok, true);
      assert.deepEqual(result.envelope.data.created, []);
      assert.deepEqual(stamps(s.paths.vms), machines);
      assert.ok(!fs.existsSync(`${s.paths.seed.dir}.old`));
    });

    test('--force with --preview changes nothing', () => {
      const before = snapshotTree(s.home);
      const result = s.synblast('env', 'setup', '--from', rebeep, '--force', '--preview');
      assert.equal(result.code, 0, result.stderr);
      assert.match(result.stdout, /replacing the seed/);
      assert.deepEqual(snapshotTree(s.home), before);
    });

    test('a refused --force leaves the seed as it was', () => {
      const before = snapshotTree(s.paths.seed.dir);
      fs.rmSync(path.join(rebeep, 'baselines', 'mirror-msdos', 'c.img'));
      const result = plain('--force', '--yes');
      assert.equal(result.code, 1);
      assert.deepEqual(snapshotTree(s.paths.seed.dir), before);
    });
  });
});

describe('env check, seed lines', () => {
  const withHome = (home) => {
    s.env.USERPROFILE = home;
    s.env.HOME = home;
  };
  const run = () => {
    const out = JSON.parse(s.synblast('env', 'check', '--json').stdout);
    return Object.fromEntries(out.data.checks.map((c) => [c.name, c]));
  };

  test('without a seed it says to run setup and whether ReBeep is found', () => {
    const fakeHome = path.join(s.tmp, 'userhome');
    fs.mkdirSync(fakeHome);
    withHome(fakeHome);
    let found = run();
    assert.equal(found.seed.status, 'info');
    assert.match(found.seed.detail, /synblast env setup/);
    assert.match(found['rebeep source'].detail, /not found/);

    makeRebeep(path.join(fakeHome, '.rebeep'));
    found = run();
    assert.match(found['rebeep source'].detail, /^found/);
  });

  test('with a seed it shows its date and drops the ReBeep line', () => {
    makeRebeep(rebeep);
    assert.equal(setup().code, 0);
    const found = run();
    assert.equal(found.seed.status, 'ok');
    assert.match(found.seed.detail, /\d{4}-\d{2}-\d{2}/);
    assert.equal(found['rebeep source'], undefined);
  });
});
