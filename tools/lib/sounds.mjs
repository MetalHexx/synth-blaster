/** One operator's editor values, as `src/synblast/sounds.c` stores them (never registers). */
const op = (AR, DR, SL, RR, OL, KSL, MULT, WAVE, TREM, VIB, SUS, KSR) => ({ AR, DR, SL, RR, OL, KSL, MULT, WAVE, TREM, VIB, SUS, KSR });

/** `conn`: 2-op 0 = FM, 1 = AM; 4-op 0 = FM-FM, 1 = AM-FM, 2 = FM-AM, 3 = AM-AM. `ops` is 2 or 4, and `op` holds that many operators. */
const sound = (name, ops, transpose, conn, fb, ...operators) => ({ name, ops, transpose, conn, fb, op: operators });

/** The 16 built-in sounds, a mirror of `src/synblast/sounds.c`: channel n plays `SOUNDS[n]`. */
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
  sound('Sub Bass', 2, -12, 1, 1, op(9, 0, 3, 6, 51, 0, 0, 0, 0, 0, 1, 1), op(6, 6, 5, 8, 58, 0, 1, 5, 1, 0, 1, 0)),
  sound('Marimba', 2, 0, 0, 0, op(15, 10, 0, 9, 30, 0, 4, 0, 0, 0, 0, 0), op(15, 6, 0, 8, 62, 0, 1, 0, 0, 0, 0, 0)),
  sound('Flute', 2, 0, 0, 0, op(9, 0, 15, 6, 12, 0, 1, 0, 0, 0, 1, 0), op(10, 0, 15, 6, 56, 0, 1, 0, 0, 1, 1, 0)),
  sound('Saw Lead', 2, 0, 0, 7, op(15, 0, 15, 7, 40, 0, 1, 0, 0, 0, 1, 0), op(15, 0, 15, 7, 58, 0, 1, 0, 0, 1, 1, 0)),
  sound('Choir', 2, 0, 0, 0, op(6, 1, 13, 5, 18, 0, 2, 0, 0, 1, 1, 0), op(6, 1, 14, 5, 54, 0, 1, 0, 0, 1, 1, 0)),
];
