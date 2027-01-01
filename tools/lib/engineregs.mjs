import { BANKS, DEFAULTS } from './banks.mjs';
import { CC_MUTE1, CC_MUTE2, CC_XFADE, KIND, PAIRS, REASON, VOICES, XFADE_CENTRE, layerVoices, noteVoices } from './enginemodel.mjs';
import { SHAPE_FOUR, cloneProgram, programShape } from './sounds.mjs';

/** The control change that makes SYNBLAST (under `/CHECK` only) store its register copy: its value is the snapshot's tag. */
export const SNAP_CC = 102;
/** The control change that applies a scripted edit to a channel's working program under `/CHECK`: its value is the edit's number. */
export const EDIT_CC = 103;
/** The tag of the snapshot SYNBLAST sends after it has silenced the chip, when it quits. */
export const QUIT_TAG = 255;
/** B0h's key-on bit. */
export const KEY_ON = 0x20;
/** An operator's registers, in the order of their first-operator addresses: 20h, 40h, 60h, 80h, E0h. */
export const OP_BASES = [0x20, 0x40, 0x60, 0x80, 0xe0];

const TL = 1;
const PAIRS_REG = 0x104;
const OP_OFFSETS = [0, 1, 2, 8, 9, 10, 16, 17, 18];
const OPERATOR_SPAN = 0x16;
const PAN_BITS = { L: 0x10, R: 0x20, C: 0x30 };
const LEVEL_MAX = 63;
const RELEASE_FASTEST = 0x0f;
const PITCH_LIFT = 108;
const OCTAVE_STEPS = 12 * 32;
const MAX_BLOCK = 7;
const FNUM_MAX = 1023;
const KSL_BITS = [0, 2, 1, 3];
const PITCH = 1;
const LEVEL = 2;
const PAN = 4;
const HEARD = 8;

/** Attenuation, in TL steps, of a velocity or a volume or expression value on the full curve: att[0] = 63, att[127] = 0. */
export const ATT = [
  63, 63, 63, 63, 63, 63, 63, 63, 63, 61, 59, 57, 55, 53, 51, 49,
  48, 47, 45, 44, 43, 42, 41, 40, 39, 38, 37, 36, 35, 34, 33, 33,
  32, 31, 31, 30, 29, 29, 28, 27, 27, 26, 26, 25, 25, 24, 24, 23,
  23, 22, 22, 21, 21, 20, 20, 19, 19, 19, 18, 18, 17, 17, 17, 16,
  16, 16, 15, 15, 14, 14, 14, 13, 13, 13, 13, 12, 12, 12, 11, 11,
  11, 10, 10, 10, 10, 9, 9, 9, 8, 8, 8, 8, 7, 7, 7, 7,
  6, 6, 6, 6, 6, 5, 5, 5, 5, 4, 4, 4, 4, 4, 3, 3,
  3, 3, 3, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 0, 0, 0,
];
/** The gentle curve, half the full one in dB: min(63, round(20 * log10(127 / x) / 0.75)), gentle[0] = 63. */
export const GENTLE = [
  63, 56, 48, 43, 40, 37, 35, 34, 32, 31, 29, 28, 27, 26, 26, 25,
  24, 23, 23, 22, 21, 21, 20, 20, 19, 19, 18, 18, 18, 17, 17, 16,
  16, 16, 15, 15, 15, 14, 14, 14, 13, 13, 13, 13, 12, 12, 12, 12,
  11, 11, 11, 11, 10, 10, 10, 10, 9, 9, 9, 9, 9, 8, 8, 8,
  8, 8, 8, 7, 7, 7, 7, 7, 7, 6, 6, 6, 6, 6, 6, 5,
  5, 5, 5, 5, 5, 5, 5, 4, 4, 4, 4, 4, 4, 4, 3, 3,
  3, 3, 3, 3, 3, 3, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2,
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0,
];
/** A program's `curve` as its table. */
const CURVES = [ATT, GENTLE];
/**
 * The level, 0 to 127 as channel volume is, of layer `layer` (0 or 1) with the crossfader at `x`: 127 in the centre and
 * on the layer's own side, falling to 0 at the far end.
 */
export function fadeLevel(x, layer) {
  if (layer === 0) return x > XFADE_CENTRE ? Math.round(((127 - x) * 127) / (127 - XFADE_CENTRE)) : 127;
  return x < XFADE_CENTRE ? Math.round((x * 127) / XFADE_CENTRE) : 127;
}

/** The F-number of C to B of MIDI octave 4. */
export const FNUM = [690, 731, 774, 820, 869, 921, 975, 517, 547, 580, 615, 651];
/** The F-number's growth over i/32 of a semitone, in 1/32768ths. */
export const BEND = [
  32768, 32827, 32887, 32946, 33005, 33065, 33125, 33185, 33245, 33305, 33365, 33425, 33486, 33546, 33607, 33667,
  33728, 33789, 33850, 33911, 33973, 34034, 34095, 34157, 34219, 34281, 34343, 34405, 34467, 34529, 34591, 34654,
];

const PARTNER = new Array(VOICES).fill(-1);
const PAIR_OF = new Array(VOICES).fill(-1);
PAIRS.forEach(([first, second], pair) => {
  PARTNER[first] = second;
  PARTNER[second] = first;
  PAIR_OF[first] = pair;
  PAIR_OF[second] = pair;
});
/** The voices a four-operator layer can start on: its pair's first, which names it. */
export const FIRST_VOICES = new Set(PAIRS.map(([first]) => first));

/** Register `base` of operator `op` (0 or 1) of voice `v` (0-17, 9 and up in bank 1). */
export const opReg = (base, v, op) => base + (v >= 9 ? 0x100 : 0) + OP_OFFSETS[v % 9] + (op ? 3 : 0);
/** A0h, B0h or C0h (`base`) of voice `v`. */
export const chReg = (base, v) => base + (v >= 9 ? 0x100 : 0) + (v % 9);

const hex3 = (reg) => `${reg.toString(16).toUpperCase().padStart(3, '0')}h`;
const hex2 = (n) => `${n.toString(16).toUpperCase().padStart(2, '0')}h`;
const CHIP_NAMES = { 0x001: 'test', 0x008: 'note select', 0x0bd: 'rhythm', [PAIRS_REG]: 'four-op pairs', 0x105: 'OPL3 mode' };

/**
 * A register as text: `143h (voice 9, second operator, 40h)`, `1B2h (voice 11, B0h)` or `104h (four-op pairs)`.
 * Voices are numbered 0-17 as the engine numbers them.
 *
 * @param {number} reg 0x000-0x1FF.
 */
export function describeRegister(reg) {
  const name = hex3(reg);
  if (CHIP_NAMES[reg]) return `${name} (${CHIP_NAMES[reg]})`;
  const bank = reg >= 0x100 ? 9 : 0;
  const low = reg & 0xff;
  for (const base of OP_BASES) {
    const offset = low - base;
    if (offset < 0 || offset >= OPERATOR_SPAN) continue;
    const second = OP_OFFSETS.indexOf(offset - 3);
    const first = OP_OFFSETS.indexOf(offset);
    if (first < 0 && second < 0) break;
    return `${name} (voice ${bank + (first < 0 ? second : first)}, ${first < 0 ? 'second' : 'first'} operator, ${hex2(base)})`;
  }
  for (const base of [0xa0, 0xb0, 0xc0]) {
    if (low >= base && low < base + 9) return `${name} (voice ${bank + low - base}, ${hex2(base)})`;
  }
  return name;
}

/** One operator's 20h, 40h, 60h, 80h and E0h values from its editor values. */
export function operatorRegs(o) {
  return [
    ((o.TREM & 1) << 7) | ((o.VIB & 1) << 6) | ((o.SUS & 1) << 5) | ((o.KSR & 1) << 4) | (o.MULT & 15),
    (KSL_BITS[o.KSL & 3] << 6) | (63 - (o.OL & 63)),
    ((o.AR & 15) << 4) | (o.DR & 15),
    ((15 - (o.SL & 15)) << 4) | (o.RR & 15),
    o.WAVE & 7,
  ];
}

/** The operators (0-3) a layer's connection sends to the output, which is what the note's loudness scales. */
export function heardOperators(layer) {
  if (layer.ops === 4) return [[3], [0, 3], [1, 3], [0, 2, 3]][layer.conn & 3];
  return layer.conn & 1 ? [0, 1] : [1];
}

/** The Frequency Multiplier values Random may give a heard operator: 1/2, 1, 2, 4 and 8, which keep the note in tune. */
export const HEARD_MULTS = [0, 1, 2, 4, 8];

/** The F-number and block of pitch `p` (1/32 semitones from `PITCH_LIFT` below note 0); the block may be outside the chip's. */
function pitchFnum(p) {
  const semitone = Math.floor(p / 32);
  const key = semitone % 12;
  let block = Math.floor(semitone / 12) - (key < 7 ? 11 : 10);
  let fnum = (FNUM[key] * BEND[p % 32] + 16384) >> 15;
  if (fnum > FNUM_MAX) {
    fnum = (fnum + 1) >> 1;
    block++;
  }
  return [fnum, block];
}

/**
 * A0h and B0h, without the key bit, of `note` on `layer` of `program`, with the part's `bend` (-8192 to 8191) at a range of
 * `range` semitones each way; a fixed-pitch program plays its own note. A note over the chip's top without its bend drops
 * the octaves that takes; a bend that then goes over stops at the top.
 */
export function pitchRegs(note, program, bend, layer, range = 2) {
  const steps = Math.floor((bend * range + 128) / 256);
  const played = program.fixed || note + program.octave * 12;
  const unbent = (played + layer.interval + PITCH_LIFT) * 32 + layer.detune;
  const dropped = Math.max(0, pitchFnum(unbent)[1] - MAX_BLOCK);
  let [fnum, block] = pitchFnum(unbent - dropped * OCTAVE_STEPS + steps);
  if (block > MAX_BLOCK) {
    block = MAX_BLOCK;
    fnum = FNUM_MAX;
  } else if (block < 0) {
    fnum = (fnum + (1 << (-block - 1))) >> -block;
    block = 0;
  }
  return [fnum & 0xff, (block << 2) | (fnum >> 8)];
}

/** The register copy as `fm_init` leaves it. */
function startImage() {
  const image = new Uint8Array(0x200);
  for (const bank of [0, 0x100]) {
    for (const base of OP_BASES) image.fill(base === OP_BASES[TL] ? 0x3f : 0, bank + base, bank + base + OPERATOR_SPAN);
  }
  image[0x105] = 0x01;
  image[0x01] = 0x20;
  return image;
}

/**
 * A second implementation of what the engine writes to the chip, run beside the event model. It keeps a
 * register image (000h-1FFh) and applies, for each message, the writes the engine makes: the effects of
 * the message's events in log order, then its controller or bend refresh of the part's sounding voices.
 * Each layer of a note is written on its own voices with its own pitch, and a cut damps every voice of the note.
 * The part's crossfader adds to each layer's attenuation, and a muted or faded-out layer's voices have no output bits.
 * `image()` is a copy of the image; `step(msg, events, model)` takes one message (null for the sensing
 * timeout's batch), the events the event model made for it, and the event model as it stands after them.
 * FREE and MARK events write nothing. A program change writes nothing but its key-offs: the part's working program becomes
 * the one the event model's `parts()` names, and the notes it left behind are never rewritten again, though a mute or a
 * crossfader end still takes their output bits, which nothing gives back.
 * The model keeps a working program for each part, starting from `programs`;
 * `edit(part, program, model)` makes `program` the part's, after the event model has made the edit's own events (and
 * `step` has applied their key-offs): it rewrites every sounding note of the part that has the new program's shape, so
 * a change of shape writes nothing for the notes it released (they keep the old shape), but brings back a note that has
 * been fading since an earlier change and matches again.
 * A note fading in another shape is left alone, by `step`'s refreshes and by `edit`.
 * The event model's shapes must be those of `programs`.
 *
 * @param {{ programs?: import('./sounds.mjs').Program[] }} [options] Each part's program; by default the Default multi.
 */
export function createRegisterModel({ programs = DEFAULTS.map((n) => BANKS[0].programs[n]) } = {}) {
  const regs = startImage();
  const working = programs.map(cloneProgram);

  const setPair = (pair, four) => {
    regs[PAIRS_REG] = four ? regs[PAIRS_REG] | (1 << pair) : regs[PAIRS_REG] & ~(1 << pair);
  };

  const keyOff = (v) => {
    regs[chReg(0xb0, v)] &= ~KEY_ON;
  };

  const writePitch = (v, part, layer, note, { bend, range }, key) => {
    const [lo, hi] = pitchRegs(note, working[part], bend, working[part].layers[layer], range);
    regs[chReg(0xa0, v)] = lo;
    regs[chReg(0xb0, v)] = hi | key;
  };

  /**
   * C0h's output bits on a voice of the part's layer `layer` (0 or 1): its position, or none while the layer is muted or
   * faded out. A one-layer program's only second voices are a removed layer's, silent when the channel is.
   */
  const outBits = (part, layer, ctl) => {
    const k = working[part].layers.length > 1 ? layer : 0;
    return ctl.mute & (1 << k) || ctl.xfade === (k ? 0 : 127) ? 0 : PAN_BITS[ctl.pan];
  };

  /**
   * Writes one layer on its voices from `v`: every operator register and C0h (`all`), or only the heard operators' TL,
   * attenuated by velocity, volume and expression on the program's curve, its trim, and the crossfader on the full curve.
   */
  const writeLayer = (v, part, layer, vel, ctl, all) => {
    const sound = working[part].layers[layer];
    const heard = heardOperators(sound);
    const { curve, trim } = working[part];
    const table = CURVES[curve];
    const attenuation = table[vel] + table[ctl.vol] + table[ctl.expr] + trim + ATT[fadeLevel(ctl.xfade, layer)];
    sound.op.forEach((o, i) => {
      const values = operatorRegs(o);
      OP_BASES.forEach((base, k) => {
        const reg = opReg(base, i < 2 ? v : PARTNER[v], i & 1);
        if (k === TL && heard.includes(i)) regs[reg] = (values[k] & 0xc0) | Math.min(LEVEL_MAX, (values[k] & 0x3f) + attenuation);
        else if (all) regs[reg] = values[k];
      });
    });
    if (!all) return;
    const feedback = (sound.fb & 7) * 2;
    const pan = outBits(part, layer, ctl);
    if (sound.ops === 4) {
      regs[chReg(0xc0, v)] = (feedback + (sound.conn & 1)) | pan;
      regs[chReg(0xc0, PARTNER[v])] = ((sound.conn >> 1) & 1) | pan;
    } else {
      regs[chReg(0xc0, v)] = (feedback + (sound.conn ? 1 : 0)) | pan;
    }
  };

  const setOut = (v, bits) => {
    regs[chReg(0xc0, v)] = (regs[chReg(0xc0, v)] & 0x0f) | bits;
  };

  /**
   * A mute or a crossfader end on every voice of the part, those fading in an old shape or left behind too: a sounding
   * voice keeps its position, and a removed layer's or a left-behind note's is only ever silenced.
   */
  const setHeard = (voices, part, ctl) => voices.forEach((voice, v) => {
    if (voice.state === 'free' || voice.part !== part) return;
    const bits = outBits(part, voice.layer, ctl);
    if (bits && (regs[chReg(0xc0, v)] & 0x30 || voice.removed || voice.leftBehind)) return;
    setOut(v, bits);
  });

  const noteOn = (e, vel, ctl) => {
    const fresh = e.cause !== REASON.REUSE;
    layerVoices(e).forEach((v, layer) => {
      if (fresh && PAIR_OF[v] >= 0) setPair(PAIR_OF[v], Boolean(e.shape & (SHAPE_FOUR << layer)));
      writeLayer(v, e.part, layer, vel, ctl, fresh);
      writePitch(v, e.part, layer, e.note, ctl, KEY_ON);
    });
  };

  /** A cut note's voices: the fastest release on both operators, then key off. */
  const damp = (e) => {
    for (const v of noteVoices(e)) {
      for (const op of [0, 1]) regs[opReg(0x80, v, op)] |= RELEASE_FASTEST;
      keyOff(v);
    }
  };

  /** Whether `v` is a layer's first voice of a note of `part`, held or fading, in the shape the part's program has now and not left behind. */
  const rewritable = (voice, v, part) => voice.state !== 'free' && voice.part === part && !voice.leftBehind
    && (!voice.four || FIRST_VOICES.has(v)) && voice.shape === programShape(working[part]);

  /** What a message rewrites for the part's sounding notes, held or fading: on each layer's first voice, and the output bits of every voice for a mute or the crossfader. */
  const refresh = (msg, voices, parts) => {
    if (!msg || msg.kind !== 'channel') return;
    const part = msg.status & 0x0f;
    let what = 0;
    if ((msg.status & 0xf0) === 0xe0) what = PITCH;
    else if ((msg.status & 0xf0) === 0xb0) {
      if ((msg.d0 === CC_XFADE || msg.d0 === CC_MUTE2) && working[part].layers.length < 2) return;
      what = { 6: PITCH, 7: LEVEL, 11: LEVEL, 10: PAN, [CC_XFADE]: LEVEL | HEARD, [CC_MUTE1]: HEARD, [CC_MUTE2]: HEARD, 121: PITCH | LEVEL }[msg.d0] ?? 0;
    }
    if (!what) return;
    const ctl = parts[part];
    voices.forEach((voice, v) => {
      if (!rewritable(voice, v, part)) return;
      if (what & PITCH) writePitch(v, part, voice.layer, voice.note, ctl, regs[chReg(0xb0, v)] & KEY_ON);
      if (what & LEVEL) writeLayer(v, part, voice.layer, voice.vel, ctl, false);
      if (what & PAN) {
        const bits = outBits(part, voice.layer, ctl);
        setOut(v, bits);
        if (voice.four) setOut(PARTNER[v], bits);
      }
    });
    if (what & HEARD) setHeard(voices, part, ctl);
  };

  return {
    image: () => Uint8Array.from(regs),

    step(msg, events, model) {
      const voices = model.voices();
      const parts = model.parts();
      for (const e of events) {
        if (e.kind === KIND.ON) noteOn(e, voices[e.voice].vel, parts[e.part]);
        else if (e.kind === KIND.OFF) layerVoices(e).forEach(keyOff);
        else if (e.kind === KIND.CUT) damp(e);
      }
      if (msg?.kind === 'channel' && (msg.status & 0xf0) === 0xc0) {
        const part = msg.status & 0x0f;
        working[part] = cloneProgram(BANKS[parts[part].bank].programs[parts[part].pgm]);
      }
      refresh(msg, voices, parts);
    },

    edit(part, program, model) {
      const dropped = working[part].layers.length > 1 && program.layers.length < 2;
      working[part] = cloneProgram(program);
      const voices = model.voices();
      const ctl = model.parts()[part];
      voices.forEach((voice, v) => {
        if (!rewritable(voice, v, part)) return;
        writeLayer(v, part, voice.layer, voice.vel, ctl, true);
        writePitch(v, part, voice.layer, voice.note, ctl, regs[chReg(0xb0, v)] & KEY_ON);
      });
      // The crossfader went back to the centre and a muted channel silences the removed layer's voices too.
      if (dropped) setHeard(voices, part, ctl);
    },
  };
}
