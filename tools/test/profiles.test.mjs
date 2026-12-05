import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { CliError, UsageError } from '../lib/cli.mjs';
import { repoLayout } from '../lib/paths.mjs';
import { listProfiles, loadProfile } from '../lib/profiles.mjs';
import { makeTempDir, removeDir } from './helpers.mjs';

const real = repoLayout();

const VALID = {
  name: 'test-box',
  description: 'a test machine',
  display: 'vga',
  dos: 'msdos622',
  card: { name: 'Test Card', blaster: 'A220 I5 D1 H5 P330 T6', fm: 'opl3', routes: ['mpu', 'sb'] },
  boots: ['none', 'emm386', 'jemm'],
  c: { route: 'seed', geometry: { cylinders: 260, heads: 16, sectorsPerTrack: 63 } },
  d: { geometry: { cylinders: 130, heads: 16, sectorsPerTrack: 63 }, clusterSize: 2048, label: 'SYNBLAST' },
  nvrFrom: 'mirror-msdos',
  tools: ['86box'],
  roms: ['machines/x/y.bin'],
};

describe('the real profiles', () => {
  test('all eight load, in name order', () => {
    const names = listProfiles(real);
    assert.deepEqual(names, [
      'ega-msdos', 'hercules-msdos', 'mirror-freedos', 'mirror-msdos', 'sb15-msdos', 'sb20-msdos', 'sbpro2-msdos', 'slow-386sx',
    ]);
    for (const name of names) assert.equal(loadProfile(real, name).name, name);
  });

  test("every machine has C: of 260/16/63, from the seed except mirror-freedos, which is built; the 386SX's D: shares C:'s geometry", () => {
    for (const name of listProfiles(real)) {
      const p = loadProfile(real, name);
      assert.equal(p.c.route, name === 'mirror-freedos' ? 'build' : 'seed', name);
      assert.deepEqual(p.c.geometry, { cylinders: 260, heads: 16, sectorsPerTrack: 63 }, name);
      assert.equal(p.d.geometry.cylinders, name === 'slow-386sx' ? 260 : 130, name);
      assert.equal(p.d.clusterSize, name === 'slow-386sx' ? 4096 : 2048, name);
    }
  });

  test('mirror-freedos has the rig hardware of mirror-msdos, boots none and jemm, and builds its C:', () => {
    const msdos = loadProfile(real, 'mirror-msdos');
    const p = loadProfile(real, 'mirror-freedos');
    assert.equal(p.dos, 'freedos');
    assert.deepEqual(p.card, msdos.card);
    assert.deepEqual(p.roms, msdos.roms);
    assert.deepEqual(p.boots, ['none', 'jemm']);
    assert.deepEqual(p.c, {
      route: 'build',
      builder: 'freedos',
      geometry: { cylinders: 260, heads: 16, sectorsPerTrack: 63 },
      clusterSize: 4096,
      label: 'FREEDOS',
    });
    assert.equal(p.nvrFrom, 'mirror-freedos');
    assert.deepEqual(p.tools, ['86box', '86box-roms', 'jemm', 'freedos']);
  });

  test("the Sound Blaster machines take the rig copy's BIOS settings and route through sb only", () => {
    for (const name of ['sb15-msdos', 'sb20-msdos', 'sbpro2-msdos']) {
      const p = loadProfile(real, name);
      assert.equal(p.nvrFrom, 'mirror-msdos');
      assert.deepEqual(p.card.routes, ['sb']);
      assert.doesNotMatch(p.card.blaster, /P\d/);
    }
    assert.equal(loadProfile(real, 'sb15-msdos').card.dsp, '1.05');
  });

  test('the display is the EGA for ega-msdos, mono for hercules-msdos and VGA for every other machine', () => {
    for (const name of listProfiles(real)) {
      const want = { 'ega-msdos': 'ega', 'hercules-msdos': 'mono' }[name] ?? 'vga';
      assert.equal(loadProfile(real, name).display, want, name);
    }
  });

  test('only the Sound Blaster 1.5 and 2.0 have an OPL2', () => {
    for (const name of listProfiles(real)) {
      assert.equal(loadProfile(real, name).card.fm, ['sb15-msdos', 'sb20-msdos'].includes(name) ? 'opl2' : 'opl3', name);
    }
  });
});

describe('loadProfile', () => {
  let tmp;
  let repo;
  beforeEach(() => {
    tmp = makeTempDir('synblast-profiles-');
    repo = { ...real, profiles: path.join(tmp, 'profiles') };
  });
  afterEach(() => removeDir(tmp));

  const write = (profile, name = 'test-box') => {
    fs.mkdirSync(path.join(repo.profiles, name), { recursive: true });
    fs.writeFileSync(path.join(repo.profiles, name, 'profile.json'), JSON.stringify(profile));
  };
  const rejects = (profile, pattern) => {
    write(profile);
    assert.throws(() => loadProfile(repo, 'test-box'), (err) => err instanceof CliError && pattern.test(err.message), String(pattern));
  };

  test('a valid profile loads', () => {
    write(VALID);
    assert.equal(loadProfile(repo, 'test-box').card.name, 'Test Card');
  });

  test('an unknown name is a usage error that lists the valid names, and never reaches a path', () => {
    write(VALID);
    for (const name of ['nope', '../etc']) {
      assert.throws(
        () => loadProfile(repo, name),
        (err) => err instanceof UsageError && /Valid VMs: test-box/.test(err.hint),
      );
    }
  });

  test('display is required and is vga, ega or mono', () => {
    const { display, ...noDisplay } = VALID;
    rejects(noDisplay, /'display' must be one of: vga, ega, mono/);
    rejects({ ...VALID, display: 'cga' }, /'display'/);
    write({ ...VALID, display: 'mono' });
    assert.equal(loadProfile(repo, 'test-box').display, 'mono');
  });

  test('card routes: only mpu and sb, and mpu needs a P in BLASTER', () => {
    rejects({ ...VALID, card: { ...VALID.card, routes: ['mpu', 'gus'] } }, /card\.routes/);
    rejects({ ...VALID, card: { ...VALID.card, routes: [] } }, /card\.routes/);
    rejects({ ...VALID, card: { ...VALID.card, blaster: 'A220 I5 D1 T1' } }, /no P/);
    write({ ...VALID, card: { ...VALID.card, blaster: 'A220 I5 D1 T1', routes: ['sb'] } });
    assert.doesNotThrow(() => loadProfile(repo, 'test-box'));
  });

  test('card.fm is required and is opl2 or opl3', () => {
    const { fm, ...noFm } = VALID.card;
    rejects({ ...VALID, card: noFm }, /card\.fm must be one of: opl2, opl3/);
    rejects({ ...VALID, card: { ...VALID.card, fm: 'opl4' } }, /card\.fm/);
    write({ ...VALID, card: { ...VALID.card, fm: 'opl2' } });
    assert.equal(loadProfile(repo, 'test-box').card.fm, 'opl2');
  });

  test('card.dsp is optional but must be a version', () => {
    write({ ...VALID, card: { ...VALID.card, dsp: '1.05' } });
    assert.equal(loadProfile(repo, 'test-box').card.dsp, '1.05');
    rejects({ ...VALID, card: { ...VALID.card, dsp: 105 } }, /card\.dsp/);
  });

  test('boots are a subset of none, emm386 and jemm; freedos may not list emm386', () => {
    rejects({ ...VALID, boots: ['none', 'qemm'] }, /boots/);
    rejects({ ...VALID, boots: [] }, /boots/);
    rejects({ ...VALID, dos: 'freedos', boots: ['none', 'emm386'] }, /freedos.*emm386/);
    write({ ...VALID, dos: 'freedos', boots: ['none', 'jemm'] });
    assert.doesNotThrow(() => loadProfile(repo, 'test-box'));
    rejects({ ...VALID, dos: 'dr-dos' }, /'dos'/);
  });

  test('the build route needs a builder, a cluster size and a label; other routes are refused', () => {
    const build = { route: 'build', geometry: VALID.c.geometry };
    rejects({ ...VALID, c: build }, /c\.builder/);
    rejects({ ...VALID, c: { ...build, builder: 'freedos', label: 'FREEDOS' } }, /c\.clusterSize/);
    rejects({ ...VALID, c: { ...build, builder: 'freedos', clusterSize: 4096 } }, /c\.label/);
    write({ ...VALID, c: { ...build, builder: 'freedos', clusterSize: 4096, label: 'FREEDOS' } });
    assert.equal(loadProfile(repo, 'test-box').c.builder, 'freedos');
    rejects({ ...VALID, c: { ...build, route: 'blank' } }, /c\.route/);
  });

  test('geometry, nvrFrom, tools and roms are checked', () => {
    rejects({ ...VALID, c: { route: 'seed', geometry: { cylinders: 0, heads: 16, sectorsPerTrack: 63 } } }, /c\.geometry\.cylinders/);
    rejects({ ...VALID, nvrFrom: '../x' }, /nvrFrom/);
    rejects({ ...VALID, tools: 'jemm' }, /tools/);
    rejects({ ...VALID, roms: [''] }, /roms/);
    rejects({ ...VALID, name: 'other' }, /expected "test-box"/);
  });
});
