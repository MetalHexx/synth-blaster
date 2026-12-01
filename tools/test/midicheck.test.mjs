import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { CliError, UsageError } from '../lib/cli.mjs';
import { buildImage, readImage, toCrlf } from '../lib/fat.mjs';
import { createLog } from '../lib/log.mjs';
import { enumerateCombinations, pollAllowance, runCombination, runMidiCheck } from '../lib/midicheck.mjs';
import { openSender } from '../lib/midi.mjs';
import { testSet } from '../lib/midiset.mjs';
import { launchDetached } from '../lib/proc.mjs';
import { repoLayout } from '../lib/paths.mjs';
import { loadProfile } from '../lib/profiles.mjs';
import { captureStreams, runSynblast } from './helpers.mjs';
import { FAKE_86BOX, seedEnv, snapshotTree, writeFile } from './vmenv.mjs';

const FAST = { settleMs: 100, stallMs: 400, closeGraceMs: 300 };
const KNOBS = ['SYNBLAST_FAKE_MIDI_LOG', 'FAKE86BOX_SCRIPT', 'FAKE86BOX_DSP', 'FAKE86BOX_SYNBLAST_OUT', 'FAKE86BOX_POLLED_EXTRA'];
const CONFIG_SYS = fs.readFileSync(path.join(repoLayout().dos, 'msdos622', 'CONFIG.SYS'), 'latin1');

let lab;
let ctx;
let midiLog;
let sender;
const set = testSet({ burstSeconds: 0.2 });

/** Puts a created machine in the home: a C: with the real CONFIG.SYS, BIOS settings and a D: of its own. */
function makeMachine(name) {
  const vm = lab.paths.vm(name);
  const c = buildImage({
    geometry: { cylinders: 30, heads: 16, sectorsPerTrack: 63 },
    clusterSize: 2048,
    label: 'DOS',
    files: [{ path: 'CONFIG.SYS', bytes: toCrlf(Buffer.from(CONFIG_SYS, 'latin1')) }],
  }).image;
  writeFile(vm.cImg, c);
  writeFile(path.join(vm.nvr, 'machine.nvr'), `bios-${name}`);
  writeFile(vm.dImg, 'the machine own D:');
}

beforeEach(async () => {
  lab = seedEnv('synblast-midicheck-');
  midiLog = path.join(lab.tmp, 'midi-sent.log');
  // The fake 86Box is spawned with this process's environment, not ctx.env.
  process.env.SYNBLAST_FAKE_MIDI_LOG = midiLog;
  const streams = captureStreams();
  ctx = {
    repo: { ...repoLayout(), build: path.join(lab.tmp, 'build') },
    paths: lab.paths,
    env: { ...lab.env, FAKEMIDI_INPUTS: '["SYNBLAST"]', FAKEMIDI_OUTPUTS: '["SYNBLAST"]' },
    opts: {},
    args: {},
    log: createLog({ stdout: streams.stdout, stderr: streams.stderr }),
  };
  writeFile(path.join(ctx.repo.build, 'SYNBLAST.EXE'), 'program');
  writeFile(path.join(ctx.repo.build, 'MIDITEST.EXE'), 'miditest');
  fs.writeFileSync(
    path.join(ctx.repo.build, 'build.json'),
    JSON.stringify({ targets: ['SYNBLAST.EXE', 'MIDITEST.EXE'].map((name) => ({ name })) }),
  );
  for (const name of ['mirror-msdos', 'sb15-msdos']) makeMachine(name);
  sender = await openSender(ctx, 'SYNBLAST');
});

afterEach(async () => {
  await sender?.close();
  for (const knob of KNOBS) delete process.env[knob];
  await lab.cleanup();
});

const combo = (vm, boot, route) => ({ vm, boot, route, profile: loadProfile(ctx.repo, vm) });
const run = (vm, boot, route, extra = {}) => runCombination(ctx, combo(vm, boot, route), { set, timeoutMs: 8000, sender, ...FAST, ...extra });
const sentHex = () => (fs.existsSync(midiLog) ? fs.readFileSync(midiLog, 'utf8').split('\n').filter(Boolean) : []);
const runFolders = () => (fs.existsSync(lab.paths.runs) ? fs.readdirSync(lab.paths.runs) : []);

describe('enumerateCombinations', () => {
  test('every profile gives its boots times its card routes: 37 in all', () => {
    assert.equal(enumerateCombinations(ctx.repo).length, 37);
  });

  test('one machine lists boots in order, then routes', () => {
    const rows = enumerateCombinations(ctx.repo, { vm: 'mirror-msdos' }).map((c) => `${c.boot}-${c.route}`);
    assert.deepEqual(rows, ['none-mpu', 'none-sb', 'emm386-mpu', 'emm386-sb', 'jemm-mpu', 'jemm-sb']);
  });

  test('the filters narrow the list, and an empty selection is a usage error', () => {
    assert.equal(enumerateCombinations(ctx.repo, { vm: 'mirror-msdos', boot: 'emm386', route: 'sb' }).length, 1);
    assert.equal(enumerateCombinations(ctx.repo, { route: 'mpu' }).length, 4 * 3 + 2);
    assert.throws(() => enumerateCombinations(ctx.repo, { vm: 'sb15-msdos', route: 'mpu' }), UsageError);
    assert.throws(() => enumerateCombinations(ctx.repo, { vm: 'no-such-vm' }), UsageError);
  });
});

describe('runCombination', () => {
  test('a good run passes, sends the whole set once and removes its scratch folder', async () => {
    const row = await run('mirror-msdos', 'none', 'mpu');
    assert.equal(row.result, 'pass', row.problem ?? '');
    assert.equal(row.stage, 'done');
    assert.equal(row.ready.boot, 'NONE');
    assert.deepEqual(row.bytes, { expected: set.bytes.length, got: set.bytes.length, polled: 0 });
    assert.equal(row.synblast.ok, true);
    assert.equal(row.firstDifference, null);
    assert.deepEqual(sentHex(), set.messages.map((m) => m.toString('hex').toUpperCase()));
    assert.deepEqual(runFolders(), []);
  });

  test('the run happens on a copy: its C: boots the choice with no wait and its D: runs MIDITEST on the route', async () => {
    const before = snapshotTree(lab.paths.vm('mirror-msdos').dir);
    ctx.opts.keep = true;
    const row = await run('mirror-msdos', 'emm386', 'sb', { stamp: 'S1' });
    assert.equal(row.result, 'pass', row.problem ?? '');
    assert.equal(row.ready.v86, '1');

    const folder = path.join(lab.paths.runs, 'S1-mirror-msdos-emm386-sb');
    const c = readImage(fs.readFileSync(path.join(folder, 'c.img')));
    assert.match(c.readFile('CONFIG.SYS').toString('latin1'), /^MENUDEFAULT=EMM386,0\r?$/m);
    const batch = readImage(fs.readFileSync(path.join(folder, 'd.img'))).readFile('ENV/RUN.BAT').toString('latin1');
    assert.equal(
      batch,
      '@ECHO OFF\r\nD:\\SYNBLAST\\SYNBLAST.EXE /? > D:\\SYNBLAST.OUT\r\nD:\\LAB\\MIDITEST.EXE /CHECK /SB /ATTACH=D:\\SYNBLAST.OUT\r\n',
    );
    assert.equal(fs.readFileSync(path.join(folder, 'nvr', 'machine.nvr'), 'utf8'), 'bios-mirror-msdos');
    assert.deepEqual(snapshotTree(lab.paths.vm('mirror-msdos').dir), before);
  });

  test('SysEx that arrives by polling passes with a limit and counts the polled bytes apart', async () => {
    process.env.FAKE86BOX_SCRIPT = 'polled';
    const row = await run('mirror-msdos', 'none', 'sb');
    assert.equal(row.result, 'pass-limit');
    assert.equal(row.problem, null);
    assert.equal(row.bytes.polled, 1024 + 7);
    assert.equal(row.bytes.got, set.bytes.length);
  });

  test('a few polled bytes beyond the SysEx still pass with a limit; polling more than the allowance fails', async () => {
    process.env.FAKE86BOX_SCRIPT = 'polled';
    const allowance = pollAllowance(set);
    assert.ok(allowance > 1024 + 7);
    process.env.FAKE86BOX_POLLED_EXTRA = String(allowance - (1024 + 7));
    const near = await run('mirror-msdos', 'none', 'sb');
    assert.equal(near.result, 'pass-limit', near.problem ?? '');
    assert.equal(near.bytes.polled, allowance);

    process.env.FAKE86BOX_POLLED_EXTRA = String(allowance - (1024 + 7) + 1);
    const over = await run('mirror-msdos', 'none', 'sb');
    assert.equal(over.result, 'fail');
    assert.match(over.problem, new RegExp(`${allowance + 1} bytes were polled, over the ${allowance} allowed`));
    assert.equal(over.firstDifference, null);
  });

  test('a route that polls every byte fails although every byte arrived in order', async () => {
    process.env.FAKE86BOX_SCRIPT = 'pollall';
    const row = await run('mirror-msdos', 'none', 'sb');
    assert.equal(row.result, 'fail');
    assert.equal(row.bytes.got, set.bytes.length);
    assert.equal(row.bytes.polled, set.bytes.length);
    assert.match(row.problem, /the interrupt path is not receiving/);
  });

  test('a dropped byte fails and says where the bytes first differ', async () => {
    process.env.FAKE86BOX_SCRIPT = 'drop';
    const row = await run('mirror-msdos', 'none', 'mpu');
    assert.equal(row.result, 'fail');
    assert.equal(row.bytes.got, set.bytes.length - 1);
    assert.equal(row.firstDifference.at, 100);
    assert.match(row.problem, /first difference at byte 100/);
  });

  test('an extra byte fails and says where it is', async () => {
    process.env.FAKE86BOX_SCRIPT = 'extra';
    const row = await run('mirror-msdos', 'none', 'mpu');
    assert.equal(row.result, 'fail');
    assert.equal(row.bytes.got, set.bytes.length + 1);
    assert.equal(row.firstDifference.at, set.bytes.length);
  });

  test('a wrong boot in READY fails before anything is sent', async () => {
    process.env.FAKE86BOX_SCRIPT = 'wrongboot';
    const row = await run('mirror-msdos', 'jemm', 'mpu');
    assert.equal(row.result, 'fail');
    assert.equal(row.stage, 'booting');
    assert.match(row.problem, /READY boot=NONE, wanted JEMM/);
    assert.deepEqual(sentHex(), []);
  });

  test('the DSP version is checked when the profile sets one', async () => {
    const bad = await run('sb15-msdos', 'none', 'sb');
    assert.equal(bad.result, 'fail');
    assert.match(bad.problem, /READY dsp=4\.13, wanted 1\.05/);
    process.env.FAKE86BOX_DSP = '1.05';
    assert.equal((await run('sb15-msdos', 'none', 'sb')).result, 'pass');
  });

  test('a program banner of another version fails the run', async () => {
    process.env.FAKE86BOX_SYNBLAST_OUT = 'SYNTH-BLASTER 0.0.0-stale\r\n';
    const row = await run('mirror-msdos', 'none', 'mpu');
    assert.equal(row.result, 'fail');
    assert.equal(row.synblast.ok, false);
    assert.equal(row.synblast.line, 'SYNTH-BLASTER 0.0.0-stale');
  });

  test('a guest that never says READY times out in the booting stage', async () => {
    process.env.FAKE86BOX_SCRIPT = 'hang';
    const row = await run('mirror-msdos', 'none', 'mpu', { timeoutMs: 700 });
    assert.equal(row.result, 'fail');
    assert.equal(row.stage, 'booting');
    assert.match(row.problem, /timed out/);
    assert.deepEqual(runFolders(), []);
  });
});

describe('runMidiCheck', () => {
  const checkCtx = (opts = {}, args = { vm: 'mirror-msdos' }) => ({ ...ctx, args, opts: { 'skip-build': true, ...opts } });
  // The limit covers a whole combination, and a loaded CI runner takes seconds to boot even the fake.
  const tuning = { burstSeconds: 0.2, timeoutMs: 8000, ...FAST };
  /** A check that should pass: when it fails, each row's reason goes into the test's message. */
  const passingCheck = (context) =>
    runMidiCheck(context, tuning).catch((err) => {
      const why = err.data?.combinations.filter((c) => c.problem).map((c) => `${c.vm} ${c.boot} ${c.route}: ${c.problem}`);
      if (why) err.message = `${err.message}: ${why.join('; ')}`;
      throw err;
    });

  test('a hang fails only its combination; the others run, and the report is written', async () => {
    process.env.FAKE86BOX_SCRIPT = 'hang@none-sb';
    const before = snapshotTree(lab.paths.vm('mirror-msdos').dir);
    await assert.rejects(runMidiCheck(checkCtx({ boot: 'none' }), tuning), (err) => {
      assert.ok(err instanceof CliError);
      assert.match(err.message, /1 of 2 combinations failed/);
      assert.deepEqual(
        err.data.combinations.map((c) => [c.route, c.result, c.stage]),
        [
          ['mpu', 'pass', 'done'],
          ['sb', 'fail', 'booting'],
        ],
      );
      return true;
    });
    const [stamp] = fs.readdirSync(path.join(ctx.repo.build, 'midicheck'));
    const dir = path.join(ctx.repo.build, 'midicheck', stamp);
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'report.json'), 'utf8'));
    assert.equal(report.set.bytes, set.bytes.length);
    assert.equal(report.tools['86box'], '6.0');
    assert.deepEqual(fs.readdirSync(dir).sort(), ['mirror-msdos-none-mpu.log', 'mirror-msdos-none-sb.log', 'report.json']);
    assert.match(fs.readFileSync(path.join(dir, 'mirror-msdos-none-mpu.log'), 'utf8'), /guest: SBLAB READY/);
    assert.deepEqual(snapshotTree(lab.paths.vm('mirror-msdos').dir), before);
  });

  test('without --skip-build it builds the programs first, then checks', async () => {
    const wcl = path.join(lab.tmp, 'fake-wcl.mjs');
    const script = [
      "import fs from 'node:fs';",
      'const args = process.argv.slice(2);',
      "if (args.length === 0) { console.log('Open Watcom C/C++ x86 16-bit Compile and Link Utility'); console.log('Version 2.0 beta Nov  1 2026'); process.exit(1); }",
      "fs.writeFileSync(args.find((a) => a.startsWith('-fe=')).slice(4), 'MZ built by the check');",
    ];
    fs.writeFileSync(wcl, `${script.join('\n')}\n`);
    for (const name of ['SYNBLAST.EXE', 'MIDITEST.EXE', 'build.json']) fs.rmSync(path.join(ctx.repo.build, name));
    const env = { ...ctx.env, SYNBLAST_WATCOM: process.execPath, SYNBLAST_WATCOM_PREFIX_ARGS: JSON.stringify([wcl]) };
    const report = await passingCheck({ ...checkCtx({ boot: 'none', route: 'mpu' }), env, opts: { boot: 'none', route: 'mpu' } });
    assert.deepEqual(report.combinations.map((c) => c.result), ['pass']);
    for (const name of ['SYNBLAST.EXE', 'MIDITEST.EXE']) {
      assert.equal(fs.readFileSync(path.join(ctx.repo.build, name), 'utf8'), 'MZ built by the check');
    }
    assert.ok(fs.existsSync(path.join(ctx.repo.build, 'build.json')));
  });

  test('a single combination runs alone', async () => {
    const report = await passingCheck(checkCtx({ boot: 'emm386', route: 'sb' }));
    assert.deepEqual(report.combinations.map((c) => `${c.vm} ${c.boot} ${c.route} ${c.result}`), ['mirror-msdos emm386 sb pass']);
  });

  test('a machine that is running is refused up front, by name', async () => {
    const vm = lab.paths.vm('sb15-msdos');
    await launchDetached(process.execPath, [FAKE_86BOX], { cwd: os.tmpdir(), pidFile: vm.pid });
    await assert.rejects(runMidiCheck(checkCtx({}, { vm: 'sb15-msdos' }), tuning), /sb15-msdos is running/);
    assert.deepEqual(sentHex(), []);
    assert.deepEqual(runFolders(), []);
  });

  test('a leftover lock-check file is reported as itself, not as a running machine', { skip: process.platform !== 'win32' }, async () => {
    writeFile(`${lab.paths.vm('mirror-msdos').cImg}.sbcheck`, 'a disk a lock check could not put back');
    await assert.rejects(runMidiCheck(checkCtx(), tuning), /c\.img\.sbcheck already exists/);
    assert.deepEqual(sentHex(), []);
  });

  test('a machine that is not created is refused with the way to create it', async () => {
    await assert.rejects(runMidiCheck(checkCtx({}, { vm: 'slow-386sx' }), tuning), (err) => {
      assert.match(err.message, /not created: slow-386sx/);
      assert.match(err.hint, /synblast vm create slow-386sx/);
      return true;
    });
  });

  test('the lab port needs both an input and an output', async () => {
    const lonely = { ...checkCtx(), env: { ...ctx.env, FAKEMIDI_INPUTS: '["OTHER"]' } };
    await assert.rejects(runMidiCheck(lonely, tuning), /needs both an input and an output \(found no input, an output\)/);
  });

  test('a machine that still needs its first boot is reported not-ready, without starting 86Box', async () => {
    fs.rmSync(lab.paths.vm('sb15-msdos').nvr, { recursive: true });
    await assert.rejects(runMidiCheck(checkCtx({}, { vm: 'sb15-msdos' }), tuning), (err) => {
      assert.match(err.message, /3 of 3 combinations failed/);
      for (const row of err.data.combinations) {
        assert.equal(row.result, 'not-ready');
        assert.match(row.problem, /^not ready: sb15-msdos still need a first boot/);
      }
      return true;
    });
    assert.deepEqual(sentHex(), []);
    assert.deepEqual(runFolders(), []);
  });

  test('a build without MIDITEST is refused with the way to build', async () => {
    fs.rmSync(path.join(ctx.repo.build, 'MIDITEST.EXE'));
    await assert.rejects(runMidiCheck(checkCtx(), tuning), /build\/ lacks LAB\/MIDITEST\.EXE/);
  });
});

describe('synblast midi check', () => {
  test('an empty selection is a usage error (exit 2), and the help lists the options', () => {
    const empty = runSynblast(['midi', 'check', 'sb15-msdos', '--route', 'mpu'], { env: lab.env });
    assert.equal(empty.code, 2);
    assert.match(empty.stderr, /no combination matches/);
    const help = runSynblast(['midi', 'check', '--help'], { env: lab.env });
    assert.match(help.stdout, /--skip-build/);
    assert.match(help.stdout, /--keep/);
  });
});
