import { CUT_CAUSE, FOUR_OP_PARTS, KIND, ModelError, OFF_CAUSE, REASON, VOICES, createModel } from './enginemodel.mjs';
import { parseMidi } from './midiparse.mjs';

/** Bytes in one event record. */
const RECORD_BYTES = 4;

const names = (table) => Object.fromEntries(Object.entries(table).map(([k, v]) => [v, k.toLowerCase().replaceAll('_', '-')]));
const KIND_NAME = { [KIND.ON]: 'ON', [KIND.OFF]: 'OFF', [KIND.FREE]: 'FREE', [KIND.CUT]: 'CUT' };
const CAUSE_NAME = {
  [KIND.ON]: names(REASON),
  [KIND.OFF]: names(OFF_CAUSE),
  [KIND.CUT]: names(CUT_CAUSE),
};

/**
 * Encodes events as the engine's log records, 4 bytes each: `kind << 4 | cause`, the part (with
 * 0x80 for a four-operator note), the note, the voice.
 *
 * @param {import('./enginemodel.mjs').EngineEvent[]} events
 * @returns {Buffer}
 */
export function encodeEvents(events) {
  const buf = Buffer.alloc(events.length * RECORD_BYTES);
  events.forEach((e, i) => {
    if (!(e.kind >= 1 && e.kind <= 4 && e.cause >= 0 && e.cause < 16 && e.part >= 0 && e.part < 16
      && e.note >= 0 && e.note < 128 && e.voice >= 0 && e.voice < VOICES)) {
      throw new RangeError(`event ${i} is out of range: ${JSON.stringify(e)}`);
    }
    buf.writeUInt8((e.kind << 4) | e.cause, i * RECORD_BYTES);
    buf.writeUInt8(e.part | (e.four ? 0x80 : 0), i * RECORD_BYTES + 1);
    buf.writeUInt8(e.note, i * RECORD_BYTES + 2);
    buf.writeUInt8(e.voice, i * RECORD_BYTES + 3);
  });
  return buf;
}

/**
 * Decodes the engine's log records back into events.
 *
 * @param {Uint8Array} buf Whole 4-byte records.
 * @returns {import('./enginemodel.mjs').EngineEvent[]}
 */
export function decodeEvents(buf) {
  if (buf.length % RECORD_BYTES) throw new RangeError(`event log of ${buf.length} bytes is not whole 4-byte records`);
  const events = [];
  for (let i = 0; i < buf.length; i += RECORD_BYTES) {
    events.push({
      kind: buf[i] >> 4,
      cause: buf[i] & 0x0f,
      part: buf[i + 1] & 0x0f,
      note: buf[i + 2],
      voice: buf[i + 3],
      four: (buf[i + 1] & 0x80) !== 0,
    });
  }
  return events;
}

/**
 * An event as text, such as `ON released p6 n40 v3` (part, note, voice; `4op` for a four-operator note).
 *
 * @param {import('./enginemodel.mjs').EngineEvent} e
 */
export function describeEvent(e) {
  const kind = KIND_NAME[e.kind] ?? `kind${e.kind}`;
  const cause = CAUSE_NAME[e.kind]?.[e.cause];
  const name = e.kind === KIND.FREE || cause === undefined ? kind : `${kind} ${cause}`;
  return `${name} p${e.part} n${e.note} v${e.voice}${e.four ? ' 4op' : ''}`;
}

const hex = (...bytes) => bytes.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');

function describeMessage(m) {
  switch (m.kind) {
    case 'channel':
      return (m.status & 0xe0) === 0xc0 ? hex(m.status, m.d0) : hex(m.status, m.d0, m.d1);
    case 'common':
      if (m.status === 0xf2) return hex(m.status, m.d0, m.d1);
      return m.status === 0xf1 || m.status === 0xf3 ? hex(m.status, m.d0) : hex(m.status);
    case 'sysex':
      return 'SysEx';
    default:
      return hex(m.status);
  }
}

const eventKey = (e) => `${e.kind}/${e.cause}/${e.part}/${e.note}/${e.voice}/${e.four ? 1 : 0}`;

function sameSet(a, b) {
  if (a.length !== b.length) return false;
  const keys = a.map(eventKey).sort();
  const other = b.map(eventKey).sort();
  return keys.every((k, i) => k === other[i]);
}

const list = (events) => `[${events.map(describeEvent).join(', ')}]`;

function newStats() {
  return {
    events: 0,
    on: { reuse: 0, free: 0, released: 0, held: 0 },
    pairCuts: 0,
    offs: { key: 0, pedal: 0, allNotesOff: 0, sensing: 0 },
    cutsAllSoundOff: 0,
  };
}

const ON_STAT = { [REASON.REUSE]: 'reuse', [REASON.FREE]: 'free', [REASON.RELEASED]: 'released', [REASON.HELD]: 'held' };
const OFF_STAT = { [OFF_CAUSE.KEY]: 'key', [OFF_CAUSE.PEDAL]: 'pedal', [OFF_CAUSE.ALL_NOTES_OFF]: 'allNotesOff', [OFF_CAUSE.SENSING]: 'sensing' };

function tally(stats, batch) {
  const stolen = batch.filter((e) => e.kind === KIND.CUT && e.cause === CUT_CAUSE.STOLEN).length;
  for (const e of batch) {
    if (e.kind === KIND.ON) {
      stats.on[ON_STAT[e.cause]]++;
      if (e.four && stolen === 2) stats.pairCuts++;
    } else if (e.kind === KIND.OFF) {
      stats.offs[OFF_STAT[e.cause]]++;
    } else if (e.kind === KIND.CUT && e.cause === CUT_CAUSE.ALL_SOUND_OFF) {
      stats.cutsAllSoundOff++;
    }
  }
}

/** Replays the expected messages against the model, in lockstep with the log. Returns the model, or null at the first mismatch. */
function replay({ log, set, stats, fail }) {
  const model = createModel();
  const { messages } = parseMidi(Buffer.concat([set.feed, set.bytes]));
  let cursor = 0;

  const applyFrees = () => {
    while (cursor < log.length && log[cursor].kind === KIND.FREE) {
      const why = model.free(log[cursor].voice);
      if (why) return fail(`event ${cursor}: ${describeEvent(log[cursor])} cannot be applied: ${why}`);
      cursor++;
    }
    return true;
  };

  const match = (expected, label) => {
    const got = log.slice(cursor, cursor + expected.length);
    if (!sameSet(got, expected)) {
      return fail(`event ${cursor}: ${label}: expected ${list(expected)}, got ${list(got)}`);
    }
    tally(stats, expected);
    cursor += expected.length;
    return true;
  };

  const pick = () => {
    for (let k = cursor; k < log.length; k++) if (log[k].kind === KIND.ON) return log[k].voice;
    return -1;
  };

  for (let i = 0; i < messages.length; i++) {
    if (!applyFrees()) return null;
    const label = `message ${i} (${describeMessage(messages[i])})`;

    if (i === set.allChannelsAt) {
      const byPart = new Map();
      model.voices().forEach((v) => {
        if (v.state === 'held') byPart.set(v.part, new Set([...(byPart.get(v.part) ?? []), v.note]));
      });
      const ok = byPart.size === 16 && [...byPart.values()].every((notes) => notes.size === 1);
      if (!ok) {
        return fail(`event ${cursor}: before ${label}: expected one held note on each of 16 parts, the model has ${model.heldNotes()} held on ${byPart.size} parts`);
      }
    }

    let expected;
    try {
      expected = model.message(messages[i], pick);
    } catch (err) {
      if (!(err instanceof ModelError)) throw err;
      fail(`event ${cursor}: ${label}: ${err.message}`);
      return null;
    }
    if (!match(expected, label)) return null;

    if (i === set.sensingAt) {
      if (!applyFrees()) return null;
      if (!match(model.sensingTimeout(), `sensing timeout after ${label}`)) return null;
    }
  }

  if (!applyFrees()) return null;
  if (cursor < log.length) {
    fail(`event ${cursor}: ${describeEvent(log[cursor])} after the last message; only FREE may follow`);
    return null;
  }
  return model;
}

const FIELDS = ['vol', 'expr', 'pan', 'bend', 'sus'];

function checkChannels(channels, model, fail) {
  if (!Array.isArray(channels) || channels.length !== 16) {
    fail(`channels: expected 16 entries, got ${Array.isArray(channels) ? channels.length : channels}`);
    return;
  }
  const parts = model.parts();
  channels.forEach((entry, i) => {
    if (entry.ch !== i + 1) fail(`channels: entry ${i} has ch ${entry.ch}, expected ${i + 1}`);
    for (const field of FIELDS) {
      if (entry[field] !== parts[i][field]) fail(`CHAN ${i + 1}: ${field} is ${entry[field]}, expected ${parts[i][field]}`);
    }
  });
}

function checkScreen(screen, version, port, fail) {
  const rows = Array.isArray(screen) ? screen : String(screen ?? '').split(/\r?\n/);
  const row0 = rows[0] ?? '';
  for (const text of [`SYNTH-BLASTER ${version}`, 'OPL3', `MPU-401 at ${port}h`]) {
    if (!row0.includes(text)) fail(`screen: row 0 lacks '${text}': '${row0}'`);
  }
  for (let c = 1; c <= 16; c++) {
    const prefix = `${String(c).padStart(2)}  `;
    if (!rows.some((row) => row.startsWith(prefix))) fail(`screen: no row for channel ${c}`);
  }
  if (!rows.some((row) => row.includes('Voices'))) fail("screen: no row with 'Voices'");
  if (!rows.some((row) => row.includes('/CHECK'))) fail("screen: no row with '/CHECK'");
}

function checkCoverage(stats, fail) {
  const missing = [
    ...Object.entries(stats.on).filter(([, n]) => !n).map(([reason]) => `ON ${reason}`),
    ...(stats.pairCuts ? [] : ['a four-op ON with two CUTs']),
    ...(stats.cutsAllSoundOff ? [] : ['CUT all-sound-off']),
    ...(stats.offs.pedal ? [] : ['OFF pedal']),
    ...(stats.offs.allNotesOff ? [] : ['OFF all-notes-off']),
    ...(stats.offs.sensing ? [] : ['OFF sensing']),
  ];
  for (const what of missing) fail(`coverage: the log has no ${what}`);
}

/**
 * Checks a SYNBLAST run of the engine test set. Replays `set`'s expected messages through the
 * reference model in lockstep with the guest's event log and compares the report's counters, CHAN
 * lines and screen. The replay stops at the first mismatch, naming its event index.
 *
 * `report` is the decoded half of the transcript (`{ result, engine, channels, screen, bytes,
 * crcOk, complete }`, `bytes` being the event log); `version` and `port` are what the screen shows.
 *
 * @param {{ report: object, set: ReturnType<typeof import('./engineset.mjs').engineSet>, version: string, port: string | number }} args
 * @returns {{ ok: boolean, problems: string[], stats: ReturnType<typeof newStats> }}
 */
export function verifyEngine({ report, set, version, port }) {
  const problems = [];
  const fail = (text) => {
    problems.push(text);
    return false;
  };
  const stats = newStats();
  const expect = (label, got, want) => {
    if (got !== want) fail(`${label}: expected ${want}, got ${got}`);
  };

  if (!report.complete) fail('the transcript is not complete');
  if (!report.crcOk) fail('the transcript CRC does not match');

  const input = parseMidi(Buffer.concat([set.feed, set.bytes]));
  const result = report.result ?? {};
  expect('result.bytes', result.bytes, set.bytes.length);
  expect('result.overrun', result.overrun, 0);
  expect('result.lost', result.lost, 0);
  expect('result.polled', result.polled, 0);
  expect('result.errors', result.errors, input.errors);

  const engine = report.engine ?? {};
  const notes = input.messages.filter((m) => m.kind === 'channel' && (m.status & 0xf0) === 0x90 && m.d1 > 0).length;
  expect('engine.four', engine.four, FOUR_OP_PARTS.reduce((mask, p) => mask | (1 << p), 0));
  expect('engine.notes', engine.notes, notes);
  expect('engine.feed', engine.feed, set.feed.length);
  expect('engine.keyon', engine.keyon, 0);
  expect('engine.held', engine.held, 0);
  expect('engine.voices', engine.voices, 0);
  expect('engine.sensing', engine.sensing, 1);

  const logBytes = report.bytes ?? Buffer.alloc(0);
  if (logBytes.length % RECORD_BYTES) {
    fail(`the event log of ${logBytes.length} bytes is not whole 4-byte records`);
  } else {
    const log = decodeEvents(logBytes);
    stats.events = log.length;
    const model = replay({ log, set, stats, fail });
    if (model) {
      checkCoverage(stats, fail);
      const stuck = model.voices().flatMap((v, i) => (v.state === 'free' ? [] : [`${i} (${v.state})`]));
      if (stuck.length) fail(`the model's voices are not all free at the end: ${stuck.join(', ')}`);
      if (model.heldNotes()) fail(`the model still holds ${model.heldNotes()} notes at the end`);
      checkChannels(report.channels, model, fail);
    }
  }

  checkScreen(report.screen, version, port, fail);
  return { ok: problems.length === 0, problems, stats };
}
