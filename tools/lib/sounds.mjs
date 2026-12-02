/** One operator's editor values, as `src/synblast/sounds.c` stores them (never registers). */
const op = (AR, DR, SL, RR, OL, KSL, MULT, WAVE, TREM, VIB, SUS, KSR) => ({ AR, DR, SL, RR, OL, KSL, MULT, WAVE, TREM, VIB, SUS, KSR });

/** `conn`: 2-op 0 = FM, 1 = AM; 4-op 0 = FM-FM, 1 = AM-FM, 2 = FM-AM, 3 = AM-AM. `ops` is 2 or 4, and `op` holds that many operators. `octave` (-4 to +3) is added to every note, in whole octaves. */
const sound = (name, ops, octave, conn, fb, ...operators) => ({ name, ops, octave, conn, fb, op: operators });

/** The 16 built-in sounds, a mirror of `src/synblast/sounds.c`: channel n starts with `SOUNDS[n]`. */
export const SOUNDS = [
  sound('Grand Piano', 2, 0, 0, 3, op(15, 6, 8, 6, 40, 1, 1, 0, 0, 0, 0, 1), op(15, 4, 4, 6, 63, 1, 1, 0, 0, 0, 0, 1)),
  sound('Finger Bass', 2, 0, 0, 4, op(15, 7, 6, 7, 34, 0, 1, 0, 0, 0, 0, 0), op(15, 5, 5, 8, 58, 0, 1, 0, 0, 0, 0, 0)),
  sound('Warm Strings', 4, 0, 1, 2, op(7, 2, 13, 4, 45, 0, 1, 0, 0, 1, 1, 0), op(8, 3, 12, 4, 28, 0, 1, 0, 0, 1, 1, 0), op(8, 3, 12, 5, 30, 0, 2, 0, 0, 0, 1, 0), op(8, 2, 14, 4, 58, 0, 1, 0, 0, 1, 1, 0)),
  sound('Jazz Electric', 4, 0, 2, 5, op(12, 11, 0, 13, 3, 0, 3, 0, 0, 0, 0, 1), op(10, 2, 14, 1, 62, 0, 1, 0, 0, 1, 0, 1), op(11, 5, 7, 4, 32, 2, 5, 5, 0, 0, 1, 1), op(13, 8, 14, 12, 57, 2, 0, 0, 1, 0, 0, 0)),
  sound('Drawbar Organ', 2, 0, 1, 1, op(15, 0, 15, 6, 50, 0, 1, 0, 0, 0, 1, 0), op(15, 0, 15, 6, 50, 0, 2, 0, 0, 1, 1, 0)),
  sound('Square Lead', 2, 0, 0, 0, op(15, 0, 15, 7, 20, 0, 1, 0, 0, 0, 1, 0), op(15, 0, 15, 7, 52, 0, 1, 6, 0, 1, 1, 0)),
  sound('Soft Pad', 2, 0, 0, 1, op(5, 3, 12, 4, 22, 0, 1, 0, 0, 1, 1, 0), op(5, 2, 14, 4, 56, 0, 1, 0, 0, 1, 1, 0)),
  sound('Bell', 2, 0, 1, 4, op(15, 4, 5, 8, 53, 1, 6, 3, 0, 0, 0, 0), op(13, 2, 11, 5, 51, 2, 1, 6, 1, 0, 0, 1)),
  sound('Pluck', 2, 0, 0, 2, op(15, 9, 0, 8, 36, 0, 2, 0, 0, 0, 0, 0), op(15, 7, 0, 8, 60, 0, 1, 0, 0, 0, 0, 0)),
  sound('Brass', 2, 0, 0, 5, op(12, 2, 12, 7, 40, 0, 1, 0, 0, 0, 1, 0), op(10, 1, 14, 7, 60, 0, 1, 0, 0, 0, 1, 0)),
  sound('Clavinet', 2, 0, 0, 4, op(15, 8, 4, 9, 44, 0, 3, 2, 0, 0, 0, 0), op(15, 8, 3, 9, 58, 0, 1, 0, 0, 0, 0, 0)),
  sound('Sub Bass', 2, -1, 1, 1, op(9, 0, 3, 6, 51, 0, 0, 0, 0, 0, 1, 1), op(6, 6, 5, 8, 58, 0, 1, 5, 1, 0, 1, 0)),
  sound('Marimba', 2, 0, 0, 0, op(15, 10, 0, 9, 30, 0, 4, 0, 0, 0, 0, 0), op(15, 6, 0, 8, 62, 0, 1, 0, 0, 0, 0, 0)),
  sound('Flute', 2, 0, 0, 0, op(9, 0, 15, 6, 12, 0, 1, 0, 0, 0, 1, 0), op(10, 0, 15, 6, 56, 0, 1, 0, 0, 1, 1, 0)),
  sound('Saw Lead', 2, 0, 0, 7, op(15, 0, 15, 7, 40, 0, 1, 0, 0, 0, 1, 0), op(15, 0, 15, 7, 58, 0, 1, 0, 0, 1, 1, 0)),
  sound('Choir', 2, 0, 0, 0, op(6, 1, 13, 5, 18, 0, 2, 0, 0, 1, 1, 0), op(6, 1, 14, 5, 54, 0, 1, 0, 0, 1, 1, 0)),
];

/** A copy of `s` that shares nothing with it. */
export const cloneSound = (s) => ({ ...s, op: s.op.map((o) => ({ ...o })) });

/** An operator that plays nothing: the same values with attack rate 0 and output level 0. */
const silent = (o) => ({ ...o, AR: 0, OL: 0 });

/**
 * Switches `s` between two and four operators in place, as `sound_set_ops` in `src/synblast/sounds.c` does. 2 -> 4
 * builds the four-op voice as ReBeep Studio's `make_variant` does (FM becomes FM-AM with operators 3 and 4 silent; AM
 * becomes AM-AM with operator 2 moved to 4 and operators 2 and 3 silent). 4 -> 2: AM-AM keeps operators 1 and 4 as
 * AM; FM-AM and FM-FM keep operators 1 and 2 as FM; AM-FM keeps operators 1 and 2 as AM. Switching up and back down
 * gives the sound back unchanged. Does nothing when `s` already has `ops` operators.
 *
 * @param {typeof SOUNDS[number]} s
 * @param {2 | 4} ops
 * @returns {typeof SOUNDS[number]} `s`.
 */
export function setOps(s, ops) {
  if (s.ops === ops) return s;
  const [first, second, , fourth] = s.op;
  if (ops === 4) {
    const am = s.conn !== 0;
    s.conn = am ? 3 : 2;
    s.op = am ? [first, silent(first), silent(second), second] : [first, second, silent(first), silent(second)];
  } else {
    s.op = [first, s.conn === 3 ? fourth : second];
    s.conn &= 1;
  }
  s.ops = ops;
  return s;
}

/**
 * The scripted edits SYNBLAST applies under `/CHECK` to a channel's working sound when a control change 103 with the
 * edit's number arrives, a mirror of `scripted_edit` in `src/synblast/check.c`. Each sets a value, whatever it was.
 * `apply(sound, builtin)` changes `sound` in place; `builtin` is the channel's built-in sound.
 */
export const SCRIPTED_EDITS = [
  { name: 'operator 1 OL = 20', apply: (s) => { s.op[0].OL = 20; } },
  { name: 'operator 2 AR = 9', apply: (s) => { s.op[1].AR = 9; } },
  { name: 'operator 2 RR = 3', apply: (s) => { s.op[1].RR = 3; } },
  { name: 'operator 1 WAVE = 4', apply: (s) => { s.op[0].WAVE = 4; } },
  { name: 'operator 1 MULT = 3', apply: (s) => { s.op[0].MULT = 3; } },
  { name: 'FB = 6', apply: (s) => { s.fb = 6; } },
  { name: 'CONN = 1', apply: (s) => { s.conn = 1; } },
  { name: 'octave = +1', apply: (s) => { s.octave = 1; } },
  { name: 'ops = 4', apply: (s) => { setOps(s, 4); } },
  { name: 'ops = 2', apply: (s) => { setOps(s, 2); } },
  { name: 'operator 4 OL = 50 (four-op only)', apply: (s) => { if (s.ops === 4) s.op[3].OL = 50; } },
  { name: 'the built-in sound again', apply: (s, builtin) => { Object.assign(s, cloneSound(builtin)); } },
];

/**
 * A copy of `sound` with scripted edit `k` applied, or null when `k` is no edit (the engine then changes nothing).
 *
 * @param {typeof SOUNDS[number]} sound
 * @param {number} k
 * @param {typeof SOUNDS[number]} builtin The channel's built-in sound.
 */
export function applyEdit(sound, k, builtin) {
  const edit = SCRIPTED_EDITS[k];
  if (!edit) return null;
  const copy = cloneSound(sound);
  edit.apply(copy, builtin);
  return copy;
}
