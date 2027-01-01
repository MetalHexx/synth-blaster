import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CliError } from '../lib/cli.mjs';
import { dosboxConf } from '../lib/dosbox.mjs';
import { runDosSuite } from '../lib/dostest.mjs';
import { engineSet } from '../lib/engineset.mjs';
import { interfaceScript } from '../lib/keyscript.mjs';
import { createLog } from '../lib/log.mjs';
import { layout, repoLayout } from '../lib/paths.mjs';
import { SCREENS, dumpToCells, formatScr, parseScr } from '../lib/screens.mjs';
import { screenDump } from './fakeguest.mjs';
import { captureStreams, makeTempDir, removeDir } from './helpers.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fakedosbox.mjs');
const CASES = [
  'help', 'engine', 'engine-sb', 'keys-hook', 'hand-set', 'setup-hand', 'setup-saved', 'setup-passed', 'setup-readonly', 'refuse-opl2', 'refuse-mpu', 'refuse-usage', 'dice', 'kits', 'screens',
];
const TYPED = ['keys-hook', 'hand-set', 'setup-hand', 'setup-saved', 'setup-passed', 'setup-readonly'];

let tmp;
let ctx;
let streams;
let launches;

beforeEach(() => {
  tmp = makeTempDir('synblast-dostest-');
  launches = path.join(tmp, 'launches.jsonl');
  streams = captureStreams();
  ctx = {
    repo: { ...repoLayout(), build: path.join(tmp, 'build'), screens: path.join(tmp, 'screens') },
    paths: layout(path.join(tmp, 'home')),
    env: {
      ...process.env,
      SYNBLAST_DOSBOX: process.execPath,
      SYNBLAST_DOSBOX_PREFIX_ARGS: JSON.stringify([FAKE]),
      FAKEDOSBOX_OUT: launches,
      FAKEDOSBOX_SCRIPT: 'pass',
    },
    log: createLog({ stdout: streams.stdout, stderr: streams.stderr }),
  };
  fs.mkdirSync(ctx.repo.build, { recursive: true });
  fs.writeFileSync(path.join(ctx.repo.build, 'SYNBLAST.EXE'), 'program');
  fs.mkdirSync(ctx.repo.screens);
  for (const screen of SCREENS) {
    for (const view of screen.views) writeReference(screen, view);
  }
});

/** The reference the fake's dump of `screen` in `view` matches, in the repo's screens folder. */
function writeReference(screen, view) {
  const cells = dumpToCells(screenDump(screen.name, view === 'mono'));
  fs.writeFileSync(path.join(ctx.repo.screens, `${screen.name}.${view}.scr`), formatScr(cells, { screen: screen.name, view, sample: 'a test state' }));
}

afterEach(() => removeDir(tmp));

/** Every launch of the fake, in order, with the case it was for. */
const launched = () =>
  fs.existsSync(launches)
    ? fs.readFileSync(launches, 'utf8').split('\n').filter(Boolean).map((line) => {
        const entry = JSON.parse(line);
        return { ...entry, name: path.basename(entry.cwd) };
      })
    : [];

/**
 * Whether the fake emulator of `launch` still runs: the port it listens on (`alive`) still answers. Its pid would say
 * nothing once the OS gave it to another process, which Windows does at once.
 */
const isRunning = ({ alive }) =>
  new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port: alive });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every emulator launched has ended: one just stopped may take a moment to go. */
async function assertAllGone() {
  for (const launch of launched()) {
    for (let wait = 0; wait < 40 && (await isRunning(launch)); wait++) await sleep(50);
    assert.equal(await isRunning(launch), false, `pid ${launch.pid} is still running`);
  }
}

const caseFile = (name, file) => path.join(ctx.repo.build, 'dostest', name, file);
const byName = (result) => Object.fromEntries(result.cases.map((c) => [c.name, c]));

describe('dosboxConf', () => {
  const lines = (options) => dosboxConf({ dir: 'RUN', commands: ['SYNBLAST.EXE /?'], blaster: 'A220 I7', ...options }).split('\r\n');

  test('a headless SB16 with an intelligent MPU-401 and no MIDI device, the folder as C:, then the commands', () => {
    const conf = lines();
    for (const line of ['mpu401=intelligent', 'mididevice=none', 'sbtype=sb16', 'sbbase=220', 'irq=7', 'dma=1', 'hdma=5', 'oplmode=opl3', 'nosound=true', 'cycles=max']) {
      assert.ok(conf.includes(line), line);
    }
    assert.deepEqual(conf.slice(conf.indexOf('[autoexec]') + 1), ['@ECHO OFF', 'MOUNT C "RUN"', 'C:', 'SET BLASTER=A220 I7', 'SYNBLAST.EXE /?', '']);
  });

  test('a serial port connects COM1 to that TCP port, transparently; without one there is no [serial]', () => {
    const conf = lines({ serialPort: 4711 });
    assert.equal(conf[conf.indexOf('[serial]') + 1], 'serial1=nullmodem server:127.0.0.1 port:4711 sock:0 transparent:1');
    assert.ok(!lines().includes('[serial]'));
  });

  test('oplmode can ask for an OPL2', () => {
    assert.ok(lines({ oplmode: 'opl2' }).includes('oplmode=opl2'));
  });

  test("readOnly mounts the folder's RO sub-folder read-only as D:, after C: and before it is made current", () => {
    const conf = lines({ readOnly: true });
    assert.deepEqual(conf.slice(conf.indexOf('[autoexec]') + 1, conf.indexOf('SET BLASTER=A220 I7')), ['@ECHO OFF', 'MOUNT C "RUN"', `MOUNT D "${path.join('RUN', 'RO')}" -ro`, 'C:']);
    assert.ok(!lines().some((line) => line.startsWith('MOUNT D')));
  });
});

describe('runDosSuite with a fake DOSBox-X', () => {
  test('all fifteen cases pass, in order, each in a DOSBox-X of its own that is gone afterwards', async () => {
    const result = await runDosSuite(ctx);
    assert.deepEqual(
      result.cases.map((c) => [c.name, c.ok, c.problem]),
      CASES.map((name) => [name, true, null]),
    );
    assert.deepEqual([result.suite, result.ok, result.problem, result.tests, result.pass, result.fail], ['dos', true, null, 15, 15, 0]);
    assert.deepEqual(launched().map((l) => l.name), CASES);
    await assertAllGone();
    assert.match(streams.out(), /ok: help: \/\? shows SYNTH-BLASTER \d+\.\d+\.\d+ \(/);
    assert.match(streams.out(), /ok: engine: \d+ events match the reference model/);
    assert.match(streams.out(), /ok: refuse-opl2: refused: .*needs an OPL3/);
    assert.match(streams.out(), /ok: engine-sb: \d+ events match the reference model \(/);
    assert.match(fs.readFileSync(caseFile('engine-sb', 'link.log'), 'utf8'), /guest: SBLAB READY prog=SYNBLAST route=SB chip=3 irq=7 port=220 /);
    assert.match(streams.out(), /ok: refuse-mpu: refused: .*no MPU-401 to play from/);
    assert.match(streams.out(), /ok: setup-hand: enter esc typed at the first-run setup screen took Sound Blaster MIDI and saved it in SYNBLAST\.CFG/);
    assert.match(streams.out(), /ok: setup-saved: the saved SYNBLAST\.CFG started straight into the overview, and was left as it was/);
    assert.match(streams.out(), /ok: setup-passed: a saved MPU-401 with no P field was passed over for Sound Blaster MIDI, and SYNBLAST\.CFG was left as it was/);
    assert.match(streams.out(), /ok: setup-readonly: a write-protected folder raised no prompt, and no SYNBLAST\.CFG went to it or to C:/);
    assert.match(streams.out(), /ok: refuse-usage: 8 clashing options each got "cannot use" and exit code 2/);
  });

  test('DOSBox-X gets a generated -conf and a time limit but no -exit, and SDL dummy drivers', async () => {
    await runDosSuite(ctx);
    for (const launch of launched()) {
      const { argv, name } = launch;
      assert.equal(argv[argv.indexOf('-conf') + 1], caseFile(name, 'dosbox.conf'));
      for (const flag of ['-fastlaunch', '-nogui', '-nomenu', '-nopromptfolder']) assert.ok(argv.includes(flag), flag);
      assert.equal(argv[argv.indexOf('-time-limit') + 1], TYPED.includes(name) ? '70' : '180', `${name}'s limit: a try of a typed case is 40 s, any other case 150 s, and 30 more for the emulator`);
      assert.ok(!argv.includes('-exit') && !argv.includes('-silent'));
      assert.deepEqual(launch.sdl, ['dummy', 'dummy']);
    }
  });

  test('each case sets its card: the OPL mode, the BLASTER string and, for check mode, the serial port', async () => {
    await runDosSuite(ctx);
    const conf = Object.fromEntries(launched().map((l) => [l.name, l.conf]));
    const card = (name) => [/^oplmode=(.*?)\r?$/m.exec(conf[name])[1], /^SET BLASTER=(.*?)\r?$/m.exec(conf[name])[1]];
    assert.deepEqual(card('engine'), ['opl3', 'A220 I7 D1 H5 P330 T6']);
    assert.deepEqual(card('engine-sb'), ['opl3', 'A220 I7 D1 H5 T6']);
    assert.deepEqual(card('keys-hook'), card('engine'));
    assert.deepEqual(card('hand-set'), card('engine'));
    assert.deepEqual(card('setup-saved'), card('engine'));
    for (const name of ['setup-hand', 'setup-passed', 'setup-readonly']) assert.deepEqual(card(name), card('engine-sb'));
    assert.deepEqual(card('refuse-opl2'), ['opl2', 'A220 I7 D1 H5 P330 T6']);
    assert.deepEqual(card('refuse-mpu'), ['opl3', 'A220 I7 D1 H5 T6']);
    for (const name of ['help', 'refuse-usage', ...TYPED.filter((name) => name !== 'hand-set')]) assert.doesNotMatch(conf[name], /serial1=/);
    assert.match(conf.help, /^SYNBLAST\.EXE \/\? > SYNBLAST\.OUT\r?$/m);
    for (const name of ['engine', 'engine-sb', 'refuse-opl2', 'refuse-mpu']) {
      assert.match(conf[name], /^serial1=nullmodem server:127\.0\.0\.1 port:\d+ sock:0 transparent:1\r?$/m);
    }
    assert.match(conf.engine, /^SYNBLAST\.EXE \/CHECK \/FEED=C:\\FEED\.BIN \/KEYS=C:\\KEYS\.TXT > SYNBLAST\.OUT\r?$/m);
    for (const name of ['engine-sb', 'refuse-opl2']) {
      assert.match(conf[name], /^SYNBLAST\.EXE \/CHECK \/FEED=C:\\FEED\.BIN > SYNBLAST\.OUT\r?$/m);
    }
    assert.match(conf['refuse-mpu'], /^SYNBLAST\.EXE \/CHECK \/MPU \/FEED=C:\\FEED\.BIN > SYNBLAST\.OUT\r?$/m);
  });

  test('the keys-hook case types Enter to open a channel, Left to edit it, Esc to leave it, Esc to quit and Y to answer the prompt, after SYNBLAST starts on /MPU, so that it never stops at the setup screen', async () => {
    await runDosSuite(ctx);
    const batch = launched().find((l) => l.name === 'keys-hook').conf.split('\r\n');
    const type = batch.findIndex((line) => line.startsWith('AUTOTYPE '));
    assert.match(batch[type], /^AUTOTYPE -w 3 -p 0\.4 enter left esc esc y$/);
    assert.equal(batch[type + 1], 'SYNBLAST.EXE /MPU > SYNBLAST.OUT');
    assert.match(streams.out(), /ok: keys-hook: enter left esc esc y typed on the keyboard quit it/);
  });

  test('the hand-set case types the keys after SYNBLAST starts in check mode with no feed, and waits for them to land', async () => {
    await runDosSuite(ctx);
    const batch = launched().find((l) => l.name === 'hand-set').conf.split('\r\n');
    const type = batch.findIndex((line) => line.startsWith('AUTOTYPE '));
    assert.match(batch[type], /^AUTOTYPE -w 3 -p 0\.4 right tab right right tab right down tab tab tab left f3 f4$/);
    assert.equal(batch[type + 1], 'SYNBLAST.EXE /CHECK > SYNBLAST.OUT');
    assert.ok(!fs.existsSync(caseFile('hand-set', 'FEED.BIN')));
    assert.match(streams.out(), /ok: hand-set: right tab right right tab right down tab tab tab left f3 f4 typed set channel 1 to program \d+, volume 102 and position R, channel 2 to volume 99/);
    const log = fs.readFileSync(caseFile('hand-set', 'link.log'), 'utf8');
    assert.ok(log.match(/guest: SBLAB COUNT/g).length >= 8, 'the report is asked for after the keys have had time to land');
  });

  describe('the setup cases', () => {
    const batchOf = (name) => launched().find((l) => l.name === name).conf.split('\r\n');
    const typedAt = (name) => {
      const batch = batchOf(name);
      const type = batch.findIndex((line) => line.startsWith('AUTOTYPE '));
      return [batch[type], batch[type + 1]];
    };

    test('each types at a plain SYNBLAST run, which asks or does not by the SYNBLAST.CFG in its own folder', async () => {
      await runDosSuite(ctx);
      assert.deepEqual(typedAt('setup-hand'), ['AUTOTYPE -w 3 -p 0.4 enter esc', 'SYNBLAST.EXE > SYNBLAST.OUT']);
      assert.deepEqual(typedAt('setup-saved'), ['AUTOTYPE -w 3 -p 0.4 enter esc esc', 'SYNBLAST.EXE > SYNBLAST.OUT']);
      assert.deepEqual(typedAt('setup-passed'), ['AUTOTYPE -w 3 -p 0.4 enter esc esc', 'SYNBLAST.EXE > SYNBLAST.OUT']);
      assert.equal(fs.readFileSync(caseFile('setup-passed', 'SYNBLAST.CFG'), 'latin1'), 'VERSION=1\r\nINPUT=MPU\r\n');
      assert.deepEqual(fs.readFileSync(caseFile('setup-saved', 'SYNBLAST.CFG')), fs.readFileSync(caseFile('setup-hand', 'SYNBLAST.CFG')));
      assert.match(fs.readFileSync(caseFile('setup-hand', 'SYNBLAST.CFG'), 'latin1'), /^VERSION=1\r$/m);
    });

    test('the read-only case runs the program alone from a read-only D: with C: the current directory', async () => {
      await runDosSuite(ctx);
      const batch = batchOf('setup-readonly');
      assert.equal(batch.indexOf(`MOUNT D "${caseFile('setup-readonly', 'RO')}" -ro`), batch.indexOf('C:') - 1);
      assert.deepEqual(typedAt('setup-readonly'), ['AUTOTYPE -w 3 -p 0.4 enter esc', 'D:\\SYNBLAST.EXE > SYNBLAST.OUT']);
      assert.ok(fs.existsSync(caseFile('setup-readonly', 'RO/SYNBLAST.EXE')));
      assert.ok(!fs.existsSync(caseFile('setup-readonly', 'SYNBLAST.EXE')));
      assert.ok(!fs.existsSync(caseFile('setup-readonly', 'SYNBLAST.CFG')));
    });

    test('the refuse-usage case runs each clashing pair with no link, and checks that every run exits with exactly code 2', async () => {
      await runDosSuite(ctx);
      const batch = batchOf('refuse-usage');
      const runs = batch.filter((line) => line.startsWith('SYNBLAST.EXE '));
      assert.deepEqual(runs.slice(0, 2), ['SYNBLAST.EXE /SB /MPU >> SYNBLAST.OUT', 'SYNBLAST.EXE /SB /SETUP >> SYNBLAST.OUT']);
      assert.ok(runs.includes('SYNBLAST.EXE /CHECK /SETUP /FEED=C:\\FEED.BIN >> SYNBLAST.OUT'));
      assert.ok(runs.includes('SYNBLAST.EXE /DUMP=setup /SETUP >> SYNBLAST.OUT'));
      const at = batch.indexOf(runs[1]);
      assert.deepEqual(batch.slice(at - 1, at + 3), ['ECHO USAGE RUN2>> SYNBLAST.OUT', runs[1], 'IF ERRORLEVEL 3 ECHO SBEXIT WRONG>> SYNBLAST.OUT', 'IF NOT ERRORLEVEL 2 ECHO SBEXIT WRONG>> SYNBLAST.OUT']);
      assert.equal(fs.readFileSync(caseFile('refuse-usage', 'SYNBLAST.OUT'), 'latin1').match(/cannot use '/g).length, runs.length);
    });

    test('a setup-hand that saves nothing fails, and setup-saved fails saying it has no file to start from', async () => {
      ctx.env.FAKEDOSBOX_SCRIPT = 'nocfg@setup-hand';
      const result = await runDosSuite(ctx);
      assert.deepEqual(result.cases.filter((c) => !c.ok).map((c) => c.name), ['setup-hand', 'setup-saved']);
      assert.match(byName(result)['setup-hand'].problem, /SYNBLAST wrote no SYNBLAST\.CFG/);
      assert.match(byName(result)['setup-saved'].problem, /^setup-hand left no SYNBLAST\.CFG for this case to start from$/);
    });
  });

  test("the engine case's folder keeps the feed-only set, the key script, the link's log and the decoded events", async () => {
    await runDosSuite(ctx);
    assert.deepEqual(fs.readFileSync(caseFile('engine', 'FEED.BIN')), engineSet({ sensing: 'feed-only' }).feed);
    assert.equal(fs.readFileSync(caseFile('engine', 'KEYS.TXT'), 'latin1'), interfaceScript().text);
    const log = fs.readFileSync(caseFile('engine', 'link.log'), 'utf8');
    assert.equal(log.match(/guest: SBLAB COUNT/g).length >= 5, true);
    assert.ok(log.indexOf('guest: SBLAB COUNT') < log.indexOf('host: S'), 'the report is asked for after the COUNT lines');
    assert.match(fs.readFileSync(caseFile('engine', 'events.txt'), 'utf8'), /^ON free p0 /);
    for (const name of CASES.filter((name) => name !== 'engine')) {
      assert.ok(!fs.existsSync(caseFile(name, 'KEYS.TXT')), `${name} has no key script`);
    }
  });

  test("the engine case sends S for the engine's report, then one for each of the key script's two AWAITs, and judges both reports", async () => {
    await runDosSuite(ctx);
    const log = fs.readFileSync(caseFile('engine', 'link.log'), 'utf8');
    const at = (text, from = 0) => log.indexOf(text, from);
    assert.equal(log.match(/host: S/g).length, 3);
    const firstEnd = at('guest: SBLAB END');
    assert.ok(firstEnd > at('host: S'), "the engine's report follows the first S");
    assert.ok(at('host: S', firstEnd) > firstEnd, "the first AWAIT's S follows that report's END");
    const second = at('host: S', at('host: S', firstEnd) + 1);
    assert.ok(second > 0 && at('guest: SBLAB RESULT', second) > second, "the key script's report follows the last S");
    assert.match(streams.out(), /ok: engine: \d+ events match the reference model, and the key script left what it should/);
  });

  test("a run starts from an empty build/dostest/", async () => {
    const stale = path.join(ctx.repo.build, 'dostest', 'engine', 'DONE.TXT');
    fs.mkdirSync(path.dirname(stale), { recursive: true });
    fs.writeFileSync(stale, 'DONE\r\n');
    ctx.env.FAKEDOSBOX_SCRIPT = 'noreturn@engine';
    const result = await runDosSuite(ctx, { timeoutMs: 4000 });
    assert.equal(byName(result).engine.ok, false);
  });

  const wrong = [
    ['badbanner@help', /SYNBLAST \/\? starts with 'SYNTH-BLASTER 9\.9\.9', wanted/],
    ['badhelp@help', /^SYNBLAST \/\? does not name \/SETUP$/],
    ['badsteal@engine', /event \d+: message \d+ .*expected \[.*CUT.*\], got \[/],
    ['badregs@engine', /snapshot 2 differs from the register model: [0-9A-F]{3}h \(voice \d+, C0h\) is /],
    ['stuck@engine', /engine\.keyon: expected 0, got 1/],
    ['unrestored@engine', /program 2: expected its line-up program \(Finger Bass\), but fb is \d, line-up \d/],
    ['noshot@engine', /shot prompt: the report lacks prompt\.back and prompt\.card/],
    ['badcard@engine', /shot help: the card's screen differs from what was drawn at row 3 col 10/],
    ['keyheld@engine', /key script report: engine\.held: expected 0, got 1; key script report: engine\.keyon: expected 0, got 1/],
    ['loudquit@engine', /the quit snapshot is not a silent chip: .*has the key on/],
    ['noquit@engine', /the guest reported a failure: the key script ended without quitting/],
    ['wrongready@engine', /READY port=300, wanted 330/],
    ['wrongready@engine-sb', /READY port=300, wanted 220/],
    ['badregs@engine-sb', /snapshot 2 differs from the register model/],
    ['refuse@engine', /SYNBLAST refused to start: .*needs an OPL3/],
    ['errorexit@engine', /SYNBLAST\.OUT holds SBEXIT ERROR/],
    ['errorexit@keys-hook', /SYNBLAST\.OUT holds SBEXIT ERROR/],
    ['errorexit@setup-hand', /SYNBLAST\.OUT holds SBEXIT ERROR/],
    ['rewritecfg@setup-saved', /^SYNBLAST\.CFG changed from '.*INPUT=SB' to '.*INPUT=MPU'$/],
    ['rewritecfg@setup-passed', /^SYNBLAST\.CFG changed from 'VERSION=1 INPUT=MPU' to '; SYNTH-BLASTER settings\. .* VERSION=1 INPUT=MPU'$/],
    ['askagain@setup-passed', /^SYNBLAST\.CFG changed from 'VERSION=1 INPUT=MPU' to '; SYNTH-BLASTER settings\. .* VERSION=1 INPUT=SB'$/],
    ['nousage@refuse-usage', /^SYNBLAST \/SB \/MPU did not say it cannot use '\/MPU'; SYNBLAST \/SB \/MPU did not exit with code 2; SYNBLAST \/SB \/SETUP did not say it cannot use '\/SB'; and 13 more$/],
    ['usageexit1@refuse-usage', /^SYNBLAST \/SB \/MPU did not exit with code 2; SYNBLAST \/SB \/SETUP did not exit with code 2; SYNBLAST \/MPU \/SETUP did not exit with code 2; and 5 more$/],
    ['cfgonc@setup-readonly', /^SYNBLAST wrote SYNBLAST\.CFG into the current directory \(C:\), not beside the program: /],
    ['cfginro@setup-readonly', /^SYNBLAST wrote SYNBLAST\.CFG into the read-only folder$/],
    ['nohand@hand-set', /channel 1: volume 100, wanted 102; channel 1: position C, wanted R; channel 1: pgm \d+, wanted \d+; and 1 more/],
    ['badmulti@hand-set', /^channel 2: pgm \d+, wanted \d+; channel 10: drums 0, wanted 1$/],
    ['staledepth@hand-set', /^row 23 behind the sound list lacks 'F4 Depth: Deep': /],
    ['accept@refuse-opl2', /SYNBLAST started on a card it must refuse/],
    ['accept@refuse-mpu', /SYNBLAST started on a card it must refuse/],
    ['otherreason@refuse-mpu', /refused for another reason: wanted 'no MPU-401', got '.*OPL2/],
    ['baddice@dice', /^2-operator roll 1 gave heard operator 2 MULT 3$/],
    ['nodump@dice', /^SYNBLAST wrote no DICE\.BIN$/],
    ['badkits@kits', /^F1's key 46 rings; F1's key 46: rings=1 ticks=\d+, its sound gives 0 and \d+$/],
    ['crash@engine', /^DOSBox-X ended by itself \(exit code 3\): /],
    ['crash@help', /^DOSBox-X ended by itself \(exit code 3\): DOS never got back to the batch file$/],
  ];
  for (const [script, problem] of wrong) {
    test(`${script} fails that case alone, and says why`, async () => {
      ctx.env.FAKEDOSBOX_SCRIPT = script;
      const name = script.split('@')[1];
      const result = await runDosSuite(ctx);
      assert.deepEqual(result.cases.filter((c) => !c.ok).map((c) => c.name), [name]);
      assert.match(byName(result)[name].problem, problem);
      assert.deepEqual([result.ok, result.problem, result.pass, result.fail], [false, name, 14, 1]);
      await assertAllGone();
      assert.match(streams.err(), new RegExp(`error: ${name}: `));
      assert.match(streams.out(), new RegExp(`run folder: .*${name}`));
    });
  }

  test("a failed case's printout leaves out the bulk lines: DATA, SCREEN, CHAN, PROGRAM, DRUM, COUNT, SNAP, REGS, CELLS and VIDEO", async () => {
    ctx.env.FAKEDOSBOX_SCRIPT = 'badsteal@engine';
    await runDosSuite(ctx);
    assert.match(streams.out(), /guest: SBLAB RESULT /);
    assert.doesNotMatch(streams.out(), / SBLAB (DATA|SCREEN|CHAN|PROGRAM|DRUM|COUNT|SNAP|REGS|CELLS|VIDEO) /);
  });

  const stalls = [
    ['hang@engine', /^timed out after 4 s waiting for READY or REFUSE$/],
    ['mute@engine', /^DOSBox-X never connected to the serial link: timed out after 4 s waiting for READY or REFUSE$/],
    ['noreturn@refuse-opl2', /^timed out: DOS never got back to the batch file$/],
    ['nohook@keys-hook', /^timed out: DOS never got back to the batch file$/],
  ];
  for (const [script, problem] of stalls) {
    test(`${script} times out, and the emulator is stopped`, async () => {
      ctx.env.FAKEDOSBOX_SCRIPT = script;
      const name = script.split('@')[1];
      const result = await runDosSuite(ctx, { timeoutMs: 4000 });
      assert.equal(byName(result)[name].ok, false);
      assert.match(byName(result)[name].problem, problem);
      assert.equal(launched().find((l) => l.name === name).argv.at(-1), '34');
      await assertAllGone();
    });
  }

  describe("a case that types is tried again, for DOSBox-X's AUTOTYPE stops", () => {
    const tries = (name) => launched().filter((l) => l.name === name).length;

    for (const [script, name] of [
      ['flaky-nohook@keys-hook', 'keys-hook'],
      ['flaky-nohand@hand-set', 'hand-set'],
      ['flaky-nocfg@setup-hand', 'setup-hand'],
    ]) {
      test(`${script} passes on its second try, says so, and keeps the failed try's folder`, async () => {
        ctx.env.FAKEDOSBOX_SCRIPT = script;
        const result = await runDosSuite(ctx, { timeoutMs: 4000 });
        assert.equal(result.ok, true, result.problem ?? '');
        assert.deepEqual(result.cases.filter((c) => c.attempts > 1).map((c) => [c.name, c.attempts]), [[name, 2]]);
        assert.equal(tries(name), 2);
        assert.match(streams.err(), new RegExp(`warning: ${name}: .*attempt 1 of 5, trying again`));
        assert.match(streams.out(), new RegExp(`ok: ${name}: .*attempt 2 of 5\\)`));
        assert.doesNotMatch(streams.err(), /error:/);
        assert.equal(fs.existsSync(caseFile(`${name}-attempt1`, 'dosbox.conf')), true);
      });
    }

    test('a SYNBLAST that never takes its keys fails every try, each one stopped, and only then the case fails', async () => {
      ctx.env.FAKEDOSBOX_SCRIPT = 'nohook@keys-hook';
      const result = await runDosSuite(ctx, { timeoutMs: 2000 });
      assert.equal(byName(result)['keys-hook'].ok, false);
      assert.equal(byName(result)['keys-hook'].attempts, 5);
      assert.equal(tries('keys-hook'), 5);
      assert.equal(streams.err().match(/warning: keys-hook: /g).length, 4);
      assert.equal(streams.err().match(/error: keys-hook: /g).length, 1);
      await assertAllGone();
    });

    test('a case that does not type is tried once', async () => {
      ctx.env.FAKEDOSBOX_SCRIPT = 'noreturn@refuse-opl2';
      const result = await runDosSuite(ctx, { timeoutMs: 2000 });
      assert.equal(byName(result)['refuse-opl2'].attempts, 1);
      assert.equal(tries('refuse-opl2'), 1);
    });
  });

  describe('the screens case', () => {
    const refs = () => fs.readdirSync(ctx.repo.screens).sort();
    const screensCase = async (options) => byName(await runDosSuite(ctx, options)).screens;

    test('dumps every listed screen in each view from one batch file, colour first, and passes against the references', async () => {
      const result = await screensCase();
      assert.equal(result.ok, true);
      const batch = launched().find((l) => l.name === 'screens').conf.split('\r\n');
      const dumps = batch.filter((line) => line.startsWith('SYNBLAST.EXE /DUMP='));
      assert.deepEqual(dumps, [
        'SYNBLAST.EXE /DUMP=overview /OUT=D00.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=overview /MONO /OUT=D01.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=overview-help /OUT=D02.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=overview-help /MONO /OUT=D03.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=quit-prompt /OUT=D04.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=quit-prompt /MONO /OUT=D05.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=channel-4op /OUT=D06.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=channel-4op /MONO /OUT=D07.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=channel-2op /OUT=D08.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=channel-2op /MONO /OUT=D09.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=channel-layer1 /OUT=D10.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=channel-layer1 /MONO /OUT=D11.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=channel-layer2 /OUT=D12.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=channel-layer2 /MONO /OUT=D13.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=channel-fader /OUT=D14.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=channel-fader /MONO /OUT=D15.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=channel-help /OUT=D16.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=channel-help /MONO /OUT=D17.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=channel-help-2 /OUT=D18.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=channel-help-2 /MONO /OUT=D19.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=setup /OUT=D20.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=setup /MONO /OUT=D21.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=setup-heard /OUT=D22.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=setup-heard /MONO /OUT=D23.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=sound-list /OUT=D24.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=sound-list /MONO /OUT=D25.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=sound-list-channel /OUT=D26.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=sound-list-channel /MONO /OUT=D27.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=overview-drums /OUT=D28.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=overview-drums /MONO /OUT=D29.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=kit-list /OUT=D30.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=kit-list /MONO /OUT=D31.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=channel-drum /OUT=D32.DMP >> SYNBLAST.OUT',
        'SYNBLAST.EXE /DUMP=channel-drum /MONO /OUT=D33.DMP >> SYNBLAST.OUT',
      ]);
      assert.equal(batch.at(-2), 'ECHO DONE> DONE.TXT');
      assert.doesNotMatch(launched().find((l) => l.name === 'screens').conf, /serial1=/);
      assert.match(streams.out(), /ok: screens: 34 screens match their references/);
    });

    test('a changed cell fails it, naming the cell with what was expected and what came', async () => {
      ctx.env.FAKEDOSBOX_SCRIPT = 'baddump@screens';
      const result = await screensCase();
      assert.equal(result.ok, false);
      assert.match(result.problem, /overview\.vga: 1 cells differ: 3,10: expected '.' fg B bg 0, got '.' fg C bg 0/);
      assert.match(result.problem, /overview\.mono: 1 cells differ: 3,10: expected '.' fg 7 bg 0, got '.' fg C bg 0/);
    });

    test('a listed screen with no reference fails, and a reference no screen lists fails', async () => {
      fs.rmSync(path.join(ctx.repo.screens, 'overview-help.mono.scr'));
      let result = await screensCase();
      assert.match(result.problem, /^overview-help\.mono: no reference overview-help\.mono\.scr \(--write-screens makes it\)$/);
      fs.copyFileSync(path.join(ctx.repo.screens, 'overview.vga.scr'), path.join(ctx.repo.screens, 'overview-help.mono.scr'));
      fs.copyFileSync(path.join(ctx.repo.screens, 'overview.vga.scr'), path.join(ctx.repo.screens, 'gone.vga.scr'));
      result = await screensCase();
      assert.match(result.problem, /gone\.vga\.scr: no screen and view in SCREENS makes it/);
      assert.match(result.problem, /overview-help\.mono: \d+ cells differ/);
    });

    test('a reference that is not a good .scr fails with the format error', async () => {
      fs.writeFileSync(path.join(ctx.repo.screens, 'overview.vga.scr'), 'not a screen\n');
      assert.match((await screensCase()).problem, /^overview\.vga: expected 80 lines, found 1$/);
    });

    test('a screen SYNBLAST does not draw, or a dump it does not write, fails that screen and says what SYNBLAST said', async () => {
      ctx.env.FAKEDOSBOX_SCRIPT = 'unknownscreen@screens';
      assert.match((await screensCase()).problem, /overview-help\.vga: SYNBLAST wrote no dump \(it said: SYNBLAST: no screen 'overview-help'\); overview-help\.mono: SYNBLAST wrote no dump/);
      ctx.env.FAKEDOSBOX_SCRIPT = 'nodump@screens';
      assert.match((await screensCase()).problem, /^overview\.vga: SYNBLAST wrote no dump; /);
    });

    test('--write-screens writes each dump as its reference, which then pass; a stray reference still fails', async () => {
      fs.rmSync(ctx.repo.screens, { recursive: true });
      const written = await screensCase({ writeScreens: true });
      assert.equal(written.ok, true);
      assert.deepEqual(refs(), SCREENS.flatMap((screen) => screen.views.map((view) => `${screen.name}.${view}.scr`)).sort());
      assert.match(streams.out(), /ok: screens: wrote 34 references/);
      const text = fs.readFileSync(path.join(ctx.repo.screens, 'overview.mono.scr'), 'utf8');
      assert.match(text, /^# SynthBlaster reference screen: overview, mono\n# the overview with sample data/);
      assert.deepEqual(parseScr(text), dumpToCells(screenDump('overview', true)));
      assert.equal((await screensCase()).ok, true);

      fs.copyFileSync(path.join(ctx.repo.screens, 'overview.vga.scr'), path.join(ctx.repo.screens, 'stray.vga.scr'));
      assert.match((await screensCase({ writeScreens: true })).problem, /^stray\.vga\.scr: no screen and view in SCREENS makes it$/);
    });

    test('--write-screens replaces a reference that differs, and writes none for a screen that was not dumped', async () => {
      ctx.env.FAKEDOSBOX_SCRIPT = 'baddump@screens';
      assert.equal((await screensCase({ writeScreens: true })).ok, true);
      assert.equal(parseScr(fs.readFileSync(path.join(ctx.repo.screens, 'overview.vga.scr'), 'utf8')).fg[3][10], 12);
      ctx.env.FAKEDOSBOX_SCRIPT = 'nodump@screens';
      fs.rmSync(path.join(ctx.repo.screens, 'overview.vga.scr'));
      assert.equal((await screensCase({ writeScreens: true })).ok, false);
      assert.ok(!refs().includes('overview.vga.scr'));
    });
  });

  test('a DOSBox-X that cannot start fails every case with that, except the one that needs a file the case before it never left', async () => {
    ctx.env.SYNBLAST_DOSBOX = path.join(tmp, 'no-such-dosbox');
    delete ctx.env.SYNBLAST_DOSBOX_PREFIX_ARGS;
    const result = await runDosSuite(ctx);
    assert.equal(result.fail, 15);
    for (const c of result.cases) {
      assert.match(c.problem, c.name === 'setup-saved' ? /^setup-hand left no SYNBLAST\.CFG/ : /^could not start .*no-such-dosbox/);
    }
  });

  test('a missing program is an error before anything starts', async () => {
    fs.rmSync(path.join(ctx.repo.build, 'SYNBLAST.EXE'));
    await assert.rejects(
      runDosSuite(ctx),
      (err) => err instanceof CliError && /build\/SYNBLAST\.EXE is missing/.test(err.message) && /synblast build run/.test(err.hint),
    );
    assert.deepEqual(launched(), []);
  });

  test('without the override, the suite wants the fetched DOSBox-X', { skip: process.platform !== 'win32' }, async () => {
    delete ctx.env.SYNBLAST_DOSBOX;
    delete ctx.env.SYNBLAST_DOSBOX_PREFIX_ARGS;
    delete ctx.env.SYNBLAST_MANIFEST;
    await assert.rejects(runDosSuite(ctx), (err) => /dosbox-x .* is not fetched/.test(err.message) && err.hint === 'synblast tool fetch dosbox-x');
  });

  test('off Windows, the suite runs only with the override', { skip: process.platform === 'win32' }, async () => {
    delete ctx.env.SYNBLAST_DOSBOX;
    delete ctx.env.SYNBLAST_DOSBOX_PREFIX_ARGS;
    await assert.rejects(runDosSuite(ctx), /the dos suite runs on Windows only so far/);
  });
});
