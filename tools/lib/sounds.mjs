/** What a layer just added is detuned by, in steps of 1/32 semitone. */
export const DETUNE_ADDED = 3;
/** `programShape`'s bits: layer 1 is four-operator (layer 2's bit is `SHAPE_FOUR << 1`), and the program has two layers. */
export const SHAPE_FOUR = 1;
export const SHAPE_LAYERED = 4;

/**
 * A program as SYNBLAST holds it (`program_t`); the factory banks' are in `banks.mjs`.
 *
 * @typedef {object} Program
 * @property {string} name At most 16 characters.
 * @property {number} octave -4 to +3, added to every note in whole octaves, on every layer.
 * @property {number} fixed The MIDI note the program plays on every key, or 0.
 * @property {Layer[]} layers One or two.
 * @property {0 | 1} curve How it answers velocity, volume and expression: 0 SYNBLAST's own curve, 1 the gentle one.
 * @property {number} trim How far its bank or kit is turned down, in total level steps of 0.75 dB.
 */

/**
 * One layer of a program. `detune` (1/32 semitones) and `interval` (semitones) are added to this layer's pitch. `conn`:
 * 2-op 0 = FM, 1 = AM; 4-op 0 = FM-FM, 1 = AM-FM, 2 = FM-AM, 3 = AM-AM. `ops` is 2 or 4, and `op` holds that many
 * operators, each `{ AR, DR, SL, RR, OL, KSL, MULT, WAVE, TREM, VIB, SUS, KSR }` in editor values (never registers).
 *
 * @typedef {{ ops: 2 | 4, detune: number, interval: number, conn: number, fb: number, op: Record<string, number>[] }} Layer
 */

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
 * @param {Layer} layer
 * @param {2 | 4} ops
 * @returns {Layer} `layer`.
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

/** The operators (0-3) a layer's connection sends to the output, which is what the note's loudness scales. */
export function heardOperators(layer) {
  if (layer.ops === 4) return [[3], [0, 3], [1, 3], [0, 2, 3]][layer.conn & 3];
  return layer.conn & 1 ? [0, 1] : [1];
}

/** The operators of `p` that are heard and ever sound (an attack rate above 0), of every layer. */
const sounding = (p) => p.layers.flatMap((layer) => heardOperators(layer).map((k) => layer.op[k])).filter((o) => o.AR);

/** Whether a drum with the sound `p` dies away by itself, as `program_rings` says: no sounding operator has Sustained on. */
export const programRings = (p) => sounding(p).every((o) => !o.SUS);

/** 48 dB of an envelope phase at rate 1-15, in sixteenths of a 55 ms tick: a quarter of 39.3 s / 2^(rate-1). */
const phaseTime = (rate) => 5716 >> rate;

/** One operator's attack, decay to Sustain Level and release from there to 48 dB down; `Infinity` at a rate of 0. */
function ringTime(o) {
  // Sustain Level is stored so that bigger means louder, in 3 dB steps; 16 of them are 48 dB, and the last is the chip's 93.
  const level = o.SL === 0 ? 16 : 15 - o.SL;
  const phase = (rate, steps) => (steps === 0 ? 0 : rate === 0 ? Infinity : (phaseTime(rate) * steps) >> 4);
  return phaseTime(o.AR) + phase(o.DR, level) + phase(o.RR, 16 - level);
}

/** The ticks from the strike of a ringing drum to silence, 1 to 255, as `program_ring_ticks` works them out. */
export const programRingTicks = (p) => Math.min(255, Math.ceil(Math.max(1, ...sounding(p).map(ringTime)) / 16));

/** An edit of layer 2: nothing on a one-layer program. */
const onSecond = (apply) => (p) => {
  if (p.layers[1]) apply(p.layers[1]);
};

/**
 * The scripted edits SYNBLAST applies under `/CHECK` to a channel's working program when a control change 103 with the
 * edit's number arrives, a mirror of `scripted_edit` in `src/synblast/check.c`. Each sets a value, whatever it was.
 * `apply(program, picked)` changes `program` in place; `picked` is the program the channel last picked, as its bank holds
 * it, or on a drum channel the factory drum. Edits 0 to 10 change layer 1 (7 the program's octave), and 14 to 17 layer 2;
 * 18 turns Sustained on on an operator of layer 1 that is always heard, so that a drum no longer rings.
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
  { name: 'the picked program again', apply: (p, picked) => { Object.assign(p, cloneProgram(picked)); } },
  { name: 'add layer 2', apply: (p) => { addLayer(p); } },
  { name: 'remove layer 2', apply: (p) => { removeLayer(p); } },
  { name: 'layer 2 detune = -7', apply: onSecond((l) => { l.detune = -7; }) },
  { name: 'layer 2 interval = +7', apply: onSecond((l) => { l.interval = 7; }) },
  { name: 'layer 2 ops = 4', apply: onSecond((l) => { setOps(l, 4); }) },
  { name: 'layer 2 operator 2 OL = 40', apply: onSecond((l) => { l.op[1].OL = 40; }) },
  { name: 'the last operator SUS = 1', apply: (p) => { p.layers[0].op[p.layers[0].ops - 1].SUS = 1; } },
];

/**
 * A copy of `program` with scripted edit `k` applied, or null when `k` is no edit (the engine then changes nothing).
 *
 * @param {Program} program
 * @param {number} k
 * @param {Program} picked The program the channel last picked, as its bank holds it.
 */
export function applyEdit(program, k, picked) {
  const edit = SCRIPTED_EDITS[k];
  if (!edit) return null;
  const copy = cloneProgram(program);
  edit.apply(copy, picked);
  return copy;
}
