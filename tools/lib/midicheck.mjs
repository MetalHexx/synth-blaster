import fs from 'node:fs';
import path from 'node:path';
import { setBootDefault } from './bootmenu.mjs';
import { CliError, UsageError } from './cli.mjs';
import { buildTargets } from './buildrun.mjs';
import { buildDeliveryImage, composeDelivery } from './delivery.mjs';
import { toCrlf } from './fat.mjs';
import { decodeReport, linkPaths, newLinkId, openLink } from './guestlink.mjs';
import { launch86Box } from './launch.mjs';
import { resolveTool } from './manifest.mjs';
import { inputIndex, labPortName, listPorts, openSender } from './midi.mjs';
import { compareBytes, sysexBytes, testSet } from './midiset.mjs';
import { firstBootNote, needsFirstBoot } from './labstate.mjs';
import { listProfiles, loadProfile } from './profiles.mjs';
import { assertNotRunning, isLocked, isRunning } from './proc.mjs';
import { runProcess } from './run.mjs';
import { readVersion } from './version.mjs';

const DEFAULT_TIMEOUT_S = 240;
const SETTLE_MS = 1500;
const STALL_MS = 5000;
const CLOSE_GRACE_MS = 10000;
const RELEASE_WAIT_MS = 15000;
const POLL_MS = 50;
const SYNBLAST_OUT = 'SYNBLAST.OUT';
const LIMIT_TEXT = 'pass (SysEx polled: 86Box raises no interrupt for it)';
/** Bytes the Sound Blaster route may poll beyond the SysEx, as a share of the other bytes: `hercules-msdos` polls under 2% more. */
const POLL_TOLERANCE = 0.05;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The most bytes a Sound Blaster run may take by polling and still count as receiving on the
 * interrupt: every SysEx byte of `set` (86Box raises no interrupt for them) plus `POLL_TOLERANCE`
 * of the rest. A route that polls everything polls the whole set, far above this.
 */
export function pollAllowance(set) {
  const sysex = sysexBytes(set.bytes);
  return sysex + Math.floor((set.bytes.length - sysex) * POLL_TOLERANCE);
}

/** A sortable UTC stamp for folder names: `20261129T024243Z`. */
export function newStamp(now = new Date()) {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

/**
 * Every combination to check, in order: each profile (or just `vm`), each of its `boots`, then
 * each of its `card.routes`; `boot` and `route` narrow the list. Returns `{ vm, boot, route,
 * profile }` rows. An empty selection is a `UsageError`.
 */
export function enumerateCombinations(repo, { vm, boot, route } = {}) {
  const names = vm === undefined ? listProfiles(repo) : [vm];
  const combos = [];
  for (const name of names) {
    const profile = loadProfile(repo, name);
    for (const b of profile.boots) {
      for (const r of profile.card.routes) {
        if ((boot === undefined || boot === b) && (route === undefined || route === r)) {
          combos.push({ vm: name, boot: b, route: r, profile });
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
 * Refuses, before anything runs, when a selected machine is not created or is running (including
 * one started outside the CLI, which `assertNotRunning` finds by moving its disks aside and back),
 * or when the lab's MIDI port lacks an input or an output. `combos` is any list of rows with a `vm`.
 */
export async function preflight(ctx, combos) {
  const vms = [...new Set(combos.map((c) => c.vm))];

  const missing = vms.filter((name) => !fs.existsSync(ctx.paths.vm(name).cImg));
  if (missing.length) {
    throw new CliError(`not created: ${missing.join(', ')}`, { hint: missing.map((n) => `synblast vm create ${n}`).join('; ') });
  }

  // Its errors are passed on as they are: one of them says where a disk was left by a failed lock check.
  for (const name of vms) assertNotRunning(ctx.paths.vm(name), name);

  const port = labPortName(ctx);
  const { inputs, outputs } = await listPorts(ctx);
  const has = (names) => names.some((n) => n.toLowerCase() === port.toLowerCase());
  if (!has(inputs) || !has(outputs)) {
    throw new CliError(`the lab MIDI port ${port} needs both an input and an output (found ${has(inputs) ? 'an input' : 'no input'}, ${has(outputs) ? 'an output' : 'no output'})`, {
      hint: `Install loopMIDI and add a port named ${port}, or name another with --port.`,
    });
  }
}

/** Fails when the build lacks the two programs a check runs; the D: of a run would be empty without them. `combos` rows carry `vm` and `profile`. */
export function requireBuild(ctx, combos) {
  const need = ['SYNBLAST/SYNBLAST.EXE', 'LAB/MIDITEST.EXE'];
  for (const profile of new Map(combos.map((c) => [c.vm, c.profile])).values()) {
    const have = new Set(composeDelivery(ctx, profile).files.map((f) => f.path));
    const lacking = need.filter((p) => !have.has(p));
    if (lacking.length) {
      throw new CliError(`build/ lacks ${lacking.join(' and ')}`, { hint: 'Run `synblast build run`, or leave out --skip-build.' });
    }
  }
}

/** `ENV/RUN.BAT`: runs the program's `/?` banner, then MIDITEST in check mode on the combination's route. */
function runBatch(route) {
  const text = ['@ECHO OFF', 'D:\\SYNBLAST\\SYNBLAST.EXE /? > D:\\SYNBLAST.OUT', `D:\\LAB\\MIDITEST.EXE /CHECK /${route.toUpperCase()} /ATTACH=D:\\SYNBLAST.OUT`, ''].join('\n');
  const bytes = toCrlf(Buffer.from(text, 'latin1'));
  return { path: 'ENV/RUN.BAT', bytes, size: bytes.length };
}

/**
 * The problem text for a machine that cannot be checked yet because it has no saved BIOS settings,
 * or `null` when it is ready. The check reports it instead of waiting out a boot that stops at the
 * BIOS.
 */
export function notReadyProblem(ctx, vm) {
  return needsFirstBoot(ctx, vm) ? `not ready: ${firstBootNote([vm])}` : null;
}

/**
 * Copies the machine's C: and BIOS settings into `runDir`, sets the boot choice on the copy, and
 * writes the run's own D: (the machine's delivery plus `files`, extra `{ path, bytes, size }` entries).
 */
export function prepareRunFolder(ctx, combo, runDir, files) {
  const { profile } = combo;
  const vm = ctx.paths.vm(combo.vm);
  fs.mkdirSync(path.dirname(runDir), { recursive: true });
  fs.mkdirSync(runDir);
  fs.copyFileSync(vm.cImg, path.join(runDir, 'c.img'));
  if (fs.existsSync(vm.nvr)) fs.cpSync(vm.nvr, path.join(runDir, 'nvr'), { recursive: true });
  else fs.mkdirSync(path.join(runDir, 'nvr'));

  const cImg = path.join(runDir, 'c.img');
  const image = fs.readFileSync(cImg);
  setBootDefault(image, profile.dos, combo.boot);
  fs.writeFileSync(cImg, image);

  const composition = composeDelivery(ctx, profile);
  composition.files.push(...files);
  fs.writeFileSync(path.join(runDir, 'd.img'), buildDeliveryImage(profile, composition));
}

async function waitUntil(test, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() >= end) return false;
    await sleep(100);
  }
  return true;
}

const taskkill = () => path.join(process.env.SystemRoot || process.env.windir || 'C:\\Windows', 'System32', 'taskkill.exe');

async function killProcess(pid, force) {
  if (process.platform === 'win32') {
    await runProcess(taskkill(), ['/PID', String(pid), ...(force ? ['/F'] : [])], { timeoutMs: 10000 }).catch(() => {});
    return;
  }
  try {
    process.kill(pid, force ? 'SIGKILL' : 'SIGTERM');
  } catch {
    // already gone
  }
}

/** Closes 86Box politely, then hard after `graceMs`, and waits for it to be gone. */
export async function closeEmulator(pid, pidFile, graceMs) {
  if (!pid || !isRunning(pidFile)) return;
  await killProcess(pid, false);
  if (await waitUntil(() => !isRunning(pidFile), graceMs)) return;
  await killProcess(pid, true);
  await waitUntil(() => !isRunning(pidFile), RELEASE_WAIT_MS);
}

/** Waits for Windows to release the run's disk images, then deletes the folder (unless `keep`). */
export async function removeRunFolder(runDir, keep) {
  const disks = ['c.img', 'd.img'].map((n) => path.join(runDir, n));
  await waitUntil(() => !disks.some((f) => isLocked(f, { rename: true })), RELEASE_WAIT_MS);
  if (keep) return;
  const end = Date.now() + RELEASE_WAIT_MS;
  for (;;) {
    try {
      fs.rmSync(runDir, { recursive: true, force: true });
      return;
    } catch (err) {
      if (Date.now() > end) throw err;
      await sleep(200);
    }
  }
}

/** The ways READY can disagree with what was asked for; empty when it is right. */
export function readyProblems(fields, combo) {
  const problems = [];
  const route = combo.route.toUpperCase();
  const boot = combo.boot.toUpperCase();
  const v86 = combo.boot === 'none' ? '0' : '1';
  if (fields.route !== route) problems.push(`READY route=${fields.route}, wanted ${route}`);
  if (fields.boot !== boot) problems.push(`READY boot=${fields.boot}, wanted ${boot}`);
  if (fields.v86 !== v86) problems.push(`READY v86=${fields.v86}, wanted ${v86}`);
  const dsp = combo.profile.card.dsp;
  if (dsp !== undefined && fields.dsp !== dsp) problems.push(`READY dsp=${fields.dsp}, wanted ${dsp}`);
  return problems;
}

/**
 * Runs one combination on a scratch copy of the machine and compares what MIDITEST received with
 * `set.bytes`. The machine's own files are only read. `timeoutMs` covers the whole run, boot
 * included. `sender` is an open MIDI sender. Optional: `stamp` (names the run folder),
 * `settleMs` (quiet time after the full count before stopping), `stallMs` (quiet time after the
 * send before stopping a short count) and `closeGraceMs` (how long a polite close gets).
 * `ctx.opts.keep` keeps the run folder.
 *
 * Resolves to the report row (`vm boot route result stage ready bytes firstDifference problem
 * synblast seconds`) plus `transcript`, the run's log lines. `result` is `pass`, `pass-limit`
 * (passed, but SysEx arrived by polling) or `fail`; a run that polls more than `pollAllowance(set)`
 * fails. `stage` is the last stage entered (`booting`, `sending`, `reporting`) or `done`.
 */
export async function runCombination(
  ctx,
  combo,
  { set, timeoutMs, sender, stamp = newStamp(), settleMs = SETTLE_MS, stallMs = STALL_MS, closeGraceMs = CLOSE_GRACE_MS },
) {
  const started = Date.now();
  const deadline = started + timeoutMs;
  const left = () => Math.max(1, deadline - Date.now());
  const expected = set.bytes.length;
  const allowance = pollAllowance(set);
  const lines = [];
  const note = (text) => lines.push(`[+${((Date.now() - started) / 1000).toFixed(1)}s] ${text}`);
  const row = {
    vm: combo.vm,
    boot: combo.boot,
    route: combo.route,
    result: 'fail',
    stage: 'booting',
    ready: null,
    bytes: { expected, got: 0, polled: 0 },
    firstDifference: null,
    problem: null,
    synblast: { ok: false, line: null },
    seconds: 0,
  };

  const runDir = ctx.paths.run(`${stamp}-${combo.vm}-${combo.boot}-${combo.route}`);
  const pidFile = path.join(runDir, 'synblast.pid');
  let link = null;
  let pid = null;
  try {
    prepareRunFolder(ctx, combo, runDir, [runBatch(combo.route)]);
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

    const midiIn = await inputIndex(ctx, labPortName(ctx));
    ({ pid } = await launch86Box(ctx, { profile: combo.profile, dir: runDir, pidFile, midiIn, pipePath: cfg }));
    note(`86Box started (pid ${pid})`);

    const ready = await link.waitFor('READY', { timeoutMs: left() });
    row.ready = ready.fields;
    const wrong = readyProblems(ready.fields, combo);
    if (wrong.length) throw new CliError(`${wrong.join('; ')}; nothing was sent`);

    row.stage = 'sending';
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
    const sending = sender.send(set.messages).then(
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
        if (gone) throw gone;
        const now = Date.now();
        if (now >= deadline) throw new CliError('timed out');
        if (count >= expected && now - changedAt >= settleMs) break;
        if (sentAt !== null && now - Math.max(sentAt, changedAt) >= stallMs) break;
        await sleep(POLL_MS);
      }
    } finally {
      stopHearing();
      await sending;
    }

    row.stage = 'reporting';
    await link.stop();
    await link.waitFor('END', { timeoutMs: left() });
    row.stage = 'done';

    const report = decodeReport(link.transcript());
    const result = report.result;
    const compared = compareBytes(set.bytes, report.bytes);
    const outFile = report.files[SYNBLAST_OUT];
    const outLine = outFile ? outFile.toString('latin1').split(/\r?\n/)[0] : null;
    row.bytes = { expected, got: report.bytes.length, polled: result?.polled ?? 0 };
    row.firstDifference = compared.firstDifference;
    row.synblast = { ok: outLine !== null && outLine.startsWith(`SYNTH-BLASTER ${readVersion(ctx.repo)}`), line: outLine };

    const problems = [];
    if (!report.complete) problems.push('the report is incomplete');
    else if (!report.crcOk) problems.push("the report's CRC does not match its bytes");
    if (result) {
      for (const name of ['overrun', 'lost', 'errors']) if (result[name] !== 0) problems.push(`${name} ${result[name]}`);
    }
    if (!compared.ok) {
      problems.push(`got ${compared.gotBytes} of ${compared.expectedBytes} bytes; first difference at byte ${compared.firstDifference.at}`);
    }
    if (!row.synblast.ok) problems.push(`${SYNBLAST_OUT} does not start with the SYNTH-BLASTER banner`);
    if (row.bytes.polled > allowance) {
      problems.push(`${row.bytes.polled} bytes were polled, over the ${allowance} allowed for SysEx; the interrupt path is not receiving`);
    }
    row.problem = problems.length ? problems.join('; ') : null;
    if (!row.problem) row.result = row.bytes.polled > 0 ? 'pass-limit' : 'pass';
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
  return { ...row, transcript: lines };
}

/** The report row of a combination that was not run because its machine is not ready. */
function notReadyRow(combo, expected, problem) {
  return {
    vm: combo.vm,
    boot: combo.boot,
    route: combo.route,
    result: 'not-ready',
    stage: 'booting',
    ready: null,
    bytes: { expected, got: 0, polled: 0 },
    firstDifference: null,
    problem,
    synblast: { ok: false, line: null },
    seconds: 0,
  };
}

/** The one-line account of a row for the table. */
function detailOf(row) {
  if (row.result === 'pass') return `${row.bytes.got} bytes`;
  if (row.result === 'pass-limit') return `${LIMIT_TEXT}; ${row.bytes.polled} of ${row.bytes.got} bytes polled`;
  return row.problem ?? 'failed';
}

/** Prints the results table. */
export function renderReport(report, log) {
  log.table(
    report.combinations.map((c) => ({ ...c, detail: detailOf(c) })),
    [
      { key: 'vm', label: 'VM' },
      { key: 'boot', label: 'BOOT' },
      { key: 'route', label: 'ROUTE' },
      { key: 'result', label: 'RESULT' },
      { key: 'detail', label: 'DETAIL' },
    ],
  );
}

export function toolVersion(ctx) {
  try {
    return resolveTool(ctx, '86box').version ?? null;
  } catch {
    return null;
  }
}

/**
 * `midi check`: runs every selected combination in turn, writes `build/midicheck/<stamp>/report.json`
 * and a `.log` per combination, and prints the table. Returns the report; throws a `CliError`
 * carrying it when any combination failed or was not ready (a machine that still needs its first
 * boot is reported as `not-ready` without starting 86Box). `options`: `{ burstSeconds, timeoutMs }`.
 */
export async function runMidiCheck(ctx, { burstSeconds, timeoutMs = DEFAULT_TIMEOUT_S * 1000, ...tuning } = {}) {
  if (process.platform !== 'win32' && !ctx.env.SYNBLAST_86BOX) {
    throw new CliError('the MIDI check runs on Windows only so far');
  }
  const combos = enumerateCombinations(ctx.repo, { vm: ctx.args.vm, boot: ctx.opts.boot, route: ctx.opts.route });
  await preflight(ctx, combos);
  if (!ctx.opts['skip-build']) {
    ctx.log.step('Building first, so the check runs current programs');
    await buildTargets(ctx);
  }
  requireBuild(ctx, combos);

  const set = testSet({ burstSeconds });
  const startedAt = new Date();
  const stamp = newStamp(startedAt);
  const reportDir = path.join(ctx.repo.build, 'midicheck', stamp);
  fs.mkdirSync(reportDir, { recursive: true });
  const report = {
    startedAt: startedAt.toISOString(),
    tools: { '86box': toolVersion(ctx) },
    set: { bytes: set.bytes.length, parts: set.parts.map((p) => ({ name: p.name, messages: p.messages.length, bytes: p.messages.reduce((n, m) => n + m.length, 0) })) },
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
      ctx.log.step(`${combo.vm} ${combo.boot} ${combo.route}`);
      const problem = notReady.get(combo.vm);
      if (problem) {
        report.combinations.push(notReadyRow(combo, set.bytes.length, problem));
        ctx.log.info(`  not-ready: ${problem}`);
        continue;
      }
      const { transcript, ...row } = await runCombination(ctx, combo, { set, timeoutMs, sender, stamp, ...tuning });
      report.combinations.push(row);
      fs.writeFileSync(path.join(reportDir, `${combo.vm}-${combo.boot}-${combo.route}.log`), `${transcript.join('\n')}\n`);
      ctx.log.info(`  ${row.result}${row.problem ? `: ${row.problem}` : ''} (${row.seconds} s)`);
    }
  } finally {
    await sender.close();
    fs.writeFileSync(path.join(reportDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  }

  const failed = report.combinations.filter((c) => c.result === 'fail' || c.result === 'not-ready');
  if (failed.length) {
    renderReport(report, ctx.log);
    throw new CliError(`${failed.length} of ${report.combinations.length} combinations failed`, {
      hint: `Report: ${path.join(reportDir, 'report.json')}`,
      data: report,
    });
  }
  return report;
}
