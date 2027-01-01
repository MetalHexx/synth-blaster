import { BANKS } from './banks.mjs';
import { CC_DRUMS, CC_MUTE1, CC_MUTE2, CC_XFADE, VOICES, XFADE_CENTRE } from './enginemodel.mjs';
import { DRUM_KEY_CC, EDIT_CC, SNAP_CC } from './engineregs.mjs';
import { parseMidi } from './midiparse.mjs';
import { CABLE_BYTES_PER_SECOND, testSet } from './midiset.mjs';

/** The cable carries one F8h about every this many bytes: about 120 BPM at cable speed. */
const CLOCK_BYTES = 64;
/** While notes are held, the `sensing` part sends an FEh about every this many bytes. */
const SENSING_GAP_BYTES = 100;
const SENSING_COUNT = 30;
const LONG_SYSEX_BYTES = 4096;

/**
 * What the cable set puts on each channel (bank and number from 0) before it plays. Channel 4 takes a four-operator
 * program (F3), channels 3 and 16 two two-operator layers (F1), channels 7 and 8 a slow fade, the rest one two-operator
 * layer (F2).
 */
export const LINEUP = [
  { bank: 1, number: 24 }, // Nylon Guitar: no envelope value is 0, so the key script's Left then Right gives it back
  { bank: 1, number: 33 }, // Finger Bass
  { bank: 0, number: 49 }, // Slow Strings
  { bank: 2, number: 4 }, // Electric Piano 1
  { bank: 1, number: 16 }, // Drawbar Organ
  { bank: 1, number: 80 }, // Square Lead
  { bank: 1, number: 89 }, // Warm Pad
  { bank: 1, number: 19 }, // Church Organ
  { bank: 1, number: 45 }, // Pizzicato
  { bank: 1, number: 61 }, // Brass Section
  { bank: 1, number: 7 }, // Clavinet
  { bank: 1, number: 38 }, // Synth Bass 1
  { bank: 1, number: 12 }, // Marimba
  { bank: 1, number: 73 }, // Flute
  { bank: 1, number: 81 }, // Saw Lead
  { bank: 0, number: 91 }, // Choir Pad
];
/**
 * The channels (from 0) the set plays four-operator notes on: channel 4 by its program, channel 3 once scripted edit 8 has
 * switched its first layer, as no bank holds a four- plus two-operator program.
 */
export const FOUR_OP_PARTS = [2, 3];
const [STRINGS] = FOUR_OP_PARTS;
/** Channel 10 (from 0), which starts on drums. */
const DRUMS = 9;
/** The channel the `steal` part fills: a two-op sound with a slow fade. */
const SLOW = 6;
/** How many layers the line-up's program on `ch` has. */
const layersOf = (ch) => BANKS[LINEUP[ch].bank].programs[LINEUP[ch].number].layers;
/** The channels whose line-up programs have two layers. */
const TWO_LAYER_PARTS = LINEUP.flatMap((_, ch) => (layersOf(ch).length > 1 ? [ch] : []));
const FILL_BASE = 36;
const CHURN_BASE = 64;
const CHURN_NOTES = 56;
const CHURN_STRIKES = 2400;
const FINAL_BASE = 20;
const SWEEP_STEP = 32;
/** Channels (from 0) that hold notes through the sensing timeout; a four-op and a layered one are among them. */
const SENSING_CHANNELS = [0, 1, 2, 3, 4];

const msg = (...bytes) => Buffer.from(bytes);
const noteOn = (ch, note, velocity = 100) => msg(0x90 | ch, note, velocity);
const noteOff = (ch, note) => msg(0x80 | ch, note, 0x40);
const control = (ch, number, value) => msg(0xb0 | ch, number, value);
const bend = (ch, value) => msg(0xe0 | ch, (value + 8192) & 0x7f, (value + 8192) >> 7);
const programChange = (ch, number) => msg(0xc0 | ch, number);
/** A bank select and a program change. */
const select = (ch, bank, number) => [control(ch, 0, bank), programChange(ch, number)];
const CLOCK = msg(0xf8);
const START = msg(0xfa);
const STOP = msg(0xfc);
const SENSING = msg(0xfe);

/** Pedal up, then all notes off, on every channel: nothing is held afterwards. Touches no other controller. */
function clearAll() {
  const out = [];
  for (let ch = 0; ch < 16; ch++) out.push(control(ch, 64, 0), control(ch, 123, 0));
  return out;
}

function sysexShort() {
  return msg(0xf0, 0x7d, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0xf7);
}

/** Collects cable messages, adding the clock as cable time passes. */
function cableBuilder() {
  const parts = [];
  let current = null;
  let count = 0;
  let bytes = 0;
  let sinceClock = 0;
  let tags = 0;
  const builder = {
    parts,
    count: () => count,
    bytes: () => bytes,
    /** The marker that makes SYNBLAST store its registers, tagged 1, 2, 3 and on; its channel moves along with the tag. */
    snapshot() {
      tags++;
      builder.send(control(tags % 16, SNAP_CC, tags));
    },
    snapshots: () => tags,
    part(name) {
      current = [];
      parts.push({ name, messages: current });
    },
    send(...list) {
      for (const m of list) {
        if (sinceClock >= CLOCK_BYTES) {
          current.push(CLOCK);
          count++;
          bytes++;
          sinceClock = 0;
        }
        current.push(m);
        count++;
        bytes += m.length;
        sinceClock += m.length;
      }
    },
  };
  return builder;
}

function sweep(b, ch) {
  for (let v = -8192; v < 8192; v += SWEEP_STEP) b.send(bend(ch, v));
  b.send(bend(ch, 8191));
  for (let v = 8192 - SWEEP_STEP; v >= -8192; v -= SWEEP_STEP) b.send(bend(ch, v));
}

/**
 * A fresh start: notes on channel 10 alone, then bank select 0 and program change 0 on all 16 channels, which leaves its
 * kit be, and notes on it again.
 */
function freshPart(b) {
  b.part('fresh');
  b.send(START);
  b.send(noteOn(DRUMS, 36), noteOn(DRUMS, 38));
  for (let ch = 0; ch < 16; ch++) b.send(...select(ch, 0, 0));
  b.send(noteOn(DRUMS, 46), noteOn(DRUMS, 49));
  b.snapshot();
  b.send(...[36, 38, 46, 49].map((key) => noteOff(DRUMS, key)), control(DRUMS, 120, 0));
  b.send(...clearAll());
}

/**
 * The line-up: channel 10 switched to its normal side, then one bank select and program change for each channel with
 * nothing between them and the notes that follow.
 */
function lineupPart(b) {
  b.part('lineup');
  b.send(control(DRUMS, CC_DRUMS, 0));
  b.send(...LINEUP.flatMap(({ bank, number }, ch) => select(ch, bank, number)));
}

/** A note on every channel, in two halves: all sixteen at once would take more voices than the pool has. */
function channelsPart(b) {
  b.part('channels');
  const heldAt = [0, 8].map((from) => {
    const parts = Array.from({ length: 8 }, (_, i) => from + i);
    for (const ch of parts) b.send(noteOn(ch, 48 + ch));
    const at = b.count();
    for (const ch of parts) b.send(noteOff(ch, 48 + ch));
    return { at, parts };
  });
  b.send(...clearAll());
  return heldAt;
}

function stealPart(b) {
  const [four1, four2] = FOUR_OP_PARTS;
  b.part('steal');
  b.send(control(four1, EDIT_CC, 8));
  for (let i = 0; i < VOICES; i++) b.send(noteOn(SLOW, FILL_BASE + i));
  b.send(noteOn(SLOW, FILL_BASE + 4));
  for (const k of [5, 7, 9, 11, 13]) b.send(noteOff(SLOW, FILL_BASE + k));
  b.send(noteOn(SLOW, FILL_BASE + 5));
  for (let k = 60; k < 64; k++) b.send(noteOn(SLOW, k));
  for (let i = 0; i < CHURN_STRIKES; i++) b.send(noteOn(SLOW, CHURN_BASE + (i % CHURN_NOTES)));
  b.send(noteOn(four1, 48), noteOn(four2, 52));
  for (let i = CHURN_STRIKES - VOICES; i < CHURN_STRIKES; i++) b.send(noteOff(SLOW, CHURN_BASE + (i % CHURN_NOTES)));
  b.send(noteOn(four1, 50), noteOn(four2, 55));
  b.snapshot();
  b.send(noteOff(four1, 48), noteOff(four2, 52), noteOff(four1, 50), noteOff(four2, 55));
  for (let k = 0; k < 20; k++) b.send(noteOn(SLOW, FINAL_BASE + k));
  b.send(control(four1, EDIT_CC, 11));
  b.send(...clearAll());
}

function sustainPart(b) {
  b.part('sustain');
  b.send(control(STRINGS, EDIT_CC, 8));
  for (const ch of [0, STRINGS, 9]) {
    b.send(control(ch, 64, 64));
    b.send(noteOn(ch, 60), noteOn(ch, 64), noteOn(ch, 67));
    b.send(noteOff(ch, 60), noteOff(ch, 64));
    b.send(noteOn(ch, 60), noteOff(ch, 60));
    b.send(control(ch, 64, 63));
    b.send(noteOff(ch, 67));
  }
  b.send(control(STRINGS, EDIT_CC, 11));
  b.send(...clearAll());
}

function controllersPart(b) {
  b.part('controllers');
  const held = [0, 1, STRINGS, 9];
  b.send(control(STRINGS, EDIT_CC, 8));
  for (const ch of held) b.send(noteOn(ch, 60 + ch));
  for (const ch of held) sweep(b, ch);

  for (const value of [0, 64, 100, 127]) {
    b.send(control(0, 7, value), control(0, 11, value), control(1, 7, value), control(1, 11, value));
  }
  for (const value of [0, 31, 32, 64, 95, 96, 127]) b.send(control(4, 10, value));

  b.send(control(0, 1, 100), msg(0xd0, 20), msg(0xa0, 60, 30), control(1, 1, 0));

  const reset = FOUR_OP_PARTS[1];
  b.send(control(reset, 7, 60), control(reset, 10, 10), control(reset, 11, 20), bend(reset, 1000));
  b.send(control(reset, 64, 127), noteOn(reset, 70), noteOff(reset, 70), noteOn(reset, 72));
  b.send(control(reset, 121, 0));

  b.send(noteOn(5, 70), noteOn(5, 72), noteOn(5, 74), noteOff(5, 72), control(5, 120, 0));

  b.send(control(7, 64, 127), noteOn(7, 60), noteOn(7, 62), control(7, 123, 0), control(7, 64, 0));
  b.send(noteOn(7, 64), noteOn(7, 66), control(7, 123, 0));

  const ends = [
    [0, 64, 100, 16, 2048],
    [1, 90, 80, 64, -4096],
    [2, 40, 127, 112, 8191],
    [9, 127, 50, 0, -8192],
    [15, 1, 0, 127, 1],
  ];
  for (const [ch, vol, expr, pan, value] of ends) {
    b.send(control(ch, 7, vol), control(ch, 11, expr), control(ch, 10, pan), bend(ch, value));
  }
  b.snapshot();
  b.send(control(STRINGS, EDIT_CC, 11));
  b.send(...clearAll());
}

/**
 * The channels (from 0) the `range` part bends and the range each takes, all one-layer two-op programs at octave 0 that no
 * earlier part leaves bent.
 */
const RANGES = [[4, 2], [5, 12], [8, 24], [10, 0]];
/** A value for CC 6 that none of the `range` part's channels holds when it must be ignored. */
const UNWANTED_RANGE = 5;

/**
 * The pitch bend's range, set by RPN 0, with a snapshot where the registers tell: a held note fully bent up and then down
 * at each of `RANGES`; a range changed under a bent note and a value over the widest; CC 6 after another RPN, after an NRPN
 * and after RPN 127 127, and CC 38; CC 121 and a program change, which keep the range; and notes at the chip's ends, a full
 * bend up on note 120 and down on note 0. It ends with every range at 2, no bend and the line-up programs.
 */
function rangePart(b) {
  b.part('range');
  const [[two], [twelve], [widest], [none]] = RANGES;
  const cc = (ch, number, value) => b.send(control(ch, number, value));
  const rpn = (ch, msb, lsb) => b.send(control(ch, 101, msb), control(ch, 100, lsb));
  const setRange = (ch, value) => {
    rpn(ch, 0, 0);
    cc(ch, 6, value);
  };

  for (const [ch, range] of RANGES) {
    setRange(ch, range);
    b.send(noteOn(ch, 60));
  }
  for (const value of [8191, -8192]) {
    for (const [ch] of RANGES) b.send(bend(ch, value));
    b.snapshot();
  }

  cc(two, 6, 7);
  cc(twelve, 6, 127);
  b.snapshot();

  rpn(two, 0, 1);
  cc(two, 6, UNWANTED_RANGE);
  b.send(control(twelve, 99, 0), control(twelve, 98, 0));
  cc(twelve, 6, UNWANTED_RANGE);
  rpn(widest, 127, 127);
  cc(widest, 6, UNWANTED_RANGE);
  cc(none, 38, UNWANTED_RANGE);
  b.snapshot();

  cc(two, 121, 0);
  cc(two, 6, UNWANTED_RANGE);
  b.send(bend(two, 8191));
  b.send(programChange(twelve, LINEUP[two].number), noteOn(twelve, 62));
  b.snapshot();

  b.send(noteOn(widest, 120), bend(widest, 8191), noteOn(twelve, 0));
  b.snapshot();

  for (const [ch] of RANGES) {
    setRange(ch, 2);
    b.send(bend(ch, 0));
  }
  b.send(programChange(twelve, LINEUP[twelve].number));
  b.send(...clearAll());
}

/** The note the `registers` part holds on each channel: low enough on channel 12 (below the chip's lowest block, so its F-number is halved) and high enough on 16 to reach both ends of the block range. */
const registerNote = (ch) => ({ 11: 18, 15: 120 })[ch] ?? 36 + 4 * ch;
const registerVelocity = (ch) => 20 + Math.round((ch * 107) / 15);

/**
 * One note on every channel with its controllers set first, then three register snapshots: as struck, retuned while
 * held, and changed while half of them fade. The two-layer channels lose layer 2 for these, so sixteen notes fit the
 * pool; a fourth snapshot then holds a note on each of them with their programs back, channel 3's four-operator again.
 */
function registersPart(b) {
  b.part('registers');
  for (const ch of TWO_LAYER_PARTS) b.send(control(ch, EDIT_CC, 13));
  b.send(control(STRINGS, EDIT_CC, 8));
  const pans = [0, 64, 127];
  for (let ch = 0; ch < 16; ch++) b.send(control(ch, 10, pans[ch % 3]));
  for (const [ch, vol, expr] of [[1, 80, 127], [2, 90, 100], [4, 100, 90], [7, 60, 110], [10, 127, 50], [13, 30, 127]]) {
    b.send(control(ch, 7, vol), control(ch, 11, expr));
  }
  for (const [ch, value] of [[0, 4096], [2, 2048], [3, -2000], [6, 8191], [9, -8192], [12, 1000], [14, -4096]]) b.send(bend(ch, value));

  // The four-op notes first: with nothing held, every pair is free or fading, so neither can take a held note's voice.
  const others = Array.from({ length: 16 }, (_, ch) => ch).filter((ch) => !FOUR_OP_PARTS.includes(ch));
  for (const ch of [...FOUR_OP_PARTS, ...others]) b.send(noteOn(ch, registerNote(ch), registerVelocity(ch)));
  b.snapshot();

  const retune = [[0, -8192, 127, 90, 127], [2, 8191, 0, 70, 100], [3, 3000, 64, 127, 60], [5, 0, 0, 100, 127], [8, -1500, 127, 127, 80], [11, 8191, 64, 45, 127], [15, -3000, 0, 100, 40]];
  for (const [ch, value, pan, vol, expr] of retune) b.send(bend(ch, value), control(ch, 10, pan), control(ch, 7, vol), control(ch, 11, expr));
  b.snapshot();

  const released = [0, 2, 4, 6, 8, 10, 12, 14];
  for (const ch of released) b.send(noteOff(ch, registerNote(ch)));
  for (const [ch, value, pan, vol, expr] of [[0, 2048, 127, 60, 127], [2, -6000, 0, 110, 90], [6, 5000, 64, 127, 30], [12, -100, 0, 20, 127]]) {
    b.send(bend(ch, value), control(ch, 10, pan), control(ch, 7, vol), control(ch, 11, expr));
  }
  b.send(control(4, 121, 0));
  b.snapshot();
  b.send(...clearAll());

  for (const ch of TWO_LAYER_PARTS) b.send(control(ch, EDIT_CC, 11));
  b.send(control(STRINGS, EDIT_CC, 8));
  const own = [[90, 0, 3000], [55, 127, -5000]];
  TWO_LAYER_PARTS.forEach((ch, i) => {
    const [vol, pan, value] = own[i];
    b.send(control(ch, 7, vol), control(ch, 10, pan), bend(ch, value), noteOn(ch, registerNote(ch), registerVelocity(ch)));
  });
  b.snapshot();
  b.send(control(STRINGS, EDIT_CC, 11));
  b.send(...clearAll());
}

/** Scripted edits 0-7 and 10 with the channel each runs on: [edit, channel]. Each sets a value its channel's sound does not hold yet. */
const FIRST_EDITS = [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 8], [7, 11], [10, 3]];
/** The channel the shape-switch edits (8 and 9) work on: a held two-op sound with a slow fade, so a note fading in the old shape outlasts the part's few messages. */
const SWITCHED = SLOW;
/** The channels the `edits` part edits: each ends on its line-up program again (edit 11). */
const EDITED = [...new Set([...FIRST_EDITS.map(([, ch]) => ch), SWITCHED])];

/**
 * Scripted edits (CC 103), with a snapshot after each. Channel 3 is switched to four- plus two-operator, then notes
 * sound: held ones on several channels, both four-op channels among them, and on channel 0 also a sustained one and a fading one. Each of edits 0-7 and 10 then changes a
 * value its channel's sound does not already hold. Edit 8 switches a held two-op channel to four operators (its notes
 * release), a new note takes a pair, and a note-on for a key fading in the old shape starts another new note; edit 9
 * switches it back. Edit 11 puts every edited channel back on its line-up program.
 */
function editsPart(b) {
  b.part('edits');
  b.send(control(STRINGS, EDIT_CC, 8));
  b.send(noteOn(0, 67), noteOff(0, 67));
  b.send(control(0, 64, 64), noteOn(0, 64), noteOff(0, 64), noteOn(0, 60));
  for (const ch of [1, 2, 3, 4, 5, 8, 11]) b.send(noteOn(ch, 48 + ch));
  b.send(noteOn(SWITCHED, 60), noteOn(SWITCHED, 64));

  for (const [edit, ch] of FIRST_EDITS) {
    b.send(control(ch, EDIT_CC, edit));
    b.snapshot();
  }

  b.send(control(SWITCHED, EDIT_CC, 8), noteOn(SWITCHED, 67), noteOn(SWITCHED, 60));
  b.snapshot();
  b.send(control(SWITCHED, EDIT_CC, 9), noteOn(SWITCHED, 72));
  b.snapshot();

  for (const ch of EDITED) b.send(control(ch, EDIT_CC, 11));
  b.send(...clearAll());
}

/** The channel the `layers` part gives a second layer: a two-op program with a slow fade. */
const LAYERED = SLOW;
/** The one-layer two-op channel that shares the pool with it in the `layers` part: a slow fade too. */
const HELPER = 7;

/**
 * Layered notes on `LAYERED`, sharing the pool with `HELPER` and a one-layer four-op channel, with a snapshot where the
 * registers tell. It starts with every voice free. A layer is added under a held and a sustained note; layered notes fill
 * the pool and steal, held and released ones, from each other; a one-layer note and a four-op note take voices from them; a
 * layered note takes two one-layer notes; edits of layer 2, controllers, the pedal and a struck-again key reach held
 * layered notes; layer 2 and then layer 1 go four-op; and all sound off, all notes off, the removal of the layer and the
 * line-up program end it.
 */
function layersPart(b) {
  b.part('layers');
  const [, four] = FOUR_OP_PARTS;
  const on = (ch, ...keys) => b.send(...keys.map((key) => noteOn(ch, key)));
  const off = (ch, ...keys) => b.send(...keys.map((key) => noteOff(ch, key)));
  const edit = (k) => b.send(control(LAYERED, EDIT_CC, k));
  const silence = (...channels) => b.send(...channels.map((ch) => control(ch, 120, 0)));
  const run = (ch, from, count) => on(ch, ...Array.from({ length: count }, (_, i) => from + i));

  silence(...Array.from({ length: 16 }, (_, ch) => ch));
  b.send(control(LAYERED, 121, 0));

  // A layer added under a held and a sustained note releases both; the next notes take both layers.
  b.send(control(LAYERED, 64, 127));
  on(LAYERED, 60, 62);
  off(LAYERED, 62);
  edit(12);
  on(LAYERED, 60, 64);
  b.snapshot();
  b.send(control(LAYERED, 64, 0));

  // Nine layered notes fill the pool; the tenth cuts the oldest held one; released ones go first, in release order.
  silence(LAYERED);
  run(LAYERED, 40, 9);
  on(LAYERED, 49);
  b.snapshot();
  off(LAYERED, 44, 42);
  on(LAYERED, 50, 51);

  // A one-layer note cuts a layered one, leaving a voice free for the next.
  on(HELPER, 70);
  b.snapshot();
  on(HELPER, 72);

  // With five lone voices taken, layered notes straddle the pairs: a four-op note cuts two of them whole.
  silence(LAYERED, HELPER);
  run(HELPER, 30, 5);
  run(LAYERED, 40, 6);
  on(four, 55);
  b.snapshot();

  // A layered note takes two one-layer notes, held ones and then released ones.
  silence(LAYERED, HELPER, four);
  run(HELPER, 30, VOICES);
  on(LAYERED, 60);
  off(HELPER, 35, 33);
  on(LAYERED, 61);
  b.snapshot();

  // Edits of layer 2 and the controllers reach held layered notes, then the pedal, and keys struck again.
  silence(LAYERED, HELPER);
  on(LAYERED, 60, 67);
  for (const k of [14, 15, 17]) {
    edit(k);
    b.snapshot();
  }
  b.send(bend(LAYERED, 3000), control(LAYERED, 7, 90), control(LAYERED, 11, 80), control(LAYERED, 10, 0));
  b.snapshot();
  b.send(control(LAYERED, 64, 127));
  off(LAYERED, 60, 67);
  on(LAYERED, 67);
  b.send(control(LAYERED, 64, 0));
  on(LAYERED, 60);
  b.snapshot();

  // Layer 2 four-op, then both: three notes fill the six pairs and a fourth cuts one whole.
  edit(16);
  on(LAYERED, 62);
  b.snapshot();
  edit(8);
  silence(LAYERED);
  run(LAYERED, 40, 4);
  b.snapshot();

  silence(LAYERED);
  on(LAYERED, 60, 64);
  b.send(control(LAYERED, 123, 0));
  on(LAYERED, 62, 65);
  edit(13);
  on(LAYERED, 62);
  b.snapshot();
  edit(11);
  on(LAYERED, 67);
  b.snapshot();
  b.send(...clearAll());
}

/** A one-layer channel of the `mix` part, and the one it leaves muted. */
const SINGLE = 0;
const MUTED = 13;

/**
 * The layer crossfader and mutes on held, sustained and fading notes, with a snapshot where the registers tell: both far
 * ends, a mute and then a pan, both layers muted, layer 2 removed while muted and while faded out (and then added again,
 * in the old notes' shape and in another, and muted and unmuted once it is back), a mute after a pan on notes fading in
 * an old shape, layer 1 faded out or muted when it is removed, and a one-layer channel.
 */
function mixPart(b) {
  b.part('mix');
  const [strings, choir] = TWO_LAYER_PARTS;
  const cc = (ch, number, value) => b.send(control(ch, number, value));
  const on = (ch, ...keys) => b.send(...keys.map((key) => noteOn(ch, key)));
  const off = (ch, ...keys) => b.send(...keys.map((key) => noteOff(ch, key)));
  const edit = (ch, k) => cc(ch, EDIT_CC, k);
  const silence = (...channels) => b.send(...channels.map((ch) => control(ch, 120, 0)));
  const snapshot = () => b.snapshot();
  /** A fading, a sustained and a held note, with the pedal left down. */
  const chord = (ch) => {
    on(ch, 48);
    off(ch, 48);
    cc(ch, 64, 127);
    on(ch, 52);
    off(ch, 52);
    on(ch, 55);
  };
  /** Controllers at their defaults, panned to `pan`, with nothing sounding. */
  const reset = (ch, pan) => {
    silence(ch);
    cc(ch, 121, 0);
    cc(ch, 7, 100);
    cc(ch, 10, pan);
  };

  silence(...Array.from({ length: 16 }, (_, ch) => ch));

  // The crossfader on a four-op and a two-op layer.
  reset(strings, 0);
  edit(strings, 8);
  chord(strings);
  cc(strings, CC_XFADE, 32);
  snapshot();
  cc(strings, CC_XFADE, 1);
  snapshot();
  cc(strings, CC_XFADE, 0);
  cc(strings, 10, 127);
  snapshot();
  on(strings, 60, 55);
  snapshot();
  cc(strings, CC_XFADE, 127);
  cc(strings, 7, 80);
  snapshot();
  cc(strings, CC_XFADE, 126);
  snapshot();
  cc(strings, CC_XFADE, 96);
  snapshot();
  cc(strings, CC_XFADE, XFADE_CENTRE);

  // The mutes, on the same notes and a later one.
  cc(strings, CC_MUTE1, 127);
  snapshot();
  cc(strings, 10, 64);
  on(strings, 62);
  snapshot();
  cc(strings, CC_MUTE2, 64);
  snapshot();
  cc(strings, CC_MUTE1, 63);
  snapshot();
  cc(strings, 121, 0);
  snapshot();

  // Layer 2 removed while muted: its fading voices stay silent whatever follows, a layer added in another shape included.
  cc(strings, CC_MUTE2, 127);
  snapshot();
  edit(strings, 13);
  snapshot();
  cc(strings, 10, 0);
  cc(strings, CC_MUTE1, 127);
  cc(strings, CC_MUTE1, 0);
  cc(strings, CC_MUTE2, 127);
  cc(strings, CC_XFADE, 0);
  snapshot();
  edit(strings, 12);
  on(strings, 64);
  cc(strings, CC_MUTE2, 127);
  cc(strings, CC_MUTE2, 0);
  snapshot();
  silence(strings);
  edit(strings, 11);

  // Notes fading in an old shape are not moved by a pan, and another layer's mute leaves a sounding voice where it is.
  reset(strings, 0);
  edit(strings, 8);
  chord(strings);
  edit(strings, 9);
  cc(strings, 10, 127);
  cc(strings, CC_MUTE2, 127);
  snapshot();
  silence(strings);
  edit(strings, 11);

  // Layer 2 removed while faded out, then added again in the old notes' shape.
  reset(choir, 64);
  cc(choir, CC_XFADE, 0);
  chord(choir);
  edit(choir, 13);
  snapshot();
  cc(choir, 10, 0);
  cc(choir, CC_MUTE1, 127);
  cc(choir, CC_MUTE1, 0);
  snapshot();
  on(choir, 60);
  edit(choir, 12);
  on(choir, 62);
  snapshot();
  // Back in shape, the old notes' second voices are layer 2 again: unmuting it gives them their output bits back.
  cc(choir, CC_MUTE2, 127);
  cc(choir, CC_MUTE2, 0);
  snapshot();

  // Layer 2 removed with layer 1 faded out: layer 1's old voices get their output bits back, though they stay at full
  // attenuation; a new note is heard.
  reset(choir, 64);
  cc(choir, CC_XFADE, 127);
  chord(choir);
  edit(choir, 13);
  on(choir, 60);
  snapshot();

  // Layer 2 removed with layer 1 muted: the channel is silent, the removed layer too.
  edit(choir, 12);
  reset(choir, 64);
  cc(choir, CC_MUTE1, 127);
  chord(choir);
  edit(choir, 13);
  snapshot();
  cc(choir, CC_MUTE1, 0);
  snapshot();
  silence(choir);
  edit(choir, 11);

  // One layer: the crossfader and layer 2's mute are ignored, and layer 1's silences the channel.
  reset(SINGLE, 64);
  chord(SINGLE);
  cc(SINGLE, CC_XFADE, 0);
  cc(SINGLE, CC_XFADE, 127);
  cc(SINGLE, CC_MUTE2, 127);
  snapshot();
  cc(SINGLE, CC_MUTE1, 127);
  cc(SINGLE, 10, 0);
  on(SINGLE, 60);
  snapshot();
  cc(SINGLE, CC_MUTE1, 0);
  snapshot();

  cc(MUTED, CC_MUTE1, 127);
  b.send(...clearAll());
}

/** The channels of the `picks` part: a one-layer program with a slow fade, two layers, and one to select banks on. */
const PICKED = SLOW;
const PICKED_LAYERS = 15;
const SELECTED = 0;

/**
 * Programs picked by bank select and program change, with a snapshot where the registers tell. A pick of the same shape
 * under a held, a sustained and a fading note, which every controller and a note-on for a fading key then leave alone, and
 * the first program coming back to them; picks of other shapes; a pick from a muted, faded-over two-layer program, a
 * crossfader end after it, an edit after it, and the same program again while edited and unedited; a bank select alone,
 * one serving two program changes, CC 32 and CC 121; banks that don't exist; a fixed-pitch program; and a layer added to
 * a program with an interval. It ends with every channel on its line-up program.
 */
function picksPart(b) {
  b.part('picks');
  const cc = (ch, number, value) => b.send(control(ch, number, value));
  const on = (ch, ...keys) => b.send(...keys.map((key) => noteOn(ch, key)));
  const off = (ch, ...keys) => b.send(...keys.map((key) => noteOff(ch, key)));
  const pick = (ch, bank, number) => b.send(...select(ch, bank, number));
  const again = (ch, number) => b.send(programChange(ch, number));
  const silence = (...channels) => b.send(...channels.map((ch) => control(ch, 120, 0)));
  const snapshot = () => b.snapshot();
  const reset = (ch) => {
    cc(ch, 121, 0);
    cc(ch, 7, 100);
    cc(ch, 10, 64);
  };

  silence(...Array.from({ length: 16 }, (_, ch) => ch));

  reset(PICKED);
  on(PICKED, 48);
  off(PICKED, 48);
  cc(PICKED, 64, 127);
  on(PICKED, 52);
  off(PICKED, 52);
  on(PICKED, 55);
  pick(PICKED, 1, 19);
  snapshot();
  b.send(bend(PICKED, 3000));
  cc(PICKED, 7, 60);
  cc(PICKED, 11, 80);
  cc(PICKED, 10, 0);
  snapshot();
  on(PICKED, 57);
  cc(PICKED, CC_MUTE1, 127);
  snapshot();
  cc(PICKED, CC_MUTE1, 0);
  snapshot();
  on(PICKED, 48);
  snapshot();
  pick(PICKED, LINEUP[PICKED].bank, LINEUP[PICKED].number);
  b.send(bend(PICKED, -3000));
  on(PICKED, 55);
  snapshot();
  off(PICKED, 48, 55, 57);
  cc(PICKED, 64, 0);

  // Other shapes: four-operator, then two layers.
  on(PICKED, 60);
  pick(PICKED, 2, 4);
  on(PICKED, 60);
  b.send(bend(PICKED, -2000));
  snapshot();
  pick(PICKED, 0, 49);
  on(PICKED, 62);
  snapshot();

  silence(PICKED);
  reset(PICKED_LAYERS);
  on(PICKED_LAYERS, 48);
  off(PICKED_LAYERS, 48);
  on(PICKED_LAYERS, 52);
  cc(PICKED_LAYERS, CC_XFADE, 32);
  cc(PICKED_LAYERS, CC_MUTE1, 127);
  snapshot();
  pick(PICKED_LAYERS, 0, 89);
  snapshot();
  on(PICKED_LAYERS, 55);
  cc(PICKED_LAYERS, 7, 70);
  snapshot();
  cc(PICKED_LAYERS, CC_XFADE, 127);
  cc(PICKED_LAYERS, CC_XFADE, 0);
  cc(PICKED_LAYERS, CC_XFADE, XFADE_CENTRE);
  snapshot();
  cc(PICKED_LAYERS, EDIT_CC, 0);
  snapshot();
  again(PICKED_LAYERS, 89);
  on(PICKED_LAYERS, 59);
  snapshot();
  cc(PICKED_LAYERS, CC_MUTE1, 127);
  again(PICKED_LAYERS, 89);
  snapshot();
  off(PICKED_LAYERS, 59);
  cc(PICKED_LAYERS, CC_MUTE1, 0);

  silence(PICKED_LAYERS);
  reset(SELECTED);
  cc(SELECTED, 0, 2);
  on(SELECTED, 60);
  snapshot();
  again(SELECTED, 4);
  on(SELECTED, 62);
  cc(SELECTED, 121, 0);
  again(SELECTED, 80);
  on(SELECTED, 64);
  snapshot();
  cc(SELECTED, 32, 1);
  again(SELECTED, 0);
  on(SELECTED, 65);
  snapshot();

  // Banks 4, 65 and 128 don't exist: each plays the first bank's program.
  silence(SELECTED);
  for (const [bank, number, key] of [[3, 10, 60], [64, 11, 62], [127, 12, 64]]) {
    pick(SELECTED, bank, number);
    on(SELECTED, key);
    snapshot();
  }

  // A fixed-pitch program (Helicopter) on two keys, with a bend.
  silence(SELECTED);
  pick(SELECTED, 0, 125);
  on(SELECTED, 30, 90);
  b.send(bend(SELECTED, 4000));
  snapshot();

  // A layer added to a one-layer program with an interval (Tinkle Bell, up a fourth): layer 2 sounds at that interval too.
  silence(SELECTED);
  pick(SELECTED, 0, 112);
  cc(SELECTED, EDIT_CC, 12);
  on(SELECTED, 60);
  snapshot();

  for (const ch of [PICKED, PICKED_LAYERS, SELECTED]) pick(ch, LINEUP[ch].bank, LINEUP[ch].number);
  b.send(...clearAll());
}

/** A channel on an F2 program, which the `drums` part switches to drums for the first time. */
const F2_CHANNEL = 1;
/** The channel whose notes the drums steal from and give way to: one voice a note, with a slow fade. */
const CROWD = SLOW;

/**
 * Channel 10 on drums, and a first switch on an F2 channel, with a snapshot where the registers tell: both kits and a
 * layered drum; keys with no drum; ringing and sustained drums let go; volume, expression, position, crossfader and mutes;
 * the pedal, bend and range, which do nothing; the hi-hats over a sounding open one, and over one left behind by a change
 * of kit; an empty slot and a missing bank, and a pick over an edited kit; the drums setting changed with notes held, sent
 * twice, and there and back with both sides edited and mixed; a bank select that waits across a switch; CC 123, 121 and 120; scripted edits of one drum while
 * another sounds, and drums stealing from and giving way to another channel's notes. It ends with channel 10 back on its
 * line-up program and DMXOPL3's unedited kit, and `F2_CHANNEL` back on its own with one drum of its kit left edited.
 */
function drumsPart(b) {
  b.part('drums');
  const cc = (ch, number, value) => b.send(control(ch, number, value));
  const on = (ch, ...keys) => b.send(...keys.map((key) => noteOn(ch, key)));
  const off = (ch, ...keys) => b.send(...keys.map((key) => noteOff(ch, key)));
  const silence = (...channels) => b.send(...channels.map((ch) => control(ch, 120, 0)));
  const drums = (ch, value) => cc(ch, CC_DRUMS, value);
  const pick = (ch, bank, number) => b.send(...select(ch, bank, number));
  const edit = (ch, key, k) => b.send(control(ch, DRUM_KEY_CC, key), control(ch, EDIT_CC, k));
  const snapshot = () => b.snapshot();

  silence(...Array.from({ length: 16 }, (_, ch) => ch));
  cc(DRUMS, 121, 0);
  cc(DRUMS, 7, 100);
  cc(DRUMS, 10, 64);
  drums(DRUMS, 127);

  // Keys 34 and 88 have no drum. Ringing drums (36, 38, 49) and sustained ones (46, 72) are struck and let go.
  on(DRUMS, 34, 88, 36, 38, 46, 49, 72);
  snapshot();
  off(DRUMS, 34, 88, 36, 38, 46, 49, 72);
  snapshot();

  // The controllers on a one-layer drum (36) and two-layer ones (38, 49).
  silence(DRUMS);
  on(DRUMS, 36, 38, 49);
  cc(DRUMS, 7, 80);
  cc(DRUMS, 11, 90);
  cc(DRUMS, 10, 0);
  snapshot();
  cc(DRUMS, CC_XFADE, 0);
  snapshot();
  cc(DRUMS, CC_XFADE, 127);
  cc(DRUMS, CC_MUTE2, 127);
  snapshot();
  cc(DRUMS, CC_MUTE1, 127);
  on(DRUMS, 41);
  snapshot();
  cc(DRUMS, CC_MUTE1, 0);
  cc(DRUMS, CC_MUTE2, 0);
  cc(DRUMS, CC_XFADE, 32);
  snapshot();
  cc(DRUMS, CC_XFADE, XFADE_CENTRE);
  cc(DRUMS, 7, 100);
  cc(DRUMS, 11, 127);
  cc(DRUMS, 10, 64);

  // The pedal, a bend and a range change, which do nothing.
  silence(DRUMS);
  cc(DRUMS, 64, 127);
  on(DRUMS, 45);
  off(DRUMS, 45);
  b.send(bend(DRUMS, 5000), control(DRUMS, 101, 0), control(DRUMS, 100, 0), control(DRUMS, 6, 12));
  on(DRUMS, 47);
  b.send(bend(DRUMS, -5000));
  snapshot();
  off(DRUMS, 47);
  cc(DRUMS, 64, 0);
  b.send(bend(DRUMS, 0), control(DRUMS, 6, 2));

  // The closed and pedal hi-hats choke the open one, held or fading, and a closed one struck again does too.
  silence(DRUMS);
  on(DRUMS, 46, 42);
  snapshot();
  on(DRUMS, 46);
  off(DRUMS, 46);
  on(DRUMS, 44);
  on(DRUMS, 46, 42);
  snapshot();

  // An open hi-hat left behind by a change to the Fat Man kit is choked too; then both kinds of drum from that kit.
  on(DRUMS, 46);
  pick(DRUMS, 1, 0);
  on(DRUMS, 42);
  snapshot();
  on(DRUMS, 36, 38, 46, 49);
  snapshot();

  // An empty slot is slot 1, here the kit the channel is on; a missing bank is F1, and the pick clears the mute and the
  // crossfader. With no bank waiting, a program change stays on the kit's bank.
  b.send(programChange(DRUMS, 24));
  cc(DRUMS, CC_XFADE, 0);
  cc(DRUMS, CC_MUTE1, 127);
  pick(DRUMS, 5, 3);
  b.send(programChange(DRUMS, 1));
  on(DRUMS, 38);
  snapshot();

  // The drums setting, with notes held on each side, and sent again.
  on(DRUMS, 36, 41);
  drums(DRUMS, 0);
  drums(DRUMS, 63);
  on(DRUMS, 60);
  drums(DRUMS, 127);
  drums(DRUMS, 64);
  on(DRUMS, 38);
  snapshot();

  // There and back with both sides edited: each plays its own edit, with its own crossfader and mute.
  edit(DRUMS, 38, 0);
  cc(DRUMS, CC_XFADE, 20);
  drums(DRUMS, 0);
  cc(DRUMS, EDIT_CC, 0);
  cc(DRUMS, CC_MUTE1, 127);
  on(DRUMS, 62);
  drums(DRUMS, 127);
  on(DRUMS, 38);
  snapshot();
  drums(DRUMS, 0);
  on(DRUMS, 64);
  snapshot();
  cc(DRUMS, CC_MUTE1, 0);
  cc(DRUMS, EDIT_CC, 11);
  drums(DRUMS, 127);
  cc(DRUMS, CC_XFADE, XFADE_CENTRE);
  edit(DRUMS, 38, 11);

  // A first switch takes the kit of the normal side's bank, F2's.
  silence(DRUMS);
  drums(F2_CHANNEL, 127);
  on(F2_CHANNEL, 38, 49);
  snapshot();

  // A bank select waits across a switch, to the normal side and to the drum side.
  cc(F2_CHANNEL, 0, 0);
  drums(F2_CHANNEL, 0);
  b.send(programChange(F2_CHANNEL, 5));
  on(F2_CHANNEL, 60);
  snapshot();
  pick(F2_CHANNEL, LINEUP[F2_CHANNEL].bank, LINEUP[F2_CHANNEL].number);
  cc(F2_CHANNEL, 0, 0);
  drums(F2_CHANNEL, 127);
  b.send(programChange(F2_CHANNEL, 0));
  on(F2_CHANNEL, 38);
  snapshot();
  silence(F2_CHANNEL);

  // All notes off is a key up for every held drum, pedal or not; reset all controllers leaves the setting; all sound off cuts.
  cc(DRUMS, 64, 127);
  on(DRUMS, 36, 46, 49);
  cc(DRUMS, 123, 0);
  snapshot();
  on(DRUMS, 38);
  cc(DRUMS, 11, 50);
  cc(DRUMS, 121, 0);
  snapshot();
  silence(DRUMS);
  snapshot();

  // Edits of one drum while another sounds: Sustained on under a released drum, then under a held one, then layer 2 taken
  // from it while muted, and both drums put back.
  on(DRUMS, 49, 36);
  off(DRUMS, 36);
  on(DRUMS, 38);
  edit(DRUMS, 36, 18);
  snapshot();
  edit(DRUMS, 38, 0);
  snapshot();
  edit(DRUMS, 38, 18);
  off(DRUMS, 38);
  snapshot();
  on(DRUMS, 38);
  cc(DRUMS, CC_MUTE2, 127);
  edit(DRUMS, 38, 13);
  on(DRUMS, 38);
  snapshot();
  cc(DRUMS, CC_MUTE2, 0);
  snapshot();
  edit(DRUMS, 36, 11);
  edit(DRUMS, 38, 11);
  on(DRUMS, 38);
  snapshot();

  // A full pool: drums take held notes of another channel, and give way to it once they are let go.
  silence(DRUMS);
  on(CROWD, ...Array.from({ length: VOICES }, (_, i) => FILL_BASE + i));
  on(DRUMS, 36, 38);
  off(DRUMS, 36, 38);
  on(CROWD, 60, 62);
  snapshot();

  // A program change to an empty slot puts the factory kit back over an edited one. Then one drum of the F2 channel's
  // kit stays edited, and channel 10 goes back to its line-up program.
  drums(F2_CHANNEL, 127);
  edit(F2_CHANNEL, 38, 0);
  on(F2_CHANNEL, 38);
  b.send(programChange(F2_CHANNEL, 24));
  on(F2_CHANNEL, 38);
  snapshot();
  edit(F2_CHANNEL, 38, 0);
  drums(F2_CHANNEL, 0);
  drums(DRUMS, 0);
  silence(DRUMS, F2_CHANNEL, CROWD);
  b.send(...clearAll());
}

/** The `load` part of the cable set: about 5 seconds of cable time. */
const LOAD_BYTES = 5 * CABLE_BYTES_PER_SECOND;
/** The phase-B load: about 20 seconds of cable time. */
const PHASE_B_LOAD_BYTES = 20 * CABLE_BYTES_PER_SECOND;
const LOAD_NOTE_BASE = 36;
const LOAD_NOTE_SPAN = 48;

/** Channel-pressure messages after each channel's note in a round of the load. */
const LOAD_PRESSURE = 3;
/** Crossfader messages after each layered channel's note in a round of the load, and how far apart their values are. */
const LOAD_FADES = 4;
const LOAD_FADE_STEP = 8;
/** How often the load's opening swings each layered channel's crossfader from end to end and back. */
const LOAD_SWINGS = 2;

/** Value `i` of a knob turned `step` at a time from 0 to 127 and back, again and again. */
const knob = (i, step) => {
  const at = (i * step) % 256;
  return at < 128 ? at : 255 - at;
};

/**
 * Each layered channel's crossfader swung hard, one message after another, with the channel holding as many notes as the
 * pool takes: the most voices a crossfader message can rewrite.
 */
function swingFaders(b) {
  for (const ch of TWO_LAYER_PARTS) {
    const [first, second] = layersOf(ch);
    const voices = first.ops / 2 + second.ops / 2;
    const keys = Array.from({ length: Math.floor(VOICES / voices) }, (_, i) => LOAD_NOTE_BASE + 2 * i);
    b.send(...keys.map((key) => noteOn(ch, key)));
    for (let i = 0; i < LOAD_SWINGS * 256; i++) b.send(control(ch, CC_XFADE, knob(i, 1)));
    b.send(...keys.map((key) => noteOff(ch, key)));
  }
}

/**
 * The layered channels' faders swung under full chords (`swingFaders`), then rounds of one new note on every channel, the
 * previous round's note on it released after, until the cable has carried `until` bytes: the pool sits near its 18 voices
 * and steals. The caller ends it. Each channel also gets one of volume (CC 7), position (CC 10) and expression (CC 11) in turn every round, so
 * bars, markers and lights redraw constantly; the layered channels a turning crossfader too; and some channel pressure,
 * as a keyboard sends: the slowest machine's engine takes about as long per message as the cable takes to carry it, and a
 * stream of notes and controllers alone fills its input ring. A channel in `quiet` (from 0) gets no volume or position
 * message, so a value set by hand on it stays.
 */
function playLoad(b, { until, quiet = [] }) {
  const note = (ch, round) => LOAD_NOTE_BASE + ((round * 5 + ch * 3) % LOAD_NOTE_SPAN);
  let turn = 0;
  swingFaders(b);
  for (let round = 0; b.bytes() < until; round++) {
    for (let ch = 0; ch < 16; ch++) {
      b.send(noteOn(ch, note(ch, round), 60 + ((round + ch) % 60)));
      const which = (round + ch) % 3;
      if (which === 0 && !quiet.includes(ch)) b.send(control(ch, 7, 40 + ((round * 3 + ch * 5) % 88)));
      else if (which === 1 && !quiet.includes(ch)) b.send(control(ch, 10, (round * 9 + ch * 8) % 128));
      else b.send(control(ch, 11, 60 + ((round * 5 + ch * 7) % 68)));
      if (TWO_LAYER_PARTS.includes(ch)) {
        for (let k = 0; k < LOAD_FADES; k++) b.send(control(ch, CC_XFADE, knob(turn++, LOAD_FADE_STEP)));
      }
      for (let k = 0; k < LOAD_PRESSURE; k++) b.send(msg(0xd0 | ch, (round * 7 + ch * 3 + k) & 0x7f));
      if (round > 0) b.send(noteOff(ch, note(ch, round - 1)));
    }
  }
}

/** The load with channel 10 on DMXOPL3's drums, the densest notes in a song, and back on its normal side after. */
function loadPart(b) {
  b.part('load');
  b.send(control(DRUMS, CC_DRUMS, 127), ...select(DRUMS, 0, 0));
  playLoad(b, { until: b.bytes() + LOAD_BYTES });
  b.send(control(DRUMS, 120, 0), control(DRUMS, CC_DRUMS, 0), ...clearAll());
}

/**
 * The load of phase B, played while the key script drives the interface: every channel busy for about 20 seconds of
 * cable time, ending with `clearAll()`, every channel on its normal side. `quiet` lists the channels (from 0) the script sets by hand: they get notes but no
 * volume (CC 7) or position (CC 10) message, because the last change wins.
 *
 * @param {{ quiet?: number[] }} [options]
 * @returns {{ messages: Buffer[], bytes: Buffer }}
 */
export function loadSet({ quiet = [] } = {}) {
  const b = cableBuilder();
  b.part('load');
  playLoad(b, { until: PHASE_B_LOAD_BYTES, quiet });
  b.send(...clearAll());
  const messages = b.parts[0].messages;
  return { messages, bytes: Buffer.concat(messages) };
}

function sysexPart(b) {
  b.part('sysex');
  b.send(noteOn(0, 60), noteOn(1, 64), sysexShort(), noteOff(0, 60), noteOff(1, 64));
  b.send(...clearAll());
  b.send(STOP);
}

function sensingPart(b) {
  b.part('sensing');
  for (const ch of SENSING_CHANNELS) b.send(noteOn(ch, 60 + 2 * ch));
  let last = b.bytes();
  for (let sent = 0, i = 0; sent < SENSING_COUNT; i++) {
    b.send(control(i % SENSING_CHANNELS.length, 1, i & 0x7f));
    if (b.bytes() - last >= SENSING_GAP_BYTES) {
      b.send(SENSING);
      last = b.bytes();
      sent++;
    }
  }
}

function malformedPart() {
  return Buffer.from([
    0x40, 0x41, 0x7f,
    0x90, 0x3c, 0x90, 0x3e, 0x64,
    0xf7,
    0xf0, 0x7d, 0x01, 0x02, 0x91, 0x40, 0x64,
  ]);
}

function runningStatusPart() {
  return Buffer.from([
    0x94, 0x3c, 0x64, 0x40, 0x64, 0x43, 0x64, 0x47, 0x64,
    0x3c, 0x00, 0x40, 0x00, 0x43, 0x00, 0x47, 0x00,
    0xb4, 0x07, 0x50, 0x0b, 0x60, 0x0a, 0x20, 0x07, 0x44,
    0xe4, 0x00, 0x30, 0x7f, 0x50, 0x00, 0x40, 0x10, 0x20,
  ]);
}

function realtimeInsidePart() {
  return Buffer.from([
    0x91, 0xf8, 0x3c, 0xfa, 0x64,
    0xb1, 0xfb, 0x07, 0xfc, 0x50,
    0xe1, 0xf8, 0x00, 0xf8, 0x50,
    0x91, 0x3c, 0xfc, 0x00,
  ]);
}

function longSysexPart() {
  const body = Buffer.alloc(LONG_SYSEX_BYTES);
  body[0] = 0xf0;
  body[1] = 0x7d;
  for (let i = 2; i < LONG_SYSEX_BYTES - 1; i++) body[i] = (i - 2) & 0x7f;
  body[LONG_SYSEX_BYTES - 1] = 0xf7;
  return body;
}

function sensingFeedPart() {
  const out = [];
  for (const ch of SENSING_CHANNELS) out.push(0x90 | ch, 60 + 2 * ch, 100, 0xfe);
  return Buffer.from(out);
}

const LAYOUTS = ['cable', 'feed', 'feed-only'];

/**
 * The engine test set, built deterministically.
 *
 * - `feed`: raw bytes the engine replays before READY (`FEED.BIN`): malformed fragments,
 *   running status, real-time bytes inside messages, one 4,096-byte SysEx, and an end that leaves
 *   nothing held.
 * - `parts`, `messages`, `bytes`: the cable set, back to back, in the order `fresh` (notes on channel 10 at a fresh
 *   start), `lineup` (each channel's `LINEUP` program, channel 10 on its normal side), `channels`, `steal`, `sustain`, `controllers`, `range` (the pitch bend's range), `registers`, `edits`, `layers` (layered notes on channel 7), `mix` (the
 *   layer crossfader and mutes), `picks` (program change and bank select), `drums` (drum kits and the drums setting),
 *   `load` (every channel busy for about 5 seconds of cable time, channel 10 on drums), `sysex` and, in the default layout,
 *   `sensing`. Each message is one full-status message of at most 3 bytes or a SysEx; a clock runs through all of it.
 * - `heldAt`: two `{ at, parts }`. `at` is an index into `parseMidi(feed ++ bytes).messages`: that of the message just
 *   after the last note-on of a half of `channels`. Before it, exactly `parts` hold a note, one each.
 * - `sensingAt`: the index of the message after which the sensing timeout comes.
 * - `snapshots`: how many register-snapshot markers (CC 102, tagged 1 up) the cable set holds, wherever the layout puts them.
 * - `tail`: MIDITEST's `short` part, sent after SYNBLAST quits.
 *
 * `sensing: 'cable'` ends the cable with the `sensing` part. `sensing: 'feed'` moves it to the end
 * of the feed instead, for a lab cable that cannot carry FEh; the cable then has no FEh, and the
 * timeout falls in the runner's pause after READY.
 *
 * `sensing: 'feed-only'` is for a guest that nothing sends MIDI to: the feed, then the cable set's
 * bytes, then that sensing suffix last, so nothing is played after the notes the timeout releases.
 * `parts`, `messages` and `bytes` are empty, and `sensingAt` is the last message.
 *
 * @param {{ sensing?: 'cable' | 'feed' | 'feed-only' }} [options]
 */
export function engineSet({ sensing = 'cable' } = {}) {
  if (!LAYOUTS.includes(sensing)) throw new RangeError(`sensing must be 'cable', 'feed' or 'feed-only', not '${sensing}'`);

  const opening = Buffer.concat([malformedPart(), runningStatusPart(), realtimeInsidePart(), longSysexPart(), ...clearAll()]);
  const b = cableBuilder();
  freshPart(b);
  lineupPart(b);
  const heldAt = channelsPart(b);
  stealPart(b);
  sustainPart(b);
  controllersPart(b);
  rangePart(b);
  registersPart(b);
  editsPart(b);
  layersPart(b);
  mixPart(b);
  picksPart(b);
  drumsPart(b);
  loadPart(b);
  sysexPart(b);
  if (sensing === 'cable') sensingPart(b);

  const cable = b.parts.flatMap((p) => p.messages);
  const fed = sensing === 'feed-only';
  const feed = Buffer.concat([opening, ...(fed ? cable : []), ...(sensing === 'cable' ? [] : [sensingFeedPart()])]);
  const feedMessages = parseMidi(feed).messages.length;
  const messages = fed ? [] : cable;
  /** The feed's messages ahead of the cable set, wherever the set goes. */
  const ahead = fed ? parseMidi(opening).messages.length : feedMessages;
  const short = testSet().parts[0];
  return {
    feed,
    parts: fed ? [] : b.parts,
    messages,
    bytes: Buffer.concat(messages),
    heldAt: heldAt.map(({ at, parts }) => ({ at: ahead + at, parts })),
    sensingAt: sensing === 'cable' ? feedMessages + messages.length - 1 : feedMessages - 1,
    snapshots: b.snapshots(),
    tail: { messages: short.messages, bytes: Buffer.concat(short.messages) },
  };
}
