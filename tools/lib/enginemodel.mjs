import { isDeepStrictEqual } from 'node:util';
import { BANKS, DEFAULTS, KITS } from './banks.mjs';
import { SHAPE_FOUR, SHAPE_LAYERED, cloneProgram, programRings, programShape } from './sounds.mjs';

/** Voices in the pool. */
export const VOICES = 18;
/** The voice pairs a four-operator note can take: (first voice, second voice). */
export const PAIRS = [[0, 3], [1, 4], [2, 5], [9, 12], [10, 13], [11, 14]];
/** Voices that never join a pair. */
export const LONE = [6, 7, 8, 15, 16, 17];
/** An event's kind: the high nibble of byte 0 of its record. MARK is the lab's own record, never made by the model. */
export const KIND = { ON: 1, OFF: 2, FREE: 3, CUT: 4, MARK: 5 };
/** An ON's cause: how its voice was found. */
export const REASON = { REUSE: 0, FREE: 1, RELEASED: 2, HELD: 3 };
/** An OFF's cause. */
export const OFF_CAUSE = { KEY: 0, PEDAL: 1, ALL_NOTES_OFF: 2, SENSING: 3, EDIT: 4, PICK: 5 };
/** A CUT's cause. */
export const CUT_CAUSE = { STOLEN: 0, ALL_SOUND_OFF: 1, CHOKE: 2 };
/** A MARK's cause: a register snapshot (the value is its tag) or an edit (the value is the edit number). */
export const MARK_CAUSE = { SNAPSHOT: 0, EDIT: 1 };
/** The controllers of the layer crossfader and of layer 1's and layer 2's mute. */
export const CC_XFADE = 80;
export const CC_MUTE1 = 81;
export const CC_MUTE2 = 82;
/** The controller that turns a channel's drums on (64 or more) or off. */
export const CC_DRUMS = 83;
/** The crossfader with both layers full. */
export const XFADE_CENTRE = 64;
/** The pitch bend's range at the start, and the widest one, in semitones each way. */
export const BEND_RANGE = 2;
export const BEND_RANGE_MAX = 24;
/** Channel 10 (from 0), General MIDI's drum channel: it starts on drums. */
const DRUM_PART = 9;
/** The closed and pedal hi-hats, which cut the drums on the open one's key. */
const HI_HATS = [42, 44];
const OPEN_HAT = 46;

/** The kit in slot `number` (0-127) of `bank`, or null for an empty one: a factory bank fills slot 0 alone. */
export const kitIn = (bank, number) => (number === 0 ? KITS[BANKS[bank].kit] : null);

/**
 * @typedef {object} EngineEvent
 * @property {number} kind A `KIND` value.
 * @property {number} cause A `REASON`, `OFF_CAUSE` or `CUT_CAUSE` value; 0 for FREE.
 * @property {number} part 0-15.
 * @property {number} note The note as received, 0-127.
 * @property {number} voice Layer 1's first voice, 0-17, which names the note; a four-operator layer names its pair's first.
 * @property {number} shape The note's `programShape` bits; 0 on a MARK.
 * @property {number} voice2 Layer 2's first voice, or -1 when the note has one layer (FFh on the wire).
 */

/** Thrown by `message` when `pick` chooses a voice outside the first non-empty class. */
export class ModelError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ModelError';
  }
}

const PARTNER = new Array(VOICES).fill(-1);
for (const [a, b] of PAIRS) {
  PARTNER[a] = b;
  PARTNER[b] = a;
}

/**
 * A `pick` that takes the first voice of the first non-empty class.
 *
 * @param {number[][]} classes
 * @returns {number}
 */
export function firstCandidate(classes) {
  return classes.find((c) => c.length)[0];
}

/** The first voice of each layer of an event: one, or two when its note is layered. */
export const layerVoices = (e) => (e.voice2 < 0 ? [e.voice] : [e.voice, e.voice2]);

/** Every voice of an event's note: each layer's first, and its partner where that layer is four-operator. */
export const noteVoices = (e) => layerVoices(e).flatMap((v, layer) => (e.shape & (SHAPE_FOUR << layer) ? [v, PARTNER[v]] : [v]));

const oldest = (list, key) => list.reduce((a, b) => (key(b) < key(a) ? b : a));

/**
 * The reference model of the engine's voice pool and the sixteen parts' controllers and sides: the voice-pool
 * contract in executable form, which the C engine implements too. A note is one or two layers, each on a voice or a
 * pair, and is started, released, cut and freed as one.
 *
 * - `message(msg, pick)` applies one parsed message and returns the events it makes, in the order
 *   the engine makes them. A new note first cuts whole notes until it has a free pair for each four-operator layer and
 *   then voices for all of it. `pick(classes, layer)` then chooses each layer's voice (for a four-operator layer, a
 *   pair's first voice), layer 1 first and layer 2 once layer 1 holds its own; `classes` is the candidate classes in
 *   order, and only a choice from the first non-empty one is valid, else a `ModelError` is thrown. A two-op layer's
 *   classes are the free lone voices, the free pair voices whose partner is taken, and every free voice; a four-op
 *   layer's single class is the first voices of the free pairs. After a cut a one-layer note's voice is forced: the only
 *   candidate is the first voice of the first non-empty class, which is the lowest voice the cut freed, or a lone one
 *   when a layered victim freed one. `pick` defaults to `firstCandidate`.
 * - `free(voice)` applies a FREE of the note whose first voice it is and returns `null`, or why it cannot be applied. It
 *   takes a released note, and a held one that rings.
 * - `sensingTimeout()` is what the active-sensing timeout does now; `[]` when sensing is not on.
 * - Each part has a normal side (a program) and a drum side (a kit), each with its own slot, edits, crossfader and
 *   mutes; one plays. CC 83 switches them: nothing happens when the part is on that side already; else the held notes are
 *   released as OFF pick events, every note is left behind, and the first switch to drums takes the kit in slot 1 of the
 *   normal side's bank.
 * - A program change picks from the side that plays, in the bank the part's last CC 0 named, which waits through a
 *   switch until a program change, or else in the bank that side is on; a bank that doesn't exist is the first, and an
 *   empty kit slot is slot 1. Unless the side already holds that slot unedited, it releases the part's held notes,
 *   sustained ones included, as OFF pick events in voice order, leaves every note of the part behind (`find` skips it for
 *   good), clears the side's mutes, centres its crossfader and gives the next notes the new program's or kit's sound.
 * - A note on a drum channel takes the drum on its key, and none where the kit has none. It keeps `rings` when its drum
 *   does (`programRings`), and the pedal does not hold it. A hit on key 42 or 44 first cuts every drum on key 46 of the
 *   channel (CUT choke).
 * - `edit(part, shape, edited)` is an edit of the part's normal program, `edited` saying whether it now differs from the
 *   one picked: when `shape` (`programShape`) differs from the part's in any
 *   bit it releases the part's held notes, sustained ones included, as OFF edit events in voice order, and the part's
 *   next notes take the new shape; otherwise it returns `[]`. A note still fading in the old shape is left alone:
 *   `find` skips it, so a note-on for its key starts a new note, and a note-off finds only the new one. From two layers
 *   to one it also clears layer 2's mute, centres the crossfader and marks the layer-2 voices of the part's notes
 *   `removed`, until a later shape matches theirs again. While the part plays drums only the side changes.
 * - `editDrum(part, key, program)` makes `program` the drum on `key`, by the same rules for the notes of that key, the
 *   mutes and crossfader left alone; a released one whose drum no longer rings stops ringing. It returns the events.
 * - `message` also keeps each side's crossfader (`xfade`) and `mute` bits (bit k for layer k + 1) from controllers 80 to
 *   82; 80 and 82 are ignored on a one-layer program, and never on a drum channel.
 * - `message` keeps each part's bend `range`. CC 101 and 100 choose a registered parameter, CC 99 and 98 a non-registered
 *   one, and the pair touched last is the one chosen: CC 6 sets the range, at most `BEND_RANGE_MAX`, while registered
 *   parameter 0 is chosen, and changes nothing otherwise. 127 and 127, the start and CC 121 choose none; CC 121 and a
 *   program change keep the range.
 * - `parts()`, `voices()`, `heldNotes()` and `shapes()` read the state. `parts()` gives each part's controllers, `range`,
 *   the `xfade`, `mute`, `bank`, `pgm` and `edited` of the side that plays (the slot picked last, from 0, and 1 once it
 *   differs), `drums` and `unsaved` (either side is edited). `voices()` gives each voice
 *   `{ state, part, note, four, vel, layer, shape, removed, leftBehind, drum, rings }`: `layer` 0 or 1, `four` that
 *   layer's, `shape` the whole note's; `vel` is the velocity the note last sounded with, -1 on a free voice (whose
 *   `layer` is -1); `drum` a note struck on a drum channel, `rings` one that dies away by itself. `shapes()` are the
 *   normal programs'. `slot(part)` is the normal side's `{ bank, pgm }`, `drum(part, key)` the drum the part's drum side
 *   plays on `key` (null for none), `kitDrum(part, key)` the factory's, and `drumEdits()` every edited drum as
 *   `{ part, key, program }`, by part and key. `noteAt(voice)` is the note holding a voice, as
 *   `{ part, note, shape, voice, voice2, rings }`, or null.
 *
 * @param {{ shapes?: number[], drums?: boolean[] }} [options] The shape of each of the 16 parts' normal programs, by
 *   default the Default multi's, and whether each starts on drums, by default channel 10 alone.
 */
export function createModel({ shapes = DEFAULTS.map((n) => programShape(BANKS[0].programs[n])), drums = Array.from({ length: 16 }, (_, part) => part === DRUM_PART) } = {}) {
  /** The shape each part's next normal note takes; a pick or an edit can change it. */
  const shapeOf = [...shapes];
  /** Each part's two sides: the normal one's slot, and the drum one's with its kit (null until it first has one) and edited drums. */
  const sides = DEFAULTS.map((pgm) => ({
    normal: { bank: 0, pgm, edited: 0, xfade: XFADE_CENTRE, mute: 0 },
    drums: { bank: 0, pgm: 0, kit: null, edits: new Map(), xfade: XFADE_CENTRE, mute: 0 },
  }));
  /** Whether each part's drum side plays. */
  const onDrums = [...drums];
  /** The bank select each part's next program change uses, or null. */
  const waiting = new Array(16).fill(null);
  /** The note occupying each voice; a note occupies every voice of its layers. */
  const owner = new Array(VOICES).fill(null);
  const controls = Array.from({ length: 16 }, () => ({ vol: 100, expr: 127, pan: 'C', bend: 0, range: BEND_RANGE, sus: 0 }));
  /** What CC 6 writes to on each part: the registered parameter chosen, unless `nrpn`. */
  const noChoice = () => ({ msb: 127, lsb: 127, nrpn: false });
  const choices = Array.from({ length: 16 }, noChoice);
  let seq = 0;
  let sensingSeen = false;

  const isFree = (v) => owner[v] === null;
  const playing = (part) => (onDrums[part] ? sides[part].drums : sides[part].normal);

  /** A part that has had no kit yet takes the one in slot 1 of the bank its normal side is on. */
  const ensureKit = (part) => {
    const side = sides[part].drums;
    if (side.kit) return;
    side.bank = sides[part].normal.bank;
    side.kit = kitIn(side.bank, 0);
  };
  onDrums.forEach((on, part) => {
    if (on) ensureKit(part);
  });

  const kitDrum = (part, key) => {
    const { kit } = sides[part].drums;
    return kit?.drums[key - kit.low] ?? null;
  };
  const drum = (part, key) => sides[part].drums.edits.get(key) ?? kitDrum(part, key);
  const kitEdited = (part) => sides[part].drums.edits.size > 0;

  /** Every note once, by its first voice. */
  const notes = () => owner.filter((n, v) => n !== null && n.voice === v);
  const notesOf = (part) => notes().filter((n) => n.part === part);
  /** The shape a note struck on `note` would have now. */
  const shapeNow = (part, note) => (onDrums[part] ? programShape(drum(part, note)) : shapeOf[part]);
  const find = (part, note) => notes().find((n) => n.part === part && n.note === note && !n.leftBehind && n.shape === shapeNow(part, note));

  const event = (kind, cause, n) => ({ kind, cause, part: n.part, note: n.note, voice: n.voice, shape: n.shape, voice2: n.voice2 });

  const evict = (n) => {
    for (const v of noteVoices(n)) owner[v] = null;
  };

  const release = (n, cause) => {
    n.state = 'released';
    n.down = false;
    n.released = ++seq;
    return event(KIND.OFF, cause, n);
  };

  const cut = (n, cause) => {
    evict(n);
    return event(KIND.CUT, cause, n);
  };

  const freeClasses = (four) => {
    if (four) return [PAIRS.filter(([a, b]) => isFree(a) && isFree(b)).map(([a]) => a)];
    const free = owner.map((_, v) => v).filter(isFree);
    return [
      LONE.filter(isFree),
      free.filter((v) => PARTNER[v] >= 0 && !isFree(PARTNER[v])),
      free,
    ];
  };

  /** The pair a four-operator layer takes, from those with a note on them. */
  const pairVictim = () => {
    const pairs = PAIRS.map((voices) => ({ voices, notes: [...new Set(voices.map((v) => owner[v]))].filter(Boolean) }))
      .filter((pair) => pair.notes.length > 0);
    const quiet = pairs.filter((pair) => pair.notes.every((n) => n.state === 'released'));
    if (quiet.length) {
      const pair = oldest(quiet, (p) => Math.max(...p.notes.map((n) => n.released)));
      return { voices: pair.voices, reason: REASON.RELEASED };
    }
    const newestHeld = (p) => Math.max(...p.notes.filter((n) => n.state === 'held').map((n) => n.started));
    return { voices: oldest(pairs, newestHeld).voices, reason: REASON.HELD };
  };

  /** The note a single voice is taken from. */
  const noteVictim = () => {
    const all = notes();
    const released = all.filter((n) => n.state === 'released');
    if (released.length) return { victim: oldest(released, (n) => n.released), reason: REASON.RELEASED };
    return { victim: oldest(all, (n) => n.started), reason: REASON.HELD };
  };

  /** A new note of `program` (a drum's, null on a normal part); `events` holds the cuts already made for it, `before` the voices before them. */
  const newNote = (part, note, vel, program, pick, events, before) => {
    const shape = shapeNow(part, note);
    const fours = (shape & SHAPE_LAYERED ? [0, 1] : [0]).map((layer) => Boolean(shape & (SHAPE_FOUR << layer)));
    const pairs = fours.filter(Boolean).length;
    // REASON's values rank them: a held victim outranks a released one, which outranks none.
    let reason = REASON.FREE;

    while (freeClasses(true)[0].length < pairs) {
      const victim = pairVictim();
      for (const v of victim.voices) if (!isFree(v)) events.push(cut(owner[v], CUT_CAUSE.STOLEN));
      reason = Math.max(reason, victim.reason);
    }
    while (owner.filter((n) => n === null).length < fours.length + pairs) {
      const { victim, reason: why } = noteVictim();
      events.push(cut(victim, CUT_CAUSE.STOLEN));
      reason = Math.max(reason, why);
    }

    const forced = fours.length === 1 && events.length > 0;
    const n = { part, note, vel, shape, voice: -1, voice2: -1, state: 'held', down: true, started: 0, released: 0, removed: false, leftBehind: false, drum: Boolean(program), rings: Boolean(program) && programRings(program) };
    fours.forEach((four, layer) => {
      const classes = forced ? [[firstCandidate(freeClasses(four))]] : freeClasses(four);
      const voice = pick(classes, layer);
      const first = classes.find((c) => c.length);
      if (!first.includes(voice)) {
        owner.splice(0, VOICES, ...before);
        throw new ModelError(`voice ${voice}${layer ? ' (layer 2)' : ''} is not in the first non-empty class [${first.join(',')}] of ${JSON.stringify(classes)}`);
      }
      if (layer === 0) n.voice = voice;
      else n.voice2 = voice;
      owner[voice] = n;
      if (four) owner[PARTNER[voice]] = n;
    });
    n.started = ++seq;
    events.push(event(KIND.ON, reason, n));
    return events;
  };

  const noteOn = (part, note, vel, pick) => {
    const before = [...owner];
    const events = [];
    const program = onDrums[part] ? drum(part, note) : null;
    if (onDrums[part]) {
      if (!program) return [];
      if (HI_HATS.includes(note)) {
        for (const n of notesOf(part).filter((x) => x.drum && x.note === OPEN_HAT)) events.push(cut(n, CUT_CAUSE.CHOKE));
      }
    }
    const existing = find(part, note);
    if (!existing) return newNote(part, note, vel, program, pick, events, before);
    existing.state = 'held';
    existing.vel = vel;
    existing.down = true;
    existing.started = ++seq;
    if (program) existing.rings = programRings(program);
    return [...events, event(KIND.ON, REASON.REUSE, existing)];
  };

  const noteOff = (part, note) => {
    const n = find(part, note);
    if (!n || n.state !== 'held') return [];
    if (controls[part].sus && !onDrums[part]) {
      n.down = false;
      return [];
    }
    return [release(n, OFF_CAUSE.KEY)];
  };

  const releaseSustained = (part) => notesOf(part)
    .filter((n) => n.state === 'held' && !n.down)
    .map((n) => release(n, OFF_CAUSE.PEDAL));

  const allNotesOff = (part) => {
    const events = [];
    for (const n of notesOf(part).filter((x) => x.state === 'held')) {
      n.down = false;
      if (!controls[part].sus || onDrums[part]) events.push(release(n, OFF_CAUSE.ALL_NOTES_OFF));
    }
    return events;
  };

  /** Releases the part's held notes and leaves every one behind, before what it plays changes. */
  const leaveNotes = (part) => {
    const events = [];
    for (const n of notesOf(part)) {
      if (n.state === 'held') events.push(release(n, OFF_CAUSE.PICK));
      n.leftBehind = true;
    }
    return events;
  };

  const pickKit = (part, bank, number) => {
    const side = sides[part].drums;
    const pgm = kitIn(bank, number) ? number : 0;
    if (side.bank === bank && side.pgm === pgm && !kitEdited(part)) return [];
    const events = leaveNotes(part);
    Object.assign(side, { bank, pgm, kit: kitIn(bank, pgm), edits: new Map(), mute: 0, xfade: XFADE_CENTRE });
    return events;
  };

  const pickProgram = (part, bank, pgm) => {
    const found = BANKS[bank] ? bank : 0;
    waiting[part] = null;
    if (onDrums[part]) return pickKit(part, found, pgm);
    const slot = sides[part].normal;
    if (slot.bank === found && slot.pgm === pgm && !slot.edited) return [];
    const events = leaveNotes(part);
    shapeOf[part] = programShape(BANKS[found].programs[pgm]);
    Object.assign(slot, { bank: found, pgm, edited: 0, mute: 0, xfade: XFADE_CENTRE });
    return events;
  };

  const setDrums = (part, on) => {
    if (onDrums[part] === on) return [];
    const events = leaveNotes(part);
    if (on) ensureKit(part);
    onDrums[part] = on;
    return events;
  };

  /** Mutes or unmutes layer `k` (0 or 1) of the part: nothing for a layer its program lacks, while a drum channel takes both. */
  const muteLayer = (part, k, on) => {
    if (k && !onDrums[part] && !(shapeOf[part] & SHAPE_LAYERED)) return;
    const side = playing(part);
    side.mute = on ? side.mute | (1 << k) : side.mute & ~(1 << k);
  };

  const controller = (part, number, value) => {
    const c = controls[part];
    switch (number) {
      case 0:
        waiting[part] = value;
        return [];
      case 6: {
        const { msb, lsb, nrpn } = choices[part];
        if (!nrpn && msb === 0 && lsb === 0) c.range = Math.min(value, BEND_RANGE_MAX);
        return [];
      }
      case 98:
      case 99:
        choices[part].nrpn = true;
        return [];
      case 100:
        Object.assign(choices[part], { lsb: value, nrpn: false });
        return [];
      case 101:
        Object.assign(choices[part], { msb: value, nrpn: false });
        return [];
      case CC_XFADE:
        if (onDrums[part] || shapeOf[part] & SHAPE_LAYERED) playing(part).xfade = value;
        return [];
      case CC_MUTE1:
      case CC_MUTE2:
        muteLayer(part, number - CC_MUTE1, value >= 64);
        return [];
      case CC_DRUMS:
        return setDrums(part, value >= 64);
      case 7:
        c.vol = value;
        return [];
      case 10:
        c.pan = value < 32 ? 'L' : value < 96 ? 'C' : 'R';
        return [];
      case 11:
        c.expr = value;
        return [];
      case 64:
        c.sus = value >= 64 ? 1 : 0;
        return c.sus ? [] : releaseSustained(part);
      case 120:
        return notesOf(part).map((n) => cut(n, CUT_CAUSE.ALL_SOUND_OFF));
      case 121:
        c.bend = 0;
        c.expr = 127;
        c.sus = 0;
        choices[part] = noChoice();
        return releaseSustained(part);
      case 123:
        return allNotesOff(part);
      default:
        return [];
    }
  };

  return {
    message(msg, pick = firstCandidate) {
      if (msg.kind === 'realtime') {
        if (msg.status === 0xfe) sensingSeen = true;
        return [];
      }
      if (msg.kind !== 'channel') return [];
      const part = msg.status & 0x0f;
      switch (msg.status & 0xf0) {
        case 0x80:
          return noteOff(part, msg.d0);
        case 0x90:
          return msg.d1 > 0 ? noteOn(part, msg.d0, msg.d1, pick) : noteOff(part, msg.d0);
        case 0xb0:
          return controller(part, msg.d0, msg.d1);
        case 0xc0:
          return pickProgram(part, waiting[part] ?? playing(part).bank, msg.d0);
        case 0xe0:
          controls[part].bend = ((msg.d1 << 7) | msg.d0) - 8192;
          return [];
        default:
          return [];
      }
    },

    free(voice) {
      const n = owner[voice];
      if (!n) return `voice ${voice} is already free`;
      if (n.voice !== voice) {
        return `voice ${voice} is ${voice === n.voice2 ? 'layer 2' : 'the second voice of a pair'} of the note on voice ${n.voice}`;
      }
      if (n.state !== 'released' && !n.rings) return `voice ${voice} is not released`;
      evict(n);
      return null;
    },

    sensingTimeout() {
      if (!sensingSeen) return [];
      sensingSeen = false;
      const events = notes().filter((n) => n.state === 'held').map((n) => release(n, OFF_CAUSE.SENSING));
      for (const c of controls) c.sus = 0;
      return events;
    },

    parts: () => controls.map((c, part) => {
      const { xfade, mute, bank, pgm, edited } = playing(part);
      return {
        ...c,
        xfade,
        mute,
        bank,
        pgm,
        edited: onDrums[part] ? Number(kitEdited(part)) : edited,
        drums: Number(onDrums[part]),
        unsaved: Number(kitEdited(part) || Boolean(sides[part].normal.edited)),
      };
    }),

    voices: () => owner.map((n, v) => {
      if (!n) return { state: 'free', part: -1, note: -1, four: false, vel: -1, layer: -1, shape: 0, removed: false, leftBehind: false, drum: false, rings: false };
      const second = v === n.voice2 || (Boolean(n.shape & (SHAPE_FOUR << 1)) && v === PARTNER[n.voice2]);
      const layer = second ? 1 : 0;
      return { state: n.state, part: n.part, note: n.note, four: Boolean(n.shape & (SHAPE_FOUR << layer)), vel: n.vel, layer, shape: n.shape, removed: second && n.removed, leftBehind: n.leftBehind, drum: n.drum, rings: n.rings };
    }),

    heldNotes: () => notes().filter((n) => n.state === 'held').length,
    noteAt(voice) {
      const n = owner[voice];
      return n ? { part: n.part, note: n.note, shape: n.shape, voice: n.voice, voice2: n.voice2, rings: n.rings } : null;
    },

    edit(part, shape, edited = false) {
      const side = sides[part].normal;
      const plays = !onDrums[part];
      side.edited = edited ? 1 : 0;
      if (shape === shapeOf[part]) return [];
      const events = plays ? notesOf(part).filter((n) => n.state === 'held').map((n) => release(n, OFF_CAUSE.EDIT)) : [];
      const dropped = Boolean(shapeOf[part] & SHAPE_LAYERED) && !(shape & SHAPE_LAYERED);
      shapeOf[part] = shape;
      if (dropped) {
        side.mute &= 1;
        side.xfade = XFADE_CENTRE;
      }
      if (!plays) return events;
      if (dropped) for (const n of notesOf(part)) if (n.voice2 >= 0) n.removed = true;
      for (const n of notesOf(part)) if (n.shape === shape && !n.leftBehind) n.removed = false;
      return events;
    },

    editDrum(part, key, program) {
      const was = drum(part, key);
      if (!was) return [];
      const { edits } = sides[part].drums;
      if (isDeepStrictEqual(program, kitDrum(part, key))) edits.delete(key);
      else edits.set(key, cloneProgram(program));
      if (!onDrums[part]) return [];
      const struck = () => notesOf(part).filter((n) => n.note === key);
      const shape = programShape(program);
      const events = shape === programShape(was) ? [] : struck().filter((n) => n.state === 'held').map((n) => release(n, OFF_CAUSE.EDIT));
      if (was.layers.length > 1 && program.layers.length < 2) for (const n of struck()) if (n.voice2 >= 0) n.removed = true;
      for (const n of struck()) {
        if (n.shape !== shape || n.leftBehind) continue;
        n.removed = false;
        const rings = n.drum && programRings(program);
        if (n.state === 'held') n.rings = rings;
        else if (n.rings && !rings) n.rings = false;
      }
      return events;
    },

    shapes: () => [...shapeOf],
    slot: (part) => ({ bank: sides[part].normal.bank, pgm: sides[part].normal.pgm }),
    drum,
    kitDrum,
    drumEdits: () => sides.flatMap(({ drums: side }, part) => [...side.edits].sort(([a], [b]) => a - b).map(([key, program]) => ({ part, key, program }))),
  };
}
