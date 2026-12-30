/** One operator's editor values, as `src/synblast/sounds.c` stores them (never registers). */
const op = (AR, DR, SL, RR, OL, KSL, MULT, WAVE, TREM, VIB, SUS, KSR) => ({ AR, DR, SL, RR, OL, KSL, MULT, WAVE, TREM, VIB, SUS, KSR });

/** What a layer just added is detuned by, in steps of 1/32 semitone. */
export const DETUNE_ADDED = 3;
/** `programShape`'s bits: layer 1 is four-operator (layer 2's bit is `SHAPE_FOUR << 1`), and the program has two layers. */
export const SHAPE_FOUR = 1;
export const SHAPE_LAYERED = 4;

/**
 * One layer of a built-in program: `{ ops, detune, interval, conn, fb, op }`. `detune` (1/32 semitones) and `interval`
 * (semitones) are added to this layer's pitch. `conn`: 2-op 0 = FM, 1 = AM; 4-op 0 = FM-FM, 1 = AM-FM, 2 = FM-AM,
 * 3 = AM-AM. `ops` is 2 or 4, and `op` holds that many operators.
 */
const layer = (ops, detune, interval, conn, fb, ...operators) => ({ ops, detune, interval, conn, fb, op: operators });
/**
 * A built-in program, `{ name, octave, fixed, layers }` with one or two layers. `octave` (-4 to +3) is added to every
 * note, in whole octaves, on every layer. `fixed` is the MIDI note a program plays on every key, or 0: no built-in has one.
 */
const layered = (name, octave, ...layers) => ({ name, octave, fixed: 0, layers });
/** A built-in program of one layer, neither detuned nor at an interval. */
const program = (name, ops, octave, conn, fb, ...operators) => layered(name, octave, layer(ops, 0, 0, conn, fb, ...operators));

/** The 16 built-in programs, a mirror of `src/synblast/sounds.c`: channel n starts with `PROGRAMS[n]`. */
export const PROGRAMS = [
  program('Grand Piano', 2, 0, 0, 3, op(15, 6, 8, 6, 40, 1, 1, 0, 0, 0, 0, 1), op(15, 4, 4, 6, 63, 1, 1, 0, 0, 0, 0, 1)),
  program('Finger Bass', 2, 0, 0, 4, op(15, 7, 6, 7, 34, 0, 1, 0, 0, 0, 0, 0), op(15, 5, 5, 8, 58, 0, 1, 0, 0, 0, 0, 0)),
  layered('Warm Strings', 0,
    layer(4, 0, 0, 1, 2, op(7, 2, 13, 4, 45, 0, 1, 0, 0, 1, 1, 0), op(8, 3, 12, 4, 28, 0, 1, 0, 0, 1, 1, 0), op(8, 3, 12, 5, 30, 0, 2, 0, 0, 0, 1, 0), op(8, 2, 14, 4, 58, 0, 1, 0, 0, 1, 1, 0)),
    layer(2, 4, 0, 0, 1, op(5, 2, 13, 4, 24, 0, 1, 0, 0, 1, 1, 0), op(5, 2, 14, 4, 50, 0, 1, 0, 0, 0, 1, 0))),
  program('Jazz Electric', 4, 0, 2, 5, op(12, 11, 0, 13, 3, 0, 3, 0, 0, 0, 0, 1), op(10, 2, 14, 1, 62, 0, 1, 0, 0, 1, 0, 1), op(11, 5, 7, 4, 32, 2, 5, 5, 0, 0, 1, 1), op(13, 8, 14, 12, 57, 2, 0, 0, 1, 0, 0, 0)),
  program('Drawbar Organ', 2, 0, 1, 1, op(15, 0, 15, 6, 50, 0, 1, 0, 0, 0, 1, 0), op(15, 0, 15, 6, 50, 0, 2, 0, 0, 1, 1, 0)),
  program('Square Lead', 2, 0, 0, 0, op(15, 0, 15, 7, 20, 0, 1, 0, 0, 0, 1, 0), op(15, 0, 15, 7, 52, 0, 1, 6, 0, 1, 1, 0)),
  program('Soft Pad', 2, 0, 0, 1, op(5, 3, 12, 4, 22, 0, 1, 0, 0, 1, 1, 0), op(5, 2, 14, 4, 56, 0, 1, 0, 0, 1, 1, 0)),
  program('Bell', 2, 0, 1, 4, op(15, 4, 5, 8, 53, 1, 6, 3, 0, 0, 0, 0), op(13, 2, 11, 5, 51, 2, 1, 6, 1, 0, 0, 1)),
  program('Pluck', 2, 0, 0, 2, op(15, 9, 0, 8, 36, 0, 2, 0, 0, 0, 0, 0), op(15, 7, 0, 8, 60, 0, 1, 0, 0, 0, 0, 0)),
  program('Brass', 2, 0, 0, 5, op(12, 2, 12, 7, 40, 0, 1, 0, 0, 0, 1, 0), op(10, 1, 14, 7, 60, 0, 1, 0, 0, 0, 1, 0)),
  program('Clavinet', 2, 0, 0, 4, op(15, 8, 4, 9, 44, 0, 3, 2, 0, 0, 0, 0), op(15, 8, 3, 9, 58, 0, 1, 0, 0, 0, 0, 0)),
  program('Sub Bass', 2, -1, 1, 1, op(9, 0, 3, 6, 51, 0, 0, 0, 0, 0, 1, 1), op(6, 6, 5, 8, 58, 0, 1, 5, 1, 0, 1, 0)),
  program('Marimba', 2, 0, 0, 0, op(15, 10, 0, 9, 30, 0, 4, 0, 0, 0, 0, 0), op(15, 6, 0, 8, 62, 0, 1, 0, 0, 0, 0, 0)),
  program('Flute', 2, 0, 0, 0, op(9, 0, 15, 6, 12, 0, 1, 0, 0, 0, 1, 0), op(10, 0, 15, 6, 56, 0, 1, 0, 0, 1, 1, 0)),
  program('Saw Lead', 2, 0, 0, 7, op(15, 0, 15, 7, 40, 0, 1, 0, 0, 0, 1, 0), op(15, 0, 15, 7, 58, 0, 1, 0, 0, 1, 1, 0)),
  // "Pad 4 (choir)", instrument 92 of GENMIDI.op2 from DMXOPL by Sneakernets (MIT).
  layered('Choir Pad', 0,
    layer(2, 0, 0, 0, 1, op(7, 0, 15, 4, 38, 2, 0, 2, 1, 1, 1, 0), op(8, 1, 14, 4, 60, 0, 1, 1, 0, 1, 1, 0)),
    layer(2, 5, 0, 0, 3, op(6, 0, 15, 4, 32, 2, 1, 1, 1, 1, 1, 0), op(8, 1, 14, 4, 60, 1, 1, 2, 0, 1, 1, 0))),
];

/** A copy of `p` that shares nothing with it. */
export const cloneProgram = (p) => ({ ...p, layers: p.layers.map((l) => ({ ...l, op: l.op.map((o) => ({ ...o })) })) });

/** An operator that plays nothing: the same values with attack rate 0 and output level 0. */
const silent = (o) => ({ ...o, AR: 0, OL: 0 });

/**
 * Switches a layer between two and four operators in place, as `layer_set_ops` in `src/synblast/sounds.c` does. 2 -> 4
 * builds the four-op voice as ReBeep Studio's `make_variant` does (FM becomes FM-AM with operators 3 and 4 silent; AM
 * becomes AM-AM with operator 2 moved to 4 and operators 2 and 3 silent). 4 -> 2: AM-AM keeps operators 1 and 4 as
 * AM; FM-AM and FM-FM keep operators 1 and 2 as FM; AM-FM keeps operators 1 and 2 as AM. Switching up and back down
 * gives the layer back unchanged. Does nothing when `layer` already has `ops` operators.
 *
 * @param {typeof PROGRAMS[number]['layers'][number]} layer
 * @param {2 | 4} ops
 * @returns {typeof PROGRAMS[number]['layers'][number]} `layer`.
 */
export function setOps(layer, ops) {
  if (layer.ops === ops) return layer;
  const [first, second, , fourth] = layer.op;
  if (ops === 4) {
    const am = layer.conn !== 0;
    layer.conn = am ? 3 : 2;
    layer.op = am ? [first, silent(first), silent(second), second] : [first, second, silent(first), silent(second)];
  } else {
    layer.op = [first, layer.conn === 3 ? fourth : second];
    layer.conn &= 1;
  }
  layer.ops = ops;
  return layer;
}

/** Gives `p` a second layer, a copy of its first, at its interval, detuned by `DETUNE_ADDED`; nothing when it has two. Returns `p`. */
export function addLayer(p) {
  if (p.layers.length === 1) {
    const [copy] = cloneProgram(p).layers;
    p.layers.push({ ...copy, detune: DETUNE_ADDED });
  }
  return p;
}

/** Takes `p`'s second layer away; nothing when it has one. Returns `p`. */
export function removeLayer(p) {
  p.layers.length = 1;
  return p;
}

/** The shape a note of `p` has, fixed when it starts: `SHAPE_FOUR` and `SHAPE_LAYERED` bits, as `program_shape` gives. */
export function programShape(p) {
  const [first, second] = p.layers;
  const shape = first.ops === 4 ? SHAPE_FOUR : 0;
  if (!second) return shape;
  return shape | SHAPE_LAYERED | (second.ops === 4 ? SHAPE_FOUR << 1 : 0);
}

/** An edit of layer 2: nothing on a one-layer program. */
const onSecond = (apply) => (p) => {
  if (p.layers[1]) apply(p.layers[1]);
};

/**
 * The scripted edits SYNBLAST applies under `/CHECK` to a channel's working program when a control change 103 with the
 * edit's number arrives, a mirror of `scripted_edit` in `src/synblast/check.c`. Each sets a value, whatever it was.
 * `apply(program, builtin)` changes `program` in place; `builtin` is the channel's built-in program. Edits 0 to 10 change
 * layer 1 (7 the program's octave), and 14 to 17 layer 2.
 */
export const SCRIPTED_EDITS = [
  { name: 'operator 1 OL = 20', apply: (p) => { p.layers[0].op[0].OL = 20; } },
  { name: 'operator 2 AR = 9', apply: (p) => { p.layers[0].op[1].AR = 9; } },
  { name: 'operator 2 RR = 3', apply: (p) => { p.layers[0].op[1].RR = 3; } },
  { name: 'operator 1 WAVE = 4', apply: (p) => { p.layers[0].op[0].WAVE = 4; } },
  { name: 'operator 1 MULT = 3', apply: (p) => { p.layers[0].op[0].MULT = 3; } },
  { name: 'FB = 6', apply: (p) => { p.layers[0].fb = 6; } },
  { name: 'CONN = 1', apply: (p) => { p.layers[0].conn = 1; } },
  { name: 'octave = +1', apply: (p) => { p.octave = 1; } },
  { name: 'ops = 4', apply: (p) => { setOps(p.layers[0], 4); } },
  { name: 'ops = 2', apply: (p) => { setOps(p.layers[0], 2); } },
  { name: 'operator 4 OL = 50 (four-op only)', apply: (p) => { if (p.layers[0].ops === 4) p.layers[0].op[3].OL = 50; } },
  { name: 'the built-in program again', apply: (p, builtin) => { Object.assign(p, cloneProgram(builtin)); } },
  { name: 'add layer 2', apply: (p) => { addLayer(p); } },
  { name: 'remove layer 2', apply: (p) => { removeLayer(p); } },
  { name: 'layer 2 detune = -7', apply: onSecond((l) => { l.detune = -7; }) },
  { name: 'layer 2 interval = +7', apply: onSecond((l) => { l.interval = 7; }) },
  { name: 'layer 2 ops = 4', apply: onSecond((l) => { setOps(l, 4); }) },
  { name: 'layer 2 operator 2 OL = 40', apply: onSecond((l) => { l.op[1].OL = 40; }) },
];

/**
 * A copy of `program` with scripted edit `k` applied, or null when `k` is no edit (the engine then changes nothing).
 *
 * @param {typeof PROGRAMS[number]} program
 * @param {number} k
 * @param {typeof PROGRAMS[number]} builtin The channel's built-in program.
 */
export function applyEdit(program, k, builtin) {
  const edit = SCRIPTED_EDITS[k];
  if (!edit) return null;
  const copy = cloneProgram(program);
  edit.apply(copy, builtin);
  return copy;
}
