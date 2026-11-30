import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { sha256Buffer } from '../lib/download.mjs';
import { buildImage, checkImage, readImage, toCrlf } from '../lib/fat.mjs';
import { DISK_NAMES, FLOPPY_BYTES } from '../lib/media.mjs';
import { repoRoot } from '../lib/paths.mjs';
import { seedEnv, snapshotTree, writeFile } from './vmenv.mjs';

const NVR = ['mirror-msdos', 'mirror-freedos', 'slow-386sx', 'ega-msdos', 'hercules-msdos'];
const MACHINES = ['ega-msdos', 'hercules-msdos', 'mirror-freedos', 'mirror-msdos', 'sb15-msdos', 'sb20-msdos', 'sbpro2-msdos', 'slow-386sx'];
const GEOMETRY = { cylinders: 260, heads: 16, sectorsPerTrack: 63 };
const INSTALLED = [
  'IO.SYS',
  'MSDOS.SYS',
  'COMMAND.COM',
  'WINA20.386',
  'DRVSPACE.BIN',
  'CONFIG.SYS',
  'AUTOEXEC.BAT',
  'DOS/HIMEM.SYS',
  'DOS/EMM386.EXE',
  'DOS/COMMAND.COM',
  'DOS/EDIT.COM',
];
const NO_FLOPPIES = 'synblast media add msdos622 <folder>';
const dosFile = (name) => fs.readFileSync(path.join(repoRoot(), 'env', 'dos', 'msdos622', name));

/** A small disk as MS-DOS 6.22 Setup leaves it, less the `without` files, plus the `extra` ones. */
function msdosDisk({ without = [], extra = [] } = {}) {
  const names = [...INSTALLED.filter((name) => !without.includes(name)), ...extra];
  return buildImage({
    geometry: { cylinders: 20 },
    clusterSize: 512,
    label: 'MSDOS622',
    bootFiles: ['IO.SYS', 'MSDOS.SYS'],
    files: names.map((name) => ({ path: name, bytes: Buffer.from(`msdos ${name}`) })),
  }).image;
}

let s;
const rigVm = () => s.paths.vm('mirror-msdos');
const seedFile = (...parts) => path.join(s.paths.seed.dir, ...parts);
const setup = (...args) => s.json('env', 'setup', ...args);
const plain = (...args) => s.synblast('env', 'setup', ...args);
const rigBytes = () => fs.readFileSync(rigVm().cImg);

/** Puts `image` where the install boot leaves it (the rig copy's C:), with BIOS settings in its `nvr/` unless `bios` is null. */
function placeRig(image, { bios = 'rig-bios' } = {}) {
  writeFile(rigVm().cImg, image);
  if (bios) writeFile(path.join(rigVm().nvr, 'mirror-msdos.nvr'), bios);
}

function importFloppies() {
  for (const name of DISK_NAMES) writeFile(path.join(s.paths.media.msdos622, name), Buffer.alloc(FLOPPY_BYTES));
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

beforeEach(() => {
  s = seedEnv('synblast-setup-');
  fs.rmSync(s.paths.seed.dir, { recursive: true, force: true });
  const jemm = s.paths.tool('jemm', '5.87');
  writeFile(path.join(jemm, 'JEMMEX.EXE'), 'pinned jemmex');
  writeFile(path.join(jemm, 'extras', 'jemm386.exe'), 'pinned jemm386');
  const builder = path.join(s.tmp, 'freedos-builder.mjs');
  fs.writeFileSync(builder, 'export async function buildFreedosC() { return { image: Buffer.from("built freedos c"), warnings: [] }; }\n');
  s.env.SYNBLAST_FREEDOS_BUILDER = builder;
});
afterEach(() => s.cleanup());

describe('env setup', () => {
  test('the verb describes itself, and --from is gone', () => {
    const help = s.synblast('env', 'setup', '--help');
    assert.equal(help.code, 0, help.stderr);
    for (const flag of ['--force', '--preview', '--yes']) assert.match(help.stdout, new RegExp(flag));
    assert.doesNotMatch(help.stdout, /--from/);
    assert.equal(plain('--from', s.tmp).code, 2);
  });

  describe('with nothing installed', () => {
    const onlyFreedos = (result) => {
      assert.equal(result.code, 0, result.stderr);
      const { data } = result.envelope;
      assert.equal(data.mode, 'free');
      assert.deepEqual(data.created, ['mirror-freedos']);
      assert.deepEqual(data.firstBoot, ['mirror-freedos']);
      assert.ok(!fs.existsSync(s.paths.seed.dir), 'no master disk');
      assert.deepEqual(fs.readdirSync(s.paths.vms).filter((name) => name !== 'mirror-msdos'), ['mirror-freedos']);
      assert.equal(fs.readFileSync(s.paths.vm('mirror-freedos').cImg, 'utf8'), 'built freedos c');
      assert.deepEqual(fs.readdirSync(s.paths.vm('mirror-freedos').nvr), [], 'empty BIOS settings');
      return data;
    };

    test('without imported floppies it creates only mirror-freedos and says to import them', () => {
      const data = onlyFreedos(setup());
      assert.equal(data.next, NO_FLOPPIES);
      assert.deepEqual(setup().envelope.data.created, [], 'a second run has nothing more to create');
    });

    test('with imported floppies the next step is the install', () => {
      importFloppies();
      assert.equal(onlyFreedos(setup()).next, 'synblast vm run mirror-msdos --install');
    });

    test('a blank rig copy is the same, is not touched, and --force refuses it', () => {
      const blank = Buffer.alloc(1024 * 1024);
      placeRig(blank, { bios: null });
      onlyFreedos(setup());
      assert.deepEqual(rigBytes(), blank);

      const before = snapshotTree(s.home);
      const forced = setup('--force', '--yes');
      assert.equal(forced.code, 1);
      assert.equal(forced.envelope.error.hint, NO_FLOPPIES);
      assert.deepEqual(snapshotTree(s.home), before);
    });
  });

  describe('with a rig copy that is not a finished install', () => {
    const cases = [
      ['DOS/COMMAND.COM missing', msdosDisk({ without: ['DOS/COMMAND.COM'] }), 'DOS/COMMAND.COM'],
      ['WINA20.386 missing', msdosDisk({ without: ['WINA20.386'] }), 'WINA20.386'],
      ['an extra file in the root', msdosDisk({ extra: ['SOUND.COM'] }), 'SOUND.COM'],
      ['not a FAT disk at all', Buffer.alloc(1024 * 1024, 0x41), null],
    ];
    for (const [what, image, named] of cases) {
      test(`${what}: names it, creates only mirror-freedos and leaves the rig copy alone`, () => {
        placeRig(image);
        const rig = stamps(rigVm().dir);
        const result = setup();
        assert.equal(result.code, 1);
        const { error, data } = result.envelope;
        if (named) assert.ok(error.message.includes(named), error.message);
        assert.match(error.hint, /vm run mirror-msdos --install/);
        assert.equal(data.mode, 'unrecognized');
        assert.ok(data.problems.length > 0);
        assert.deepEqual(data.created, ['mirror-freedos']);
        assert.deepEqual(stamps(rigVm().dir), rig);
        assert.ok(!fs.existsSync(s.paths.seed.dir));
        assert.equal(fs.readFileSync(s.paths.vm('mirror-freedos').cImg, 'utf8'), 'built freedos c');
      });
    }
  });

  test('--force with an unrecognized rig copy is the same: nothing is replaced', () => {
    placeRig(msdosDisk({ without: ['DOS/COMMAND.COM'] }));
    const rig = stamps(rigVm().dir);
    const result = setup('--force', '--yes');
    assert.equal(result.code, 1);
    assert.equal(result.envelope.data.mode, 'unrecognized');
    assert.deepEqual(stamps(rigVm().dir), rig);
    assert.ok(!fs.existsSync(s.paths.seed.dir));
  });

  describe('with MS-DOS installed on the rig copy', () => {
    const original = () => msdosDisk({ extra: ['JEMM/JEMMEX.EXE', 'JEMM/JLOAD.EXE'] });

    test('needs --yes; then its C: becomes the master disk, its BIOS settings are saved, and the machines are created', () => {
      const source = original();
      placeRig(source);
      const refused = plain();
      assert.equal(refused.code, 2);
      assert.deepEqual(rigBytes(), source);
      assert.ok(!fs.existsSync(s.paths.seed.dir));

      const result = setup('--yes');
      assert.equal(result.code, 0, result.stderr);
      const { data } = result.envelope;
      assert.equal(data.mode, 'adopt');

      const image = fs.readFileSync(s.paths.seed.cImg);
      assert.deepEqual(rigBytes(), image, 'the rig copy now holds the master disk');
      assert.equal(checkImage(image).ok, true);
      const disk = readImage(image);
      const paths = disk.list().map((e) => e.path);
      assert.deepEqual(paths.slice(0, 2), ['IO.SYS', 'MSDOS.SYS']);
      assert.ok(!paths.includes('JEMM/JLOAD.EXE'), 'the old Jemm folder was replaced, not added to');
      assert.deepEqual(paths.filter((p) => p.startsWith('JEMM/')).sort(), ['JEMM/JEMM386.EXE', 'JEMM/JEMMEX.EXE']);
      assert.deepEqual(disk.readFile('CONFIG.SYS'), toCrlf(dosFile('CONFIG.SYS')));
      assert.deepEqual(disk.readFile('AUTOEXEC.BAT'), toCrlf(dosFile('AUTOEXEC.BAT')));
      assert.equal(disk.readFile('JEMM/JEMMEX.EXE').toString(), 'pinned jemmex');
      assert.equal(disk.readFile('JEMM/JEMM386.EXE').toString(), 'pinned jemm386');
      for (const kept of ['COMMAND.COM', 'DRVSPACE.BIN', 'DOS/EDIT.COM', 'DOS/COMMAND.COM']) {
        assert.equal(disk.readFile(kept).toString(), `msdos ${kept}`, `${kept} is MS-DOS's own and is kept`);
      }

      const meta = JSON.parse(fs.readFileSync(s.paths.seed.meta, 'utf8'));
      assert.equal(meta.source.sha256, sha256Buffer(source));
      assert.equal(meta.sha256, sha256Buffer(image));
      assert.deepEqual(meta.geometry, GEOMETRY);
      assert.deepEqual(meta.nvr, ['mirror-msdos']);
      assert.deepEqual(meta.tools, { '86box': '6.0', '86box-roms': '6.0', jemm: '5.87' });
      assert.ok(!JSON.stringify(meta).includes(s.tmp), 'no host paths in the meta');
      assert.ok(!fs.existsSync(`${s.paths.seed.dir}.new`) && !fs.existsSync(`${s.paths.seed.dir}.old`));

      assert.equal(fs.readFileSync(seedFile('nvr', 'mirror-msdos', 'mirror-msdos.nvr'), 'utf8'), 'rig-bios', 'the rig copy\'s BIOS settings are saved');
      assert.equal(fs.readFileSync(path.join(rigVm().nvr, 'mirror-msdos.nvr'), 'utf8'), 'rig-bios');
      assert.ok(fs.existsSync(rigVm().dImg), 'the rig copy gets its D:');

      assert.deepEqual([...data.created].sort(), MACHINES.filter((n) => n !== 'mirror-msdos'));
      for (const name of ['sb15-msdos', 'sb20-msdos', 'sbpro2-msdos', 'ega-msdos', 'hercules-msdos', 'slow-386sx']) {
        assert.deepEqual(fs.readFileSync(s.paths.vm(name).cImg), image, `${name} starts from the master disk`);
      }
      for (const name of ['sb15-msdos', 'sb20-msdos', 'sbpro2-msdos']) {
        assert.equal(fs.readFileSync(path.join(s.paths.vm(name).nvr, 'mirror-msdos.nvr'), 'utf8'), 'rig-bios', `${name} takes the rig copy's BIOS settings`);
      }
      for (const name of ['ega-msdos', 'hercules-msdos', 'slow-386sx']) {
        assert.deepEqual(fs.readdirSync(s.paths.vm(name).nvr), [], `${name} starts with empty BIOS settings`);
      }
      assert.equal(fs.readFileSync(s.paths.vm('mirror-freedos').cImg, 'utf8'), 'built freedos c', 'mirror-freedos is built, not copied');
      assert.deepEqual([...data.firstBoot].sort(), ['ega-msdos', 'hercules-msdos', 'mirror-freedos', 'slow-386sx']);
      assert.match(data.next, /86box-setup\.md/);
      assert.match(data.next, /slow-386sx/);
    });

    describe('refuses before changing anything', () => {
      const untouched = (result, message) => {
        assert.equal(result.code, 1);
        assert.match(result.stderr, message);
      };

      test('while the rig copy runs', async () => {
        placeRig(original());
        assert.equal(s.synblast('vm', 'run', 'mirror-msdos').code, 0);
        await s.fakeRecord();
        const before = snapshotTree(s.home);
        untouched(plain('--yes'), /mirror-msdos is running\. Quit 86Box first\./);
        untouched(plain('--preview'), /mirror-msdos is running/);
        assert.deepEqual(snapshotTree(s.home), before);
      });

      test('when a tool is not fetched', () => {
        placeRig(original());
        fs.rmSync(s.paths.tool('jemm', '5.87'), { recursive: true });
        const before = snapshotTree(s.home);
        untouched(plain('--yes'), /synblast tool fetch/);
        assert.deepEqual(snapshotTree(s.home), before);
      });

      test('when the jemm tool lacks a pinned file', () => {
        placeRig(original());
        fs.rmSync(path.join(s.paths.tool('jemm', '5.87'), 'extras'), { recursive: true });
        const before = snapshotTree(s.home);
        untouched(plain('--yes'), /no JEMM386\.EXE/);
        assert.deepEqual(snapshotTree(s.home), before);
      });
    });
  });

  describe('--preview', () => {
    const previews = [
      ['free', () => {}],
      ['unrecognized', () => placeRig(msdosDisk({ without: ['DOS/COMMAND.COM'] }))],
      ['adopt', () => placeRig(msdosDisk())],
    ];
    for (const [mode, arrange] of previews) {
      test(`in ${mode} mode names the case and changes nothing`, () => {
        arrange();
        const before = snapshotTree(s.home);
        const result = plain('--preview');
        assert.equal(result.code, 0, result.stderr);
        assert.match(result.stdout, new RegExp(`^${mode}:`, 'm'));
        assert.deepEqual(snapshotTree(s.home), before);
      });
    }

    test('in adopt mode says the rig copy and its C: would be replaced and which machines would be created', () => {
      placeRig(msdosDisk());
      const { envelope } = setup('--preview');
      assert.equal(envelope.data.preview, true);
      assert.ok(envelope.data.replaces.includes(rigVm().cImg));
      assert.deepEqual([...envelope.data.machines].sort(), MACHINES.filter((n) => n !== 'mirror-msdos'));
    });
  });

  describe('a lab made before the install flow', () => {
    beforeEach(() => {
      writeFile(s.paths.seed.cImg, Buffer.alloc(8192, 0x5a));
      for (const name of NVR) writeFile(path.join(s.paths.seed.nvr(name), `${name}.nvr`), `bios-${name}`);
      writeFile(
        s.paths.seed.meta,
        JSON.stringify({ createdAt: '2026-11-18T13:42:31.857Z', source: { sha256: 'a' }, sha256: 'b', geometry: GEOMETRY, nvr: [...NVR].sort(), tools: {} }),
      );
      for (const name of MACHINES) assert.equal(s.synblast('vm', 'create', name).code, 0, name);
    });

    test('reports nothing missing and changes no file, with no floppies imported', () => {
      const before = snapshotTree(s.home);
      const result = plain();
      assert.equal(result.code, 0, result.stderr);
      assert.match(result.stdout, /nothing is missing/);
      const { data } = setup().envelope;
      assert.deepEqual([data.mode, data.created, data.machines, data.next], ['incremental', [], [], null]);
      assert.deepEqual(snapshotTree(s.home), before);
    });

    test('adds only a machine that is missing, leaving the master disk and the other machines alone', () => {
      fs.rmSync(s.paths.vm('sb20-msdos').dir, { recursive: true });
      const master = stamps(s.paths.seed.dir);
      const others = stamps(s.paths.vms);
      const result = setup();
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(result.envelope.data.created, ['sb20-msdos']);
      assert.deepEqual(stamps(s.paths.seed.dir), master);
      for (const [file, stamp] of Object.entries(others)) assert.deepEqual(stamps(s.paths.vms)[file], stamp, file);
      assert.ok(fs.existsSync(s.paths.vm('sb20-msdos').cImg));
    });

    test('--force with the install redoes the master disk, keeping other saved BIOS settings and the other machines', () => {
      placeRig(msdosDisk(), { bios: 'rig-bios-2' });
      const machines = stamps(s.paths.vms);
      for (const key of Object.keys(machines)) if (key.startsWith('mirror-msdos/')) delete machines[key];
      const before = snapshotTree(s.home);

      const refused = plain('--force');
      assert.equal(refused.code, 2);
      assert.deepEqual(snapshotTree(s.home), before);
      assert.match(plain('--force', '--preview').stdout, /^redo:/m);
      assert.deepEqual(snapshotTree(s.home), before);

      const result = setup('--force', '--yes');
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.envelope.data.mode, 'redo');
      assert.deepEqual(result.envelope.data.created, []);
      const image = fs.readFileSync(s.paths.seed.cImg);
      assert.equal(checkImage(image).ok, true);
      assert.deepEqual(rigBytes(), image);
      assert.equal(fs.readFileSync(seedFile('nvr', 'mirror-msdos', 'mirror-msdos.nvr'), 'utf8'), 'rig-bios-2');
      assert.equal(fs.readFileSync(seedFile('nvr', 'slow-386sx', 'slow-386sx.nvr'), 'utf8'), 'bios-slow-386sx', 'other saved BIOS settings are kept');
      assert.deepEqual(JSON.parse(fs.readFileSync(s.paths.seed.meta, 'utf8')).nvr, [...NVR].sort());
      const after = stamps(s.paths.vms);
      for (const [file, stamp] of Object.entries(machines)) assert.deepEqual(after[file], stamp, `${file} is untouched`);
      assert.ok(!fs.existsSync(`${s.paths.seed.dir}.old`));
    });

    test('--force refuses a blank rig copy and leaves everything as it was', () => {
      placeRig(Buffer.alloc(1024 * 1024), { bios: null });
      const before = snapshotTree(s.home);
      const result = setup('--force', '--yes');
      assert.equal(result.code, 1);
      assert.equal(result.envelope.error.hint, NO_FLOPPIES);
      assert.deepEqual(snapshotTree(s.home), before);
    });

    test('a master disk folder that cannot be trusted is refused, pointing at --force', () => {
      fs.rmSync(s.paths.seed.cImg);
      const noDisk = setup();
      assert.equal(noDisk.code, 1);
      assert.match(noDisk.envelope.error.hint, /env setup --force/);

      fs.rmSync(s.paths.seed.meta);
      writeFile(s.paths.seed.cImg, 'x');
      const noMeta = setup();
      assert.equal(noMeta.code, 1);
      assert.match(noMeta.envelope.error.hint, /env setup --force/);
    });
  });
});

describe('env check, lab lines', () => {
  const run = () => {
    const result = s.json('env', 'check');
    return { code: result.code, lines: Object.fromEntries(result.envelope.data.checks.map((c) => [c.name, c])) };
  };

  test('with nothing: floppies not imported, no rig copy, no master disk, import the floppies', () => {
    const { code, lines } = run();
    assert.equal(code, 0);
    assert.deepEqual([lines.floppies.status, lines.floppies.detail], ['info', 'not imported']);
    assert.deepEqual([lines['rig copy'].status, lines['rig copy'].detail], ['info', 'not created']);
    assert.equal(lines['master disk'].status, 'info');
    assert.equal(lines['next step'].detail, NO_FLOPPIES);
    assert.equal(lines.seed, undefined);
  });

  test('with the floppies imported the next step is the install', () => {
    importFloppies();
    const { lines } = run();
    assert.deepEqual([lines.floppies.status, lines.floppies.detail], ['ok', 'imported']);
    assert.equal(lines['next step'].detail, 'synblast vm run mirror-msdos --install');
  });

  test('a blank rig copy has nothing installed', () => {
    placeRig(Buffer.alloc(1024 * 1024), { bios: null });
    assert.equal(run().lines['rig copy'].detail, 'nothing installed');
  });

  test('an installed rig copy says so, and the next step is env setup', () => {
    placeRig(msdosDisk());
    const { lines } = run();
    assert.deepEqual([lines['rig copy'].status, lines['rig copy'].detail], ['ok', 'MS-DOS installed']);
    assert.equal(lines['next step'].detail, 'synblast env setup');
  });

  test('a rig copy that is not recognized is a warning with the reason, never a failure', () => {
    placeRig(msdosDisk({ without: ['DOS/COMMAND.COM'] }));
    let { code, lines } = run();
    assert.equal(code, 0);
    assert.equal(lines['rig copy'].status, 'warn');
    assert.match(lines['rig copy'].detail, /^not recognized: .*DOS\/COMMAND\.COM/);

    placeRig(Buffer.alloc(4096, 0x41));
    ({ code, lines } = run());
    assert.equal(code, 0);
    assert.equal(lines['rig copy'].status, 'warn');
  });

  test('with a master disk it shows its date and the machines still waiting for a first boot', () => {
    placeRig(msdosDisk());
    assert.equal(setup('--yes').code, 0);
    const { code, lines } = run();
    assert.equal(code, 0);
    assert.equal(lines['master disk'].status, 'ok');
    assert.match(lines['master disk'].detail, /\d{4}-\d{2}-\d{2}/);
    assert.match(lines['next step'].detail, /slow-386sx.*86box-setup\.md/);
  });

  test('an unreadable meta.json is the one thing that fails', () => {
    writeFile(s.paths.seed.meta, '{ not json');
    const { code, lines } = run();
    assert.equal(code, 1);
    assert.equal(lines['master disk'].status, 'fail');
  });

  test('a disk in a user home folder is never read', () => {
    const home = path.join(s.tmp, 'userhome');
    const old = path.join(home, '.rebeep', 'baselines', 'mirror-msdos');
    writeFile(path.join(old, 'c.img'), msdosDisk());
    writeFile(path.join(home, '.rebeep', 'baselines', 'slow-386sx', 'nvr', 'slow-386sx.nvr'), 'old-bios');
    s.env.USERPROFILE = home;
    s.env.HOME = home;
    const before = stamps(home);

    const { lines } = run();
    assert.equal(lines['rebeep source'], undefined);
    assert.equal(lines['rig copy'].detail, 'not created');
    const result = setup();
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.envelope.data.mode, 'free');
    assert.deepEqual(result.envelope.data.created, ['mirror-freedos']);
    assert.ok(!fs.existsSync(s.paths.seed.dir));
    assert.deepEqual(stamps(home), before);
  });
});
