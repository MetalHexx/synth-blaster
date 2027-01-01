import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { CliError } from './cli.mjs';
import { crc32 } from './zip.mjs';

// The host end of a DOS program's /CHECK link: one serial port (COM1) carried by a named pipe or a
// local socket (86Box), or by TCP on this machine (DOSBox-X). The guest sends ASCII lines that end
// in CR LF and start with `SBLAB `; the host ignores any other text and sends the single byte `S` to
// ask for the report.

const PREFIX = 'SBLAB ';
const STOP_BYTE = 'S';
const MAX_PARTIAL_LINE = 8192;
const DEFAULT_WAIT_MS = 60000;

let counter = 0;

/** A short id for one link: `<pid>-<n>`, `n` counting up per process. */
export function newLinkId() {
  counter += 1;
  return `${process.pid}-${counter}`;
}

/**
 * Where the link lives. `listen` is what Node listens on; `cfg` is what 86Box's named-pipe `path`
 * takes (86Box adds `\\.\pipe\` itself). Off Windows, which only the tests use, both are one
 * socket path. Keep ids short: macOS caps a socket path at 104 bytes and its temp folder already
 * takes about 49.
 */
export function linkPaths(id) {
  if (process.platform === 'win32') return { listen: `\\\\.\\pipe\\synblast-${id}`, cfg: `synblast-${id}` };
  const socket = path.join(os.tmpdir(), `sb-${id}.sock`);
  return { listen: socket, cfg: socket };
}

const HEX = /^(?:[0-9A-Fa-f]{2})*$/;
const COUNTS = ['bytes', 'overrun', 'lost', 'errors', 'polled'];
const CHAN_NUMBERS = ['ch', 'vol', 'expr', 'bend', 'range', 'sus', 'xfade', 'mute', 'bank', 'pgm', 'edited', 'drums', 'unsaved'];
const VIDEO_NUMBERS = ['mode', 'mono', 'card', 'blocks'];

/** The 58-byte record of one layer of a program, in hex, as its fields. */
function layerFields(hex) {
  const record = Buffer.from(hex, 'hex');
  return {
    octave: record.readInt8(0),
    fixed: record[1],
    layers: record[2],
    curve: record[3],
    trim: record[4],
    ops: record[5],
    detune: record.readInt8(6),
    interval: record.readInt8(7),
    conn: record[8],
    fb: record[9],
    op: [0, 1, 2, 3].map((k) => [...record.subarray(10 + k * 12, 22 + k * 12)]),
  };
}

function keyValues(text) {
  const out = {};
  for (const token of text.split(' ')) {
    const eq = token.indexOf('=');
    if (eq > 0) out[token.slice(0, eq)] = token.slice(eq + 1);
  }
  return out;
}

/**
 * Reads one guest line. Returns `{ kind, fields, hex? }`, or `null` for anything that is not a
 * well-formed `SBLAB` line (the host ignores those). `fields`:
 * READY the `key=value` pairs as strings; SETUP (SYNBLAST's setup check: `prog`, `mpu`, `mpuok`, `sb`, `sbok`, `boot`, `v86`, `ver`)
 * and CHOSE (`route`, `by`, `saved`) likewise, SETUP needing a `prog` and CHOSE a `route`; COUNT `{ count }`; RESULT `{ bytes, overrun, lost,
 * errors, polled }` as numbers; DATA `{}`, with `hex`; FILE `{ name }`, with `hex`; END `{ crc }`
 * as an unsigned number; FAIL `{ reason }`; REFUSE `{ reason }`; ENGINE the `key=value` pairs, all
 * digits, as numbers; CHAN `{ ch, vol, expr, pan, bend, range, sus, xfade, mute, bank, pgm, edited, drums, unsaved }`, `pan` being L, C or R,
 * `bend` possibly negative, `range` the bend's reach in semitones, `mute` bit k set for a muted layer k + 1, `bank` and `pgm` the program
 * or kit slot of the side that plays (from 0), `edited` 1 once that side differs from it, `drums` 1 while the kit plays and
 * `unsaved` 1 once either side is edited; SCREEN `{ text }`, the text possibly empty; VIDEO `{ mode, mono, card, blocks }` as numbers;
 * CELLS `{ tag }` (a word, or `<shot>.back` or `<shot>.card`), with `hex`; SNAP `{ tag }` as a number; REGS `{}`, with `hex`;
 * PROGRAM `{ ch, layer, octave, fixed, layers, curve, trim, ops, detune, interval, conn, fb, op }`, one layer of a channel's program
 * (`layer` 1 or 2): the record's 58 bytes read as numbers (`octave`, `detune` and `interval` signed, `op` four arrays of the 12 values
 * in P_* order); DRUM the same with `key`, one layer of an edited drum.
 */
export function parseLine(text) {
  const line = String(text).replace(/[\r\n]+$/, '');
  if (!line.startsWith(PREFIX)) return null;
  const rest = line.slice(PREFIX.length);
  const space = rest.indexOf(' ');
  const kind = space < 0 ? rest : rest.slice(0, space);
  const args = space < 0 ? '' : rest.slice(space + 1);
  switch (kind) {
    case 'READY': {
      const fields = keyValues(args);
      return fields.route ? { kind, fields } : null;
    }
    case 'SETUP': {
      const fields = keyValues(args);
      return fields.prog ? { kind, fields } : null;
    }
    case 'CHOSE': {
      const fields = keyValues(args);
      return fields.route ? { kind, fields } : null;
    }
    case 'COUNT':
      return /^\d+$/.test(args) ? { kind, fields: { count: Number(args) } } : null;
    case 'RESULT': {
      const raw = keyValues(args);
      if (!COUNTS.every((name) => /^\d+$/.test(raw[name] ?? ''))) return null;
      return { kind, fields: Object.fromEntries(COUNTS.map((name) => [name, Number(raw[name])])) };
    }
    case 'DATA':
      return HEX.test(args) ? { kind, fields: {}, hex: args } : null;
    case 'FILE': {
      const gap = args.indexOf(' ');
      const name = gap < 0 ? args : args.slice(0, gap);
      const hex = gap < 0 ? '' : args.slice(gap + 1);
      return name && HEX.test(hex) ? { kind, fields: { name }, hex } : null;
    }
    case 'END': {
      const match = /^crc=([0-9A-Fa-f]{8})$/.exec(args);
      return match ? { kind, fields: { crc: Number.parseInt(match[1], 16) } } : null;
    }
    case 'FAIL':
    case 'REFUSE':
      return { kind, fields: { reason: args } };
    case 'ENGINE': {
      const raw = keyValues(args);
      const entries = Object.entries(raw);
      if (entries.length === 0 || !entries.every(([, value]) => /^\d+$/.test(value))) return null;
      return { kind, fields: Object.fromEntries(entries.map(([name, value]) => [name, Number(value)])) };
    }
    case 'CHAN': {
      const raw = keyValues(args);
      const numeric = CHAN_NUMBERS.every((name) => /^-?\d+$/.test(raw[name] ?? ''));
      if (!numeric || !/^[LCR]$/.test(raw.pan ?? '')) return null;
      return { kind, fields: { ...Object.fromEntries(CHAN_NUMBERS.map((name) => [name, Number(raw[name])])), pan: raw.pan } };
    }
    case 'SCREEN':
      return { kind, fields: { text: args } };
    case 'VIDEO': {
      const raw = keyValues(args);
      if (!VIDEO_NUMBERS.every((name) => /^\d+$/.test(raw[name] ?? ''))) return null;
      return { kind, fields: Object.fromEntries(VIDEO_NUMBERS.map((name) => [name, Number(raw[name])])) };
    }
    case 'CELLS': {
      const match = /^([\w.]+) ((?:[0-9A-Fa-f]{2})*)$/.exec(args);
      return match ? { kind, fields: { tag: match[1] }, hex: match[2] } : null;
    }
    case 'PROGRAM': {
      const match = /^(\d+)\.([12]) ((?:[0-9A-Fa-f]{2}){58})$/.exec(args);
      return match ? { kind, fields: { ch: Number(match[1]), layer: Number(match[2]), ...layerFields(match[3]) } } : null;
    }
    case 'DRUM': {
      const match = /^(\d+)\.(\d+)\.([12]) ((?:[0-9A-Fa-f]{2}){58})$/.exec(args);
      return match ? { kind, fields: { ch: Number(match[1]), key: Number(match[2]), layer: Number(match[3]), ...layerFields(match[4]) } } : null;
    }
    case 'SNAP': {
      const match = /^tag=(\d+)$/.exec(args);
      return match ? { kind, fields: { tag: Number(match[1]) } } : null;
    }
    case 'REGS':
      return HEX.test(args) ? { kind, fields: {}, hex: args } : null;
    default:
      return null;
  }
}

/**
 * Turns a transcript (the guest's lines, in order) into the report it carries. A `RESULT` line
 * starts a fresh report. `bytes` joins the `DATA` lines and `files` the `FILE` lines by name;
 * `crcOk` is whether the `END` line's CRC-32 matches `bytes`; `complete` is whether both `RESULT`
 * and `END` arrived. `result` is null when `RESULT` never did. `engine` (the last `ENGINE` line's
 * fields, null until one arrives), `channels` (the `CHAN` lines), `screen` (the `SCREEN` rows'
 * text), `video` (the last `VIDEO` line's fields, null until one arrives), `programs` (the `PROGRAM` lines' fields), `drums`
 * (the `DRUM` lines' fields), `cells`
 * (`{ [tag]: Buffer }`, each `CELLS` tag's lines joined) and `snapshots` restart with each `RESULT`. A transcript of two
 * reports decodes as its last: `splitReports` tells them apart. `snapshots` is `[{ tag, regs }]` in arrival order,
 * each `SNAP` with the `REGS` lines after it joined as `regs` (512 bytes when the guest sent all 8).
 */
export function decodeReport(lines) {
  let result = null;
  let crc = null;
  let data = [];
  let files = new Map();
  let engine = null;
  let channels = [];
  let screen = [];
  let video = null;
  let programs = [];
  let drums = [];
  let cells = new Map();
  let snapshots = [];
  let pending = null;
  for (const line of lines) {
    const entry = parseLine(line);
    if (!entry) continue;
    if (entry.kind === 'RESULT') {
      result = entry.fields;
      crc = null;
      data = [];
      files = new Map();
      engine = null;
      channels = [];
      screen = [];
      video = null;
      programs = [];
      drums = [];
      cells = new Map();
      snapshots = [];
      pending = null;
    } else if (entry.kind === 'ENGINE') {
      engine = entry.fields;
    } else if (entry.kind === 'CHAN') {
      channels.push(entry.fields);
    } else if (entry.kind === 'SCREEN') {
      screen.push(entry.fields.text);
    } else if (entry.kind === 'VIDEO') {
      video = entry.fields;
    } else if (entry.kind === 'PROGRAM') {
      programs.push(entry.fields);
    } else if (entry.kind === 'DRUM') {
      drums.push(entry.fields);
    } else if (entry.kind === 'CELLS') {
      const parts = cells.get(entry.fields.tag) ?? [];
      parts.push(Buffer.from(entry.hex, 'hex'));
      cells.set(entry.fields.tag, parts);
    } else if (entry.kind === 'SNAP') {
      pending = { tag: entry.fields.tag, parts: [] };
      snapshots.push(pending);
    } else if (entry.kind === 'REGS') {
      pending?.parts.push(Buffer.from(entry.hex, 'hex'));
    } else if (entry.kind === 'DATA') {
      data.push(Buffer.from(entry.hex, 'hex'));
    } else if (entry.kind === 'FILE') {
      const parts = files.get(entry.fields.name) ?? [];
      parts.push(Buffer.from(entry.hex, 'hex'));
      files.set(entry.fields.name, parts);
    } else if (entry.kind === 'END') {
      crc = entry.fields.crc;
    }
  }
  const bytes = Buffer.concat(data);
  return {
    result,
    engine,
    channels,
    screen,
    video,
    programs,
    drums,
    cells: Object.fromEntries([...cells].map(([tag, parts]) => [tag, Buffer.concat(parts)])),
    bytes,
    snapshots: snapshots.map(({ tag, parts }) => ({ tag, regs: Buffer.concat(parts) })),
    files: Object.fromEntries([...files].map(([name, parts]) => [name, Buffer.concat(parts)])),
    crcOk: crc !== null && crc32(bytes) === crc,
    complete: result !== null && crc !== null,
  };
}

/**
 * Splits a transcript into the reports it carries, each from its `RESULT` line to the next one (a run with a key script
 * sends two). Lines before the first `RESULT` belong to no report.
 *
 * @param {string[]} lines
 * @returns {string[][]}
 */
export function splitReports(lines) {
  const reports = [];
  for (const line of lines) {
    if (parseLine(line)?.kind === 'RESULT') reports.push([]);
    reports.at(-1)?.push(line);
  }
  return reports;
}

/**
 * Listens on `listenOn` (a pipe or socket path, or `{ host, port }` with port 0 for any free one)
 * for the guest, whose emulator connects as the client, and returns the link once it is listening.
 * `log(text)`, when given, hears each guest line and each event.
 *
 * - `address` is where it listens: the path, or Node's `{ address, family, port }`.
 * - `connected` resolves when the guest first connects.
 * - `waitFor(kind, { timeoutMs })` resolves to the next unclaimed line of that kind, one that
 *   already arrived included; it rejects on a timeout, a closed link, or a `FAIL` line.
 * - `onLine(fn)` hears every parsed line and returns a function that stops it.
 * - `stop()` sends `S`, asking the guest to report.
 * - `transcript()` is the guest's well-formed lines so far.
 */
export async function openLink(listenOn, { log = () => {} } = {}) {
  const transcript = [];
  const listeners = new Set();
  const unclaimed = new Map();
  const waiters = new Set();
  let socket = null;
  let closed = false;
  let failure = null;
  let announce;
  const connected = new Promise((resolve) => {
    announce = resolve;
  });

  const rejectWaiters = (error) => {
    for (const waiter of [...waiters]) waiter.fail(error);
  };

  const failureFor = (entry) => new CliError(`the guest reported a failure: ${entry.fields.reason}`);

  const onGuestLine = (raw) => {
    const entry = parseLine(raw);
    if (!entry) return;
    transcript.push(raw);
    log(`guest: ${raw}`);
    for (const listener of listeners) listener(entry);
    const waiter = [...waiters].find((w) => w.kind === entry.kind);
    if (waiter) {
      waiter.done(entry);
    } else {
      const queue = unclaimed.get(entry.kind) ?? [];
      queue.push(entry);
      unclaimed.set(entry.kind, queue);
    }
    if (entry.kind === 'FAIL') {
      failure ??= entry;
      for (const other of [...waiters]) other.fail(failureFor(entry));
    }
  };

  const server = net.createServer((guest) => {
    socket?.destroy();
    socket = guest;
    guest.setEncoding('latin1');
    let partial = '';
    guest.on('data', (chunk) => {
      partial += chunk;
      let end;
      while ((end = partial.indexOf('\n')) >= 0) {
        onGuestLine(partial.slice(0, end).replace(/\r$/, ''));
        partial = partial.slice(end + 1);
      }
      if (partial.length > MAX_PARTIAL_LINE) partial = '';
    });
    guest.on('error', () => {});
    guest.on('close', () => {
      if (socket !== guest) return;
      socket = null;
      log('guest disconnected');
      rejectWaiters(new CliError('the guest closed the link'));
    });
    log('guest connected');
    announce();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(listenOn, () => {
      server.off('error', reject);
      resolve();
    });
  });

  return {
    address: server.address(),

    connected,

    waitFor(kind, { timeoutMs = DEFAULT_WAIT_MS } = {}) {
      if (closed) return Promise.reject(new CliError('the link is closed'));
      const queued = unclaimed.get(kind)?.shift();
      if (queued) return Promise.resolve(queued);
      if (failure && kind !== 'FAIL') return Promise.reject(failureFor(failure));
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => waiter.fail(new CliError(`timed out after ${timeoutMs} ms waiting for ${kind}`)), timeoutMs);
        const waiter = {
          kind,
          done: (entry) => {
            clearTimeout(timer);
            waiters.delete(waiter);
            resolve(entry);
          },
          fail: (error) => {
            clearTimeout(timer);
            waiters.delete(waiter);
            reject(error);
          },
        };
        waiters.add(waiter);
      });
    },

    onLine(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    stop() {
      if (!socket) return Promise.reject(new CliError('the guest is not connected'));
      log(`host: ${STOP_BYTE}`);
      return new Promise((resolve, reject) => socket.write(STOP_BYTE, (err) => (err ? reject(err) : resolve())));
    },

    transcript: () => [...transcript],

    close() {
      if (closed) return Promise.resolve();
      closed = true;
      rejectWaiters(new CliError('the link is closed'));
      socket?.destroy();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
