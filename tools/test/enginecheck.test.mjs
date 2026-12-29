import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { CliError, UsageError } from '../lib/cli.mjs';
import { enumerateEngineCombinations, passedLine, renderEngineReport, runEngineCheck, runEngineCombination, sendAndWait } from '../lib/enginecheck.mjs';
import { engineSet, loadSet } from '../lib/engineset.mjs';
import { pollAllowance } from '../lib/midicheck.mjs';
import { interfaceScript } from '../lib/keyscript.mjs';
import { buildImage, readImage, toCrlf } from '../lib/fat.mjs';
import { createLog } from '../lib/log.mjs';
import { openSender } from '../lib/midi.mjs';
import { repoLayout } from '../lib/paths.mjs';
import { captureStreams, runSynblast } from './helpers.mjs';
import { seedEnv, snapshotTree, writeFile } from './vmenv.mjs';

const FAST = { pauseMs: 50, settleMs: 100, tailSettleMs: 100, stallMs: 600, closeGraceMs: 300, setupSettleMs: 100, setupNoteMs: 400, setupQuietBursts: 1 };
const KNOBS = ['SYNBLAST_FAKE_MIDI_LOG', 'FAKE86BOX_SCRIPT', 'FAKE86BOX_DSP', 'FAKE86BOX_POLLED_EXTRA'];
const CONFIG_SYS = fs.readFileSync(path.join(repoLayout().dos, 'msdos622', 'CONFIG.SYS'), 'latin1');

let lab;
let ctx;
let midiLog;
let sender;
const set = engineSet();
/** The phase-B load a run sends after the cable set: quiet on the channels the key script sets by hand. */
const byHand = interfaceScript().expect.channels.filter((c) => c.volDelta !== undefined || c.pan !== undefined);
const load = loadSet({ quiet: byHand.map((c) => c.ch - 1) });

/** Puts a created machine in the home: a C: with the real CONFIG.SYS, BIOS settings and a D: of its own. */
function makeMachine(name, { nvr = true } = {}) {
  const vm = lab.paths.vm(name);
  const c = buildImage({
    geometry: { cylinders: 30, heads: 16, sectorsPerTrack: 63 },
    clusterSize: 2048,
    label: 'DOS',
    files: [{ path: 'CONFIG.SYS', bytes: toCrlf(Buffer.from(CONFIG_SYS, 'latin1')) }],
  }).image;
  writeFile(vm.cImg, c);
  if (nvr) writeFile(path.join(vm.nvr, 'machine.nvr'), `bios-${name}`);
  writeFile(vm.dImg, 'the machine own D:');
}

beforeEach(async () => {
  lab = seedEnv('synblast-enginecheck-');
  midiLog = path.join(lab.tmp, 'midi-sent.log');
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
  for (const name of ['mirror-msdos', 'sb15-msdos', 'sbpro2-msdos', 'ega-msdos', 'hercules-msdos']) makeMachine(name);
  sender = await openSender(ctx, 'SYNBLAST');
});

afterEach(async () => {
  await sender?.close();
  for (const knob of KNOBS) delete process.env[knob];
  await lab.cleanup();
});

const combo = (vm, boot) => enumerateEngineCombinations(ctx.repo, { vm, boot })[0];
const run = (vm, boot, extra = {}) => runEngineCombination(ctx, combo(vm, boot), { set, timeoutMs: 20000, sender, ...FAST, ...extra });
/** What the setup check plays first, which must choose nothing (`setupQuietBursts: 1` in `FAST`), then the note-on and note-off it plays until the setup screen chooses. */
const SETUP_QUIET = ['F8', 'FE', '903C00', '803C40'];
const SETUP_NOTES = [...SETUP_QUIET, '903C64', '803C40'];
const hexOf = (messages) => messages.map((m) => m.toString('hex').toUpperCase());
const sentHex = () => (fs.existsSync(midiLog) ? fs.readFileSync(midiLog, 'utf8').split('\n').filter(Boolean) : []);
const runFolders = () => (fs.existsSync(lab.paths.runs) ? fs.readdirSync(lab.paths.runs) : []);

describe('enumerateEngineCombinations', () => {
  test('37 combinations: 31 play (both inputs of a Vibra 16S, the Pro 2 on its own) and 6 refuse an OPL2', () => {
    const all = enumerateEngineCombinations(ctx.repo);
    assert.equal(all.length, 37);
    const count = (expect) => all.filter((c) => c.expect === expect).length;
    assert.deepEqual([count('play'), count('refuse-opl2'), count('refuse-mpu')], [31, 6, 0]);
    assert.equal(all.filter((c) => c.expect === 'play' && c.route === 'mpu').length, 14);
  });

  test('a machine gives its boots in order, each on every route it has, and an OPL2 card only its first', () => {
    assert.deepEqual(
      enumerateEngineCombinations(ctx.repo, { vm: 'mirror-msdos' }).map((c) => `${c.boot}-${c.route}-${c.expect}`),
      ['none-mpu-play', 'none-sb-play', 'emm386-mpu-play', 'emm386-sb-play', 'jemm-mpu-play', 'jemm-sb-play'],
    );
    assert.deepEqual(
      enumerateEngineCombinations(ctx.repo, { vm: 'sbpro2-msdos', boot: 'jemm' }).map((c) => `${c.route}-${c.expect}`),
      ['sb-play'],
    );
    assert.deepEqual(
      enumerateEngineCombinations(ctx.repo, { vm: 'sb15-msdos' }).map((c) => `${c.boot}-${c.route}-${c.expect}`),
      ['none-sb-refuse-opl2', 'emm386-sb-refuse-opl2', 'jemm-sb-refuse-opl2'],
    );
  });

  test('exactly the 17 sb combinations of OPL3 machines get the setup check', () => {
    const all = enumerateEngineCombinations(ctx.repo);
    const setups = all.filter((c) => c.setup);
    assert.equal(setups.length, 17);
    assert.ok(setups.every((c) => c.route === 'sb' && c.expect === 'play'));
    assert.deepEqual(
      enumerateEngineCombinations(ctx.repo, { vm: 'mirror-msdos' }).filter((c) => c.setup).map((c) => `${c.boot}-${c.route}`),
      ['none-sb', 'emm386-sb', 'jemm-sb'],
    );
    assert.equal(enumerateEngineCombinations(ctx.repo, { vm: 'sb15-msdos' }).filter((c) => c.setup).length, 0);
  });

  test('--route narrows to that input; a route no machine has is a usage error', () => {
    const sb = enumerateEngineCombinations(ctx.repo, { route: 'sb' });
    assert.ok(sb.every((c) => c.route === 'sb'));
    assert.equal(sb.length, 14 + 3 + 6);
    assert.deepEqual(enumerateEngineCombinations(ctx.repo, { vm: 'mirror-msdos', boot: 'none', route: 'mpu' }).map((c) => c.route), ['mpu']);
    assert.throws(() => enumerateEngineCombinations(ctx.repo, { vm: 'sbpro2-msdos', route: 'mpu' }), UsageError);
  });

  test('an empty selection is a usage error', () => {
    assert.throws(() => enumerateEngineCombinations(ctx.repo, { vm: 'mirror-freedos', boot: 'emm386' }), UsageError);
    assert.throws(() => enumerateEngineCombinations(ctx.repo, { vm: 'no-such-vm' }), UsageError);
  });
});

describe('runEngineCombination', () => {
  test('a good run passes, sends the set and then the tail, and removes its scratch folder', async () => {
    const row = await run('mirror-msdos', 'none');
    assert.equal(row.result, 'pass', row.problem ?? '');
    assert.equal(row.stage, 'done');
    assert.equal(row.ready.prog, 'SYNBLAST');
    assert.equal(row.ready.boot, 'NONE');
    assert.deepEqual(row.tail, { expected: set.tail.bytes.length, got: set.tail.bytes.length });
    assert.ok(row.stats.events > 0);
    assert.equal(row.stats.snapshots, set.snapshots);
    assert.ok(row.events.includes('MARK snapshot p1 n1'));
    assert.ok(row.events.length > 0);
    assert.deepEqual(sentHex(), hexOf([...set.messages, ...load.messages, ...set.tail.messages]));
    assert.deepEqual(runFolders(), []);
  });

  test('the sensing-in-the-feed layout passes too', async () => {
    const feedSet = engineSet({ sensing: 'feed' });
    const row = await run('mirror-msdos', 'jemm', { set: feedSet });
    assert.equal(row.result, 'pass', row.problem ?? '');
    assert.equal(row.ready.v86, '1');
    assert.deepEqual(sentHex(), hexOf([...feedSet.messages, ...load.messages, ...feedSet.tail.messages]));
  });

  test("the run's D: holds the feed byte for byte, the key script and the batch file; the machine's own files are untouched", async () => {
    const before = snapshotTree(lab.paths.vm('mirror-msdos').dir);
    ctx.opts.keep = true;
    const row = await run('mirror-msdos', 'emm386', { stamp: 'S1' });
    assert.equal(row.result, 'pass', row.problem ?? '');

    const d = readImage(fs.readFileSync(path.join(lab.paths.runs, 'S1-mirror-msdos-emm386-mpu', 'd.img')));
    assert.ok(set.feed.includes(0x0a), 'the feed should hold a 0Ah, which CR LF conversion would break');
    assert.deepEqual(d.readFile('ENV/FEED.BIN'), set.feed);
    assert.equal(d.readFile('ENV/KEYS.TXT').toString('latin1'), interfaceScript().text);
    assert.equal(
      d.readFile('ENV/RUN.BAT').toString('latin1'),
      [
        '@ECHO OFF',
        'D:\\SYNBLAST\\SYNBLAST.EXE /CHECK /MPU /FEED=D:\\ENV\\FEED.BIN /KEYS=D:\\ENV\\KEYS.TXT > D:\\SYNBLAST.OUT',
        'IF ERRORLEVEL 1 ECHO SBEXIT ERROR>> D:\\SYNBLAST.OUT',
        'D:\\LAB\\MIDITEST.EXE /CHECK /MPU /ATTACH=D:\\SYNBLAST.OUT',
        '',
      ].join('\r\n'),
    );
    assert.deepEqual(snapshotTree(lab.paths.vm('mirror-msdos').dir), before);
  });

  test('the batch file gives SYNBLAST and MIDITEST the route being checked', async () => {
    ctx.opts.keep = true;
    const row = await runEngineCombination(ctx, enumerateEngineCombinations(ctx.repo, { vm: 'mirror-msdos', boot: 'none', route: 'sb' })[0], {
      set,
      timeoutMs: 20000,
      sender,
      stamp: 'S2',
      ...FAST,
    });
    assert.equal(row.result, 'pass', row.problem ?? '');
    assert.equal(row.ready.route, 'SB');
    const d = readImage(fs.readFileSync(path.join(lab.paths.runs, 'S2-mirror-msdos-none-sb', 'd.img')));
    const batch = d.readFile('ENV/RUN.BAT').toString('latin1');
    assert.match(batch, /SYNBLAST\.EXE \/CHECK \/SB \/FEED=/);
    assert.match(batch, /MIDITEST\.EXE \/CHECK \/SB \/ATTACH=/);
  });

  test('a Sound Blaster Pro 2 plays on its Sound Blaster MIDI input, judged against its A port', async () => {
    const row = await run('sbpro2-msdos', 'none');
    assert.equal(row.result, 'pass', row.problem ?? '');
    assert.equal(row.expect, 'play');
    assert.equal(row.ready.prog, 'SYNBLAST');
    assert.equal(row.ready.port, '220');
    assert.deepEqual(sentHex(), [...SETUP_NOTES, ...hexOf([...set.messages, ...load.messages, ...set.tail.messages])]);
  });

  test('polling the SysEx on the Sound Blaster MIDI route passes; polling beyond the allowance fails, in either report', async () => {
    process.env.FAKE86BOX_SCRIPT = 'polled';
    const ok = await run('sbpro2-msdos', 'none');
    assert.equal(ok.result, 'pass', ok.problem ?? '');
    const allowance = pollAllowance(set);
    process.env.FAKE86BOX_POLLED_EXTRA = String(allowance);
    const over = await run('sbpro2-msdos', 'none');
    assert.equal(over.result, 'fail');
    assert.match(over.problem, /polled/);
    assert.match(over.problem, /tail: \d+ bytes were polled, over the \d+ allowed/);
    delete process.env.FAKE86BOX_POLLED_EXTRA;
  });

  test('a card with an OPL2 is refused with its message, and only the tail is sent', async () => {
    process.env.FAKE86BOX_DSP = '1.05';
    const row = await run('sb15-msdos', 'none');
    assert.equal(row.result, 'pass', row.problem ?? '');
    assert.equal(row.expect, 'refuse-opl2');
    assert.equal(row.stage, 'done');
    assert.equal(row.ready.prog, undefined);
    assert.deepEqual(sentHex(), hexOf(set.tail.messages));
    assert.deepEqual(runFolders(), []);
  });

  test('a refusing combination gets no key script', async () => {
    process.env.FAKE86BOX_DSP = '1.05';
    ctx.opts.keep = true;
    const row = await run('sb15-msdos', 'none');
    assert.equal(row.result, 'pass', row.problem ?? '');
    const d = readImage(fs.readFileSync(path.join(lab.paths.runs, runFolders()[0], 'd.img')));
    assert.ok(!d.exists('ENV/KEYS.TXT'));
    assert.ok(!d.readFile('ENV/RUN.BAT').toString('latin1').includes('/KEYS'));
  });

  test('a wrong steal in the log fails, naming the event and the expected and received sets', async () => {
    process.env.FAKE86BOX_SCRIPT = 'badsteal';
    const row = await run('mirror-msdos', 'none');
    assert.equal(row.result, 'fail');
    assert.match(row.problem, /event \d+: message \d+ .*expected \[.*CUT.*\], got \[/);
    assert.equal(row.stage, 'reporting');
  });

  test('a register that differs from the register model fails, naming the register and its voice', async () => {
    process.env.FAKE86BOX_SCRIPT = 'badregs';
    const row = await run('mirror-msdos', 'none');
    assert.equal(row.result, 'fail');
    assert.match(row.problem, /snapshot 2 differs from the register model: [0-9A-F]{3}h \(voice \d+, C0h\) is /);
    assert.equal(row.stage, 'reporting');
  });

  test("the screen read-back is checked against each machine's display: VGA, EGA and Hercules all pass", async () => {
    for (const vm of ['mirror-msdos', 'ega-msdos', 'hercules-msdos']) {
      const row = await run(vm, 'none');
      assert.equal(row.result, 'pass', `${vm}: ${row.problem ?? ''}`);
    }
  });

  test('block lines that do not fit the display fail, naming the VIDEO line and what the display needs', async () => {
    process.env.FAKE86BOX_SCRIPT = 'badvideo';
    const row = await run('ega-msdos', 'none');
    assert.equal(row.result, 'fail');
    assert.match(row.problem, /VIDEO is mode=3 mono=0 card=0 blocks=0, a ega display needs card=0 blocks=14/);
  });

  test('a card whose screen differs from the back buffer fails, naming the cell', async () => {
    process.env.FAKE86BOX_SCRIPT = 'badcells';
    const row = await run('hercules-msdos', 'none');
    assert.equal(row.result, 'fail');
    assert.match(row.problem, /CELLS: the card's screen differs from what was drawn: row 3 col 10: card holds /);
  });

  test('the load is sent between the cable set and the tail, and the run is judged on both reports', async () => {
    const row = await run('mirror-msdos', 'none');
    assert.equal(row.result, 'pass', row.problem ?? '');
    const sent = sentHex();
    assert.deepEqual(sent.slice(set.messages.length, sent.length - set.tail.messages.length), hexOf(load.messages));
  });

  test('a longest MIDI wait at the limit in either report fails the run, naming the machine, the wait and the limit', async () => {
    for (const script of ['slowa', 'slowb']) {
      process.env.FAKE86BOX_SCRIPT = script;
      const row = await run('mirror-msdos', 'jemm');
      assert.equal(row.result, 'fail', script);
      assert.equal(row.vm, 'mirror-msdos');
      assert.equal(row.stage, 'reporting');
      assert.match(row.problem, /engine\.wait: the longest wait of MIDI for service was 10000 us, not under the 10000 us limit/);
    }
  });

  test("slow-386sx's wait over the limit is an accepted exception: it passes, and the row keeps both waits and says so", async () => {
    makeMachine('slow-386sx');
    for (const script of ['slowa', 'slowb']) {
      process.env.FAKE86BOX_SCRIPT = script;
      const row = await run('slow-386sx', 'none');
      assert.equal(row.result, 'pass', row.problem ?? '');
      assert.equal(row.problem, null);
      assert.match(row.waitException, /accepted exception to the 10000 us wait limit/);
      assert.equal(Math.max(row.wait.a, row.wait.b), 10000);
    }
    delete process.env.FAKE86BOX_SCRIPT;
    const quick = await run('slow-386sx', 'none');
    assert.equal(quick.result, 'pass');
    assert.equal(quick.waitException, null);
    assert.ok(quick.wait.a < 10000 && quick.wait.b < 10000);
  });

  test('the closing line counts the rows that passed as accepted exceptions to the wait limit', () => {
    assert.equal(passedLine([{ waitException: null }, { waitException: null }]), '2 combinations passed');
    const excepted = { waitException: 'accepted exception to the 10000 us wait limit' };
    assert.equal(passedLine([excepted, { waitException: null }, excepted]), '3 combinations passed, 2 as accepted exceptions to the wait limit');
  });

  test('a key still on at the end fails, naming the counter', async () => {
    process.env.FAKE86BOX_SCRIPT = 'stuck';
    const row = await run('mirror-msdos', 'none');
    assert.equal(row.result, 'fail');
    assert.match(row.problem, /engine\.keyon: expected 0, got 1/);
  });

  test('a refusal on a card that should play fails with the refusal message', async () => {
    process.env.FAKE86BOX_SCRIPT = 'refuse';
    const row = await run('mirror-msdos', 'none');
    assert.equal(row.result, 'fail');
    assert.equal(row.stage, 'booting');
    assert.match(row.problem, /SYNBLAST refused to start: .*needs an OPL3/);
    assert.deepEqual(sentHex(), []);
  });

  test('a guest that never says READY times out in the booting stage', async () => {
    process.env.FAKE86BOX_SCRIPT = 'hang';
    const row = await run('mirror-msdos', 'none', { timeoutMs: 700 });
    assert.equal(row.result, 'fail');
    assert.equal(row.stage, 'booting');
    assert.match(row.problem, /timed out after 0\.7 s while booting/);
    assert.deepEqual(runFolders(), []);
  });

  test("a byte MIDITEST drops fails in the tail stage, and the engine's own report still passed", async () => {
    process.env.FAKE86BOX_SCRIPT = 'tailfail';
    const row = await run('mirror-msdos', 'none');
    assert.equal(row.result, 'fail');
    assert.equal(row.stage, 'tail');
    assert.match(row.problem, /tail: got \d+ of \d+ bytes; first difference at byte 1/);
    assert.equal(row.tail.got, set.tail.bytes.length - 1);
  });

  test('a wrong boot in SYNBLAST READY fails before anything is sent', async () => {
    process.env.FAKE86BOX_SCRIPT = 'wrongboot';
    const row = await run('mirror-msdos', 'jemm');
    assert.equal(row.result, 'fail');
    assert.match(row.problem, /READY boot=NONE, wanted JEMM; nothing was sent/);
    assert.deepEqual(sentHex(), []);
  });
});

describe('the setup check', () => {
  const sbCombo = (vm, boot) => enumerateEngineCombinations(ctx.repo, { vm, boot, route: 'sb' })[0];
  const runSetup = (vm, boot, extra = {}) =>
    runEngineCombination(ctx, sbCombo(vm, boot), { set, timeoutMs: 20000, sender, ...FAST, ...extra });

  test('a Vibra 16S run starts with the setup run on a write-protected floppy, then the engine run appending to the same file', async () => {
    ctx.opts.keep = true;
    const row = await runSetup('mirror-msdos', 'none', { stamp: 'S3' });
    assert.equal(row.result, 'pass', row.problem ?? '');
    assert.deepEqual(row.setup, { route: 'MPU', by: 'note', saved: '0' });
    assert.equal(row.stage, 'done');

    const dir = path.join(lab.paths.runs, 'S3-mirror-msdos-none-sb');
    const d = readImage(fs.readFileSync(path.join(dir, 'd.img')));
    assert.equal(
      d.readFile('ENV/RUN.BAT').toString('latin1'),
      [
        '@ECHO OFF',
        'A:\\SYNBLAST.EXE /CHECK /SETUP > D:\\SYNBLAST.OUT',
        'IF ERRORLEVEL 1 ECHO SBEXIT ERROR>> D:\\SYNBLAST.OUT',
        'D:\\SYNBLAST\\SYNBLAST.EXE /CHECK /SB /FEED=D:\\ENV\\FEED.BIN /KEYS=D:\\ENV\\KEYS.TXT >> D:\\SYNBLAST.OUT',
        'IF ERRORLEVEL 1 ECHO SBEXIT ERROR>> D:\\SYNBLAST.OUT',
        'D:\\LAB\\MIDITEST.EXE /CHECK /SB /ATTACH=D:\\SYNBLAST.OUT',
        '',
      ].join('\r\n'),
    );

    const floppy = path.join(dir, 'floppy', 'SETUP.IMG');
    assert.throws(() => fs.accessSync(floppy, fs.constants.W_OK), 'the floppy image should be read-only on the host');
    assert.equal(readImage(fs.readFileSync(floppy)).readFile('SYNBLAST.EXE').toString(), 'program');
    assert.match(fs.readFileSync(path.join(dir, '86box.cfg'), 'utf8'), /^fdd_01_fn = floppy\/SETUP\.IMG$/m);

    assert.deepEqual(sentHex(), [...SETUP_NOTES, ...hexOf([...set.messages, ...load.messages, ...set.tail.messages])]);
  });

  test('the Sound Blaster Pro 2, which has no MPU-401, chooses SB', async () => {
    const row = await runSetup('sbpro2-msdos', 'none');
    assert.equal(row.result, 'pass', row.problem ?? '');
    assert.equal(row.setup.route, 'SB');
  });

  test('a run on the mpu route has no setup check', async () => {
    ctx.opts.keep = true;
    const row = await run('mirror-msdos', 'none', { stamp: 'S4' });
    assert.equal(row.result, 'pass', row.problem ?? '');
    assert.equal(row.setup, undefined);
    assert.equal(fs.existsSync(path.join(lab.paths.runs, 'S4-mirror-msdos-none-mpu', 'floppy')), false);
  });

  test('no note ever choosing an input fails the row at the setup stage', async () => {
    process.env.FAKE86BOX_SCRIPT = 'nonote';
    const row = await runSetup('mirror-msdos', 'none', { setupWaitMs: 700 });
    assert.equal(row.result, 'fail');
    assert.equal(row.stage, 'setup');
    assert.equal(row.problem, 'no note chose an input');
    assert.ok(sentHex().filter((h) => h === '903C64').length >= 2, 'notes should have been played while it waited');
  });

  test('a setup screen that chooses on clock, active sensing, a velocity-0 note-on or a note-off fails the row before any note-on is played', async () => {
    process.env.FAKE86BOX_SCRIPT = 'earlychoose';
    const row = await runSetup('mirror-msdos', 'none');
    assert.equal(row.result, 'fail');
    assert.equal(row.stage, 'setup');
    assert.match(row.problem, /^the setup screen chose MPU by note when it was sent only MIDI clock, active sensing, a note-on with velocity 0 and a note-off$/);
    assert.deepEqual(sentHex(), SETUP_QUIET);
  });

  test('a save that succeeds on the floppy fails the row', async () => {
    process.env.FAKE86BOX_SCRIPT = 'saved';
    const row = await runSetup('mirror-msdos', 'none');
    assert.equal(row.result, 'fail');
    assert.equal(row.stage, 'setup');
    assert.match(row.problem, /saved=1/);
  });

  test('choosing MPU on a card that has no MPU-401 fails the row', async () => {
    process.env.FAKE86BOX_SCRIPT = 'badroute';
    const row = await runSetup('sbpro2-msdos', 'none');
    assert.equal(row.result, 'fail');
    assert.equal(row.stage, 'setup');
    assert.match(row.problem, /chose MPU, which it had not offered/);
  });

  test('the DETAIL of a passing row says what the setup chose', async () => {
    const row = await runSetup('mirror-msdos', 'none');
    const streams = captureStreams();
    renderEngineReport({ combinations: [row] }, createLog({ stdout: streams.stdout, stderr: streams.stderr }));
    assert.match(streams.out(), /setup chose MPU by a note/);
  });
});

describe('runEngineCheck', () => {
  const tuning = { timeoutMs: 20000, ...FAST };

  /** A repo with three profiles only: a playing machine, a refusing one and one that needs its first boot. */
  function smallRepo() {
    const profiles = path.join(lab.tmp, 'profiles');
    for (const name of ['mirror-msdos', 'sb15-msdos', 'mirror-freedos']) {
      fs.cpSync(path.join(ctx.repo.profiles, name), path.join(profiles, name), { recursive: true });
    }
    return { ...ctx.repo, profiles };
  }

  test('a machine that needs its first boot is not-ready while the others run; the report is written', async () => {
    process.env.FAKE86BOX_DSP = '1.05';
    makeMachine('mirror-freedos', { nvr: false });
    const repo = smallRepo();
    const checkCtx = { ...ctx, repo, args: {}, opts: { 'skip-build': true, boot: 'none' } };
    const played = [...set.messages, ...load.messages, ...set.tail.messages];
    await assert.rejects(runEngineCheck(checkCtx, tuning), (err) => {
      assert.ok(err instanceof CliError);
      assert.match(err.message, /2 of 5 combinations failed or were not ready/);
      assert.deepEqual(
        err.data.combinations.map((c) => [c.vm, c.route, c.expect, c.result]),
        [
          ['mirror-freedos', 'mpu', 'play', 'not-ready'],
          ['mirror-freedos', 'sb', 'play', 'not-ready'],
          ['mirror-msdos', 'mpu', 'play', 'pass'],
          ['mirror-msdos', 'sb', 'play', 'pass'],
          ['sb15-msdos', 'sb', 'refuse-opl2', 'pass'],
        ],
      );
      assert.match(err.data.combinations[0].problem, /^not ready: mirror-freedos still need a first boot/);
      return true;
    });
    assert.deepEqual(sentHex(), [...hexOf(played), ...SETUP_NOTES, ...hexOf([...played, ...set.tail.messages])]);

    const [stamp] = fs.readdirSync(path.join(repo.build, 'enginecheck'));
    const dir = path.join(repo.build, 'enginecheck', stamp);
    assert.deepEqual(
      fs.readdirSync(dir).sort(),
      [
        'mirror-msdos-none-mpu.events.txt',
        'mirror-msdos-none-mpu.log',
        'mirror-msdos-none-sb.events.txt',
        'mirror-msdos-none-sb.log',
        'report.json',
        'sb15-msdos-none-sb.log',
      ],
    );
    assert.match(fs.readFileSync(path.join(dir, 'mirror-msdos-none-mpu.events.txt'), 'utf8'), /^ON /);
    assert.match(fs.readFileSync(path.join(dir, 'mirror-msdos-none-sb.log'), 'utf8'), /guest: SBLAB READY prog=SYNBLAST route=SB/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'report.json'), 'utf8')).combinations.length, 5);
    assert.deepEqual(runFolders(), []);
  });

  test('a failing combination fails the check; the others still run', async () => {
    process.env.FAKE86BOX_SCRIPT = 'stuck@none-sb';
    const checkCtx = { ...ctx, args: { vm: 'mirror-msdos' }, opts: { 'skip-build': true, boot: undefined } };
    await assert.rejects(runEngineCheck(checkCtx, tuning), (err) => {
      assert.match(err.message, /1 of 6 combinations failed/);
      assert.deepEqual(
        err.data.combinations.map((c) => `${c.boot}-${c.route}-${c.result}`),
        ['none-mpu-pass', 'none-sb-fail', 'emm386-mpu-pass', 'emm386-sb-pass', 'jemm-mpu-pass', 'jemm-sb-pass'],
      );
      return true;
    });
  });

  test('a build without SYNBLAST is refused with the way to build', async () => {
    fs.rmSync(path.join(ctx.repo.build, 'SYNBLAST.EXE'));
    const checkCtx = { ...ctx, args: { vm: 'mirror-msdos' }, opts: { 'skip-build': true } };
    await assert.rejects(runEngineCheck(checkCtx, tuning), /build\/ lacks SYNBLAST\/SYNBLAST\.EXE/);
  });
});

describe('renderEngineReport', () => {
  test('the table has a ROUTE column after BOOT', () => {
    const streams = captureStreams();
    const log = createLog({ stdout: streams.stdout, stderr: streams.stderr });
    renderEngineReport(
      { combinations: [{ vm: 'sbpro2-msdos', boot: 'none', route: 'sb', expect: 'play', result: 'fail', problem: 'x' }] },
      log,
    );
    assert.match(streams.out(), /VM\s+BOOT\s+ROUTE\s+EXPECT/);
  });
});

describe('synblast engine check', () => {
  test('an empty selection is a usage error (exit 2), and the help lists the options', () => {
    const empty = runSynblast(['engine', 'check', 'mirror-freedos', '--boot', 'emm386'], { env: lab.env });
    assert.equal(empty.code, 2);
    assert.match(empty.stderr, /no combination matches/);
    const help = runSynblast(['engine', 'check', '--help'], { env: lab.env });
    for (const option of ['--boot', '--route', '--port', '--timeout', '--skip-build', '--keep']) assert.match(help.stdout, new RegExp(option));
  });
});

describe('sendAndWait', () => {
  /** A link that hears COUNT lines as the guest would send them, 200 ms apart once the send has started. */
  function harness(counts) {
    const emitted = [];
    let hear = null;
    const link = {
      onLine(fn) {
        hear = fn;
        return () => {
          hear = null;
        };
      },
    };
    const sender = {
      async send(messages) {
        counts.forEach((count, i) => {
          setTimeout(() => {
            emitted.push(count);
            hear?.({ kind: 'COUNT', fields: { count } });
          }, 200 * (i + 1));
        });
        return { bytes: messages.length, elapsedMs: 1 };
      },
    };
    return { link, sender, emitted };
  }
  const options = { settleMs: 20, stallMs: 2000, guard: () => {}, note: () => {} };
  const messages = [Buffer.alloc(10), Buffer.alloc(20)];

  test("waits for the guest's cumulative COUNT to reach countBase plus the bytes sent", async () => {
    const { link, sender, emitted } = harness([1000, 1010, 1030]);
    await sendAndWait(link, sender, messages, { ...options, countBase: 1000 });
    assert.deepEqual(emitted, [1000, 1010, 1030]);
  });

  test('without a countBase the same COUNTs satisfy it at once', async () => {
    const { link, sender, emitted } = harness([1000, 1010, 1030]);
    await sendAndWait(link, sender, messages, options);
    assert.ok(emitted.length < 3, String(emitted));
  });
});
