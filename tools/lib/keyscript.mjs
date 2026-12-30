import { BANKS } from './banks.mjs';
import { XFADE_CENTRE } from './enginemodel.mjs';
import { LINEUP } from './engineset.mjs';
import { quitProblems, waitProblem } from './engineverify.mjs';
import { DISPLAYS, monoCardCells } from './screens.mjs';
import { addLayer, cloneProgram, setOps } from './sounds.mjs';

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
const VOLUME_MAX = 127;
const CELL_BYTES = 4000;
const COLS = 80;
const OP_FIELDS = ['AR', 'DR', 'SL', 'RR', 'OL', 'KSL', 'MULT', 'WAVE', 'TREM', 'VIB', 'SUS', 'KSR'];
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

/** The channel (1-based) the walk edits and the sounds it leaves behind: see `interfaceScript`. */
const WALK = { bass: 2, mutated: 3, variant: 4, panned: 5, quieter: 6, layered: 7, restored: 8, rolled: 9, layerNudged: 10, layerRolled: 16 };

/** The program the line-up puts on channel `ch` (1-based), as its bank holds it. */
const lineupProgram = (ch) => BANKS[LINEUP[ch - 1].bank].programs[LINEUP[ch - 1].number];

/** Channel `ch`'s line-up program with the layer Shift+Ins adds. */
const withLayerAdded = (ch) => addLayer(cloneProgram(lineupProgram(ch)));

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
 * operators' envelope rows, then undo and redo, and F2 to the overview and back. Still on channel 1, Shift+F12,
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
 * Shift+F11 on layer 1 revoices that layer. Then in the overview channel 5 set to L, channel 6's volume lowered five steps (SHOT
 * `overview`, with its mute marks), the fades waited out, the second AWAIT, and Esc (SHOT `prompt`) and Y to quit. A new
 * voice is all the walk sees of F12 or F11, so it does not tell a roll from a nudge. It has no mouse.
 *
 * `expect`: `shots` (each shot's `rows`: a row number and the text it must hold, `includes`, or must not, `lacks`,
 * judged from column `col` to the row's end when it names one),
 * `programs` (each channel's program `is` its 'lineup' one; 'edited', which is `program` (the line-up one when there is
 * none) with a new voice in each of `layers`, 1-based, and nothing else changed; or the 'program' given with it) and
 * `channels` (the hand-set CHAN values: `pan`, `xfade` and `mute` absolute, `volDelta` the change from report A's volume,
 * clamped to 0-127).
 *
 * @returns {{ text: string, expect: { shots: { name: string, rows: { row: number, col?: number, includes?: string, lacks?: string }[] }[], programs: ({ ch: number, is: 'lineup' } | { ch: number, is: 'edited', layers: number[], program?: import('./sounds.mjs').Program } | { ch: number, is: 'program', program: import('./sounds.mjs').Program })[], channels: { ch: number, volDelta?: number, pan?: 'L' | 'C' | 'R', xfade?: number, mute?: number }[] } }}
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
  add('TAP CTRL+Z', 'TAP CTRL+Y', 'TAP F2', 'TAP F2');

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

  add('; The overview: channel 5 to L, channel 6 quieter by a counted number of steps.', 'TAP DOWN', 'TAP TAB', 'TAP LEFT', 'TAP LEFT', 'TAP TAB', 'TAP DOWN');
  times(VOLUME_PRESSES, 'TAP LEFT');
  add('SHOT overview', `WAIT ${FADE_TICKS}`, 'AWAIT', '; Quit: channels 3, 7 to 10 and 16 are edited, so the prompt asks.', 'TAP ESC', 'SHOT prompt', 'TAP Y');

  const name = (ch) => lineupProgram(ch).name;
  return {
    text: `${lines.join('\r\n')}\r\n`,
    expect: {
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
            { row: 1, includes: 'PROGRAM' },
            { row: 1 + WALK.panned, includes: name(WALK.panned) },
            { row: 1 + WALK.panned, includes: '[L]' },
            { row: 1 + WALK.quieter, includes: name(WALK.quieter) },
            { row: 1 + WALK.layered, includes: '4-OP' },
            { row: 1 + WALK.restored, col: MUTE_COLUMN, includes: 'M' },
            { row: 1 + WALK.rolled, col: MUTE_COLUMN, includes: 'M' },
            { row: 1 + WALK.layerNudged, col: MUTE_COLUMN, includes: 'M' },
            { row: 1 + WALK.layered, col: MUTE_COLUMN, lacks: 'M' },
          ],
        },
        { name: 'prompt', rows: [{ row: 10, includes: 'Quit? Your edits will be lost.' }] },
      ],
      programs: LINEUP.map((_, i) => {
        const ch = i + 1;
        if (ch === WALK.layered) return { ch, is: 'program', program: layeredByWalk() };
        if (ch === WALK.restored) return { ch, is: 'program', program: restoredByWalk() };
        if (ch === WALK.mutated) return { ch, is: 'edited', layers: [1, 2] };
        if (ch === WALK.layerRolled) return { ch, is: 'edited', layers: [2] };
        if (ch === WALK.rolled) return { ch, is: 'edited', layers: [1, 2], program: withLayerAdded(ch) };
        if (ch === WALK.layerNudged) return { ch, is: 'edited', layers: [1], program: withLayerAdded(ch) };
        return { ch, is: 'lineup' };
      }),
      channels: [
        { ch: WALK.panned, pan: 'L' },
        { ch: WALK.quieter, volDelta: -VOLUME_PRESSES },
        { ch: WALK.restored, xfade: XFADE_CENTRE, mute: 1 },
        { ch: WALK.rolled, xfade: TWO_CELLS_IN, mute: 3 },
        { ch: WALK.layerNudged, xfade: XFADE_CENTRE, mute: 2 },
      ],
    },
  };
}

/**
 * Where a channel's program (`lines`, its PROGRAM lines' fields) differs from `program`, as short phrases: the octave, the
 * fixed note, the number of layers, and each layer's operators, detune, interval, connection, feedback and operator values, named by its
 * layer unless `program` has only layer 1. `wanted` names `program`'s values in the phrases. A layer in `revoiced`
 * (1-based) must instead have another connection, feedback or operator value than `program`'s.
 */
function differences(lines, program, wanted, revoiced = []) {
  const found = [];
  const [first] = lines;
  const check = (label, got, want, into = found) => {
    if (got !== want) into.push(`${label} is ${got}, ${wanted} ${want}`);
  };
  check('octave', first.octave, program.octave);
  check('fixed', first.fixed, program.fixed);
  check('layers', first.layers, program.layers.length);
  if (lines.length !== first.layers) found.push(`${lines.length} PROGRAM lines came for ${first.layers} layers`);
  program.layers.forEach((layer, j) => {
    const sent = lines.find((line) => line.layer === j + 1);
    if (!sent) {
      found.push(`layer ${j + 1} has no PROGRAM line`);
      return;
    }
    const prefix = program.layers.length > 1 ? `layer ${j + 1} ` : '';
    for (const field of ['ops', 'detune', 'interval']) check(`${prefix}${field}`, sent[field], layer[field]);
    const voice = [];
    for (const field of ['conn', 'fb']) check(`${prefix}${field}`, sent[field], layer[field], voice);
    for (let k = 0; k < layer.ops; k++) {
      OP_FIELDS.forEach((field, i) => check(`${prefix}operator ${k + 1} ${field}`, sent.op?.[k]?.[i], layer.op[k][field], voice));
    }
    if (!revoiced.includes(j + 1)) found.push(...voice);
    else if (!voice.length) found.push(`layer ${j + 1} has no new voice`);
  });
  return found;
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
 * revoiced in the expected layers, or the one given, as expected, its CHAN line naming the line-up's bank and number, and
 * `edited` for all but a line-up one; the hand-set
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
  for (const { ch, is, program, layers } of expect.programs) {
    const lines = programs.filter((line) => line.ch === ch);
    if (!lines.length) {
      fail(`program ${ch}: the report has no PROGRAM line for it`);
      continue;
    }
    const picked = lineupProgram(ch);
    const made = program !== undefined;
    const found = differences(lines, made ? program : picked, made ? 'expected' : 'line-up', layers);
    if (found.length) {
      const revoiced = layers ? ` with a new voice in layer ${layers.join(' and ')}` : '';
      const want = `${made ? `the program the walk makes of ${picked.name}` : `its line-up program (${picked.name})`}${revoiced}`;
      const more = found.length > MAX_DIFFERENCES ? `; and ${found.length - MAX_DIFFERENCES} more` : '';
      fail(`program ${ch}: expected ${want}, but ${found.slice(0, MAX_DIFFERENCES).join('; ')}${more}`);
    }
  }

  for (const { ch, is } of expect.programs) {
    const got = report.channels?.find((c) => c.ch === ch);
    if (!got) {
      fail(`CHAN ${ch}: missing from the key script report`);
      continue;
    }
    expectEqual(`CHAN ${ch}: bank`, got.bank, LINEUP[ch - 1].bank);
    expectEqual(`CHAN ${ch}: pgm`, got.pgm, LINEUP[ch - 1].number);
    expectEqual(`CHAN ${ch}: edited`, got.edited, is === 'lineup' ? 0 : 1);
  }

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
