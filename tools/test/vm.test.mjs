import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { sha256File } from '../lib/download.mjs';
import { readImage } from '../lib/fat.mjs';
import { DISK_NAMES, FLOPPY_BYTES } from '../lib/media.mjs';
import { runSynblast } from './helpers.mjs';
import { alive, seedEnv, snapshotTree, waitFor, writeFile } from './vmenv.mjs';

const real = (p) => fs.realpathSync.native(p);

let s;
beforeEach(() => {
  s = seedEnv('synblast-vm-');
});
afterEach(() => s.cleanup());

const vmPaths = (name) => s.paths.vm(name);
const nvrFile = (name) => path.join(vmPaths(name).nvr, 'machine.nvr');
const create = (name = 'mirror-msdos') => {
  const result = s.synblast('vm', 'create', name);
  assert.equal(result.code, 0, result.stderr);
  return result;
};
const stopVm = async (name) => {
  const { pid } = JSON.parse(fs.readFileSync(vmPaths(name).pid, 'utf8'));
  process.kill(pid);
  await waitFor(() => !alive(pid), { what: 'the fake to exit' });
};
const markC = (name, byte) => {
  const fd = fs.openSync(vmPaths(name).cImg, 'r+');
  fs.writeSync(fd, Buffer.alloc(16, byte), 0, 16, 4096);
  fs.closeSync(fd);
};

describe('vm help', () => {
  test('the noun and every verb describe themselves', () => {
    const noun = s.synblast('vm');
    assert.equal(noun.code, 0, noun.stderr);
    for (const verb of ['list', 'show', 'create', 'run', 'snapshot', 'reset']) {
      assert.match(noun.stdout, new RegExp(`^  ${verb}( <vm>)? {2,}\\S`, 'm'), verb);
      const help = s.synblast('vm', verb, '--help');
      assert.equal(help.code, 0, `${verb}: ${help.stderr}`);
      assert.match(help.stdout, new RegExp(`Usage: synblast vm ${verb}`), verb);
    }
    for (const verb of ['create', 'snapshot', 'reset']) {
      assert.match(s.synblast('vm', verb, '--help').stdout, /--preview/, `${verb} is destructive`);
    }
    assert.match(s.synblast('vm', 'create', '--help').stdout, /--force/);
  });
});

describe('vm list and show', () => {
  test('list shows every profile, created or not, and show reports one machine', () => {
    const before = s.json('vm', 'list').envelope.data.vms;
    assert.equal(before.length, 8);
    assert.ok(before.every((v) => !v.created && !v.running));
    create('sb15-msdos');
    const after = s.json('vm', 'list').envelope.data.vms.find((v) => v.name === 'sb15-msdos');
    assert.equal(after.created, true);
    assert.equal(after.c.present, true);
    assert.equal(after.d.present, true);
    assert.match(s.synblast('vm', 'list').stdout, /sb15-msdos/);

    const show = s.json('vm', 'show', 'sb15-msdos').envelope.data;
    assert.equal(show.profile.card.name, 'Sound Blaster 1.5');
    assert.equal(show.baseline, 'none');
    assert.equal(show.paths.cImg, vmPaths('sb15-msdos').cImg);
  });

  test('an unknown machine is a usage error that lists the valid ones', () => {
    const result = s.synblast('vm', 'show', 'nope');
    assert.equal(result.code, 2);
    assert.match(result.stderr, /Valid VMs: ega-msdos, hercules-msdos, mirror-freedos, mirror-msdos, sb15-msdos, sb20-msdos, sbpro2-msdos, slow-386sx/);
  });
});

describe('vm create', () => {
  test('copies the seed disk, takes the BIOS settings the profile names, makes floppy/, and deploys D:', () => {
    create('sb15-msdos');
    const vm = vmPaths('sb15-msdos');
    assert.ok(fs.readFileSync(vm.cImg).equals(fs.readFileSync(s.paths.seed.cImg)));
    assert.equal(fs.readFileSync(nvrFile('sb15-msdos'), 'utf8'), 'seed-bios-mirror-msdos', 'sb15-msdos takes mirror-msdos BIOS settings');
    assert.ok(fs.statSync(vm.floppy).isDirectory());
    const disk = readImage(fs.readFileSync(vm.dImg));
    assert.match(disk.readFile('ENV/BOOT.BAT').toString('latin1'), /SET BLASTER=A220 I5 D1 T1\r\n/);
    assert.deepEqual(fs.readdirSync(vm.dir).filter((n) => n.endsWith('.tmp')), []);

    create('slow-386sx');
    assert.equal(fs.readFileSync(nvrFile('slow-386sx'), 'utf8'), 'seed-bios-slow-386sx');
  });

  describe('with no master disk', () => {
    beforeEach(() => fs.rmSync(s.paths.seed.dir, { recursive: true }));
    const FLOPPIES = 'synblast media add msdos622 <folder>';

    test('an MS-DOS machine is refused, creating nothing, with the next command', () => {
      const result = s.json('vm', 'create', 'sb15-msdos');
      assert.equal(result.code, 1);
      assert.match(result.envelope.error.message, /no master disk/);
      assert.equal(result.envelope.error.hint, FLOPPIES);
      assert.equal(fs.existsSync(s.paths.vms), false);
      assert.equal(s.synblast('vm', 'create', 'sb15-msdos', '--preview').code, 1, 'a preview refuses too');

      for (const name of DISK_NAMES) writeFile(path.join(s.paths.media.msdos622, name), Buffer.alloc(FLOPPY_BYTES));
      assert.equal(s.json('vm', 'create', 'sb15-msdos').envelope.error.hint, 'synblast vm run mirror-msdos --install');
    });

    test('so is an existing rig copy, which is left as it is', () => {
      writeFile(vmPaths('mirror-msdos').cImg, 'installed by hand');
      const before = snapshotTree(s.home);
      for (const args of [[], ['--force', '--yes'], ['--preview']]) {
        const result = s.synblast('vm', 'create', 'mirror-msdos', ...args);
        assert.equal(result.code, 1, args.join(' '));
        assert.match(result.stderr, /no master disk/);
      }
      assert.deepEqual(snapshotTree(s.home), before);
    });

    test('mirror-freedos builds its own C: and is created, with empty BIOS settings and a first boot to do', () => {
      const builder = path.join(s.tmp, 'builder.mjs');
      fs.writeFileSync(builder, 'export async function buildFreedosC() { return { image: Buffer.from("built"), warnings: [] }; }\n');
      s.env.SYNBLAST_FREEDOS_BUILDER = builder;
      const result = s.json('vm', 'create', 'mirror-freedos');
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.envelope.data.firstBoot, true);
      assert.match(result.stderr, /needs a first boot by hand/);
      assert.equal(fs.readFileSync(vmPaths('mirror-freedos').cImg, 'utf8'), 'built');
      assert.deepEqual(fs.readdirSync(vmPaths('mirror-freedos').nvr), []);
      assert.ok(fs.existsSync(vmPaths('mirror-freedos').dImg));
    });
  });

  test('a master disk with no BIOS settings for the machine gives it empty ones, says so, and a preview says so first', () => {
    fs.rmSync(s.paths.seed.nvr('mirror-msdos'), { recursive: true });
    const preview = s.synblast('vm', 'create', 'sb15-msdos', '--preview');
    assert.equal(preview.code, 0, preview.stderr);
    assert.match(preview.stdout, /BIOS settings would be empty/);
    assert.equal(fs.existsSync(vmPaths('sb15-msdos').dir), false);

    const result = s.json('vm', 'create', 'sb15-msdos');
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.envelope.data.firstBoot, true);
    assert.match(result.stderr, /needs a first boot by hand/);
    assert.deepEqual(fs.readdirSync(vmPaths('sb15-msdos').nvr), []);

    create('slow-386sx');
    assert.equal(s.json('vm', 'create', 'slow-386sx').envelope.data.firstBoot, false, 'a machine with BIOS settings needs none');
  });

  test('creating again keeps c.img and nvr/; --force needs --yes, then replaces both', () => {
    create();
    markC('mirror-msdos', 7);
    fs.writeFileSync(nvrFile('mirror-msdos'), 'edited');
    const again = s.synblast('vm', 'create', 'mirror-msdos');
    assert.equal(again.code, 0, again.stderr);
    assert.match(again.stdout, /already exists, kept/);
    assert.equal(fs.readFileSync(vmPaths('mirror-msdos').cImg)[4096], 7);

    const refused = s.synblast('vm', 'create', 'mirror-msdos', '--force');
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /needs --yes/);
    assert.equal(fs.readFileSync(vmPaths('mirror-msdos').cImg)[4096], 7);

    assert.equal(s.synblast('vm', 'create', 'mirror-msdos', '--force', '--yes').code, 0);
    assert.equal(fs.readFileSync(vmPaths('mirror-msdos').cImg)[4096], 0x5a);
    assert.equal(fs.readFileSync(nvrFile('mirror-msdos'), 'utf8'), 'seed-bios-mirror-msdos');
  });

  test('--preview changes nothing, even empty folders', () => {
    create();
    const before = snapshotTree(s.home);
    const says = [
      [['mirror-msdos', '--force'], /would replace .*, and rebuild D:/],
      [['mirror-msdos'], /would keep .*c\.img and rebuild D:/],
      [['slow-386sx'], /would create slow-386sx/],
    ];
    for (const [args, message] of says) {
      const result = s.synblast('vm', 'create', ...args, '--preview');
      assert.equal(result.code, 0, result.stderr);
      assert.match(result.stdout, message);
    }
    assert.deepEqual(snapshotTree(s.home), before);
  });

  test('a missing ROM is named, and an unfetched tool says how to fetch it', () => {
    fs.rmSync(path.join(s.paths.tool('86box-roms', '6.0'), 'roms', 'video', 'et4000', 'ET4000.BIN'));
    let result = s.synblast('vm', 'create', 'mirror-msdos');
    assert.equal(result.code, 1);
    assert.match(result.stderr, /missing ROM: video\/et4000\/ET4000\.BIN/);
    assert.equal(fs.existsSync(vmPaths('mirror-msdos').dir), false);

    fs.rmSync(path.join(s.paths.tool('jemm', '5.87'), '.synblast-tool.json'));
    result = s.synblast('vm', 'create', 'sb20-msdos');
    assert.equal(result.code, 1);
    assert.match(result.stderr, /jemm 5\.87 is not fetched/);
    assert.match(result.stderr, /synblast tool fetch jemm/);
  });
});

describe('the build route', () => {
  let repoRoot;
  beforeEach(() => {
    repoRoot = path.join(s.tmp, 'repo');
    fs.cpSync(path.join(path.resolve(import.meta.dirname, '..', '..'), 'env'), path.join(repoRoot, 'env'), { recursive: true });
    const profile = JSON.parse(fs.readFileSync(path.join(repoRoot, 'env', 'profiles', 'mirror-msdos', 'profile.json'), 'utf8'));
    const dir = path.join(repoRoot, 'env', 'profiles', 'try-freedos');
    fs.cpSync(path.join(repoRoot, 'env', 'profiles', 'mirror-msdos'), dir, { recursive: true });
    const built = { ...profile, name: 'try-freedos', dos: 'freedos', boots: ['none', 'jemm'] };
    built.c = { route: 'build', builder: 'freedos', clusterSize: 4096, label: 'FREEDOS', geometry: profile.c.geometry };
    fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(built));
    s.env.SYNBLAST_REPO_ROOT = repoRoot;
  });
  const run = (...args) => runSynblast([...args, '--json'], { env: s.env });

  test('a builder module that is not there is a failure and creates nothing', () => {
    const result = run('vm', 'create', 'try-freedos');
    assert.equal(result.code, 1);
    assert.match(JSON.parse(result.stdout).error.message, /no-such-builder/);
    assert.equal(fs.existsSync(vmPaths('try-freedos').dir), false);
  });

  test('with a builder it writes the builder image, and reset rebuilds it with the seed BIOS settings', () => {
    const builder = path.join(s.tmp, 'builder.mjs');
    fs.writeFileSync(builder, "export async function buildFreedosC(ctx, profile) {\n  return { image: Buffer.from(profile.name), warnings: [] };\n}\n");
    s.env.SYNBLAST_FREEDOS_BUILDER = builder;
    assert.equal(run('vm', 'create', 'try-freedos').code, 0);
    const vm = vmPaths('try-freedos');
    assert.equal(fs.readFileSync(vm.cImg, 'utf8'), 'try-freedos');

    fs.writeFileSync(vm.cImg, 'damaged');
    fs.writeFileSync(nvrFile('try-freedos'), 'edited');
    assert.equal(run('vm', 'reset', 'try-freedos', '--yes').code, 0);
    assert.equal(fs.readFileSync(vm.cImg, 'utf8'), 'try-freedos');
    assert.equal(fs.readFileSync(nvrFile('try-freedos'), 'utf8'), 'seed-bios-mirror-msdos');
  });

  test('a builder module that does not export buildFreedosC is a failure', () => {
    const empty = path.join(s.tmp, 'empty.mjs');
    fs.writeFileSync(empty, 'export const other = 1;');
    s.env.SYNBLAST_FREEDOS_BUILDER = empty;
    const result = run('vm', 'create', 'try-freedos');
    assert.equal(result.code, 1);
    assert.match(JSON.parse(result.stdout).error.message, /does not export buildFreedosC/);
  });
});

describe('vm run', () => {
  test('starts 86Box detached with the documented arguments, writes a cfg with no MIDI or pipe block, and records the pid', async () => {
    create();
    const result = s.synblast('vm', 'run', 'mirror-msdos');
    assert.equal(result.code, 0, result.stderr);
    const vm = vmPaths('mirror-msdos');
    const record = await s.fakeRecord();

    assert.deepEqual(record.argv, [
      '-P', vm.dir,
      '-R', path.join(s.paths.tool('86box-roms', '6.0'), 'roms'),
      '-O', s.paths.globalCfg,
      '-N',
      '-V', 'mirror-msdos',
    ]);
    assert.equal(real(record.cwd), real(vm.dir));

    const cfg = fs.readFileSync(vm.cfg, 'utf8');
    assert.match(cfg, /^hdd_01_fn = c\.img$/m);
    assert.match(cfg, /^hdd_02_fn = d\.img$/m);
    assert.doesNotMatch(cfg, /midi_in|MIDI Input|serial1_device|Named Pipe/);
    assert.match(fs.readFileSync(s.paths.globalCfg, 'utf8'), /vmm_disabled = 1/);

    assert.equal(JSON.parse(fs.readFileSync(vm.pid, 'utf8')).pid, record.pid);
    assert.match(result.stdout, new RegExp(`pid ${record.pid}`));
    assert.equal(s.json('vm', 'list').envelope.data.vms.find((v) => v.name === 'mirror-msdos').running, true);
  });

  test('with no --midi, it uses the lab port by its current index', async () => {
    create();
    s.env.FAKEMIDI_INPUTS = JSON.stringify(['ARTURIA MIDI In', 'MRCC 1', 'synblast']);
    const result = s.json('vm', 'run', 'mirror-msdos');
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.envelope.data.midiIn, 2);
    await s.fakeRecord();
    assert.match(fs.readFileSync(vmPaths('mirror-msdos').cfg, 'utf8'), /^midi_input = 2$/m);
  });

  test('with no --midi and no cable, it warns and starts with no MIDI input', async () => {
    create();
    const result = s.synblast('vm', 'run', 'mirror-msdos');
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stderr, /no MIDI input named SYNBLAST/);
    await s.fakeRecord();
    assert.doesNotMatch(fs.readFileSync(vmPaths('mirror-msdos').cfg, 'utf8'), /midi_input/);
  });

  test('with no --midi and a helper that cannot run, it warns and starts with no MIDI input', async () => {
    create();
    s.env.SYNBLAST_MIDI_HELPER = path.join(s.tmp, 'no-such-helper');
    const result = s.synblast('vm', 'run', 'mirror-msdos');
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stderr, /starting with no MIDI input/);
    await s.fakeRecord();
  });

  test('--midi picks the named input, and refuses a missing one without starting anything', async () => {
    create();
    s.env.FAKEMIDI_INPUTS = JSON.stringify(['ARTURIA MIDI In', 'MRCC 1']);
    const refused = s.synblast('vm', 'run', 'mirror-msdos', '--midi', 'NOPE');
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /no MIDI input named NOPE/);
    assert.equal(s.json('vm', 'list').envelope.data.vms.find((v) => v.name === 'mirror-msdos').running, false);

    const result = s.synblast('vm', 'run', 'mirror-msdos', '--midi', 'mrcc 1');
    assert.equal(result.code, 0, result.stderr);
    await s.fakeRecord();
    assert.match(fs.readFileSync(vmPaths('mirror-msdos').cfg, 'utf8'), /^midi_input = 1$/m);
  });

  test('deploys D: first when d.img is missing, and says how to create a machine that has no C:', async () => {
    create();
    fs.rmSync(vmPaths('mirror-msdos').dImg);
    assert.equal(s.synblast('vm', 'run', 'mirror-msdos').code, 0);
    await s.fakeRecord();
    assert.ok(fs.existsSync(vmPaths('mirror-msdos').dImg));

    const none = s.synblast('vm', 'run', 'slow-386sx');
    assert.equal(none.code, 1);
    assert.match(none.stderr, /synblast vm create slow-386sx/);
  });

  test('every verb that writes the machine refuses while it runs; a preview and list do not', async () => {
    create();
    assert.equal(s.synblast('vm', 'run', 'mirror-msdos').code, 0);
    await s.fakeRecord();
    const files = snapshotTree(vmPaths('mirror-msdos').dir);
    for (const args of [['run'], ['snapshot', '--yes'], ['reset', '--yes'], ['create', '--force', '--yes'], ['create']]) {
      const result = s.synblast('vm', args[0], 'mirror-msdos', ...args.slice(1));
      assert.equal(result.code, 1, args.join(' '));
      assert.match(result.stderr, /mirror-msdos is running\. Quit 86Box first\./, args.join(' '));
    }
    assert.deepEqual(snapshotTree(vmPaths('mirror-msdos').dir), files);
    assert.equal(s.synblast('vm', 'list').code, 0);

    await stopVm('mirror-msdos');
    assert.equal(s.json('vm', 'list').envelope.data.vms.find((v) => v.name === 'mirror-msdos').running, false);
    assert.equal(s.synblast('vm', 'snapshot', 'mirror-msdos', '--yes').code, 0);
  });
});

describe('vm snapshot and reset', () => {
  test('snapshot writes the baseline and its meta; damage then reset restores C:, the BIOS settings and D:', async () => {
    create();
    const vm = vmPaths('mirror-msdos');
    markC('mirror-msdos', 5);
    fs.writeFileSync(nvrFile('mirror-msdos'), 'cmos-v1');
    const wanted = await sha256File(vm.cImg);

    const snap = s.json('vm', 'snapshot', 'mirror-msdos', '--yes');
    assert.equal(snap.code, 0, snap.stderr);
    const baseline = s.paths.baseline('mirror-msdos');
    const meta = JSON.parse(fs.readFileSync(baseline.meta, 'utf8'));
    assert.equal(meta.sha256, wanted);
    assert.deepEqual(meta.geometry, { cylinders: 260, heads: 16, sectorsPerTrack: 63 });
    assert.deepEqual(meta.tools, { '86box': '6.0', '86box-roms': '6.0', jemm: '5.87' });
    assert.equal(fs.readFileSync(path.join(baseline.nvr, 'machine.nvr'), 'utf8'), 'cmos-v1');

    markC('mirror-msdos', 0xee);
    fs.writeFileSync(nvrFile('mirror-msdos'), 'cmos-damaged');
    writeFile(path.join(vm.nvr, 'extra.nvr'), 'x');
    writeFile(path.join(vm.floppy, 'A.IMG'), 'x');
    fs.rmSync(vm.dImg);

    const reset = s.synblast('vm', 'reset', 'mirror-msdos', '--yes');
    assert.equal(reset.code, 0, reset.stderr);
    assert.equal(await sha256File(vm.cImg), wanted);
    assert.equal(fs.readFileSync(nvrFile('mirror-msdos'), 'utf8'), 'cmos-v1');
    assert.deepEqual(fs.readdirSync(vm.nvr), ['machine.nvr']);
    assert.deepEqual(fs.readdirSync(vm.floppy), []);
    assert.ok(fs.existsSync(vm.dImg));
  });

  test('replacing a baseline needs a confirmation, and keeps the old one when it is refused', () => {
    create();
    assert.equal(s.synblast('vm', 'snapshot', 'mirror-msdos').code, 0, 'the first snapshot replaces nothing');
    const { meta } = s.paths.baseline('mirror-msdos');
    const first = fs.readFileSync(meta, 'utf8');
    markC('mirror-msdos', 3);
    const refused = s.synblast('vm', 'snapshot', 'mirror-msdos');
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /needs --yes/);
    assert.equal(fs.readFileSync(meta, 'utf8'), first);
    assert.equal(s.synblast('vm', 'snapshot', 'mirror-msdos', '--yes').code, 0);
    assert.notEqual(fs.readFileSync(meta, 'utf8'), first);
    assert.deepEqual(fs.readdirSync(s.paths.baselines).sort(), ['mirror-msdos']);
  });

  test('snapshot and reset need a machine and, for reset, confirmation', () => {
    const none = s.synblast('vm', 'snapshot', 'mirror-msdos', '--yes');
    assert.equal(none.code, 1);
    assert.match(none.stderr, /synblast vm create mirror-msdos/);
    create();
    assert.equal(s.synblast('vm', 'reset', 'mirror-msdos').code, 2);
  });

  test('reset with no baseline rebuilds C: from the seed and copies the BIOS settings again', async () => {
    create('slow-386sx');
    const vm = vmPaths('slow-386sx');
    markC('slow-386sx', 9);
    fs.writeFileSync(nvrFile('slow-386sx'), 'damaged');
    writeFile(path.join(vm.nvr, 'extra.nvr'), 'x');
    writeFile(path.join(vm.floppy, 'A.IMG'), 'x');

    const reset = s.synblast('vm', 'reset', 'slow-386sx', '--yes');
    assert.equal(reset.code, 0, reset.stderr);
    assert.match(reset.stdout, /no baseline, rebuilding/);
    assert.equal(await sha256File(vm.cImg), await sha256File(s.paths.seed.cImg));
    assert.equal(fs.readFileSync(nvrFile('slow-386sx'), 'utf8'), 'seed-bios-slow-386sx', 'the BIOS settings survive the rebuild');
    assert.deepEqual(fs.readdirSync(vm.nvr), ['machine.nvr']);
    assert.deepEqual(fs.readdirSync(vm.floppy), []);
  });

  test('reset with no baseline says when the master disk has no BIOS settings, and leaves the machine with empty ones', () => {
    create('slow-386sx');
    fs.rmSync(s.paths.seed.nvr('slow-386sx'), { recursive: true });
    const preview = s.synblast('vm', 'reset', 'slow-386sx', '--preview');
    assert.equal(preview.code, 0, preview.stderr);
    assert.match(preview.stdout, /empty BIOS settings/);
    assert.match(preview.stdout, /first boot/);

    const reset = s.synblast('vm', 'reset', 'slow-386sx', '--yes');
    assert.equal(reset.code, 0, reset.stderr);
    assert.deepEqual(fs.readdirSync(vmPaths('slow-386sx').nvr), []);

    create('sb20-msdos');
    const withSettings = s.synblast('vm', 'reset', 'sb20-msdos', '--preview');
    assert.match(withSettings.stdout, /master disk's BIOS settings/);
  });

  test('reset with no baseline and no master disk refuses an MS-DOS machine and leaves its C: alone', () => {
    create();
    markC('mirror-msdos', 9);
    fs.rmSync(s.paths.seed.dir, { recursive: true });
    const after = snapshotTree(s.home);
    for (const args of [['--yes'], ['--preview']]) {
      const result = s.json('vm', 'reset', 'mirror-msdos', ...args);
      assert.equal(result.code, 1, args.join(' '));
      assert.match(result.envelope.error.message, /no master disk/);
      assert.equal(result.envelope.error.hint, 'synblast media add msdos622 <folder>');
    }
    assert.deepEqual(snapshotTree(s.home), after);
    assert.equal(fs.readFileSync(vmPaths('mirror-msdos').cImg)[4096], 9);
  });

  test('reset refuses a baseline whose c.img no longer matches its meta, and a preview changes nothing', async () => {
    create();
    assert.equal(s.synblast('vm', 'snapshot', 'mirror-msdos', '--yes').code, 0);
    const before = snapshotTree(s.home);
    for (const verb of [['reset'], ['snapshot']]) {
      const result = s.synblast('vm', ...verb, 'mirror-msdos', '--preview');
      assert.equal(result.code, 0, result.stderr);
    }
    assert.deepEqual(snapshotTree(s.home), before);

    fs.appendFileSync(s.paths.baseline('mirror-msdos').cImg, 'tampered');
    const result = s.synblast('vm', 'reset', 'mirror-msdos', '--yes');
    assert.equal(result.code, 1);
    assert.match(result.stderr, /does not match its meta\.json/);
  });
});

describe('env check', () => {
  test('reports how many machines are created, counted from the profiles', () => {
    const count = () => s.json('env', 'check').envelope.data.checks.find((c) => c.name === 'machines');
    assert.equal(count().detail, '0 of 8 created');
    assert.equal(count().status, 'info');
    create();
    create('sb20-msdos');
    assert.equal(count().detail, '2 of 8 created');
  });
});
