import fs from 'node:fs';
import path from 'node:path';
import { CliError, UsageError } from './cli.mjs';
import { buildTargets } from './buildrun.mjs';
import { buildFloppy, toCrlf } from './fat.mjs';
import { floppyBootSector } from './bootsector.mjs';
import { decodeReport, linkPaths, newLinkId, openLink, parseLine, splitReports } from './guestlink.mjs';
import { launch86Box } from './launch.mjs';
import { inputIndex, labPortName, openSender } from './midi.mjs';
import { compareBytes } from './midiset.mjs';
import {
  closeEmulator,
  newStamp,
  notReadyProblem,
  pollAllowance,
  preflight,
  prepareRunFolder,
  readyProblems,
  removeRunFolder,
  requireBuild,
  toolVersion,
} from './midicheck.mjs';
import { listProfiles, loadProfile } from './profiles.mjs';
import { readVersion } from './version.mjs';
import { engineSet, loadSet } from './engineset.mjs';
import { RECORD_BYTES, WAIT_LIMIT_US, decodeEvents, describeEvent, verifyEngine, waitExceptionFor } from './engineverify.mjs';
import { interfaceScript, verifyKeys } from './keyscript.mjs';

const DEFAULT_TIMEOUT_S = 300;
/** Quiet time after the full count before SYNBLAST is stopped: the sensing timeout and the longest fade fit in it. */
const ENGINE_SETTLE_MS = 4500;
const TAIL_SETTLE_MS = 1500;
/** The pause between READY and the cable set, where the sensing timeout falls in the `feed` layout. */
const PAUSE_MS = 1000;
const STALL_MS = 5000;
const CLOSE_GRACE_MS = 10000;
const POLL_MS = 50;
/** How long the setup check plays notes before giving up, how often it plays one, and how long it waits for any still in flight. */
const SETUP_WAIT_MS = 15000;
const SETUP_NOTE_MS = 250;
const SETUP_SETTLE_MS = 1000;
/** How many times, one every `SETUP_NOTE_MS`, it first plays what must not choose an input: about 1.5 s, so the DSP's turn in MIDI mode (about half a second each way) falls in it. */
const SETUP_QUIET_BURSTS = 6;
const SETUP_IMG = 'SETUP.IMG';
const NOTE_ON = Buffer.from([0x90, 0x3c, 0x64]);
const NOTE_OFF = Buffer.from([0x80, 0x3c, 0x40]);
/** What the setup screen never takes for a note: MIDI clock, active sensing, a note-on with velocity 0, and a note-off. */
const NOT_A_NOTE = [Buffer.from([0xf8]), Buffer.from([0xfe]), Buffer.from([0x90, 0x3c, 0x00]), NOTE_OFF];
export const SYNBLAST_OUT = 'SYNBLAST.OUT';
/** The line a batch file adds to `SYNBLAST.OUT` when SYNBLAST exits with an error. */
export const EXIT_MARKER = 'SBEXIT ERROR';
const MAX_PROBLEMS = 3;
/** What SYNBLAST's refusal must say, for each card it must refuse. */
export const REFUSALS = { 'refuse-opl2': 'needs an OPL3', 'refuse-mpu': 'no MPU-401' };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Every combination to check, in order: each profile (or just `vm`), then each of its `boots` (narrowed
 * by `boot`), then, on a card that plays, each of its `routes` (narrowed by `route`). `expect` is what
 * SYNBLAST must do there: `refuse-opl2` on an OPL2 card, which gets one combination per boot on its
 * first route, else `play`. `setup` marks the `sb` combination of an OPL3 card, which also gets the setup check. An empty selection is a `UsageError`.
 */
export function enumerateEngineCombinations(repo, { vm, boot, route } = {}) {
  const names = vm === undefined ? listProfiles(repo) : [vm];
  const combos = [];
  for (const name of names) {
    const profile = loadProfile(repo, name);
    const opl2 = profile.card.fm === 'opl2';
    const routes = opl2 ? profile.card.routes.slice(0, 1) : profile.card.routes;
    for (const b of profile.boots) {
      for (const r of routes) {
        if ((boot === undefined || boot === b) && (route === undefined || route === r)) {
          combos.push({ vm: name, boot: b, route: r, expect: opl2 ? 'refuse-opl2' : 'play', setup: !opl2 && r === 'sb', profile });
        }
      }
    }
  }
  if (combos.length === 0) {
    const asked = [vm && `vm ${vm}`, boot && `boot ${boot}`, route && `route ${route}`].filter(Boolean).join(', ');
    throw new UsageError(`no combination matches${asked ? ` (${asked})` : ''}`, {
      hint: 'A machine lists its own boots and card routes in its profile.json.',
    });
  }
  return combos;
}

/**
 * The run's D: entries: `ENV/FEED.BIN` (the feed, byte for byte), `ENV/RUN.BAT` (SYNBLAST in check mode on `route`, then MIDITEST)
 * and, for a run that plays (`keys`), `ENV/KEYS.TXT`, the interface walk SYNBLAST plays after its first report.
 * A `setup` run first runs the floppy's SYNBLAST at its setup screen, into the same `SYNBLAST.OUT`, which the engine run then appends to.
 */
function runFiles(set, route, { keys, setup }) {
  const text = [
    '@ECHO OFF',
    ...(setup
      ? [`A:\\SYNBLAST.EXE /CHECK /SETUP > D:\\${SYNBLAST_OUT}`, `IF ERRORLEVEL 1 ECHO ${EXIT_MARKER}>> D:\\${SYNBLAST_OUT}`]
      : []),
    `D:\\SYNBLAST\\SYNBLAST.EXE /CHECK /${route.toUpperCase()} /FEED=D:\\ENV\\FEED.BIN${keys ? ' /KEYS=D:\\ENV\\KEYS.TXT' : ''} ${setup ? '>>' : '>'} D:\\${SYNBLAST_OUT}`,
    `IF ERRORLEVEL 1 ECHO ${EXIT_MARKER}>> D:\\${SYNBLAST_OUT}`,
    `D:\\LAB\\MIDITEST.EXE /CHECK /${route.toUpperCase()} /ATTACH=D:\\${SYNBLAST_OUT}`,
    '',
  ].join('\n');
  const batch = toCrlf(Buffer.from(text, 'latin1'));
  const script = Buffer.from(interfaceScript().text, 'latin1');
  return [
    { path: 'ENV/FEED.BIN', bytes: set.feed, size: set.feed.length },
    { path: 'ENV/RUN.BAT', bytes: batch, size: batch.length },
    ...(keys ? [{ path: 'ENV/KEYS.TXT', bytes: script, size: script.length }] : []),
  ];
}

/** Writes the write-protected floppy of a setup run: the built SYNBLAST.EXE alone, on the release floppy's boot sector. */
function writeSetupFloppy(ctx, runDir) {
  const bytes = fs.readFileSync(path.join(ctx.repo.build, 'SYNBLAST.EXE'));
  const { image } = buildFloppy({ files: [{ path: 'SYNBLAST.EXE', bytes }], label: 'SBSETUP', bootSectorTemplate: floppyBootSector() });
  const file = path.join(runDir, 'floppy', SETUP_IMG);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, image);
  fs.chmodSync(file, 0o444);
}

/**
 * The setup check's conversation: SYNBLAST's `SETUP` line against the profile, then `quietBursts` of `NOT_A_NOTE`, one every
 * `noteMs`, which must choose nothing, then a note every `noteMs` until it says `CHOSE` (or `waitMs` pass), and what it chose.
 * Resolves to `{ route, by, saved }`; throws a `CliError` naming what is wrong. A failed save must be quiet, so `saved` must be 0.
 */
async function checkSetup(link, sender, profile, { guard, left, waitMs, settleMs, noteMs, quietBursts }) {
  let chose = null;
  const stopHearing = link.onLine((entry) => {
    if (entry.kind === 'CHOSE') chose = entry.fields;
  });
  try {
    const { fields: screen } = await link.waitFor('SETUP', { timeoutMs: left() });
    const mpu = profile.card.routes.includes('mpu') ? '1' : '0';
    const wrong = [
      ...(screen.mpuok === mpu ? [] : [`SETUP mpuok=${screen.mpuok}, wanted ${mpu}`]),
      ...(screen.sbok === '1' ? [] : [`SETUP sbok=${screen.sbok}, wanted 1`]),
    ];
    if (wrong.length) throw new CliError(`${wrong.join('; ')}; no note was sent`);

    for (let burst = 0; burst < quietBursts; burst++) {
      guard();
      await sender.send(NOT_A_NOTE);
      await sleep(noteMs);
      if (chose) throw new CliError(`the setup screen chose ${chose.route} by ${chose.by} when it was sent only MIDI clock, active sensing, a note-on with velocity 0 and a note-off`);
    }

    const end = Date.now() + waitMs;
    while (!chose) {
      guard();
      if (Date.now() >= end) throw new CliError('no note chose an input');
      await sender.send([NOTE_ON, NOTE_OFF]);
      const next = Date.now() + noteMs;
      while (!chose && Date.now() < next) {
        guard();
        await sleep(POLL_MS);
      }
    }

    const problems = [
      ...(chose.by === 'note' ? [] : [`the setup screen chose by ${chose.by}, wanted a note`]),
      ...(chose.route === 'SB' || (chose.route === 'MPU' && screen.mpuok === '1') ? [] : [`the setup screen chose ${chose.route}, which it had not offered`]),
      ...(chose.saved === '0' ? [] : ['the write-protected floppy took the save (saved=1)']),
    ];
    if (problems.length) throw new CliError(summarize(problems));
    await sleep(settleMs);
    return { route: chose.route, by: chose.by, saved: chose.saved };
  } finally {
    stopHearing();
  }
}

/** The port the screen shows for `route`: the `P` field of the profile's BLASTER string for `mpu`, the `A` field for `sb`. */
function inputPort(profile, route) {
  const field = route === 'mpu' ? 'P' : 'A';
  return profile.card.blaster.split(/\s+/).find((t) => t[0].toUpperCase() === field && /^\d+$/.test(t.slice(1)))?.slice(1) ?? '';
}

/**
 * The problems with what SYNBLAST left in `SYNBLAST.OUT`: a run that plays must not have exited with
 * an error, and a refusal must have printed its `reason` and exited with one.
 */
export function outProblems(out, { expect, reason }) {
  if (expect === 'play') return out.includes(EXIT_MARKER) ? [`${SYNBLAST_OUT} holds ${EXIT_MARKER}: SYNBLAST exited with an error`] : [];
  return [
    ...(out.includes(reason) ? [] : [`${SYNBLAST_OUT} lacks the refusal message '${reason}'`]),
    ...(out.includes(EXIT_MARKER) ? [] : [`${SYNBLAST_OUT} lacks ${EXIT_MARKER}`]),
  ];
}

/** The problems, first few only, as one sentence. */
export function summarize(problems) {
  const shown = problems.slice(0, MAX_PROBLEMS).join('; ');
  return problems.length > MAX_PROBLEMS ? `${shown}; and ${problems.length - MAX_PROBLEMS} more` : shown;
}

/**
 * Sends `messages` (after `pauseMs`) and waits for the guest's COUNT to reach their bytes and stay
 * quiet for `settleMs`, or to stall for `stallMs` after the send. `guard` throws when the run must stop.
 * The guest's COUNT is cumulative: `countBase` is what it already holds when these messages start.
 */
export async function sendAndWait(link, sender, messages, { pauseMs = 0, settleMs, stallMs, guard, note, countBase = 0 }) {
  const expected = countBase + messages.reduce((n, m) => n + m.length, 0);
  let count = 0;
  let changedAt = Date.now();
  let sentAt = null;
  let sendError = null;
  const stopHearing = link.onLine((entry) => {
    if (entry.kind === 'COUNT' && entry.fields.count !== count) {
      count = entry.fields.count;
      changedAt = Date.now();
    }
  });
  try {
    if (pauseMs) await sleep(pauseMs);
    changedAt = Date.now();
    const sending = sender.send(messages).then(
      (sent) => {
        sentAt = Date.now();
        note(`sent ${sent.bytes} bytes in ${sent.elapsedMs} ms`);
      },
      (err) => {
        sendError = err;
      },
    );
    try {
      for (;;) {
        if (sendError) throw sendError;
        guard();
        const now = Date.now();
        if (count >= expected && now - changedAt >= settleMs) break;
        if (sentAt !== null && now - Math.max(sentAt, changedAt) >= stallMs) break;
        await sleep(POLL_MS);
      }
    } finally {
      await sending;
    }
  } finally {
    stopHearing();
  }
}

/** The problems with MIDITEST's report: its bytes against `tail`, its counters (polled up to `allowance`), CRC and `SYNBLAST.OUT` (judged as `outcome` expects). */
function checkMiditest(report, tail, { allowance, outcome }) {
  const problems = [];
  if (!report.complete) problems.push('the MIDITEST report is incomplete');
  else if (!report.crcOk) problems.push("the MIDITEST report's CRC does not match its bytes");
  const result = report.result;
  if (result) {
    for (const name of ['overrun', 'lost', 'errors']) if (result[name] !== 0) problems.push(`tail ${name} ${result[name]}`);
    if (result.polled > allowance) problems.push(`tail: ${result.polled} bytes were polled, over the ${allowance} allowed`);
  }
  const compared = compareBytes(tail, report.bytes);
  if (!compared.ok) {
    problems.push(`tail: got ${compared.gotBytes} of ${compared.expectedBytes} bytes; first difference at byte ${compared.firstDifference.at}`);
  }
  const out = report.files[SYNBLAST_OUT]?.toString('latin1') ?? '';
  problems.push(...outProblems(out, outcome));
  return problems;
}

/**
 * Runs one combination on a scratch copy of the machine and checks what SYNBLAST did (the engine
 * test set, then, for a card that plays, the key script's interface walk under `loadSet`'s load, or the refusal the
 * card calls for) and what MIDITEST received after it. Both of SYNBLAST's reports must keep the MIDI wait under
 * `WAIT_LIMIT_US`, except on a machine with an accepted exception (`waitExceptionFor`), which has a ceiling of its own: its
 * waits are still measured, and a row that went over the limit says so (`wait` and `waitException`). The machine's own files are only read. `timeoutMs` covers the whole run, boot included; `sender` is an open
 * MIDI sender; `set` is `engineSet()`. Optional: `stamp`, `pauseMs`, `settleMs`, `tailSettleMs`,
 * `stallMs`, `closeGraceMs`, `setupWaitMs`, `setupNoteMs`, `setupSettleMs`, `setupQuietBursts`. `ctx.opts.keep` keeps the run folder.
 *
 * Resolves to `{ vm, boot, route, expect, result, stage, ready, problem, stats, wait, waitException, tail, seconds,
 * transcript, events }`, plus `setup` (`{ route, by, saved }`, what the setup screen chose, or null) on a combination with the setup check. `wait` is `{ a, b }`, the longest MIDI wait of each report in microseconds (null when none came). `result` is `pass` or `fail`; `stage` is the last stage entered (`booting`,
 * `setup`, `sending`, `reporting`, `tail`) or `done`, and a failure found in a report names the stage of
 * its part: `reporting` for SYNBLAST's, `tail` for MIDITEST's. `events` is the engine's decoded log
 * as text lines, or null when no report came.
 */
export async function runEngineCombination(
  ctx,
  combo,
  {
    set,
    timeoutMs,
    sender,
    stamp = newStamp(),
    pauseMs = PAUSE_MS,
    settleMs = ENGINE_SETTLE_MS,
    tailSettleMs = TAIL_SETTLE_MS,
    stallMs = STALL_MS,
    closeGraceMs = CLOSE_GRACE_MS,
    setupWaitMs = SETUP_WAIT_MS,
    setupNoteMs = SETUP_NOTE_MS,
    setupSettleMs = SETUP_SETTLE_MS,
    setupQuietBursts = SETUP_QUIET_BURSTS,
  },
) {
  const started = Date.now();
  const deadline = started + timeoutMs;
  const left = () => Math.max(1, deadline - Date.now());
  const lines = [];
  const note = (text) => lines.push(`[+${((Date.now() - started) / 1000).toFixed(1)}s] ${text}`);
  const row = {
    vm: combo.vm,
    boot: combo.boot,
    route: combo.route,
    expect: combo.expect,
    result: 'fail',
    stage: 'booting',
    ready: null,
    problem: null,
    stats: null,
    wait: null,
    waitException: null,
    tail: { expected: set.tail.bytes.length, got: 0 },
    seconds: 0,
    ...(combo.setup ? { setup: null } : {}),
  };
  let events = null;

  const runDir = ctx.paths.run(`${stamp}-${combo.vm}-${combo.boot}-${combo.route}`);
  const pidFile = path.join(runDir, 'synblast.pid');
  let link = null;
  let pid = null;
  try {
    const plays = combo.expect === 'play';
    const keyScript = interfaceScript();
    const byHand = keyScript.expect.channels.filter((c) => c.volDelta !== undefined || c.pan !== undefined);
    const load = loadSet({ quiet: byHand.map((c) => c.ch - 1) });
    prepareRunFolder(ctx, combo, runDir, runFiles(set, combo.route, { keys: plays, setup: combo.setup }));
    if (combo.setup) writeSetupFloppy(ctx, runDir);
    const { listen, cfg } = linkPaths(newLinkId());
    link = await openLink(listen, { log: note });
    let gone = null;
    link.waitFor('FAIL', { timeoutMs }).then(
      (entry) => {
        gone = new CliError(`the guest reported a failure: ${entry.fields.reason}`);
      },
      (err) => {
        gone = err;
      },
    );
    const guard = () => {
      if (gone) throw gone;
      if (Date.now() >= deadline) throw new CliError('timed out');
    };
    const midiIn = await inputIndex(ctx, labPortName(ctx));
    ({ pid } = await launch86Box(ctx, { profile: combo.profile, dir: runDir, pidFile, midiIn, pipePath: cfg, floppy: combo.setup ? SETUP_IMG : undefined }));
    note(`86Box started (pid ${pid})`);

    if (combo.setup) {
      row.stage = 'setup';
      row.setup = await checkSetup(link, sender, combo.profile, { guard, left, waitMs: setupWaitMs, settleMs: setupSettleMs, noteMs: setupNoteMs, quietBursts: setupQuietBursts });
      row.stage = 'booting';
    }

    // After a refusal SYNBLAST is gone and MIDITEST's READY (which has no prog) comes next, so the first
    // READY tells which program started; a REFUSE line before it says why one did not.
    const first = await link.waitFor('READY', { timeoutMs: left() });
    row.ready = first.fields;
    const synblastStarted = first.fields.prog === 'SYNBLAST';
    const reason = link.transcript().map(parseLine).find((e) => e?.kind === 'REFUSE')?.fields.reason;

    if (plays) {
      if (!synblastStarted) {
        throw new CliError(reason ? `SYNBLAST refused to start: ${reason}` : 'MIDITEST started, but SYNBLAST said neither READY nor REFUSE');
      }
      const wrong = readyProblems(first.fields, { ...combo, profile: { ...combo.profile, card: { ...combo.profile.card, dsp: undefined } } });
      if (first.fields.chip !== '3') wrong.push(`READY chip=${first.fields.chip}, wanted 3`);
      if (wrong.length) throw new CliError(`${wrong.join('; ')}; nothing was sent`);

      row.stage = 'sending';
      await sendAndWait(link, sender, set.messages, { pauseMs, settleMs, stallMs, guard, note });

      row.stage = 'reporting';
      await link.stop();
      await link.waitFor('END', { timeoutMs: left() });

      // Phase B: the first S releases the walk's first AWAIT, the load plays under the walk, and the second S, once every
      // load byte is counted, releases its last.
      row.stage = 'sending';
      await link.stop();
      await sendAndWait(link, sender, load.messages, { settleMs, stallMs, guard, note, countBase: set.bytes.length });
      row.stage = 'reporting';
      await link.stop();
      await link.waitFor('END', { timeoutMs: left() });
    } else {
      if (synblastStarted) throw new CliError('SYNBLAST started on a card it must refuse');
      const phrase = REFUSALS[combo.expect];
      if (!reason) throw new CliError('MIDITEST started, but SYNBLAST did not say REFUSE');
      if (!reason.includes(phrase)) throw new CliError(`SYNBLAST refused for another reason: wanted '${phrase}', got '${reason}'`);
    }

    row.stage = 'tail';
    let miditest = first;
    if (plays) {
      miditest = await link.waitFor('READY', { timeoutMs: left() });
      if (miditest.fields.prog !== undefined) throw new CliError(`expected MIDITEST's READY, got one from ${miditest.fields.prog}`);
    }
    const wrongTail = readyProblems(miditest.fields, combo);
    if (wrongTail.length) throw new CliError(`${wrongTail.join('; ')}; nothing was sent`);
    await sendAndWait(link, sender, set.tail.messages, { settleMs: tailSettleMs, stallMs, guard, note });
    await link.stop();
    await link.waitFor('END', { timeoutMs: left() });

    const reports = splitReports(link.transcript()).map((lines) => decodeReport(lines));
    const reportMidi = reports[plays ? 2 : 0] ?? decodeReport([]);
    row.tail.got = reportMidi.bytes.length;

    const problemsA = [];
    if (plays) {
      const [reportA = decodeReport([]), reportB = decodeReport([])] = reports;
      const waitException = waitExceptionFor(combo.vm);
      row.wait = { a: reportA.engine?.wait ?? null, b: reportB.engine?.wait ?? null };
      if (waitException && Object.values(row.wait).some((w) => !(w < WAIT_LIMIT_US))) {
        row.waitException = `accepted exception to the ${WAIT_LIMIT_US} us wait limit (${waitException.why}, ceiling ${waitException.maxUs} us)`;
      }
      const verified = verifyEngine({
        report: reportA,
        set,
        version: readVersion(ctx.repo),
        route: combo.route,
        port: inputPort(combo.profile, combo.route),
        quit: false,
        display: combo.profile.display,
        waitException,
      });
      row.stats = verified.stats;
      problemsA.push(...verified.problems);
      problemsA.push(...verifyKeys({ report: reportB, before: reportA, expect: keyScript.expect, display: combo.profile.display, waitException }).problems);
      const cableBytes = set.bytes.length + load.bytes.length;
      if (reportB.result?.bytes !== cableBytes) problemsA.push(`key script report: result.bytes: expected ${cableBytes}, got ${reportB.result?.bytes}`);
      if (reportA.bytes.length % RECORD_BYTES === 0) events = decodeEvents(reportA.bytes).map(describeEvent);
    }
    const problemsB = checkMiditest(reportMidi, set.tail.bytes, {
      allowance: pollAllowance({ bytes: set.tail.bytes }),
      outcome: { expect: combo.expect, reason },
    });
    problemsA.forEach((p) => note(`engine: ${p}`));
    problemsB.forEach((p) => note(`tail: ${p}`));

    row.stage = problemsB.length ? 'tail' : problemsA.length ? 'reporting' : 'done';
    const problems = [...problemsA, ...problemsB];
    row.problem = problems.length ? summarize(problems) : null;
    if (!row.problem) row.result = 'pass';
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    row.problem = /^timed out/.test(message) ? `timed out after ${timeoutMs / 1000} s while ${row.stage}` : message;
    note(`failed: ${row.problem}`);
  } finally {
    try {
      await closeEmulator(pid, pidFile, closeGraceMs);
      await link?.close();
      await removeRunFolder(runDir, Boolean(ctx.opts?.keep));
    } catch (err) {
      ctx.log?.warn(`${combo.vm} ${combo.boot} ${combo.route}: cleanup problem: ${err.message}`);
    }
    row.seconds = Math.round((Date.now() - started) / 100) / 10;
  }
  return { ...row, transcript: lines, events };
}

/** A playing row's measured waits; an accepted exception says so. */
function waitText(row) {
  const waits = `longest MIDI wait ${row.wait.a} us (report A), ${row.wait.b} us (report B)`;
  return row.waitException ? `${row.waitException}: ${waits}, limit ${WAIT_LIMIT_US} us` : waits;
}

/** The one-line account of a row for the table. */
function detailOf(row) {
  if (row.result === 'pass') {
    if (row.expect !== 'play') return `refused as expected, ${row.tail.got} tail bytes`;
    const setup = row.setup ? `, setup chose ${row.setup.route} by a note` : '';
    return `${row.stats.events} events, ${row.tail.got} tail bytes, ${waitText(row)}${setup}`;
  }
  return row.problem ?? 'failed';
}

/** Prints the results table. */
export function renderEngineReport(report, log) {
  log.table(
    report.combinations.map((c) => ({ ...c, detail: detailOf(c) })),
    [
      { key: 'vm', label: 'VM' },
      { key: 'boot', label: 'BOOT' },
      { key: 'route', label: 'ROUTE' },
      { key: 'expect', label: 'EXPECT' },
      { key: 'result', label: 'RESULT' },
      { key: 'detail', label: 'DETAIL' },
    ],
  );
}

/** The closing line of a check that passed: a row that passed as an accepted exception to the wait limit is counted in it. */
export function passedLine(combinations) {
  const excepted = combinations.filter((c) => c.waitException).length;
  return `${combinations.length} combinations passed${excepted ? `, ${excepted} as accepted exceptions to the wait limit` : ''}`;
}

function notReadyRow(combo, set, problem) {
  return {
    vm: combo.vm,
    boot: combo.boot,
    route: combo.route,
    expect: combo.expect,
    result: 'not-ready',
    stage: 'booting',
    ready: null,
    problem,
    stats: null,
    tail: { expected: set.tail.bytes.length, got: 0 },
    seconds: 0,
  };
}

/**
 * `engine check`: runs every selected combination in turn, writes `build/enginecheck/<stamp>/report.json`
 * plus a `.log` per combination (and an `.events.txt` when a report came), and prints the table.
 * A machine that still needs its first boot is `not-ready` and not run. Returns the report; throws a
 * `CliError` carrying it when any combination failed or was not ready. `options`: `{ sensing,
 * timeoutMs, ...tuning }`, `sensing` being the set's layout and `tuning` the timings of
 * `runEngineCombination`.
 */
export async function runEngineCheck(ctx, { sensing, timeoutMs = DEFAULT_TIMEOUT_S * 1000, ...tuning } = {}) {
  if (process.platform !== 'win32' && !ctx.env.SYNBLAST_86BOX) {
    throw new CliError('the engine check runs on Windows only so far');
  }
  const combos = enumerateEngineCombinations(ctx.repo, { vm: ctx.args.vm, boot: ctx.opts.boot, route: ctx.opts.route });
  await preflight(ctx, combos);
  if (!ctx.opts['skip-build']) {
    ctx.log.step('Building first, so the check runs current programs');
    await buildTargets(ctx);
  }
  requireBuild(ctx, combos);

  const set = engineSet({ sensing });
  const startedAt = new Date();
  const stamp = newStamp(startedAt);
  const reportDir = path.join(ctx.repo.build, 'enginecheck', stamp);
  fs.mkdirSync(reportDir, { recursive: true });
  const report = {
    startedAt: startedAt.toISOString(),
    tools: { '86box': toolVersion(ctx) },
    set: { feed: set.feed.length, bytes: set.bytes.length, tail: set.tail.bytes.length, sensing: sensing ?? 'cable' },
    combinations: [],
  };

  const notReady = new Map();
  for (const name of new Set(combos.map((c) => c.vm))) {
    const problem = notReadyProblem(ctx, name);
    if (problem) notReady.set(name, problem);
  }

  const sender = await openSender(ctx, labPortName(ctx));
  try {
    for (const combo of combos) {
      ctx.log.step(`${combo.vm} ${combo.boot} ${combo.route} (${combo.expect})`);
      const problem = notReady.get(combo.vm);
      if (problem) {
        report.combinations.push(notReadyRow(combo, set, problem));
        ctx.log.info(`  not-ready: ${problem}`);
        continue;
      }
      const { transcript, events, ...row } = await runEngineCombination(ctx, combo, { set, timeoutMs, sender, stamp, ...tuning });
      report.combinations.push(row);
      const base = path.join(reportDir, `${combo.vm}-${combo.boot}-${combo.route}`);
      fs.writeFileSync(`${base}.log`, `${transcript.join('\n')}\n`);
      if (events) fs.writeFileSync(`${base}.events.txt`, events.length ? `${events.join('\n')}\n` : '');
      const said = row.problem ? `: ${row.problem}` : row.waitException ? `: ${waitText(row)}` : '';
      ctx.log.info(`  ${row.result}${said} (${row.seconds} s)`);
    }
  } finally {
    await sender.close();
    fs.writeFileSync(path.join(reportDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  }

  const failed = report.combinations.filter((c) => c.result !== 'pass');
  if (failed.length) {
    renderEngineReport(report, ctx.log);
    throw new CliError(`${failed.length} of ${report.combinations.length} combinations failed or were not ready`, {
      hint: `Report: ${path.join(reportDir, 'report.json')}`,
      data: report,
    });
  }
  return report;
}
