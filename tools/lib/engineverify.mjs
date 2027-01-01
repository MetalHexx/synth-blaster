import { isDeepStrictEqual } from 'node:util';
import { BANKS, DEFAULTS, KITS } from './banks.mjs';
import { CUT_CAUSE, KIND, MARK_CAUSE, ModelError, OFF_CAUSE, REASON, VOICES, createModel, layerVoices } from './enginemodel.mjs';
import { DRUM_KEY, DRUM_KEY_CC, EDIT_CC, FIRST_VOICES, HEARD_MULTS, KEY_ON, OP_BASES, QUIT_TAG, SNAP_CC, chReg, createRegisterModel, describeRegister, heardOperators, opReg } from './engineregs.mjs';
import { pollAllowance } from './midicheck.mjs';
import { parseMidi } from './midiparse.mjs';
import { DISPLAYS, monoCardCells } from './screens.mjs';
import { SHAPE_FOUR, SHAPE_LAYERED, applyEdit, cloneProgram, programShape } from './sounds.mjs';

/** What the overview's header calls each input, by route. */
export const INPUT_NAMES = { mpu: 'MPU-401', sb: 'Sound Blaster MIDI' };

/** Bytes in one event record. */
export const RECORD_BYTES = 5;
/** The `voice2` byte of a record whose note has one layer. */
const NO_VOICE = 0xff;

/** The longest wait of MIDI for service a report may show, in microseconds: drawing must never disturb the sound. */
export const WAIT_LIMIT_US = 10000;

/**
 * Machines whose wait the operator accepted over `WAIT_LIMIT_US`: `why`, and `maxUs`, the most the accepted wait may
 * reach. `slow-386sx` is under the limit in report A and over it in report B (the meter counts only the time the
 * program is away from MIDI, not the service's own run time), so one drawing piece of the interface walk is slower than
 * the limit on a 16 MHz 386SX; `docs/lab/86box-lab.md` has the measured figures. The ceiling holds the exception close
 * to them: a wait over it fails. The engine check still measures and prints its wait.
 */
export const WAIT_EXCEPTIONS = { 'slow-386sx': { why: 'a drawing piece takes over 10 ms on the 386SX', maxUs: 20_000 } };

/** `vm`'s accepted exception to the wait limit (an own entry of `WAIT_EXCEPTIONS`), or null. */
export function waitExceptionFor(vm) {
  return Object.hasOwn(WAIT_EXCEPTIONS, vm) ? WAIT_EXCEPTIONS[vm] : null;
}

/**
 * What is wrong with a report's `engine.wait` (microseconds), or null: it must be a count and under `WAIT_LIMIT_US`, or,
 * for a machine with an agreed `exception` (see `waitExceptionFor`), under the exception's `maxUs`. `label` starts the
 * problem text.
 */
export function waitProblem(wait, label, { exception = null } = {}) {
  if (!Number.isInteger(wait) || wait < 0) return `${label}: expected a count of microseconds, got ${wait}`;
  if (!exception) {
    return wait < WAIT_LIMIT_US ? null : `${label}: the longest wait of MIDI for service was ${wait} us, not under the ${WAIT_LIMIT_US} us limit`;
  }
  if (wait < exception.maxUs) return null;
  return `${label}: the longest wait of MIDI for service was ${wait} us, over the ${exception.maxUs} us ceiling of this machine's accepted exception to the ${WAIT_LIMIT_US} us limit`;
}

const names = (table) => Object.fromEntries(Object.entries(table).map(([k, v]) => [v, k.toLowerCase().replaceAll('_', '-')]));
/** Bytes in a register image: 000h-1FFh. */
const IMAGE_BYTES = 0x200;
/** The most differing registers one problem names. */
const MAX_REGISTERS = 3;
/** The registers that belong to no voice and must always agree. */
const CHIP_WIDE = [0x104, 0x105, 0x001, 0x008, 0x0bd];
const KIND_NAME = { [KIND.ON]: 'ON', [KIND.OFF]: 'OFF', [KIND.FREE]: 'FREE', [KIND.CUT]: 'CUT', [KIND.MARK]: 'MARK' };
const CAUSE_NAME = {
  [KIND.ON]: names(REASON),
  [KIND.OFF]: names(OFF_CAUSE),
  [KIND.CUT]: names(CUT_CAUSE),
  [KIND.MARK]: names(MARK_CAUSE),
};

/**
 * Encodes events as the engine's log records, 5 bytes each: `kind << 4 | cause`, `part | shape << 4`, the note, the
 * voice, the second layer's voice (FFh for none). A MARK carries its channel as the part and its tag or edit number as the
 * note, with shape 0, voice 0 and no second voice.
 *
 * @param {import('./enginemodel.mjs').EngineEvent[]} events
 * @returns {Buffer}
 */
export function encodeEvents(events) {
  const buf = Buffer.alloc(events.length * RECORD_BYTES);
  events.forEach((e, i) => {
    const inPool = (v) => v >= 0 && v < VOICES;
    if (!(e.kind >= 1 && e.kind <= 5 && e.cause >= 0 && e.cause < 16 && e.part >= 0 && e.part < 16
      && e.note >= 0 && e.note < 128 && inPool(e.voice) && e.shape >= 0 && e.shape < 8 && (e.voice2 === -1 || inPool(e.voice2)))) {
      throw new RangeError(`event ${i} is out of range: ${JSON.stringify(e)}`);
    }
    buf.writeUInt8((e.kind << 4) | e.cause, i * RECORD_BYTES);
    buf.writeUInt8(e.part | (e.shape << 4), i * RECORD_BYTES + 1);
    buf.writeUInt8(e.note, i * RECORD_BYTES + 2);
    buf.writeUInt8(e.voice, i * RECORD_BYTES + 3);
    buf.writeUInt8(e.voice2 < 0 ? NO_VOICE : e.voice2, i * RECORD_BYTES + 4);
  });
  return buf;
}

/**
 * Decodes the engine's log records back into events.
 *
 * @param {Uint8Array} buf Whole records of `RECORD_BYTES` bytes.
 * @returns {import('./enginemodel.mjs').EngineEvent[]}
 */
export function decodeEvents(buf) {
  if (buf.length % RECORD_BYTES) throw new RangeError(`event log of ${buf.length} bytes is not whole ${RECORD_BYTES}-byte records`);
  const events = [];
  for (let i = 0; i < buf.length; i += RECORD_BYTES) {
    events.push({
      kind: buf[i] >> 4,
      cause: buf[i] & 0x0f,
      part: buf[i + 1] & 0x0f,
      note: buf[i + 2],
      voice: buf[i + 3],
      shape: buf[i + 1] >> 4,
      voice2: buf[i + 4] === NO_VOICE ? -1 : buf[i + 4],
    });
  }
  return events;
}

/**
 * An event as text, such as `ON released p6 n40 v3` (part, note, voice; `4op` for a four-operator note; a layered note
 * shows both voices and both layers, `v6+9 2op+4op`), or `MARK snapshot p0 n3` (channel, tag).
 *
 * @param {import('./enginemodel.mjs').EngineEvent} e
 */
export function describeEvent(e) {
  const kind = KIND_NAME[e.kind] ?? `kind${e.kind}`;
  const cause = CAUSE_NAME[e.kind]?.[e.cause];
  const name = e.kind === KIND.FREE || cause === undefined ? kind : `${kind} ${cause}`;
  if (e.kind === KIND.MARK) return `${name} p${e.part} n${e.note}`;
  const voices = layerVoices(e);
  const ops = e.shape ? ` ${voices.map((_, layer) => (e.shape & (SHAPE_FOUR << layer) ? '4op' : '2op')).join('+')}` : '';
  return `${name} p${e.part} n${e.note} v${voices.join('+')}${ops}`;
}

const hex = (...bytes) => bytes.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
const hexH = (byte) => hex(byte) + 'h';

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

const eventKey = (e) => `${e.kind}/${e.cause}/${e.part}/${e.note}/${e.voice}/${e.shape}/${e.voice2}`;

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
    layeredOn: { reuse: 0, free: 0, released: 0, held: 0 },
    pairCuts: 0,
    layeredCuts: 0,
    layeredTwoCuts: 0,
    offs: { key: 0, pedal: 0, allNotesOff: 0, sensing: 0, edit: 0, pick: 0 },
    cutsAllSoundOff: 0,
    cutsChoke: 0,
    snapshots: 0,
  };
}

const ON_STAT = { [REASON.REUSE]: 'reuse', [REASON.FREE]: 'free', [REASON.RELEASED]: 'released', [REASON.HELD]: 'held' };
const OFF_STAT = { [OFF_CAUSE.KEY]: 'key', [OFF_CAUSE.PEDAL]: 'pedal', [OFF_CAUSE.ALL_NOTES_OFF]: 'allNotesOff', [OFF_CAUSE.SENSING]: 'sensing', [OFF_CAUSE.EDIT]: 'edit', [OFF_CAUSE.PICK]: 'pick' };

function tally(stats, batch) {
  const stolen = batch.filter((e) => e.kind === KIND.CUT && e.cause === CUT_CAUSE.STOLEN).length;
  for (const e of batch) {
    const layered = Boolean(e.shape & SHAPE_LAYERED);
    if (e.kind === KIND.ON) {
      stats.on[ON_STAT[e.cause]]++;
      if (layered) stats.layeredOn[ON_STAT[e.cause]]++;
      if (layered && stolen >= 2) stats.layeredTwoCuts++;
      if (e.shape === SHAPE_FOUR && stolen === 2) stats.pairCuts++;
    } else if (e.kind === KIND.OFF) {
      stats.offs[OFF_STAT[e.cause]]++;
    } else if (e.kind === KIND.CUT) {
      if (layered) stats.layeredCuts++;
      if (e.cause === CUT_CAUSE.ALL_SOUND_OFF) stats.cutsAllSoundOff++;
      if (e.cause === CUT_CAUSE.CHOKE) stats.cutsChoke++;
    }
  }
}

const isControl = (m, number) => m.kind === 'channel' && (m.status & 0xf0) === 0xb0 && m.d0 === number;

/** The MARK record a message leaves: its channel, and its value as the tag or edit number. */
const markFor = (cause, m) => ({ kind: KIND.MARK, cause, part: m.status & 0x0f, note: m.d1, voice: 0, shape: 0, voice2: -1 });

/**
 * What SYNBLAST under `/CHECK` does beside its engine with a control change, as `check.c` does: 104 names the drum of its
 * channel a scripted edit works on, and 103 edits the channel's normal program or, on drums, that drum. Returns a function
 * of a message that gives null for one that edits nothing, else `{ events, follow(regs) }`: the MARK and the OFF edit
 * events in log order, and what the register model then writes, once it has stepped over them.
 *
 * @param {ReturnType<typeof createModel>} model
 * @param {import('./sounds.mjs').Program[]} working The 16 normal programs, updated in place.
 */
export function labEditor(model, working) {
  const keys = new Array(16).fill(DRUM_KEY);
  return (m) => {
    if (isControl(m, DRUM_KEY_CC)) keys[m.status & 0x0f] = m.d1;
    if (!isControl(m, EDIT_CC)) return null;
    const part = m.status & 0x0f;
    const events = [markFor(MARK_CAUSE.EDIT, m)];
    const nothing = { events, follow: () => {} };
    if (model.parts()[part].drums) {
      const key = keys[part];
      const was = model.drum(part, key);
      const edited = was && applyEdit(was, m.d1, model.kitDrum(part, key));
      if (!edited) return nothing;
      events.push(...model.editDrum(part, key, edited));
      return { events, follow: (regs) => regs.editDrum(part, key, was, model) };
    }
    const { bank, pgm } = model.slot(part);
    const picked = BANKS[bank].programs[pgm];
    const edited = applyEdit(working[part], m.d1, picked);
    if (!edited) return nothing;
    working[part] = edited;
    events.push(...model.edit(part, programShape(edited), !isDeepStrictEqual(edited, picked)));
    return { events, follow: (regs) => regs.edit(part, edited, model) };
  };
}

const OP_FIELDS = ['AR', 'DR', 'SL', 'RR', 'OL', 'KSL', 'MULT', 'WAVE', 'TREM', 'VIB', 'SUS', 'KSR'];
const MULT_FIELD = OP_FIELDS.indexOf('MULT');

/**
 * Where a program as a report gives it (`lines`, its PROGRAM or DRUM lines' fields) differs from `program`, as short
 * phrases: the octave, the fixed note, the number of layers, the curve, the trim, and each layer's operators, detune,
 * interval, connection, feedback and operator values, named by its layer unless `program` has only layer 1. `wanted` names
 * `program`'s values in the phrases. A layer in `revoiced` (1-based) must instead have another connection, feedback or
 * operator value than `program`'s, and a Frequency Multiplier of `HEARD_MULTS` on every operator its connection makes heard.
 * `kind` is the lines' own name.
 */
export function programDifferences(lines, program, wanted, revoiced = [], kind = 'PROGRAM') {
  const found = [];
  const [first] = lines;
  const check = (label, got, want, into = found) => {
    if (got !== want) into.push(`${label} is ${got}, ${wanted} ${want}`);
  };
  check('octave', first.octave, program.octave);
  check('fixed', first.fixed, program.fixed);
  check('layers', first.layers, program.layers.length);
  check('curve', first.curve, program.curve);
  check('trim', first.trim, program.trim);
  if (lines.length !== first.layers) found.push(`${lines.length} ${kind} lines came for ${first.layers} layers`);
  program.layers.forEach((layer, j) => {
    const sent = lines.find((line) => line.layer === j + 1);
    if (!sent) {
      found.push(`layer ${j + 1} has no ${kind} line`);
      return;
    }
    const prefix = program.layers.length > 1 ? `layer ${j + 1} ` : '';
    for (const field of ['ops', 'detune', 'interval']) check(`${prefix}${field}`, sent[field], layer[field]);
    const voice = [];
    for (const field of ['conn', 'fb']) check(`${prefix}${field}`, sent[field], layer[field], voice);
    for (let k = 0; k < layer.ops; k++) {
      OP_FIELDS.forEach((field, i) => check(`${prefix}operator ${k + 1} ${field}`, sent.op?.[k]?.[i], layer.op[k][field], voice));
    }
    if (!revoiced.includes(j + 1)) {
      found.push(...voice);
      return;
    }
    if (!voice.length) found.push(`layer ${j + 1} has no new voice`);
    for (const k of heardOperators({ ops: sent.ops, conn: sent.conn })) {
      const mult = sent.op?.[k]?.[MULT_FIELD];
      if (!HEARD_MULTS.includes(mult)) found.push(`layer ${j + 1} operator ${k + 1} is heard with MULT ${mult}, which is out of tune`);
    }
  });
  return found;
}

/** For a note-on a drum channel takes, which drum the model plays for it, or ''. */
function aboutDrum(m, model) {
  if (m.kind !== 'channel' || (m.status & 0xf0) !== 0x90 || m.d1 === 0) return '';
  const { drums, bank } = model.parts()[m.status & 0x0f];
  return drums ? `, the drum on key ${m.d0} of F${bank + 1}'s kit` : '';
}

/** Up to `MAX_REGISTERS` of the differences, as one sentence. */
function someOf(diffs) {
  const shown = diffs.slice(0, MAX_REGISTERS).join('; ');
  return diffs.length > MAX_REGISTERS ? `${shown}; and ${diffs.length - MAX_REGISTERS} more` : shown;
}

/** What a difference on a sounding voice says about its note, in brackets, or ''. */
function aboutVoice(voice, model) {
  const about = [];
  if (voice.leftBehind) about.push('a note left behind by a pick');
  else if (voice.drum) about.push(`the drum on key ${voice.note} of F${model.parts()[voice.part].bank + 1}'s kit`);
  if (voice.rings) about.push('a ringing drum, whose key stays on until it has died away');
  return about.length ? ` (${about.join('; ')})` : '';
}

/**
 * The registers of `got` that differ from `want` where the model has a say: for a voice a note owns, its
 * operator registers, C0h, A0h and B0h (not A0h and B0h of a four-op note's second voice: the engine writes the pitch
 * of the first voice only, so the second keeps what an earlier note on it left, which the replay cannot always place);
 * for a voice the model holds free, only B0h's key bit, which must be clear; and the chip-wide registers.
 * A free voice may still hold what the engine refreshed while it faded, which the log cannot place.
 * A difference on a note a pick left behind, on a drum or on a ringing one says so.
 */
function imageDifferences(got, want, model) {
  const diffs = [];
  const compare = (reg, note = '') => {
    if (got[reg] !== want[reg]) diffs.push(`${describeRegister(reg)} is ${hexH(got[reg])}, expected ${hexH(want[reg])}${note}`);
  };
  model.voices().forEach((voice, v) => {
    if (voice.state === 'free') {
      const reg = chReg(0xb0, v);
      if (got[reg] & KEY_ON) diffs.push(`${describeRegister(reg)} has the key on, but the model's voice ${v} is free`);
      return;
    }
    const note = aboutVoice(voice, model);
    for (const base of OP_BASES) for (const op of [0, 1]) compare(opReg(base, v, op), note);
    compare(chReg(0xc0, v), note);
    if (!voice.four || FIRST_VOICES.has(v)) {
      compare(chReg(0xa0, v), note);
      compare(chReg(0xb0, v), note);
    }
  });
  CHIP_WIDE.forEach((reg) => compare(reg));
  return diffs;
}

/**
 * What the quit snapshot must show once the chip is handed back: no key on, every TL at 3Fh, tremolo and vibrato depth
 * Shallow (BDh 00h), no four-op pairs, OPL3 mode off.
 */
function quitDifferences(image) {
  const diffs = [];
  for (let v = 0; v < VOICES; v++) {
    if (image[chReg(0xb0, v)] & KEY_ON) diffs.push(`${describeRegister(chReg(0xb0, v))} has the key on`);
    for (const op of [0, 1]) {
      const reg = opReg(0x40, v, op);
      if (image[reg] !== 0x3f) diffs.push(`${describeRegister(reg)} is ${hexH(image[reg])}, expected 3Fh`);
    }
  }
  for (const reg of [0x0bd, 0x104, 0x105]) if (image[reg] !== 0) diffs.push(`${describeRegister(reg)} is ${hexH(image[reg])}, expected 00h`);
  return diffs;
}

/**
 * What is wrong with the quit snapshot (the last of `snapshots`, tag 255): missing, of the wrong size, or not a silent chip.
 *
 * @param {{ tag: number, regs: Uint8Array }[]} snapshots A report's, in arrival order.
 * @returns {string[]}
 */
export function quitProblems(snapshots) {
  const last = snapshots.at(-1);
  if (last?.tag !== QUIT_TAG) return [`the report has no quit snapshot (tag ${QUIT_TAG})`];
  if (last.regs.length !== IMAGE_BYTES) return [`the quit snapshot has ${last.regs.length} bytes, expected ${IMAGE_BYTES}`];
  const diffs = quitDifferences(last.regs);
  return diffs.length ? [`the quit snapshot is not a silent chip: ${someOf(diffs)}`] : [];
}

/**
 * Replays the expected messages against the model, in lockstep with the log and the register model.
 * `snapshots` are the report's, in order, for the markers. Returns the model, or null at the first mismatch.
 */
function replay({ log, set, stats, fail, snapshots }) {
  const model = createModel();
  const regs = createRegisterModel();
  const working = DEFAULTS.map((n) => cloneProgram(BANKS[0].programs[n]));
  const labEdit = labEditor(model, working);
  let markers = 0;
  const { messages } = parseMidi(Buffer.concat([set.feed, set.bytes]));
  let cursor = 0;

  const applyFrees = () => {
    while (cursor < log.length && log[cursor].kind === KIND.FREE) {
      regs.free(log[cursor], model);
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

  /** The voice the log's next ON gives `layer`. */
  const pick = (classes, layer) => {
    for (let k = cursor; k < log.length; k++) if (log[k].kind === KIND.ON) return layer ? log[k].voice2 : log[k].voice;
    return -1;
  };

  const checkSnapshot = (label, tag) => {
    const snap = snapshots[markers++];
    if (!snap) return fail(`${label}: the report has no snapshot for this marker`);
    if (snap.tag !== tag) return fail(`${label}: expected snapshot tag ${tag}, the next one has tag ${snap.tag}`);
    if (snap.regs.length !== IMAGE_BYTES) return fail(`${label}: snapshot ${tag} has ${snap.regs.length} bytes, expected ${IMAGE_BYTES}`);
    stats.snapshots++;
    const diffs = imageDifferences(snap.regs, regs.image(), model);
    return diffs.length ? fail(`${label}: snapshot ${tag} differs from the register model: ${someOf(diffs)}`) : true;
  };

  for (let i = 0; i < messages.length; i++) {
    if (!applyFrees()) return null;
    const label = `message ${i} (${describeMessage(messages[i])}${aboutDrum(messages[i], model)})`;

    const mark = set.heldAt.find((h) => h.at === i);
    if (mark) {
      const byPart = new Map();
      model.voices().forEach((v) => {
        if (v.state === 'held') byPart.set(v.part, new Set([...(byPart.get(v.part) ?? []), v.note]));
      });
      const ok = byPart.size === mark.parts.length && mark.parts.every((part) => byPart.get(part)?.size === 1);
      if (!ok) {
        return fail(`event ${cursor}: before ${label}: expected one held note on each of parts ${mark.parts.join(',')}, the model has ${model.heldNotes()} held on parts ${[...byPart.keys()].sort((a, b) => a - b).join(',') || 'none'}`);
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
    const marker = isControl(messages[i], SNAP_CC);
    if (marker) expected.push(markFor(MARK_CAUSE.SNAPSHOT, messages[i]));
    const edit = labEdit(messages[i]);
    if (edit) expected.push(...edit.events);
    if (messages[i].kind === 'channel' && (messages[i].status & 0xf0) === 0xc0) {
      const part = messages[i].status & 0x0f;
      const { bank, pgm } = model.slot(part);
      if (!model.parts()[part].drums) working[part] = cloneProgram(BANKS[bank].programs[pgm]);
    }
    if (!match(expected, label)) return null;
    regs.step(messages[i], expected, model);
    edit?.follow(regs);
    if (marker) checkSnapshot(label, messages[i].d1);

    if (i === set.sensingAt) {
      if (!applyFrees()) return null;
      const timeout = model.sensingTimeout();
      if (!match(timeout, `sensing timeout after ${label}`)) return null;
      regs.step(null, timeout, model);
    }
  }

  if (!applyFrees()) return null;
  if (cursor < log.length) {
    fail(`event ${cursor}: ${describeEvent(log[cursor])} after the last message; only FREE may follow`);
    return null;
  }
  if (snapshots.length > markers) fail(`the report has ${snapshots.length} snapshots for ${markers} markers`);
  return model;
}

const FIELDS = ['vol', 'expr', 'pan', 'bend', 'range', 'sus', 'xfade', 'mute', 'bank', 'pgm', 'edited', 'drums', 'unsaved'];

/** A report's DRUM lines against the drums that are edited (`edits`, as the model's `drumEdits()` gives them). */
export function checkDrums(lines, edits, fail) {
  const sent = new Map();
  for (const line of lines) {
    const id = `${line.ch}.${line.key}`;
    sent.set(id, [...(sent.get(id) ?? []), line]);
  }
  for (const { part, key, program } of edits) {
    const id = `${part + 1}.${key}`;
    const got = sent.get(id);
    if (!got) {
      fail(`DRUM ${id}: the report has no line for this edited drum`);
      continue;
    }
    const found = programDifferences(got, program, 'expected', [], 'DRUM');
    if (found.length) fail(`DRUM ${id}: ${found.slice(0, MAX_REGISTERS).join('; ')}`);
    sent.delete(id);
  }
  for (const id of sent.keys()) fail(`DRUM ${id}: that drum is not edited`);
}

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

/**
 * Is `row` channel `channel`'s row of the overview? It starts with the marker cell (the selection mark, which the
 * report sends as '.', or a space), then the channel's number right-aligned in two cells and a space. The one place that
 * says where the number column is.
 */
export function isChannelRow(row, channel) {
  return row.length > 3 && (row[0] === ' ' || row[0] === '.') && row.slice(1, 4) === `${String(channel).padStart(2)} `;
}

/** The overview's columns from a channel's BNK to its `*`. */
const PROGRAM_CELLS = { from: 4, to: 29 };
/** The cells of `PROGRAM_CELLS`, counted from its first, that a focused BNK or PGM puts a pointer in. */
const FIELD_POINTERS = [3, 7];
/** The overview's columns of the four-operator mark, which a drum channel's `DRUM` takes. */
const DRUM_CELLS = { from: 31, to: 35 };

/**
 * A channel's overview row from column 4: the bank's label, the program's or kit slot's number (shown from 1) and the
 * program's or, with `drums`, the kit's name, with `*` once that side is edited, as `src/synblast/scr_ovw.c` lays them out.
 * `bank` and `pgm` count from 0.
 */
export function programCells({ bank, pgm, edited, drums }) {
  const { name } = drums ? KITS[BANKS[bank].kit] : BANKS[bank].programs[pgm];
  return `${`F${bank + 1}`.padEnd(3)} ${String(pgm + 1).padStart(3)} ${name.padEnd(16)}${edited ? '*' : ' '}`;
}

/** `row`'s program cells as `programCells` gives them, a focused field's pointers blank, without trailing spaces. */
const shownProgram = (row) =>
  [...row.slice(PROGRAM_CELLS.from, PROGRAM_CELLS.to)]
    .map((ch, i) => (ch === '.' && FIELD_POINTERS.includes(i) ? ' ' : ch))
    .join('')
    .trimEnd();

/**
 * The overview at the end of a report. `parts` is the model's, for each row's program, its `DRUM` mark and the selected
 * channel's drums hint; without them those are not judged.
 */
function checkScreen(screen, version, route, port, parts, fail) {
  const rows = Array.isArray(screen) ? screen : String(screen ?? '').split(/\r?\n/);
  const row0 = rows[0] ?? '';
  for (const text of [`SYNTH-BLASTER ${version}`, 'OPL3', `${INPUT_NAMES[route]} at ${port}h`]) {
    if (!row0.includes(text)) fail(`screen: row 0 lacks '${text}': '${row0}'`);
  }
  for (let c = 1; c <= 16; c++) {
    const row = rows.find((r) => isChannelRow(r, c));
    if (row === undefined) {
      fail(`screen: no row for channel ${c}`);
    } else if (parts) {
      const want = programCells(parts[c - 1]).trimEnd();
      if (shownProgram(row) !== want) fail(`screen: channel ${c}'s row shows '${shownProgram(row)}', expected '${want}'`);
      const marked = row.slice(DRUM_CELLS.from, DRUM_CELLS.to) === 'DRUM';
      if (marked !== Boolean(parts[c - 1].drums)) fail(`screen: channel ${c}'s row ${marked ? 'is' : 'is not'} marked DRUM, and the channel is ${marked ? 'not ' : ''}on drums`);
      // The selected channel's row starts with the selection mark, which the report sends as '.'.
      const hint = `F5 Drums: ${parts[c - 1].drums ? 'On' : 'Off'}`;
      if (row[0] === '.' && !rows.some((r) => r.includes(hint))) fail(`screen: the hints row lacks '${hint}', the selected channel's setting`);
    }
  }
  if (!rows.some((row) => row.includes('Voices'))) fail("screen: no row with 'Voices'");
  if (!rows.some((row) => row.includes('/CHECK'))) fail("screen: no row with '/CHECK'");
}

/** Where two cell buffers first differ, as text, or null when they are the same. */
function firstCellDifference(got, want) {
  if (got.length !== want.length) return `${got.length} bytes, expected ${want.length}`;
  for (let at = 0; at < got.length; at += 2) {
    if (got[at] !== want[at] || got[at + 1] !== want[at + 1]) {
      const cell = (buf) => `${hexH(buf[at])} attr ${hexH(buf[at + 1])}`;
      return `row ${Math.floor(at / 160)} col ${(at % 160) / 2}: card holds ${cell(got)}, expected ${cell(want)}`;
    }
  }
  return null;
}

/**
 * The screen read-back on `display`: VIDEO must be what that display gives, and the card's memory must hold the back
 * buffer (a mono card its mono conversion).
 */
function checkVideo(report, display, fail) {
  const want = DISPLAYS[display];
  if (!want) return fail(`display: expected one of ${Object.keys(DISPLAYS).join(', ')}, got ${display}`);
  const video = report.video;
  if (!video) return fail('the report has no VIDEO line');
  const text = (fields) => Object.entries(fields).map(([k, v]) => `${k}=${v}`).join(' ');
  const wrong = Object.entries(want).filter(([name, value]) => video[name] !== value);
  if (wrong.length) fail(`VIDEO is ${text(video)}, a ${display} display needs ${text(want)}`);
  const { back, card } = report.cells ?? {};
  if (back?.length !== 4000 || card?.length !== 4000) {
    return fail(`CELLS: expected 4000 bytes each of back and card, got ${back?.length ?? 'none'} and ${card?.length ?? 'none'}`);
  }
  const difference = firstCellDifference(card, display === 'mono' ? monoCardCells(back) : back);
  if (difference) fail(`CELLS: the card's screen differs from what was drawn: ${difference}`);
}

function checkCoverage(stats, fail) {
  const missing = [
    ...Object.entries(stats.on).filter(([, n]) => !n).map(([reason]) => `ON ${reason}`),
    ...(stats.pairCuts ? [] : ['a four-op ON with two CUTs']),
    ...Object.entries(stats.layeredOn).filter(([, n]) => !n).map(([reason]) => `ON ${reason} of a layered note`),
    ...(stats.layeredCuts ? [] : ['CUT of a layered note']),
    ...(stats.layeredTwoCuts ? [] : ['a layered ON with two CUTs']),
    ...(stats.cutsAllSoundOff ? [] : ['CUT all-sound-off']),
    ...(stats.cutsChoke ? [] : ['CUT choke']),
    ...(stats.offs.pedal ? [] : ['OFF pedal']),
    ...(stats.offs.allNotesOff ? [] : ['OFF all-notes-off']),
    ...(stats.offs.sensing ? [] : ['OFF sensing']),
    ...(stats.offs.edit ? [] : ['OFF edit']),
    ...(stats.offs.pick ? [] : ['OFF pick']),
    ...(stats.snapshots ? [] : ['snapshot compared']),
  ];
  for (const what of missing) fail(`coverage: the log has no ${what}`);
}

/**
 * What ENGINE's masks must say of the parts' `shapes`, bit p for part p: layer 1 is four-operator, layer 2 is, the
 * program is layered.
 *
 * @param {number[]} shapes
 * @returns {{ four: number, four2: number, layered: number }}
 */
export function shapeMasks(shapes) {
  const mask = (bit) => shapes.reduce((m, shape, p) => (shape & bit ? m | (1 << p) : m), 0);
  return { four: mask(SHAPE_FOUR), four2: mask(SHAPE_FOUR << 1), layered: mask(SHAPE_LAYERED) };
}

/**
 * Checks a SYNBLAST run of the engine test set. Replays `set`'s expected messages through the
 * reference model in lockstep with the guest's event log and the register model, and compares the
 * report's counters, CHAN lines, register snapshots and screen. The replay stops at the first
 * event mismatch, naming its event index; a snapshot that differs is reported and the replay goes on.
 *
 * `report` is the decoded half of the transcript (`{ result, engine, channels, screen, bytes,
 * snapshots, crcOk, complete }`, `bytes` being the event log and `snapshots` `[{ tag, regs }]`); `version`,
 * `route` (`mpu` or `sb`) and `port` are what the screen shows, and `result.polled` may be up to `pollAllowance(set)`. A
 * snapshot after each CC 102 marker must match the register model, and, unless `quit` is false, the last must be the quit snapshot (tag 255) of a silent chip. A CC 103
 * is a scripted edit (`labEditor`): the log must hold its MARK, then the OFF edit events of a change of shape, and the
 * register model follows the edited program or drum. A program change is a pick, by the same models. The report's `drums`
 * (DRUM lines) must be the drums the model has edited. `engine.four`, `four2` and `layered` must be the masks
 * (`shapeMasks`) of the shapes the model ends with, and
 * `engine.wait` (the longest wait of MIDI for service) a count of microseconds under `WAIT_LIMIT_US` (a machine with a `waitException` may reach its ceiling). The screen must be the overview, each
 * channel's row naming the program the model ends with (`programCells`): see `isChannelRow` for where a channel's row is. With `display` (`vga`, `ega` or `mono`, the machine's), the report's VIDEO
 * line must fit it and the card's screen memory must be the back buffer, as converted for a mono card; without one,
 * those are not checked.
 *
 * @param {{ report: object, set: ReturnType<typeof import('./engineset.mjs').engineSet>, version: string, route?: 'mpu' | 'sb', port: string | number, quit?: boolean, display?: 'vga' | 'ega' | 'mono', waitException?: { why: string, maxUs: number } | null }} args
 * @returns {{ ok: boolean, problems: string[], stats: ReturnType<typeof newStats> }}
 */
export function verifyEngine({ report, set, version, route = 'mpu', port, quit = true, display, waitException = null }) {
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
  if (!(Number.isInteger(result.polled) && result.polled >= 0 && result.polled <= pollAllowance(set))) {
    fail(`result.polled: expected a count up to ${pollAllowance(set)}, got ${result.polled}`);
  }
  expect('result.errors', result.errors, input.errors);

  const engine = report.engine ?? {};
  const notes = input.messages.filter((m) => m.kind === 'channel' && (m.status & 0xf0) === 0x90 && m.d1 > 0).length;
  expect('engine.notes', engine.notes, notes);
  expect('engine.feed', engine.feed, set.feed.length);
  expect('engine.keyon', engine.keyon, 0);
  expect('engine.held', engine.held, 0);
  expect('engine.voices', engine.voices, 0);
  expect('engine.sensing', engine.sensing, 1);
  const waitFault = waitProblem(engine.wait, 'engine.wait', { exception: waitException });
  if (waitFault) fail(waitFault);

  const sent = report.snapshots ?? [];
  const markerSnapshots = sent.at(-1)?.tag === QUIT_TAG ? sent.slice(0, -1) : sent;
  if (quit) for (const problem of quitProblems(sent)) fail(problem);

  const logBytes = report.bytes ?? Buffer.alloc(0);
  let model = null;
  if (logBytes.length % RECORD_BYTES) {
    fail(`the event log of ${logBytes.length} bytes is not whole ${RECORD_BYTES}-byte records`);
  } else {
    const log = decodeEvents(logBytes);
    stats.events = log.length;
    model = replay({ log, set, stats, fail, snapshots: markerSnapshots });
    if (model) {
      checkCoverage(stats, fail);
      for (const [name, mask] of Object.entries(shapeMasks(model.shapes()))) expect(`engine.${name}`, engine[name], mask);
      const stuck = model.voices().flatMap((v, i) => (v.state === 'free' ? [] : [`${i} (${v.state})`]));
      if (stuck.length) fail(`the model's voices are not all free at the end: ${stuck.join(', ')}`);
      if (model.heldNotes()) fail(`the model still holds ${model.heldNotes()} notes at the end`);
      checkChannels(report.channels, model, fail);
      checkDrums(report.drums ?? [], model.drumEdits(), fail);
    }
  }

  // A replay that stopped at a mismatch returns false or null: there is no model to read the rows' programs from.
  checkScreen(report.screen, version, route, port, model ? model.parts() : null, fail);
  if (display !== undefined) checkVideo(report, display, fail);
  return { ok: problems.length === 0, problems, stats };
}
