/** Voices in the pool. */
export const VOICES = 18;
/** The voice pairs a four-operator note can take: (first voice, second voice). */
export const PAIRS = [[0, 3], [1, 4], [2, 5], [9, 12], [10, 13], [11, 14]];
/** Voices that never join a pair. */
export const LONE = [6, 7, 8, 15, 16, 17];
/** Parts (MIDI channels, from 0) whose notes are four-operator at the start: channels 3 and 4. */
export const FOUR_OP_PARTS = [2, 3];
/** An event's kind: the high nibble of byte 0 of its record. MARK is the lab's own record, never made by the model. */
export const KIND = { ON: 1, OFF: 2, FREE: 3, CUT: 4, MARK: 5 };
/** An ON's cause: how its voice was found. */
export const REASON = { REUSE: 0, FREE: 1, RELEASED: 2, HELD: 3 };
/** An OFF's cause. */
export const OFF_CAUSE = { KEY: 0, PEDAL: 1, ALL_NOTES_OFF: 2, SENSING: 3, EDIT: 4 };
/** A CUT's cause. */
export const CUT_CAUSE = { STOLEN: 0, ALL_SOUND_OFF: 1 };
/** A MARK's cause: a register snapshot (the value is its tag) or an edit (the value is the edit number). */
export const MARK_CAUSE = { SNAPSHOT: 0, EDIT: 1 };

/**
 * @typedef {object} EngineEvent
 * @property {number} kind A `KIND` value.
 * @property {number} cause A `REASON`, `OFF_CAUSE` or `CUT_CAUSE` value; 0 for FREE.
 * @property {number} part 0-15.
 * @property {number} note The note as received, 0-127.
 * @property {number} voice 0-17; a four-operator note names its pair's first voice.
 * @property {boolean} four True when the note is four-operator.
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

const oldest = (list, key) => list.reduce((a, b) => (key(b) < key(a) ? b : a));

/**
 * The reference model of the engine's voice pool and the sixteen parts' controllers: the voice-pool
 * contract in executable form, which the C engine implements too.
 *
 * - `message(msg, pick)` applies one parsed message and returns the events it makes, in the order
 *   the engine makes them. `pick(classes)` chooses a free voice (for a four-operator note, a pair's
 *   first voice) when a note takes one; `classes` is the candidate classes in order, and only a
 *   choice from the first non-empty one is valid, else a `ModelError` is thrown. A two-op note's
 *   classes are the free lone voices, the free pair voices whose partner holds a note, and every
 *   free voice; a four-op note's single class is the first voices of the free pairs.
 * - `free(voice)` applies a FREE and returns `null`, or why it cannot be applied.
 * - `sensingTimeout()` is what the active-sensing timeout does now; `[]` when sensing is not on.
 * - `edit(part, ops)` is a sound edit of the part: when `ops` (2 or 4) changes the part's shape it releases the part's
 *   held notes, sustained ones included, as OFF edit events in voice order, and the part's next notes take the new
 *   shape; otherwise it returns `[]`. A note still fading in the old shape is left alone: `find` skips it, so a note-on
 *   for its key starts a new note, and a note-off finds only the new one.
 * - `parts()`, `voices()`, `heldNotes()` and `fourOpParts()` read the state. `voices()` gives each voice
 *   `{ state, part, note, four, vel }`; `vel` is the velocity the note last sounded with, -1 on a free voice.
 *
 * @param {{ fourOpParts?: number[] }} [options]
 */
export function createModel({ fourOpParts = FOUR_OP_PARTS } = {}) {
  /** Whether each part's notes are four-operator now; a sound edit can switch it. */
  const fourOp = Array.from({ length: 16 }, (_, part) => fourOpParts.includes(part));
  /** The note occupying each voice; a four-operator note occupies both voices of its pair. */
  const owner = new Array(VOICES).fill(null);
  const controls = Array.from({ length: 16 }, () => ({ vol: 100, expr: 127, pan: 'C', bend: 0, sus: 0 }));
  let seq = 0;
  let sensingSeen = false;

  const isFree = (v) => owner[v] === null;

  /** Every note once, by its first voice. */
  const notes = () => owner.filter((n, v) => n !== null && n.voice === v);
  const notesOf = (part) => notes().filter((n) => n.part === part);
  const find = (part, note) => notes().find((n) => n.part === part && n.note === note && n.four === fourOp[part]);

  const event = (kind, cause, n) => ({ kind, cause, part: n.part, note: n.note, voice: n.voice, four: n.four });

  const evict = (n) => {
    owner[n.voice] = null;
    if (n.four) owner[PARTNER[n.voice]] = null;
  };

  const start = (part, note, vel, four, voice) => {
    const n = { part, note, vel, four, voice, state: 'held', down: true, started: ++seq, released: 0 };
    owner[voice] = n;
    if (four) owner[PARTNER[voice]] = n;
    return n;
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

  /** Cuts `victims` (in voice order), then starts the new note on `voice`. */
  const steal = (victims, part, note, vel, four, voice, reason) => {
    const events = victims.map((n) => cut(n, CUT_CAUSE.STOLEN));
    events.push(event(KIND.ON, reason, start(part, note, vel, four, voice)));
    return events;
  };

  const stealTwoOp = (part, note, vel) => {
    const all = notes();
    const released = all.filter((n) => n.state === 'released');
    if (released.length) {
      const victim = oldest(released, (n) => n.released);
      return steal([victim], part, note, vel, false, victim.voice, REASON.RELEASED);
    }
    const victim = oldest(all, (n) => n.started);
    return steal([victim], part, note, vel, false, victim.voice, REASON.HELD);
  };

  const stealFourOp = (part, note, vel) => {
    const pairs = PAIRS.map(([a, b]) => ({ first: a, notes: [...new Set([owner[a], owner[b]])].filter(Boolean) }));
    const heldIn = (pair) => pair.notes.filter((n) => n.state === 'held');
    const releasedIn = (pair) => pair.notes.filter((n) => n.state === 'released');

    const quiet = pairs.filter((pair) => heldIn(pair).length === 0 && releasedIn(pair).length > 0);
    if (quiet.length) {
      const pair = oldest(quiet, (p) => Math.max(...releasedIn(p).map((n) => n.released)));
      return steal(pair.notes, part, note, vel, true, pair.first, REASON.RELEASED);
    }
    const pair = oldest(pairs, (p) => Math.max(...heldIn(p).map((n) => n.started)));
    return steal(pair.notes, part, note, vel, true, pair.first, REASON.HELD);
  };

  const noteOn = (part, note, vel, pick) => {
    const existing = find(part, note);
    if (existing) {
      existing.state = 'held';
      existing.vel = vel;
      existing.down = true;
      existing.started = ++seq;
      return [event(KIND.ON, REASON.REUSE, existing)];
    }
    const four = fourOp[part];
    const classes = freeClasses(four);
    const first = classes.find((c) => c.length);
    if (!first) return four ? stealFourOp(part, note, vel) : stealTwoOp(part, note, vel);

    const voice = pick(classes);
    if (!first.includes(voice)) {
      throw new ModelError(`voice ${voice} is not in the first non-empty class [${first.join(',')}] of ${JSON.stringify(classes)}`);
    }
    return [event(KIND.ON, REASON.FREE, start(part, note, vel, four, voice))];
  };

  const noteOff = (part, note) => {
    const n = find(part, note);
    if (!n || n.state !== 'held') return [];
    if (controls[part].sus) {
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
      if (!controls[part].sus) events.push(release(n, OFF_CAUSE.ALL_NOTES_OFF));
    }
    return events;
  };

  const controller = (part, number, value) => {
    const c = controls[part];
    switch (number) {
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
        return releaseSustained(part);
      case 123:
        return allNotesOff(part);
      default:
        return [];
    }
  };

  return {
    message(msg, pick) {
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
      if (n.voice !== voice) return `voice ${voice} is the second voice of the four-operator note on voice ${n.voice}`;
      if (n.state !== 'released') return `voice ${voice} is not released`;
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

    parts: () => controls.map((c) => ({ ...c })),

    voices: () => owner.map((n) => (n
      ? { state: n.state, part: n.part, note: n.note, four: n.four, vel: n.vel }
      : { state: 'free', part: -1, note: -1, four: false, vel: -1 })),

    heldNotes: () => notes().filter((n) => n.state === 'held').length,

    edit(part, ops) {
      const four = ops === 4;
      if (four === fourOp[part]) return [];
      const events = notesOf(part).filter((n) => n.state === 'held').map((n) => release(n, OFF_CAUSE.EDIT));
      fourOp[part] = four;
      return events;
    },

    fourOpParts: () => fourOp.flatMap((four, part) => (four ? [part] : [])),
  };
}
