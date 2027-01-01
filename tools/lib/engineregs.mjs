import { BANKS, DEFAULTS } from './banks.mjs';
import { CC_MUTE1, CC_MUTE2, CC_XFADE, KIND, PAIRS, REASON, VOICES, XFADE_CENTRE, layerVoices, noteVoices } from './enginemodel.mjs';
import { SHAPE_FOUR, SHAPE_LAYERED, cloneProgram, heardOperators, programShape } from './sounds.mjs';

export { heardOperators };

/** The control change that makes SYNBLAST (under `/CHECK` only) store its register copy: its value is the snapshot's tag. */
export const SNAP_CC = 102;
/** The control change that applies a scripted edit to a channel's working program under `/CHECK`: its value is the edit's number. */
export const EDIT_CC = 103;
/** The control change that names the drum of a channel a scripted edit works on, and the key it works on until then. */
export const DRUM_KEY_CC = 104;
export const DRUM_KEY = 36;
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
 * MARK events write nothing. A program change writes nothing but its key-offs: the part's working program becomes
 * the one the event model's `parts()` names, and the notes it left behind are never rewritten again, though a mute or a
 * crossfader end still takes their output bits, which nothing gives back.
 * The model keeps a working program for each part's normal side, starting from `programs`; a drum's program is the event
 * model's `drum(part, key)`. A drum takes no bend or octave, and one that rings keeps its key bit when it is released:
 * `free(event, model)`, called before the event model frees the note, keys it off.
 * `edit(part, program, model)` makes `program` the part's, after the event model has made the edit's own events (and
 * `step` has applied their key-offs): it rewrites every sounding note of the part that has the new program's shape, so
 * a change of shape writes nothing for the notes it released (they keep the old shape), but brings back a note that has
 * been fading since an earlier change and matches again. `editDrum(part, key, was, model)` does the same for the notes of
 * one drum, `was` being its program before; a released one that no longer rings is keyed off.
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

  /** The program a note that is not left behind reads: its part's, or for a drum the drum on its key. */
  const programOf = (voice, model) => (voice.drum ? model.drum(voice.part, voice.note) : working[voice.part]);

  /** The layer count a note's mix goes by: its program's now, or on drums, for a note left behind, its own. */
  const mixLayers = (voice, ctl, model) => {
    if (!ctl.drums) return working[voice.part].layers.length;
    if (voice.leftBehind) return voice.shape & SHAPE_LAYERED ? 2 : 1;
    return model.drum(voice.part, voice.note).layers.length;
  };

  const writePitch = (v, program, layer, voice, { bend, range }, key) => {
    const played = voice.drum ? { ...program, octave: 0 } : program;
    const [lo, hi] = pitchRegs(voice.note, played, voice.drum ? 0 : bend, program.layers[layer], range);
    regs[chReg(0xa0, v)] = lo;
    regs[chReg(0xb0, v)] = hi | key;
  };

  /**
   * C0h's output bits on a voice of layer `layer` (0 or 1) of a note whose mix goes by `layers` layers: the part's
   * position, or none while the layer is muted or faded out. The crossfader does nothing to one layer, whose only second
   * voices are a removed layer's, silent when the channel is.
   */
  const outBits = (layers, layer, ctl) => {
    const k = layers > 1 ? layer : 0;
    return ctl.mute & (1 << k) || (layers > 1 && ctl.xfade === (k ? 0 : 127)) ? 0 : PAN_BITS[ctl.pan];
  };

  /**
   * Writes one layer of `program` on its voices from `v`: every operator register and C0h (`all`), or only the heard
   * operators' TL, attenuated by velocity, volume and expression on the program's curve, its trim, and on a two-layer
   * program the crossfader on the full curve.
   */
  const writeLayer = (v, program, layer, vel, ctl, all) => {
    const sound = program.layers[layer];
    const heard = heardOperators(sound);
    const { curve, trim, layers } = program;
    const table = CURVES[curve];
    const faded = layers.length > 1 ? ATT[fadeLevel(ctl.xfade, layer)] : 0;
    const attenuation = table[vel] + table[ctl.vol] + table[ctl.expr] + trim + faded;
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
    const pan = outBits(layers.length, layer, ctl);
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
  const setHeard = (voices, part, ctl, model) => voices.forEach((voice, v) => {
    if (voice.state === 'free' || voice.part !== part) return;
    const bits = outBits(mixLayers(voice, ctl, model), voice.layer, ctl);
    if (bits && (regs[chReg(0xc0, v)] & 0x30 || voice.removed || voice.leftBehind)) return;
    setOut(v, bits);
  });

  const noteOn = (e, voice, ctl, model) => {
    const fresh = e.cause !== REASON.REUSE;
    const program = programOf(voice, model);
    layerVoices(e).forEach((v, layer) => {
      if (fresh && PAIR_OF[v] >= 0) setPair(PAIR_OF[v], Boolean(e.shape & (SHAPE_FOUR << layer)));
      writeLayer(v, program, layer, voice.vel, ctl, fresh);
      writePitch(v, program, layer, voice, ctl, KEY_ON);
    });
  };

  /** A cut note's voices: the fastest release on both operators, then key off. */
  const damp = (e) => {
    for (const v of noteVoices(e)) {
      for (const op of [0, 1]) regs[opReg(0x80, v, op)] |= RELEASE_FASTEST;
      keyOff(v);
    }
  };

  /** Whether `v` is a layer's first voice of a note of `part`, held or fading, in the shape its program has now and not left behind. */
  const rewritable = (voice, v, part, model) => voice.state !== 'free' && voice.part === part && !voice.leftBehind
    && (!voice.four || FIRST_VOICES.has(v)) && voice.shape === programShape(programOf(voice, model));

  /** What a message rewrites for the part's sounding notes, held or fading: on each layer's first voice, and the output bits of every voice for a mute or the crossfader. */
  const refresh = (msg, voices, parts, model) => {
    if (!msg || msg.kind !== 'channel') return;
    const part = msg.status & 0x0f;
    let what = 0;
    if ((msg.status & 0xf0) === 0xe0) what = PITCH;
    else if ((msg.status & 0xf0) === 0xb0) {
      if (!parts[part].drums && (msg.d0 === CC_XFADE || msg.d0 === CC_MUTE2) && working[part].layers.length < 2) return;
      what = { 6: PITCH, 7: LEVEL, 11: LEVEL, 10: PAN, [CC_XFADE]: LEVEL | HEARD, [CC_MUTE1]: HEARD, [CC_MUTE2]: HEARD, 121: PITCH | LEVEL }[msg.d0] ?? 0;
    }
    if (!what) return;
    const ctl = parts[part];
    if (ctl.drums) what &= ~PITCH;
    voices.forEach((voice, v) => {
      if (!rewritable(voice, v, part, model)) return;
      const program = programOf(voice, model);
      if (what & PITCH) writePitch(v, program, voice.layer, voice, ctl, regs[chReg(0xb0, v)] & KEY_ON);
      if (what & LEVEL) writeLayer(v, program, voice.layer, voice.vel, ctl, false);
      if (what & PAN) {
        const bits = outBits(program.layers.length, voice.layer, ctl);
        setOut(v, bits);
        if (voice.four) setOut(PARTNER[v], bits);
      }
    });
    if (what & HEARD) setHeard(voices, part, ctl, model);
  };

  /** Every register of the sounding notes of `part` (with `key`, that drum's) that are in shape, after an edit. */
  const rewrite = (part, key, voices, ctl, model) => voices.forEach((voice, v) => {
    if (!rewritable(voice, v, part, model) || (key !== null && voice.note !== key)) return;
    const program = programOf(voice, model);
    // A released drum that no longer rings is keyed off; any other voice keeps its key bit.
    const keyBit = voice.drum && voice.state === 'released' && !voice.rings ? 0 : regs[chReg(0xb0, v)] & KEY_ON;
    writeLayer(v, program, voice.layer, voice.vel, ctl, true);
    writePitch(v, program, voice.layer, voice, ctl, keyBit);
  });

  return {
    image: () => Uint8Array.from(regs),

    step(msg, events, model) {
      const voices = model.voices();
      const parts = model.parts();
      for (const e of events) {
        if (e.kind === KIND.ON) noteOn(e, voices[e.voice], parts[e.part], model);
        else if (e.kind === KIND.OFF) {
          if (!voices[e.voice].rings) layerVoices(e).forEach(keyOff);
        } else if (e.kind === KIND.CUT) damp(e);
      }
      if (msg?.kind === 'channel' && (msg.status & 0xf0) === 0xc0) {
        const part = msg.status & 0x0f;
        if (!parts[part].drums) working[part] = cloneProgram(BANKS[parts[part].bank].programs[parts[part].pgm]);
      }
      refresh(msg, voices, parts, model);
    },

    free(event, model) {
      const note = model.noteAt(event.voice);
      if (note?.rings && note.voice === event.voice) layerVoices(note).forEach(keyOff);
    },

    edit(part, program, model) {
      const dropped = working[part].layers.length > 1 && program.layers.length < 2;
      working[part] = cloneProgram(program);
      const ctl = model.parts()[part];
      if (ctl.drums) return;
      const voices = model.voices();
      rewrite(part, null, voices, ctl, model);
      // The crossfader went back to the centre and a muted channel silences the removed layer's voices too.
      if (dropped) setHeard(voices, part, ctl, model);
    },

    editDrum(part, key, was, model) {
      const ctl = model.parts()[part];
      if (!ctl.drums) return;
      const voices = model.voices();
      rewrite(part, key, voices, ctl, model);
      if (was.layers.length > 1 && model.drum(part, key).layers.length < 2) setHeard(voices, part, ctl, model);
    },
  };
}
