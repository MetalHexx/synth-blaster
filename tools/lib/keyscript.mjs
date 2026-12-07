import { quitProblems, waitProblem } from './engineverify.mjs';
import { DISPLAYS, monoCardCells } from './screens.mjs';
import { SOUNDS } from './sounds.mjs';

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

/** The channel (1-based) the walk edits and the sounds it leaves behind: see `interfaceScript`. */
const WALK = { bass: 2, mutated: 3, variant: 4, panned: 5, quieter: 6 };

/**
 * The interface walk the lab runs, as script text and what its report B must show. The walk, from every channel on its
 * built-in sound with the overview showing:
 * after the first AWAIT, in the channel view of channel 1 (the heaviest screen) ten seconds of Left and Right on both
 * operators' envelope rows, then undo and redo, F2 to the overview and back, and Ctrl+Right to channel 2, where a held
 * piano key, Random and an undo (a CHORD of Ctrl+Z, its four events queued at once) leave its built-in sound; Mutate on channel 3, left edited; channel 4's Variant switched
 * and undone; the help (SHOT `help`); then in the overview channel 5 set to L, channel 6's volume lowered five steps
 * (SHOT `overview`), the fades waited out, the second AWAIT, and Esc (SHOT `prompt`) and Y to quit.
 *
 * `expect`: `shots` (each shot's `rows`: its row number and the text it must hold), `sounds` (each channel's sound `is`
 * its 'built-in' one or 'edited') and `channels` (the hand-set CHAN values: `pan` absolute, `volDelta` the change from
 * report A's volume, clamped to 0-127).
 *
 * @returns {{ text: string, expect: { shots: { name: string, rows: { row: number, includes: string }[] }[], sounds: { ch: number, is: 'built-in' | 'edited' }[], channels: { ch: number, volDelta?: number, pan?: 'L' | 'C' | 'R' }[] } }}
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

  add('; Channel 2: a held piano key, Random, release, and an undo whose events all arrive before the interface looks.', 'TAP CTRL+RIGHT', 'DOWN Z', 'WAIT 2', 'TAP F12', 'WAIT 2', 'UP Z', 'CHORD CTRL+Z');
  add('; Channel 3: Mutate, left edited. Channel 4: Variant switched and undone.', 'TAP CTRL+RIGHT', 'TAP F11', 'TAP CTRL+RIGHT');
  times(4, 'TAP UP');
  add('TAP RIGHT', 'TAP CTRL+Z', '; The channel help, then back to the overview.', 'TAP F1', 'SHOT help', 'TAP ESC', 'TAP ESC');

  add('; The overview: channel 5 to L, channel 6 quieter by a counted number of steps.', 'TAP DOWN', 'TAP TAB', 'TAP LEFT', 'TAP LEFT', 'TAP TAB', 'TAP DOWN');
  times(VOLUME_PRESSES, 'TAP LEFT');
  add('SHOT overview', `WAIT ${FADE_TICKS}`, 'AWAIT', '; Quit: channel 3 is edited, so the prompt asks.', 'TAP ESC', 'SHOT prompt', 'TAP Y');

  const name = (ch) => SOUNDS[ch - 1].name;
  return {
    text: `${lines.join('\r\n')}\r\n`,
    expect: {
      shots: [
        { name: 'help', rows: [{ row: 0, includes: name(WALK.variant) }, { row: 1, includes: 'Help' }, { row: 1, includes: 'Channel' }] },
        {
          name: 'overview',
          rows: [
            { row: 0, includes: 'SYNTH-BLASTER' },
            { row: 1 + WALK.panned, includes: name(WALK.panned) },
            { row: 1 + WALK.panned, includes: '[L]' },
            { row: 1 + WALK.quieter, includes: name(WALK.quieter) },
          ],
        },
        { name: 'prompt', rows: [{ row: 10, includes: 'Quit? Your edits will be lost.' }] },
      ],
      sounds: SOUNDS.map((_, i) => ({ ch: i + 1, is: i + 1 === WALK.mutated ? 'edited' : 'built-in' })),
      channels: [{ ch: WALK.panned, pan: 'L' }, { ch: WALK.quieter, volDelta: -VOLUME_PRESSES }],
    },
  };
}

/** Where `sound` (a SOUND line's fields) differs from `builtin`, as short phrases. */
function differences(sound, builtin) {
  const found = [];
  for (const field of ['ops', 'octave', 'conn', 'fb']) {
    if (sound[field] !== builtin[field]) found.push(`${field} is ${sound[field]}, built-in ${builtin[field]}`);
  }
  for (let k = 0; k < builtin.ops; k++) {
    OP_FIELDS.forEach((field, i) => {
      const want = builtin.op[k][field];
      if (sound.op?.[k]?.[i] !== want) found.push(`operator ${k + 1} ${field} is ${sound.op?.[k]?.[i]}, built-in ${want}`);
    });
  }
  return found;
}

/** Row `row` of 80 cells (character, attribute) as text: a byte outside 20h-7Eh is '.'. */
const rowText = (cells, row) =>
  Array.from({ length: COLS }, (_, col) => {
    const ch = cells[(row * COLS + col) * 2];
    return ch >= 0x20 && ch <= 0x7e ? String.fromCharCode(ch) : '.';
  }).join('');

/** What is wrong with shot `name`: missing, of the wrong size, a card that differs from the back buffer, or a row without its text. */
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
  for (const { row, includes } of rows) {
    const text = rowText(back, row);
    if (!text.includes(includes)) problems.push(`shot ${name}: row ${row} lacks '${includes}': '${text.trimEnd()}'`);
  }
  return problems;
}

/**
 * Judges report B of a run with the key script against `expect` (see `interfaceScript`). `report` is report B decoded
 * (`decodeReport` of its lines), `before` report A decoded, for the counters and the CHAN volumes the walk changes;
 * `display` (`vga`, `ega` or `mono`) is the machine's. Each expected shot's card cells must equal its back cells (a mono
 * card's conversion of them) and hold its rows' text; each channel's sound is its built-in one or not as expected; the hand-set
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

  const sounds = report.sounds ?? [];
  if (sounds.length !== SOUNDS.length) fail(`the report has ${sounds.length} SOUND lines, expected ${SOUNDS.length}`);
  for (const { ch, is } of expect.sounds) {
    const sound = sounds.find((s) => s.ch === ch);
    if (!sound) {
      fail(`sound ${ch}: the report has no SOUND line for it`);
      continue;
    }
    const found = differences(sound, SOUNDS[ch - 1]);
    if (is === 'built-in' && found.length) {
      const more = found.length > MAX_DIFFERENCES ? `; and ${found.length - MAX_DIFFERENCES} more` : '';
      fail(`sound ${ch}: expected its built-in sound (${SOUNDS[ch - 1].name}), but ${found.slice(0, MAX_DIFFERENCES).join('; ')}${more}`);
    } else if (is === 'edited' && !found.length) {
      fail(`sound ${ch}: expected an edited sound, but it is its built-in ${SOUNDS[ch - 1].name}`);
    }
  }

  for (const { ch, volDelta, pan } of expect.channels) {
    const got = report.channels?.find((c) => c.ch === ch);
    const was = before.channels?.find((c) => c.ch === ch);
    if (!got || !was) {
      fail(`CHAN ${ch}: missing from the ${got ? 'report before the walk' : 'key script report'}`);
      continue;
    }
    if (volDelta !== undefined) expectEqual(`CHAN ${ch}: vol`, got.vol, Math.min(VOLUME_MAX, Math.max(0, was.vol + volDelta)));
    if (pan !== undefined) expectEqual(`CHAN ${ch}: pan`, got.pan, pan);
  }

  if ((report.snapshots?.length ?? 0) > 1) fail(`the key script report has ${report.snapshots.length} snapshots, expected only the quit snapshot`);
  problems.push(...quitProblems(report.snapshots ?? []));
  return { ok: problems.length === 0, problems };
}
