import { isDeepStrictEqual } from 'node:util';
import { BANKS, KITS } from './banks.mjs';
import { CC_DRUMS, CC_MUTE1, XFADE_CENTRE, kitIn } from './enginemodel.mjs';
import { LINEUP } from './engineset.mjs';
import { checkDrums, programCells, programDifferences, quitProblems, waitProblem } from './engineverify.mjs';
import { DISPLAYS, monoCardCells } from './screens.mjs';
import { addLayer, cloneProgram, programRingTicks, setOps } from './sounds.mjs';

// The key script check mode runs in phase B (`SYNBLAST /CHECK /KEYS=`): the interface walk the lab runs, as the script
// text SYNBLAST reads and what its report B must show. The grammar is in `src/synblast/keyscr.h`.

/** The envelope rows of the channel view, top to bottom: Attack, Decay, Sustain Level and Release Rate. */
const ENVELOPE_ROWS = 4;
/** Left then Right on one envelope row of one operator, this many times: 8 stops of 24 ticks is over 10 s of redraws. */
const PAIRS_PER_ROW = 6;
/** The overview's volume presses, counted. */
const VOLUME_PRESSES = 5;
/** The BIOS ticks that outlast the longest fade (55). */
const FADE_TICKS = 60;
/** The BIOS ticks that outlast `CLAVINET`'s fade (3), and are far short of the one its silent carrier would give (55). */
const SHORT_FADE_TICKS = 10;
/** The drum the walk strikes last and lets die away by itself: the closed hi-hat, a short one. */
const HI_HAT = 42;
/** The key of the piano's Z on a drum channel: the kick. */
const KICK = 36;
/** The drums of the piano's X and C keys, the two snares, and of its P, the highest the computer keyboard reaches. */
const SNARE = 38;
const SNARE_2 = 40;
const KEYBOARD_TOP = 64;
/** The BIOS ticks the walk waits past a drum's ring time. */
const RING_MARGIN = 5;
/** F1 8: one of its carriers has attack rate 0 and a release rate that would take the longest fade. */
const CLAVINET = { bank: 0, number: 7 };
const VOLUME_MAX = 127;
const CELL_BYTES = 4000;
const COLS = 80;
const MAX_DIFFERENCES = 3;
/** The rows Up takes from Attack Rate to Detune on layer 2: Feedback, Connection, Variant, Interval, Detune. */
const AR_TO_DETUNE = 5;
/** The rows Down takes from Variant to Waveform: Connection, Feedback, the eleven parameters, Waveform. */
const VARIANT_TO_WAVE = 14;
/** The rows Up takes from Variant to the crossfader on layer 2: Interval, Detune, the crossfader. */
const VARIANT_TO_FADER = 3;
/** The rows Up takes from Waveform to the crossfader on layer 1, which has no Interval or Detune. */
const WAVE_TO_FADER = 15;
/** The crossfader's cells on each side of its middle one. */
const FADER_HALF = 6;
/** The crossfader's value two cells short of its layer 1 end. */
const TWO_CELLS_IN = 21;
/** The overview's column for the mark of a muted layer, the last one drawn. */
const MUTE_COLUMN = 78;
/** The overview's column of a drum channel's `DRUM`, where the four-operator mark stands otherwise. */
const DRUM_COLUMN = 31;
/** The overview's column before BNK, where a focused BNK has a pointer. */
const BANK_POINTER_COLUMN = 3;
/** The channel view's column of the bank's label and name, where `topCells` starts on the top row. */
const TOP_BANK_COLUMN = 24;
/** The overview's row of key hints, which in check mode names the chip's depth. */
const HINT_ROW = 23;
/** The rows Down takes from Attack Rate to Output Level. */
const AR_TO_LEVEL = 4;
/** The rows Down takes from Output Level to Pitch. */
const LEVEL_TO_PITCH = 8;
/** The channel view's column of a drum channel's Pitch on the bottom row. */
const PITCH_COLUMN = 61;
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** The steps a channel's history keeps, `UNDO_MAX` in `src/synblast/undo.h`. */
const UNDO_STEPS = 10;

/** The channel (1-based) the walk edits and the sounds it leaves behind: see `interfaceScript`. */
const WALK = { bass: 2, mutated: 3, variant: 4, panned: 5, quieter: 6, layered: 7, restored: 8, rolled: 9, layerNudged: 10, onScreen: 11, history: 12, stepped: 13, other: 14, listed: 15, layerRolled: 16 };

/**
 * The bank and number (both from 0) the walk leaves a channel on, where that is not the line-up's: F3 6 on channel 4,
 * F2 6 on channel 5, F3 17 on channel 11, F2 127 on channel 13, F1 6 on channel 14 and F3 99 on channel 15. `first` is the
 * pick before channel 11's last one.
 */
const LEFT_ON = {
  variant: { bank: 2, number: 5 },
  panned: { bank: 1, number: 5 },
  onScreen: { bank: 2, number: 16, first: 14 },
  stepped: { bank: 1, number: 126 },
  other: { bank: 0, number: 5 },
  listed: { bank: 2, number: 98 },
};

/** The kit slot (bank and number from 0) the walk leaves channel `WALK.layerNudged` on, on drums: F3's one kit. */
const KIT_LEFT = { bank: 2, number: 0 };

/** The program number (from 0) a `MIDI` step picks on channel `WALK.rolled` while the sound list is open on it. */
const PICKED_UNDER_LIST = 100;

/** The program the line-up puts on channel `ch` (1-based), as its bank holds it. */
const lineupProgram = (ch) => BANKS[LINEUP[ch - 1].bank].programs[LINEUP[ch - 1].number];

/** F4 held into a repeat, which must switch the depth once. */
const HOLD_F4 = ['DOWN F4', 'DOWN F4', 'UP F4'];

/** `programCells` of a slot, as an overview row holds them. */
const cellsOf = ({ bank, number }, edited = false) => programCells({ bank, pgm: number, edited });

/** The bank's label and name as the channel view's top row holds them. */
const bankCells = (bank) => `F${bank + 1} ${BANKS[bank].name}`.padEnd(15);

/** The channel view's top row from its bank to the `*`, as a shot reads it: the arrows show as '.'. */
const topCells = ({ bank, number }, edited = false) =>
  `${bankCells(bank)} .  Program . ${String(number + 1).padStart(3)} . ${BANKS[bank].programs[number].name.padEnd(16)} ${edited ? '*' : ' '}`;

/** The drum on `key` of the kit in `slot`, as the factory has it. */
function kitDrum({ bank, number }, key) {
  const kit = kitIn(bank, number);
  return kit.drums[key - kit.low];
}

/** `topCells` of a drum channel on the drum `key` of the kit in `slot`. */
const drumCells = (slot, key, edited = false) =>
  `${bankCells(slot.bank)} . Kit . ${String(slot.number + 1).padStart(3)} . . ${String(key).padStart(2)} ${kitDrum(slot, key).name.padEnd(16)} . ${edited ? '*' : ' '}`;

/** A drum channel's bottom row from Pitch: the drum on `key` of the kit in `slot`, `by` semitones from its own note. */
const pitchCells = (slot, key, by = 0) => {
  const note = kitDrum(slot, key).fixed + by;
  return `Pitch ${NOTE_NAMES[note % 12]}${Math.floor(note / 12) - 1}`;
};

/** The drums the walk leaves edited, value for value: one of channel `WALK.panned`'s kit and two of channel 10's. */
function drumsByWalk() {
  const made = (ch, slot, key, change) => {
    const program = cloneProgram(kitDrum(slot, key));
    change(program);
    return { ch, key, program };
  };
  const quieter = (program) => {
    program.layers[0].op[0].OL -= 1;
  };
  return [
    // A channel's first kit is the one in slot 1 of its normal side's bank.
    made(WALK.panned, { bank: LEFT_ON.panned.bank, number: 0 }, KICK, quieter),
    made(WALK.layerNudged, KIT_LEFT, SNARE, (program) => {
      quieter(program);
      addLayer(program);
    }),
    made(WALK.layerNudged, KIT_LEFT, SNARE_2, (program) => {
      quieter(program);
      program.fixed += 1;
    }),
  ];
}

/** A `MIDI` step of the bytes `message`, and the two that pick a program: a channel is 1-based, a bank and number from 0. */
const midi = (...message) => `MIDI ${message.map((byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join('')}`;
const programChange = (ch, number) => midi(0xc0 | (ch - 1), number);
const select = (ch, { bank, number }) => [midi(0xb0 | (ch - 1), 0, bank), programChange(ch, number)];
/** A `MIDI` step of CC 83, which puts channel `ch` on its drum side or back on its normal one. */
const drumsSetting = (ch, on) => midi(0xb0 | (ch - 1), CC_DRUMS, on ? 127 : 0);

/**
 * A channel the walk leaves on the program of `slot`: as its bank holds it, or with `change` made to it, which makes it
 * an edited one.
 */
function leftOn(ch, slot, change) {
  const program = cloneProgram(BANKS[slot.bank].programs[slot.number]);
  change?.(program);
  return { ch, is: 'program', slot: { bank: slot.bank, number: slot.number }, program, edited: change !== undefined };
}

/** The program the walk leaves on channel `WALK.history`: the line-up one two Left presses of Output Level down. */
function historyByWalk() {
  const program = cloneProgram(lineupProgram(WALK.history));
  program.layers[0].op[0].OL -= 2;
  return program;
}

/** Channel `ch`'s line-up program with the layer Shift+Ins adds. */
const withLayerAdded = (ch) => addLayer(cloneProgram(lineupProgram(ch)));

/**
 * The program the walk makes of channel `WALK.rolled`'s line-up one, but for the new voices: the added layer, detuned one
 * step more after the sound list is cancelled.
 */
function rolledByWalk() {
  const program = withLayerAdded(WALK.rolled);
  program.layers[1].detune += 1;
  return program;
}

/** The program the walk makes of channel `WALK.layered`'s line-up one. */
function layeredByWalk() {
  const program = withLayerAdded(WALK.layered);
  const [first, second] = program.layers;
  second.detune += 1;
  second.interval += 1;
  setOps(second, 4);
  first.op[0].WAVE += 1;
  program.octave += 1;
  return program;
}

/** The program the walk makes of channel `WALK.restored`'s line-up one: the layer it adds, edits, removes and brings back. */
function restoredByWalk() {
  const program = withLayerAdded(WALK.restored);
  program.layers[1].op[0].WAVE += 1;
  return program;
}

/**
 * The interface walk the lab runs, as script text and what its report B must show. The walk, from every channel on its
 * line-up program (`LINEUP`) with the overview showing:
 * after the first AWAIT, in the channel view of channel 1 (the heaviest screen) ten seconds of Left and Right on both
 * operators' envelope rows, then undo and redo, F4 to the Deep tremolo and vibrato, and F2 to the overview and back.
 * Still on channel 1, Shift+F12,
 * Shift+F11, F12 and F11 are each held into a repeat and taken back by one undo; on the first, F12 is let go before
 * Shift, and the piano strip names the note before that (SHOT `held`) and not after (SHOT `released`). Ctrl+Left goes
 * round to channel 16, where one undo takes back an F12 and Shift+F12 then revoices layer 2 alone. Ctrl+Right twice goes to
 * channel 2, where a held piano key, Random and an undo (a CHORD of Ctrl+Z, its four events queued at once) leave its
 * line-up sound; Mutate on channel 3 changes both layers; channel 4's Variant switched and undone; the help (SHOT
 * `help`). Then channel 7, opened from the overview, gets a second layer (Shift+Ins), whose detune, interval and operators
 * are changed (SHOT `layer2`, after Ctrl+Tab and Ctrl+Del, which must do nothing), and on layer 1, where Up from Variant
 * reaches the crossfader and stops there, its waveform and the octave (SHOT `octave`). On channel 8 a layer is added under
 * a held piano key and its waveform changed; both layers are muted (Shift+Space) and the crossfader run past its layer 2
 * end, which a layer switch keeps (SHOT `muted`); removing layer 2 clears its mute and centres the crossfader, after
 * which Ctrl+Ins adds no layer and Up stops at Variant, which Right switches (SHOT `removed`), and two undos take that
 * back and bring the edited layer back with neither. Channel 9 gets a
 * second layer and F12, which revoices both; then its crossfader is run past the layer 1 end and two cells back, and both
 * layers muted, layer 1's with a Shift+Space held into a repeat, which toggles once; Space alone does nothing, and an undo
 * and a redo take back the F12 and no mute or crossfader (SHOT `faded`). Channel 10 gets a layer, mutes it alone and
 * Shift+F11 on layer 1 revoices that layer. Then in the overview channel 5 set to L, channel 6's volume lowered five steps
 * (SHOT `overview`, with its mute marks and `Depth: Deep`), and F4 back to Shallow.
 *
 * Each F4 is held into a repeat, which switches once.
 *
 * Then the banks and programs. On the overview, Left on channel 3's BNK, the first bank, leaves its edits (SHOT `banks`,
 * still Shallow);
 * channel 13 is picked to program 128 over MIDI, and PGM and BNK step both ways and stop at their ends, then PgUp, PgDn
 * and Ctrl+PgUp, PgDn. In the channel view of channel 4, on the last bank: an edit, Ctrl+PgDn, which does nothing and
 * records nothing, PgDn and two undos (SHOT `back`, the edit on the program before; SHOT `clean`); then PgDn and Ctrl+Z
 * queued as one CHORD, and a redo. On channel 11, F12 held over a bank select and program change sent as `MIDI`, whose
 * repeat rolls nothing (SHOT `midi`), a pick with the help open, which stays open, an edit of the new program, and a pick
 * for channel 14. On channel 12 one Left more on Output Level than the history keeps, PgDn, one Ctrl+Z more than it
 * keeps, as many redos as it keeps (SHOT `redone`, back on the picked program) and as many undos.
 *
 * Then the sound list. F3 on channel 15, from the overview, moves all four ways past a scroll (and once past the last
 * column, which does nothing), steps a bank, goes Deep again with F4 and keeps the program with Enter; it is kept again two
 * moves on, then opened, moved, picked over MIDI, moved and cancelled with Esc. One Ctrl+Z in the channel view takes back the second keep alone.
 * On channel 9, muted and its crossfader off centre, on layer 2 with Detune focused, F3 moves over one-layer programs and
 * a `MIDI` program change picks another (SHOT `list`, the view under it as it was); Esc, and a Right that must land on
 * layer 2's Detune; then F3 and Enter with no move, which keeps the edits.
 *
 * Then channel 10, its normal side judged by the `overview` shot and left alone from here on. F5 from the overview puts it
 * on drums, and Z plays the kick (SHOT `drums`: the row marked DRUM with the kit's name, the hint, the drum's name on the
 * strip); a held F5 switches once, and a press switches back. The kit list takes a bank step, PgUp and PgDn, which find no
 * other kit (SHOT `kits`), and is cancelled; then the step again, kept with Enter, and PgUp and PgDn in the overview. With
 * the list open and moved, CC 83 over `MIDI` closes it as Enter does and switches to the normal side, and CC 83 again puts
 * the drums back. F5 in the channel view switches to the normal side (SHOT `normal`, its mute mark still there), F5
 * switches back, and one bank step down the list, kept, ends on F2's kit: so only if CC 83 kept F3's.
 *
 * Then channel 10's drums in the channel view, where X, C and P choose theirs and Ctrl+Up goes on to the kit's last drum
 * and stops there, and notes over `MIDI` choose none (SHOT `top`). Two changes from edited kits: one undo brings back the
 * newer, the next takes its edit, and no more is left, so the walk stays on F3's kit. There an edit on each snare (SHOT
 * `edited`) and the kick, which has none (SHOT `plain`); undo and redo of both, which select them; Pitch up twice and down
 * on Snare 2, and Mutate taken back; a second layer on Snare 1 and its Pitch down; F2's kit by F3 and Enter, Ctrl+Z
 * (SHOT `kitback`), Ctrl+Y and Ctrl+Z; F3, moves and Esc; F5 there and back and Ctrl+Z, which takes back that Pitch;
 * last a program change over `MIDI` puts the factory kit in (SHOT `replaced`) and Ctrl+Z brings the edited one back.
 *
 * Then the fades are waited out, and the second AWAIT. What follows is judged by what still sounds at the end, so it
 * runs after the lab's load, whose all-notes-off would release a held note and whose notes would still be fading. That
 * all-notes-off does not stop a ringing drum, and the load strikes channel 10 while it is on drums, so the first step is
 * CC 120 on channel 10.
 *
 * A pick of the program a channel is on is a change of program, and so are its undo and redo: on channel 1 an edit, the
 * pick, a note over `MIDI` and Ctrl+Z, then the edit's undo; on channel 2 an edit, the pick, its undo, a note and Ctrl+Y.
 * Neither note gets a note-off, so one that is not released is still held at the end. Both channels end on their line-up
 * programs.
 *
 * Then the interface on channels that are on drums, which must leave their normal side's slot, program and edited flag
 * alone. Channel 2, one drum of its kit edited by the test set: PgDn finds no other kit, and F3, a bank step and Esc put
 * that kit back, edit and all. Channel 1: F3 and a switch to its normal side over `MIDI`, which closes the list with
 * nothing to keep; then F3, Down and a switch to drums and back, which keeps the move as one step, taken back by a Ctrl+Z
 * in the channel view; then muted. Channel 5: a pick over `MIDI`, then on drums Ctrl+Z and Ctrl+Y in the channel view,
 * which are the kit's and leave the pick alone, and an edit of its kick, the one edit of a channel that ends on its normal
 * side. Each is switched back, so its CHAN line names the normal side's slot.
 *
 * Last, those notes' fades are waited out, and channel 6 picks `CLAVINET`, plays and releases a note, goes back to its
 * line-up program and waits `SHORT_FADE_TICKS`: its voices are free by the end only if the carrier that never sounds does
 * not lengthen the fade. Channel 10, on drums, then strikes a closed hi-hat, with no note-off and nothing sent to it
 * after: the voices are free by the end only if the drum dies away by itself. It ends on drums, its CHAN line naming its
 * kit's slot, while its PROGRAM lines are still its normal side's. Also: channel 4 is on drums for the `overview` shot,
 * whose row shows the kit, marked DRUM without the program's 4-OP mark. Then Esc (SHOT `prompt`) and Y to quit, still Deep, so the quit snapshot must show Shallow. A new voice is all the walk sees of F12 or F11, so it
 * does not tell a roll from a nudge. It has no mouse.
 *
 * `expect`: `shots` (each shot's `rows`: a row number and the text it must hold, `includes`, or must not, `lacks`,
 * judged from column `col` to the row's end when it names one),
 * `programs` (each channel's program `is` its 'lineup' one; 'edited', which is `program` (the line-up one when there is
 * none) with a new voice in each of `layers`, 1-based, and nothing else changed; or the 'program' given with it. `slot` is
 * the bank and number its CHAN line must name, the line-up's when there is none, and `edited` what that line must say, 1
 * for all but a 'lineup' one when there is none; with `kit`, the bank and slot of a channel that ends on drums, whose CHAN
 * line names them, edited when `drums` has a drum of it), `drums` (every drum of the channels it names that ends edited)
 * and `channels` (the hand-set CHAN values: `pan`, `xfade` and `mute`
 * absolute, `volDelta` the change from report A's volume, clamped to 0-127).
 *
 * @returns {{ text: string, expect: { drums: { ch: number, key: number, program: import('./sounds.mjs').Program }[], shots: { name: string, rows: { row: number, col?: number, includes?: string, lacks?: string }[] }[], programs: ({ ch: number, is: 'lineup' } | { ch: number, is: 'edited', layers: number[], program?: import('./sounds.mjs').Program, kit?: { bank: number, number: number } } | { ch: number, is: 'program', program: import('./sounds.mjs').Program, slot?: { bank: number, number: number }, edited?: boolean })[], channels: { ch: number, volDelta?: number, pan?: 'L' | 'C' | 'R', xfade?: number, mute?: number }[] } }}
 */
export function interfaceScript() {
  const lines = [];
  const add = (...steps) => lines.push(...steps);
  const times = (n, ...steps) => {
    for (let i = 0; i < n; i++) add(...steps);
  };

  add('; The interface walk the lab runs: every view and command, headlessly.', 'AWAIT', '; Channel 1 under load: both operators envelopes, down then up.', 'TAP ENTER');
  for (const step of ['TAP DOWN', 'TAP UP']) {
    for (let row = 0; row < ENVELOPE_ROWS; row++) {
      if (row > 0) add(step);
      times(PAIRS_PER_ROW, 'TAP LEFT', 'WAIT 2', 'TAP RIGHT', 'WAIT 2');
    }
    if (step === 'TAP DOWN') add('TAP TAB');
  }
  add('TAP CTRL+Z', 'TAP CTRL+Y', '; Deep from the channel view.', ...HOLD_F4, 'TAP F2', 'TAP F2');

  add('; Channel 1: Shift+F12 held into a repeat is one undo step, and its note ends when F12 goes up before Shift.');
  add('DOWN SHIFT', 'DOWN F12', 'DOWN F12', 'SHOT held', 'UP F12', 'UP SHIFT', 'SHOT released', 'TAP CTRL+Z');
  add('; Shift+F11 held into a repeat is one undo step too.', 'DOWN SHIFT', 'DOWN F11', 'DOWN F11', 'UP F11', 'UP SHIFT', 'TAP CTRL+Z');
  add('; So are F12 and F11 held into a repeat.', 'DOWN F12', 'DOWN F12', 'UP F12', 'TAP CTRL+Z', 'DOWN F11', 'DOWN F11', 'UP F11', 'TAP CTRL+Z');

  add('; Channel 16: one Ctrl+Z takes back all of an F12; then Shift+F12 on layer 2 revoices that layer alone.', 'TAP CTRL+LEFT', 'TAP F12', 'TAP CTRL+Z', 'TAP SHIFT+TAB', 'TAP SHIFT+F12', 'TAP CTRL+RIGHT');
  add('; Channel 2: a held piano key, Random, release, and an undo whose events all arrive before the interface looks.', 'TAP CTRL+RIGHT', 'DOWN Z', 'WAIT 2', 'TAP F12', 'WAIT 2', 'UP Z', 'CHORD CTRL+Z');
  add('; Channel 3: Mutate changes both layers, left edited. Channel 4: Variant switched and undone.', 'TAP CTRL+RIGHT', 'TAP F11', 'TAP CTRL+RIGHT');
  times(4, 'TAP UP');
  add('TAP RIGHT', 'TAP CTRL+Z', '; The channel help, then back to the overview.', 'TAP F1', 'SHOT help', 'TAP ESC', 'TAP ESC');

  add('; Channel 7: add a layer; on it detune, interval and variant.');
  times(WALK.layered - WALK.variant, 'TAP DOWN');
  add('TAP ENTER', 'TAP SHIFT+INS');
  times(AR_TO_DETUNE, 'TAP UP');
  add('TAP RIGHT', 'TAP DOWN', 'TAP RIGHT', 'TAP DOWN', 'TAP RIGHT', '; Ctrl+Tab, Ctrl+Del and Ctrl+Shift+Tab are bound to nothing.', 'TAP CTRL+TAB', 'TAP CTRL+DEL', 'SHOT layer2');
  add('TAP CTRL+SHIFT+TAB', '; Layer 1: Up reaches the crossfader, the top row; waveform and octave, then back to layer 2.', 'TAP SHIFT+TAB', 'TAP UP', 'TAP UP', 'TAP DOWN');
  times(VARIANT_TO_WAVE, 'TAP DOWN');
  add('TAP RIGHT', 'TAP DOWN', 'TAP RIGHT', 'SHOT octave', 'TAP SHIFT+TAB');

  add('; Channel 8: add a layer under a held note and change its waveform. Ctrl+Ins adds nothing.', 'TAP CTRL+RIGHT');
  add('DOWN X', 'WAIT 2', 'TAP SHIFT+INS', 'WAIT 2', 'UP X', 'TAP UP', 'TAP RIGHT');
  add('; Mute both layers and run the crossfader past the layer 2 end; a layer switch keeps them.', 'TAP SHIFT+SPACE', 'TAP SHIFT+TAB', 'TAP SHIFT+SPACE');
  times(WAVE_TO_FADER, 'TAP UP');
  times(FADER_HALF + 1, 'TAP RIGHT');
  add('TAP SHIFT+TAB', 'SHOT muted');
  add('; Removing layer 2 clears its mute and centres the crossfader.', 'TAP SHIFT+DEL', 'TAP SHIFT+TAB', 'TAP CTRL+INS');
  add('; On one layer Up stops at Variant, which Right switches; two undos take that back and the removal.', 'TAP UP', 'TAP RIGHT');
  add('SHOT removed', 'TAP CTRL+Z', 'TAP CTRL+Z');
  add('; Channel 9: add a layer, then F12 revoices both, left edited.', 'TAP CTRL+RIGHT', 'TAP SHIFT+INS', 'TAP F12');
  add('; The crossfader past the layer 1 end and two cells back, and layer 2 muted.');
  times(VARIANT_TO_FADER, 'TAP UP');
  times(FADER_HALF + 1, 'TAP LEFT');
  add('TAP RIGHT', 'TAP RIGHT', 'TAP SHIFT+SPACE');
  add('; Shift+Space held into a repeat mutes layer 1 once, and Space alone does nothing.', 'TAP SHIFT+TAB', 'DOWN SHIFT', 'DOWN SPACE', 'DOWN SPACE', 'UP SPACE', 'UP SHIFT', 'TAP SPACE');
  add('; Undo and redo take back the F12, and no mute or crossfader.', 'TAP CTRL+Z', 'TAP CTRL+Y', 'SHOT faded');
  add('; Channel 10: add a layer and mute it, then Shift+F11 on layer 1 revoices that one alone, left edited.', 'TAP CTRL+RIGHT', 'TAP SHIFT+INS', 'TAP SHIFT+SPACE', 'TAP SHIFT+TAB', 'TAP SHIFT+F11', 'TAP ESC');
  times(WALK.layerNudged - WALK.variant, 'TAP UP');

  add('; The overview: channel 5 to L, channel 6 quieter by a counted number of steps. It opens on Program.', 'TAP DOWN', 'TAP TAB', 'TAP TAB', 'TAP LEFT', 'TAP LEFT', 'TAP SHIFT+TAB', 'TAP DOWN');
  add('; Channel 4, four-operator, is on drums for the shot: its row is the kit, with no 4-OP.', drumsSetting(WALK.variant, true));
  times(VOLUME_PRESSES, 'TAP LEFT');
  add('SHOT overview', drumsSetting(WALK.variant, false), '; Shallow again from the overview.', ...HOLD_F4, '; Channel 3, edited, is on the first bank: Left on BNK does nothing.');
  times(WALK.quieter - WALK.mutated, 'TAP UP');
  add('TAP SHIFT+TAB', 'TAP SHIFT+TAB', 'TAP LEFT', 'SHOT banks');

  add('; Channel 13 to program 128 over MIDI: PGM and BNK step both ways and stop at their ends; then the keys.');
  times(WALK.stepped - WALK.mutated, 'TAP DOWN');
  add(programChange(WALK.stepped, 127), 'TAP TAB', 'TAP RIGHT', 'TAP LEFT', 'TAP RIGHT', 'TAP SHIFT+TAB', 'TAP RIGHT', 'TAP RIGHT', 'TAP LEFT', 'TAP LEFT');
  add('TAP PGUP', 'TAP PGUP', 'TAP PGDN', 'TAP CTRL+PGDN', 'TAP CTRL+PGDN', 'TAP CTRL+PGUP');

  add('; Channel 4, on the last bank: an edit, a bank step that cannot move, the next program, and two undos.');
  times(WALK.stepped - WALK.variant, 'TAP UP');
  add('TAP ENTER', 'TAP CTRL+DOWN', 'TAP CTRL+PGDN', 'TAP PGDN', 'TAP CTRL+Z', 'SHOT back', 'TAP CTRL+Z', 'SHOT clean');
  add('; PgDn and Ctrl+Z, every event queued before the interface takes the first; the redo is the next program again.', 'CHORD PGDN,CTRL+Z', 'TAP CTRL+Y', 'TAP ESC');

  add('; Channel 11: F12 held over a bank select and program change; the repeat of F12 must roll nothing.');
  times(WALK.onScreen - WALK.variant, 'TAP DOWN');
  add('TAP ENTER', 'DOWN F12', ...select(WALK.onScreen, { bank: LEFT_ON.onScreen.bank, number: LEFT_ON.onScreen.first }), 'DOWN F12', 'UP F12', 'WAIT 2', 'SHOT midi');
  add('; A pick with the help open leaves it open: F1 closes it, and the edit lands on the new program.', 'TAP F1', programChange(WALK.onScreen, LEFT_ON.onScreen.number), 'TAP F1', 'TAP CTRL+DOWN');
  add('; A pick for another channel.', ...select(WALK.other, LEFT_ON.other), 'TAP ESC');

  add('; Channel 12: more edits than the history keeps, then a pick; undo past the oldest step kept, redo to the pick, undo.', 'TAP DOWN', 'TAP ENTER');
  times(AR_TO_LEVEL, 'TAP DOWN');
  times(UNDO_STEPS + 1, 'TAP LEFT');
  add('TAP PGDN');
  times(UNDO_STEPS + 1, 'TAP CTRL+Z');
  times(UNDO_STEPS, 'TAP CTRL+Y');
  add('SHOT redone');
  times(UNDO_STEPS, 'TAP CTRL+Z');
  add('TAP ESC');

  add('; Channel 15, the sound list: all four ways past a scroll, Right past the last column, a bank step, Enter.');
  times(WALK.listed - WALK.history, 'TAP DOWN');
  add('TAP F3', 'TAP RIGHT', 'TAP RIGHT', 'TAP RIGHT', 'TAP DOWN', 'TAP DOWN', 'TAP UP', 'TAP LEFT', 'TAP CTRL+PGDN', '; Deep from the list, and left so to the end.', ...HOLD_F4, 'TAP ENTER');
  add('; Kept again two moves on; then moves and a pick over MIDI, all cancelled.', 'TAP F3', 'TAP LEFT', 'TAP DOWN', 'TAP ENTER');
  add('TAP F3', 'TAP DOWN', programChange(WALK.listed, 5), 'TAP RIGHT', 'TAP ESC');
  add('; One undo takes back the second keep alone.', 'TAP ENTER', 'TAP CTRL+Z', 'TAP ESC');

  add('; Channel 9, muted and faded, on layer 2 with Detune focused: the list over one-layer programs, a pick over MIDI.');
  times(WALK.listed - WALK.rolled, 'TAP UP');
  add('TAP ENTER', 'TAP SHIFT+TAB');
  times(AR_TO_DETUNE, 'TAP UP');
  add('TAP F3', 'TAP DOWN', 'TAP RIGHT', programChange(WALK.rolled, PICKED_UNDER_LIST), 'WAIT 2', 'SHOT list');
  add('; Esc cancels all of it, so Right is still Detune on layer 2; Enter with no move keeps the edits.', 'TAP ESC', 'TAP RIGHT', 'TAP F3', 'TAP ENTER', 'TAP ESC');

  const drumChannel = WALK.layerNudged - 1;
  const drumsOn = WALK.layerNudged;
  add('; Channel 10, its normal side judged: F5 puts it on drums, where Z is the kick.', 'TAP DOWN', 'TAP F5', 'DOWN Z', 'SHOT drums', 'UP Z');
  add('; A held F5 switches once, to the normal side; the next press is the drums again.', 'DOWN F5', 'DOWN F5', 'UP F5', 'TAP F5');
  add("; The kit list: a bank step, PgUp and PgDn, which find no other kit, and Esc back to F1's.", 'TAP F3', 'TAP CTRL+PGDN', 'TAP PGUP', 'TAP PGDN', 'SHOT kits', 'TAP ESC');
  add("; The step again, kept with Enter: F2's.", 'TAP F3', 'TAP CTRL+PGDN', 'TAP ENTER', 'TAP PGUP', 'TAP PGDN');
  add("; CC 83 closes the moved list as Enter does, keeping F3's kit, and with the list closed puts the drums back.");
  add('TAP F3', 'TAP CTRL+PGDN', drumsSetting(drumsOn, false), drumsSetting(drumsOn, true));
  add('; F5 in the channel view: the normal side again.', 'TAP ENTER', 'TAP F5', 'TAP ESC', 'SHOT normal');
  add("; Back on drums, one bank step down the list from F3's kit, kept: it ends on F2's.", 'TAP F5', 'TAP F3', 'TAP CTRL+PGUP', 'TAP ENTER');

  const firstKit = { bank: 1, number: 0 };
  const kitTop = kitIn(firstKit.bank, firstKit.number).low + kitIn(firstKit.bank, firstKit.number).drums.length - 1;
  const keptKit = (step) => ['TAP F3', `TAP CTRL+${step}`, 'TAP ENTER'];
  add("; Its drums in the channel view: X, C and P choose theirs, Ctrl+Up goes on to the kit's last one and stops there,");
  add('; and no note over MIDI chooses one.', 'TAP ENTER', 'TAP X', 'TAP C', 'TAP P');
  times(kitTop - KEYBOARD_TOP + 1, 'TAP CTRL+UP');
  add(midi(0x90 | drumChannel, 45, 100), midi(0x90 | drumChannel, 50, 100), 'WAIT 2', 'SHOT top');
  add("; Two changes from edited kits: an edit, F3's kit, an edit there and F2's again. One Ctrl+Z brings back the second");
  add('; kit, the next takes back its edit, and there it stops: the first edited kit was dropped.', 'TAP X');
  times(AR_TO_LEVEL, 'TAP DOWN');
  add('TAP LEFT', ...keptKit('PGDN'), 'TAP LEFT', ...keptKit('PGUP'), 'TAP CTRL+Z', 'TAP CTRL+Z', 'TAP CTRL+Z');
  add('; An edit on one snare and one on the other, and the kick, which has none.');
  add('TAP LEFT', 'TAP C', 'TAP LEFT', 'SHOT edited', 'TAP Z', 'SHOT plain');
  add('; Undo takes back each, selecting its drum, and redo brings each back, so Pitch is then on the second snare.');
  add('TAP CTRL+Z', 'TAP CTRL+Z', 'TAP CTRL+Y', 'TAP CTRL+Y');
  times(LEVEL_TO_PITCH, 'TAP DOWN');
  add('TAP RIGHT', 'TAP RIGHT', 'TAP LEFT', '; Mutate and its undo; then a second layer on the first snare, and its Pitch down.', 'TAP F11', 'TAP CTRL+Z');
  add('TAP X', 'TAP SHIFT+INS', 'TAP LEFT', "; F2's kit by F3 and Enter: Ctrl+Z brings back the edited one, * and all; Ctrl+Y, Ctrl+Z.");
  add(...keptKit('PGUP'), 'TAP CTRL+Z', 'SHOT kitback', 'TAP CTRL+Y', 'TAP CTRL+Z');
  add('; F3, moves and Esc on the edited kit. F5 there and back, and Ctrl+Z still takes back the Pitch.');
  add('TAP F3', 'TAP CTRL+PGUP', 'TAP CTRL+PGUP', 'TAP CTRL+PGDN', 'TAP ESC', 'TAP F5', 'TAP F5', 'TAP CTRL+Z');
  add('; A program change over MIDI puts the factory kit in its place with the view open, and Ctrl+Z brings it back.');
  add(programChange(drumsOn, KIT_LEFT.number), 'WAIT 2', 'SHOT replaced', 'TAP CTRL+Z', 'TAP ESC');


  add(`WAIT ${FADE_TICKS}`, 'AWAIT', "; The load's drums on channel 10 ring on past its all-notes-off.", midi(0xb0 | drumChannel, 120, 0));
  add('; A pick of the program channel 1 is on is a change of program, and so is its undo: the note gets no note-off.');
  times(drumsOn - 1, 'TAP UP');
  add('TAP ENTER', 'TAP CTRL+DOWN', programChange(1, LINEUP[0].number), midi(0x90, 60, 100), 'TAP CTRL+Z', 'TAP CTRL+Z');
  add('; The same on channel 2 for the redo.', 'TAP CTRL+RIGHT', 'TAP CTRL+DOWN', programChange(2, LINEUP[1].number), 'TAP CTRL+Z', midi(0x91, 60, 100), 'TAP CTRL+Y', 'TAP ESC');

  add('; Channel 2 on drums, one drum of its kit edited: PgDn finds no other kit; F3, a bank step and Esc put it back.');
  add(drumsSetting(WALK.bass, true), 'TAP PGDN', 'TAP F3', 'TAP CTRL+PGDN', 'TAP ESC', drumsSetting(WALK.bass, false));
  add('; Channel 1: a switch to its normal side closes the kit list, with no move and so nothing to keep.', 'TAP UP', drumsSetting(1, true), 'TAP F3', drumsSetting(1, false));
  add('; Moved in the list and switched to drums under it: the move is kept as one step, which an undo takes back.');
  add('TAP F3', 'TAP DOWN', drumsSetting(1, true), drumsSetting(1, false), 'TAP ENTER', 'TAP CTRL+Z', 'TAP ESC', midi(0xb0, CC_MUTE1, 127));
  add("; Channel 5: a pick, then on drums Ctrl+Z and Ctrl+Y, which are the kit's and leave it, and an edit of its kick.");
  times(WALK.panned - 1, 'TAP DOWN');
  add(programChange(WALK.panned, LEFT_ON.panned.number), drumsSetting(WALK.panned, true), 'TAP ENTER', 'TAP CTRL+Z', 'TAP CTRL+Y');
  times(AR_TO_LEVEL, 'TAP DOWN');
  add('TAP LEFT', 'TAP ESC', drumsSetting(WALK.panned, false));

  add(`WAIT ${FADE_TICKS}`, '; Channel 6, Clavinet of the first bank: a released note is over long before the longest fade.');
  const { quieter } = WALK;
  add(...select(quieter, CLAVINET), midi(0x90 | (quieter - 1), 60, 100), midi(0x80 | (quieter - 1), 60, 64));
  add(...select(quieter, LINEUP[quieter - 1]), `WAIT ${SHORT_FADE_TICKS}`);
  const hat = KITS[BANKS[KIT_LEFT.bank].kit].drums[HI_HAT - kitIn(KIT_LEFT.bank, KIT_LEFT.number).low];
  add('; Channel 10, on drums: a closed hi-hat that gets no note-off and nothing after, so it must die away by itself.');
  add(midi(0xb0 | drumChannel, CC_DRUMS, 127), midi(0x90 | drumChannel, HI_HAT, 100), `WAIT ${programRingTicks(hat) + RING_MARGIN}`);
  add('; Quit on Deep: channels are edited, so the prompt asks.', 'TAP ESC', 'SHOT prompt', 'TAP Y');

  const name = (ch) => lineupProgram(ch).name;
  const historySlot = LINEUP[WALK.history - 1];
  // The overview's row with its BNK focused: a pointer in the column before it and in the one after it.
  const focusedBank = cellsOf(LINEUP[WALK.mutated - 1], true);
  return {
    text: `${lines.join('\r\n')}\r\n`,
    expect: {
      drums: drumsByWalk(),
      shots: [
        { name: 'held', rows: [{ row: 24, includes: 'C4' }] },
        { name: 'released', rows: [{ row: 24, includes: 'Octave 4' }, { row: 24, lacks: 'C4' }] },
        { name: 'help', rows: [{ row: 0, includes: name(WALK.variant) }, { row: 1, includes: 'Help' }, { row: 1, includes: 'Channel' }] },
        {
          name: 'layer2',
          rows: [
            { row: 1, includes: 'Detune +4' },
            { row: 1, includes: 'Interval +1' },
            { row: 1, includes: 'Variant 4-OP' },
          ],
        },
        { name: 'octave', rows: [{ row: 24, includes: 'Octave 5' }] },
        {
          name: 'muted',
          rows: [
            { row: 1, includes: 'Muted 1' },
            { row: 1, includes: 'Muted 2' },
            { row: 1, includes: '------------|' },
          ],
        },
        {
          name: 'removed',
          rows: [
            { row: 1, includes: '+ Layer 2' },
            { row: 1, includes: 'Muted 1' },
            { row: 1, includes: 'Variant 4-OP' },
            { row: 1, lacks: '---' },
          ],
        },
        {
          name: 'faded',
          rows: [
            { row: 1, includes: 'Muted 1' },
            { row: 1, includes: 'Muted 2' },
            { row: 1, includes: '--|----------' },
          ],
        },
        {
          name: 'overview',
          rows: [
            { row: 0, includes: 'SYNTH-BLASTER' },
            { row: 1, includes: 'CH BNK PGM NAME' },
            { row: 1 + WALK.panned, includes: name(WALK.panned) },
            { row: 1 + WALK.panned, includes: '[L]' },
            { row: 1 + WALK.quieter, includes: name(WALK.quieter) },
            { row: 1 + WALK.layered, includes: '4-OP' },
            { row: 1 + WALK.restored, col: MUTE_COLUMN, includes: 'M' },
            { row: 1 + WALK.rolled, col: MUTE_COLUMN, includes: 'M' },
            { row: 1 + WALK.layerNudged, col: MUTE_COLUMN, includes: 'M' },
            { row: 1 + WALK.layered, col: MUTE_COLUMN, lacks: 'M' },
            { row: 1 + WALK.variant, includes: KITS[BANKS[LINEUP[WALK.variant - 1].bank].kit].name },
            { row: 1 + WALK.variant, col: DRUM_COLUMN, includes: 'DRUM' },
            { row: 1 + WALK.variant, lacks: '4-OP' },
            { row: HINT_ROW, includes: 'Depth: Deep' },
            { row: HINT_ROW, includes: 'F5 Drums: Off' },
          ],
        },
        {
          name: 'banks',
          rows: [
            { row: 1 + WALK.mutated, col: BANK_POINTER_COLUMN, includes: `.${focusedBank.slice(0, 3)}.${focusedBank.slice(4)}` },
            { row: HINT_ROW, includes: 'Depth: Shallow' },
          ],
        },
        {
          name: 'back',
          rows: [
            { row: 0, col: TOP_BANK_COLUMN, includes: topCells(LINEUP[WALK.variant - 1], true) },
            { row: 24, includes: `Octave ${3 + lineupProgram(WALK.variant).octave}` },
          ],
        },
        {
          name: 'clean',
          rows: [
            { row: 0, col: TOP_BANK_COLUMN, includes: topCells(LINEUP[WALK.variant - 1]) },
            { row: 24, includes: `Octave ${4 + lineupProgram(WALK.variant).octave}` },
          ],
        },
        { name: 'midi', rows: [{ row: 0, col: TOP_BANK_COLUMN, includes: topCells({ bank: LEFT_ON.onScreen.bank, number: LEFT_ON.onScreen.first }) }] },
        { name: 'redone', rows: [{ row: 0, col: TOP_BANK_COLUMN, includes: topCells({ bank: historySlot.bank, number: historySlot.number + 1 }) }] },
        {
          name: 'list',
          rows: [
            { row: 0, col: TOP_BANK_COLUMN, includes: topCells(LINEUP[WALK.rolled - 1], true) },
            { row: 1, includes: `Channel ${WALK.rolled}` },
            { row: 2, includes: `F${LINEUP[WALK.rolled - 1].bank + 1} ${BANKS[LINEUP[WALK.rolled - 1].bank].name}` },
            { row: 2, includes: '65 to 112 of 128' },
            { row: 4 + (PICKED_UNDER_LIST % 16), includes: `${PICKED_UNDER_LIST + 1} ${BANKS[LINEUP[WALK.rolled - 1].bank].programs[PICKED_UNDER_LIST].name}` },
          ],
        },
        {
          name: 'drums',
          rows: [
            { row: 1 + drumsOn, includes: KITS[BANKS[0].kit].name },
            { row: 1 + drumsOn, col: DRUM_COLUMN, includes: 'DRUM' },
            { row: HINT_ROW, includes: 'F5 Drums: On' },
            { row: 24, includes: KITS[BANKS[0].kit].drums[KICK - kitIn(0, 0).low].name },
          ],
        },
        {
          name: 'kits',
          rows: [
            { row: 1, includes: `Kits . Channel ${drumsOn}` },
            { row: 2, includes: `F2 ${BANKS[1].name}` },
            { row: 4, includes: `1 ${KITS[BANKS[1].kit].name}` },
            // The slot after it is empty: a program list would name its second program there.
            { row: 5, lacks: BANKS[1].programs[1].name },
          ],
        },
        {
          name: 'normal',
          rows: [
            { row: 1 + drumsOn, includes: name(drumsOn) },
            { row: 1 + drumsOn, lacks: 'DRUM' },
            { row: 1 + drumsOn, col: MUTE_COLUMN, includes: 'M' },
            { row: HINT_ROW, includes: 'F5 Drums: Off' },
          ],
        },
        {
          name: 'top',
          rows: [
            { row: 0, col: TOP_BANK_COLUMN, includes: drumCells(firstKit, kitTop) },
            { row: 24, col: PITCH_COLUMN, includes: pitchCells(firstKit, kitTop) },
          ],
        },
        {
          name: 'edited',
          rows: [
            { row: 0, col: TOP_BANK_COLUMN, includes: drumCells(KIT_LEFT, SNARE_2, true) },
            { row: 24, col: PITCH_COLUMN, includes: pitchCells(KIT_LEFT, SNARE_2) },
          ],
        },
        { name: 'plain', rows: [{ row: 0, col: TOP_BANK_COLUMN, includes: drumCells(KIT_LEFT, KICK) }] },
        {
          name: 'kitback',
          rows: [
            { row: 0, col: TOP_BANK_COLUMN, includes: drumCells(KIT_LEFT, SNARE, true) },
            { row: 24, col: PITCH_COLUMN, includes: pitchCells(KIT_LEFT, SNARE, -1) },
          ],
        },
        {
          name: 'replaced',
          rows: [
            { row: 0, col: TOP_BANK_COLUMN, includes: drumCells(KIT_LEFT, SNARE) },
            { row: 24, col: PITCH_COLUMN, includes: pitchCells(KIT_LEFT, SNARE) },
          ],
        },
        { name: 'prompt', rows: [{ row: 10, includes: 'Quit? Your edits will be lost.' }, { row: HINT_ROW, includes: 'Depth: Deep' }] },
      ],
      programs: LINEUP.map((_, i) => {
        const ch = i + 1;
        if (ch === WALK.layered) return { ch, is: 'program', program: layeredByWalk() };
        if (ch === WALK.restored) return { ch, is: 'program', program: restoredByWalk() };
        if (ch === WALK.variant) return leftOn(ch, LEFT_ON.variant);
        if (ch === WALK.panned) return leftOn(ch, LEFT_ON.panned);
        if (ch === WALK.onScreen) return leftOn(ch, LEFT_ON.onScreen, (program) => { program.octave -= 1; });
        if (ch === WALK.history) return { ch, is: 'program', program: historyByWalk() };
        if (ch === WALK.stepped) return leftOn(ch, LEFT_ON.stepped);
        if (ch === WALK.other) return leftOn(ch, LEFT_ON.other);
        if (ch === WALK.listed) return leftOn(ch, LEFT_ON.listed);
        if (ch === WALK.mutated) return { ch, is: 'edited', layers: [1, 2] };
        if (ch === WALK.layerRolled) return { ch, is: 'edited', layers: [2] };
        if (ch === WALK.rolled) return { ch, is: 'edited', layers: [1, 2], program: rolledByWalk() };
        if (ch === WALK.layerNudged) return { ch, is: 'edited', layers: [1], program: withLayerAdded(ch), kit: KIT_LEFT };
        return { ch, is: 'lineup' };
      }),
      channels: [
        { ch: 1, xfade: XFADE_CENTRE, mute: 1 },
        { ch: WALK.panned, pan: 'L' },
        { ch: WALK.quieter, volDelta: -VOLUME_PRESSES },
        { ch: WALK.restored, xfade: XFADE_CENTRE, mute: 1 },
        { ch: WALK.rolled, xfade: TWO_CELLS_IN, mute: 3 },
        // The kit side's: the walk's mute of layer 2 stays with the normal side, which the overview shot shows.
        { ch: WALK.layerNudged, xfade: XFADE_CENTRE, mute: 0 },
      ],
    },
  };
}

/** The crossfader's glyphs as `rowText` shows them, so a shot can tell where the handle stands: line, handle, focused handle. */
const FADER_GLYPHS = { 0xc4: '-', 0xdb: '#', 0xb3: '|' };

/** Row `row` of 80 cells (character, attribute) as text: `FADER_GLYPHS` as they say, any other byte outside 20h-7Eh is '.'. */
const rowText = (cells, row) =>
  Array.from({ length: COLS }, (_, col) => {
    const ch = cells[(row * COLS + col) * 2];
    return FADER_GLYPHS[ch] ?? (ch >= 0x20 && ch <= 0x7e ? String.fromCharCode(ch) : '.');
  }).join('');

/** What is wrong with shot `name`: missing, of the wrong size, a card that differs from the back buffer, or a row without the text it must hold or with the text it must not. */
function shotProblems({ name, rows }, cells, display) {
  const back = cells?.[`${name}.back`];
  const card = cells?.[`${name}.card`];
  if (!back || !card) return [`shot ${name}: the report lacks ${[!back && `${name}.back`, !card && `${name}.card`].filter(Boolean).join(' and ')}`];
  if (back.length !== CELL_BYTES || card.length !== CELL_BYTES) {
    return [`shot ${name}: expected ${CELL_BYTES} bytes each of back and card, got ${back.length} and ${card.length}`];
  }
  const problems = [];
  const want = display === 'mono' ? monoCardCells(back) : back;
  const at = card.findIndex((byte, i) => byte !== want[i]);
  if (at >= 0) problems.push(`shot ${name}: the card's screen differs from what was drawn at row ${Math.floor(at / (COLS * 2))} col ${Math.floor((at % (COLS * 2)) / 2)}`);
  for (const { row, col, includes, lacks } of rows) {
    const text = rowText(back, row);
    const judged = text.slice(col ?? 0);
    const where = col === undefined ? `row ${row}` : `row ${row} from column ${col}`;
    if (includes !== undefined && !judged.includes(includes)) problems.push(`shot ${name}: ${where} lacks '${includes}': '${text.trimEnd()}'`);
    if (lacks !== undefined && judged.includes(lacks)) problems.push(`shot ${name}: ${where} still has '${lacks}': '${text.trimEnd()}'`);
  }
  return problems;
}

/**
 * Judges report B of a run with the key script against `expect` (see `interfaceScript`). `report` is report B decoded
 * (`decodeReport` of its lines), `before` report A decoded, for the counters and the CHAN volumes the walk changes;
 * `display` (`vga`, `ega` or `mono`) is the machine's. Each expected shot's card cells must equal its back cells (a mono
 * card's conversion of them) and pass its rows' text checks; each channel's program, every layer of it, is its line-up one,
 * revoiced in the expected layers (each heard operator's multiplier still in tune), or the one given, as expected, its CHAN line naming the expected bank and number,
 * `edited`, `drums` and `unsaved`; the DRUM lines of a channel in `expect.drums` are exactly those drums, value for value,
 * and every other channel's are report A's; the hand-set
 * CHAN values are what the keys give; held notes, voices in use and keys on are 0, with no overrun and no more
 * parse errors than report A; its longest MIDI wait is under `WAIT_LIMIT_US` (a machine with a `waitException` may reach its ceiling); report B logs no events or snapshot of its own; and the quit snapshot is a silent chip.
 *
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function verifyKeys({ report, before, expect, display, waitException = null }) {
  const problems = [];
  const fail = (text) => problems.push(text);
  const expectEqual = (label, got, want) => {
    if (got !== want) fail(`${label}: expected ${want}, got ${got}`);
  };

  if (!DISPLAYS[display]) fail(`display: expected one of ${Object.keys(DISPLAYS).join(', ')}, got ${display}`);
  if (!report.complete) fail('the key script report is not complete');
  if (!report.crcOk) fail('the key script report CRC does not match');
  expectEqual('key script report: event log bytes', report.bytes?.length ?? 0, 0);

  const engine = report.engine ?? {};
  for (const field of ['held', 'voices', 'keyon']) expectEqual(`key script report: engine.${field}`, engine[field], 0);
  expectEqual('key script report: result.overrun', report.result?.overrun, 0);
  expectEqual('key script report: result.errors', report.result?.errors, before.result?.errors);
  const waitFault = waitProblem(engine.wait, 'key script report: engine.wait', { exception: waitException });
  if (waitFault) fail(waitFault);

  for (const shot of expect.shots) problems.push(...shotProblems(shot, report.cells, display));

  const programs = report.programs ?? [];
  const reported = new Set(programs.map((line) => line.ch)).size;
  if (reported !== LINEUP.length) fail(`the report has PROGRAM lines for ${reported} channels, expected ${LINEUP.length}`);
  for (const { ch, program, layers, slot = LINEUP[ch - 1] } of expect.programs) {
    const lines = programs.filter((line) => line.ch === ch);
    if (!lines.length) {
      fail(`program ${ch}: the report has no PROGRAM line for it`);
      continue;
    }
    const picked = BANKS[slot.bank].programs[slot.number];
    const made = program !== undefined;
    const found = programDifferences(lines, made ? program : picked, made ? 'expected' : 'line-up', layers);
    if (found.length) {
      const revoiced = layers ? ` with a new voice in layer ${layers.join(' and ')}` : '';
      const want = `${made ? `the program the walk makes of ${picked.name}` : `its line-up program (${picked.name})`}${revoiced}`;
      const more = found.length > MAX_DIFFERENCES ? `; and ${found.length - MAX_DIFFERENCES} more` : '';
      fail(`program ${ch}: expected ${want}, but ${found.slice(0, MAX_DIFFERENCES).join('; ')}${more}`);
    }
  }

  const walked = new Set(expect.drums.map((drum) => drum.ch));
  for (const { ch, is, slot = LINEUP[ch - 1], edited = is !== 'lineup', kit } of expect.programs) {
    const got = report.channels?.find((c) => c.ch === ch);
    if (!got) {
      fail(`CHAN ${ch}: missing from the key script report`);
      continue;
    }
    const shown = kit ?? slot;
    const drumEdits = walked.has(ch) || (before.drums ?? []).some((line) => line.ch === ch);
    expectEqual(`CHAN ${ch}: drums`, got.drums, kit ? 1 : 0);
    expectEqual(`CHAN ${ch}: bank`, got.bank, shown.bank);
    expectEqual(`CHAN ${ch}: pgm`, got.pgm, shown.number);
    expectEqual(`CHAN ${ch}: edited`, got.edited, (kit ? walked.has(ch) : edited) ? 1 : 0);
    expectEqual(`CHAN ${ch}: unsaved`, got.unsaved, edited || drumEdits ? 1 : 0);
  }
  const left = (lines) => (lines ?? []).filter((line) => !walked.has(line.ch));
  if (!isDeepStrictEqual(left(report.drums), left(before.drums))) fail('key script report: the DRUM lines differ from report A\'s on a channel whose drums the walk leaves alone');
  const made = expect.drums.map(({ ch, key, program }) => ({ part: ch - 1, key, program }));
  checkDrums((report.drums ?? []).filter((line) => walked.has(line.ch)), made, fail);

  for (const { ch, volDelta, pan, xfade, mute } of expect.channels) {
    const got = report.channels?.find((c) => c.ch === ch);
    const was = before.channels?.find((c) => c.ch === ch);
    if (!got || !was) {
      fail(`CHAN ${ch}: missing from the ${got ? 'report before the walk' : 'key script report'}`);
      continue;
    }
    if (volDelta !== undefined) expectEqual(`CHAN ${ch}: vol`, got.vol, Math.min(VOLUME_MAX, Math.max(0, was.vol + volDelta)));
    if (pan !== undefined) expectEqual(`CHAN ${ch}: pan`, got.pan, pan);
    if (xfade !== undefined) expectEqual(`CHAN ${ch}: xfade`, got.xfade, xfade);
    if (mute !== undefined) expectEqual(`CHAN ${ch}: mute`, got.mute, mute);
  }

  if ((report.snapshots?.length ?? 0) > 1) fail(`the key script report has ${report.snapshots.length} snapshots, expected only the quit snapshot`);
  problems.push(...quitProblems(report.snapshots ?? []));
  return { ok: problems.length === 0, problems };
}
