// What the fake emulators (fake86box.mjs, fakedosbox.mjs) share when they play SYNBLAST in check
// mode: its refusals, its report and, with a key script, the script's grammar and report B.
import { isDeepStrictEqual } from 'node:util';
import { BANKS, DEFAULTS, KITS } from '../lib/banks.mjs';
import { KIND, MARK_CAUSE, VOICES, createModel, firstCandidate } from '../lib/enginemodel.mjs';
import { QUIT_TAG, SNAP_CC, chReg, createRegisterModel, opReg } from '../lib/engineregs.mjs';
import { LINEUP } from '../lib/engineset.mjs';
import { INPUT_NAMES, WAIT_LIMIT_US, encodeEvents, labEditor, shapeMasks } from '../lib/engineverify.mjs';
import { interfaceScript } from '../lib/keyscript.mjs';
import { parseMidi } from '../lib/midiparse.mjs';
import { monoCardCells } from '../lib/screens.mjs';
import { cloneProgram, programRingTicks, programRings } from '../lib/sounds.mjs';
import { crc32 } from '../lib/zip.mjs';

export const OPL2_REFUSAL = 'the FM chip is an OPL2: SYNTH-BLASTER needs an OPL3 for now';
export const MPU_REFUSAL = 'BLASTER has no P field, so there is no MPU-401 to play from';

const PAN_VALUES = { L: 0, C: 64, R: 127 };

/** SYNBLAST.CFG as `src/synblast/config.c` writes it for `route` ('MPU' or 'SB'), with DOS line ends. */
export const configText = (route) =>
  `; SYNTH-BLASTER settings. SYNBLAST /SETUP chooses the MIDI input again.\r\nVERSION=1\r\nINPUT=${route}\r\n`;

/**
 * The input a SYNBLAST.CFG saves, read as `config.c` reads it: 'MPU', 'SB', or null for a file that holds no input that
 * makes sense. At most 50 lines are read and a line of over 80 characters is skipped whole; blank lines and `;` lines are
 * skipped, so are names it does not know; the file is good when VERSION is a whole number of at least 1 and INPUT is MPU or SB.
 */
export function readConfig(text) {
  let version = false;
  let input = null;
  for (const raw of text.split('\n').slice(0, 50)) {
    const line = raw.replace(/\r$/, '');
    if (line.length > 80) continue;
    const [name, ...rest] = line.trim().split('=');
    if (rest.length === 0 || name.startsWith(';')) continue;
    const key = name.trim().toUpperCase();
    const value = rest.join('=').trim().toUpperCase();
    if (key === 'VERSION') version = /^\d+$/.test(value) && Number(value) >= 1;
    else if (key === 'INPUT') input = value === 'MPU' || value === 'SB' ? value : null;
  }
  return version ? input : null;
}

/** What `SYNBLAST /?` prints: the banner, what it is, its options, and the two keys. */
export const helpText = (version) =>
  [
    `SYNTH-BLASTER ${version}`,
    "Plays the Sound Blaster's OPL3 as a synthesizer.",
    '',
    'SYNBLAST [/SB | /MPU | /SETUP] [/MONO] [/?]',
    '',
    '/SB    Play from Sound Blaster MIDI, for this run.',
    '/MPU   Play from the MPU-401, for this run.',
    '/SETUP Ask which MIDI input to use, and remember it.',
    '/MONO  Show the screen as a monochrome display does, whatever the display.',
    'F1 shows the keys.',
    'Esc quits.',
    '',
  ].join('\r\n');

/** The overview's fields of a channel, in the order Tab goes through them. */
const FIELDS = ['bank', 'program', 'volume', 'position'];

/**
 * The MIDI bytes SYNBLAST's overview sends its engine for `keys` (AUTOTYPE's names) typed at it, as `src/synblast/ui.c`
 * does: channel 1 selected with Program focused; Up and Down pick a channel, Tab moves to the next of `FIELDS`, and Left
 * and Right step the bank or program (here the bank select and program change that pick it), lower or raise the volume by
 * one (controller 7) or move the position one letter (controller 10, 0, 64 or 127).
 */
export function handCable(keys) {
  const parts = createModel().parts().map(({ vol, pan, bank, pgm }) => ({ vol, pan, bank, pgm }));
  const bytes = [];
  let selected = 0;
  let focus = FIELDS.indexOf('program');
  for (const key of keys) {
    const part = parts[selected];
    if (key === 'up') selected = Math.max(0, selected - 1);
    else if (key === 'down') selected = Math.min(parts.length - 1, selected + 1);
    else if (key === 'tab') focus = (focus + 1) % FIELDS.length;
    else if (key === 'left' || key === 'right') {
      const dir = key === 'left' ? -1 : 1;
      if (FIELDS[focus] === 'bank' || FIELDS[focus] === 'program') {
        const bank = part.bank + (FIELDS[focus] === 'bank' ? dir : 0);
        const pgm = part.pgm + (FIELDS[focus] === 'program' ? dir : 0);
        if (bank < 0 || bank >= BANKS.length || pgm < 0 || pgm > 127) continue;
        Object.assign(part, { bank, pgm });
        bytes.push(0xb0 | selected, 0, bank, 0xc0 | selected, pgm);
      } else if (FIELDS[focus] === 'volume') {
        if (part.vol + dir < 0 || part.vol + dir > 127) continue;
        part.vol += dir;
        bytes.push(0xb0 | selected, 7, part.vol);
      } else {
        const pan = dir < 0 ? (part.pan === 'R' ? 'C' : 'L') : part.pan === 'L' ? 'C' : 'R';
        if (pan === part.pan) continue;
        part.pan = pan;
        bytes.push(0xb0 | selected, 10, PAN_VALUES[pan]);
      }
    }
  }
  return Buffer.from(bytes);
}

/** The longest MIDI wait the fake guest reports, in microseconds. */
export const WAIT_US = 1800;

export const hex = (buf) => buf.toString('hex').toUpperCase();

/** The CHAN line of channel `i` (from 0), whose controllers are `p`. */
const chanLine = (i, p) => `CHAN ch=${i + 1} vol=${p.vol} expr=${p.expr} pan=${p.pan} bend=${p.bend} range=${p.range} sus=${p.sus} xfade=${p.xfade} mute=${p.mute} bank=${p.bank} pgm=${p.pgm} edited=${p.edited} drums=${p.drums} unsaved=${p.unsaved}`;

/** A MARK event of SYNBLAST's event log: the channel and the tag or edit number, no shape and no voice. */
const mark = (cause, m) => ({ kind: KIND.MARK, cause, part: m.status & 0x0f, note: m.d1, voice: 0, shape: 0, voice2: -1 });

/** The MARK a CC 102 message makes in SYNBLAST's event log, or null for any other message. */
export function markFor(m) {
  if (m.kind !== 'channel' || (m.status & 0xf0) !== 0xb0 || m.d0 !== SNAP_CC) return null;
  return mark(MARK_CAUSE.SNAPSHOT, m);
}

/** Each guest's `labEditor`, which keeps the drum each channel's scripted edits work on. */
const editors = new WeakMap();

/**
 * What SYNBLAST does with one message, as its event model and register model do it: the events, in log order, and
 * the snapshot MARK when the message asks for one. A CC 103 logs its edit MARK, then the OFF edit events of a change
 * of shape, and the register model follows the edited program or drum; a program change picks, by both models. `working`
 * is the 16 normal programs, updated in place.
 *
 * @param {object} m A parsed message.
 * @param {{ model: ReturnType<typeof createModel>, regs: ReturnType<typeof createRegisterModel>, working: import('../lib/sounds.mjs').Program[] }} guest
 */
export function playMessage(m, guest) {
  const { model, regs, working } = guest;
  if (!editors.has(guest)) editors.set(guest, labEditor(model, working));
  const events = model.message(m, firstCandidate);
  const snapshot = markFor(m);
  if (snapshot) events.push(snapshot);
  const edit = editors.get(guest)(m);
  if (edit) events.push(...edit.events);
  if (m.kind === 'channel' && (m.status & 0xf0) === 0xc0) {
    const part = m.status & 0x0f;
    const { bank, pgm } = model.slot(part);
    if (!model.parts()[part].drums) working[part] = cloneProgram(BANKS[bank].programs[pgm]);
  }
  regs.step(m, events, model);
  edit?.follow(regs);
  return { events, mark: snapshot };
}

/**
 * Frees every released note of `model`, as SYNBLAST does when their fades and rings end, and returns the FREE events.
 * With `regs`, the register model keys off the ringing drums among them.
 */
export function freeReleased(model, regs) {
  return model.voices().flatMap((v, i) => {
    const note = model.noteAt(i);
    if (v.state !== 'released' || note?.voice !== i) return [];
    const event = { kind: KIND.FREE, cause: 0, part: note.part, note: note.note, voice: i, shape: note.shape, voice2: note.voice2 };
    regs?.free(event, model);
    return model.free(i) === null ? [event] : [];
  });
}

const POSITION_CELLS = { L: '[L]C R ', C: ' L[C]R ', R: ' L C[R]' };

/**
 * The 25 rows of the overview SYNBLAST shows once a run is over, as the check reports them: what the card's memory holds,
 * a byte outside 20h-7Eh sent as '.', trailing spaces dropped. `parts` is the model's, `programs` the 16 normal programs,
 * and a channel on drums shows its kit's name. Every
 * channel is silent, and the first is the selected one, its program number focused. A row's cells follow
 * `src/synblast/scr_ovw.c`.
 */
export function overviewRows({ version, route = 'mpu', port, parts, programs, deep = false }) {
  const rows = Array.from({ length: 25 }, () => Array(80).fill(' '));
  const put = (y, x, text) => [...text].forEach((ch, k) => { rows[y][x + k] = ch; });
  put(0, 1, `SYNTH-BLASTER ${version}  OPL3  ${INPUT_NAMES[route]} at ${port}h  Dropped 0  Errors 0`);
  for (const [x, head] of [[1, 'CH BNK PGM NAME'], [37, 'VOICES'], [50, 'VOLUME'], [70, 'POSITION']]) put(1, x, head);
  parts.forEach((p, i) => {
    const y = 2 + i;
    put(y, 1, String(i + 1).padStart(2));
    put(y, 4, `F${p.bank + 1}`);
    put(y, 8, String(p.pgm + 1).padStart(3));
    put(y, 12, p.drums ? KITS[BANKS[p.bank].kit].name : programs[i].name);
    if (i === 0) for (const [x, mark] of [[0, '.'], [7, '.'], [11, '.']]) put(y, x, mark);
    if (p.edited) put(y, 28, '*');
    if (p.drums) {
      put(y, 31, 'DRUM');
    } else {
      if (programs[i].layers.length > 1) put(y, 30, '.');
      if (programs[i].layers.some((layer) => layer.ops === 4)) put(y, 31, '4-OP');
    }
    put(y, 35, '.');
    put(y, 46, ' 0');
    put(y, 50, '.'.repeat(16));
    put(y, 67, String(p.vol).padStart(3));
    put(y, 71, POSITION_CELLS[p.pan]);
    if (p.mute) put(y, 78, 'M');
  });
  put(19, 4, 'Voices');
  put(19, 28, '.'.repeat(18));
  put(19, 47, ' 0/18');
  put(23, 1, '/CHECK: reporting on COM1');
  put(23, 28, `F4 Depth: ${deep ? 'Deep' : 'Shallow'}`);
  put(23, 47, `F5 Drums: ${parts[0].drums ? 'On' : 'Off'}`);
  return rows.map((cells) => cells.join('').trimEnd());
}

/** What VIDEO says on each kind of display. */
const VIDEO = {
  vga: { mode: 3, mono: 0, card: 0, blocks: 16 },
  ega: { mode: 3, mono: 0, card: 0, blocks: 14 },
  mono: { mode: 7, mono: 1, card: 1, blocks: 0 },
};

/**
 * The VIDEO fields and the two 4,000-byte buffers (character, attribute) SYNBLAST reads back on `display`, for the
 * screen `rows`: light grey on black, a bright first row, and the selected row in reverse video, or with `dimmed` (the
 * sound list is open) one quiet colour. The card holds the back buffer, or on a mono card its mono conversion.
 */
export function screenCells(rows, display = 'vga', dimmed = false) {
  const back = Buffer.alloc(4000);
  for (let y = 0; y < 25; y++) {
    for (let x = 0; x < 80; x++) {
      back[(y * 80 + x) * 2] = (rows[y] ?? '').charCodeAt(x) || 0x20;
      back[(y * 80 + x) * 2 + 1] = dimmed ? 0x08 : y === 0 ? 0x0b : y === 2 && x >= 1 && x < 28 ? 0x70 : 0x07;
    }
  }
  return { video: { ...VIDEO[display] }, back, card: display === 'mono' ? monoCardCells(back) : Buffer.from(back) };
}

/** `buf` as CELLS lines of 64 bytes, tagged `tag`. */
const cellLines = (tag, buf) =>
  Array.from({ length: Math.ceil(buf.length / 64) }, (_, k) => `CELLS ${tag} ${hex(buf.subarray(k * 64, k * 64 + 64))}`);

/** `video` and the buffers as the VIDEO line and the CELLS lines (64 bytes each). */
export function videoLines({ video, back, card }) {
  const fields = Object.entries(video).map(([name, value]) => `${name}=${value}`).join(' ');
  return [`VIDEO ${fields}`, ...cellLines('back', back), ...cellLines('card', card)];
}

/** The 16 working programs a guest starts with: the Default multi's. */
export const startPrograms = () => DEFAULTS.map((n) => cloneProgram(BANKS[0].programs[n]));

/** The register image once SYNBLAST has silenced the chip and shut it down, from the image it had running. */
export function quitImage(image) {
  const quit = Uint8Array.from(image);
  for (let v = 0; v < VOICES; v++) {
    for (const op of [0, 1]) {
      quit[opReg(0x80, v, op)] |= 0x0f;
      quit[opReg(0x40, v, op)] = 0x3f;
    }
    quit[chReg(0xb0, v)] = 0;
  }
  quit[0xbd] = 0;
  quit[0x104] = 0;
  quit[0x105] = 0;
  return quit;
}

/** `snapshots` (`{ tag, regs }`) as the SNAP line and 8 REGS lines each. */
const snapshotLines = (snapshots) =>
  snapshots.flatMap(({ tag, regs }) => [
    `SNAP tag=${tag}`,
    ...Array.from({ length: 8 }, (_, k) => `REGS ${hex(Buffer.from(regs.subarray(k * 64, k * 64 + 64)))}`),
  ]);

/**
 * What SYNBLAST reports after playing `cable` (the MIDI it received) behind `feed`: the model's
 * events, with the sensing timeout where the verifier expects it, a MARK for each CC 102 and a FREE for
 * every released voice, as the RESULT, ENGINE, CHAN, SCREEN, DATA, SNAP, REGS and END lines, without their
 * `SBLAB ` prefix. The snapshots are the register model's, and the quit snapshot follows them. `script`
 * `badsteal` makes one CUT name another note; `stuck` reports a key still on; `badregs` changes one
 * register of the second snapshot; `badvideo` reports the wrong block lines for the display; `badcells` has the card
 * differ from the back buffer in one cell; `slowa` reports a longest MIDI wait at the limit; `badmulti` reports another
 * program on channel 2 and channel 10 off drums; `staledepth` shows Shallow whatever the `typed` F4s set. `display` (`vga`, `ega` or `mono`) is the machine's; it adds the VIDEO and
 * CELLS lines after the SCREEN rows. `quit` false leaves the quit snapshot out, as report A of a run with a key script does.
 */
export function engineReport({ feed, cable, script, route = 'mpu', port, polled = 0, version, display = 'vga', quit = true, typed = [] }) {
  const model = createModel();
  const regs = createRegisterModel();
  const working = startPrograms();
  const snapshots = [];
  const { messages, errors } = parseMidi(Buffer.concat([feed, cable]));
  const sensingAt = feed.includes(0xfe) ? parseMidi(feed).messages.length - 1 : messages.length - 1;
  const events = [];
  const guest = { model, regs, working };
  messages.forEach((m, i) => {
    const { events: batch, mark } = playMessage(m, guest);
    events.push(...batch);
    if (mark) {
      const regsNow = regs.image();
      if (script === 'badregs' && snapshots.length === 1) regsNow[chReg(0xc0, model.voices().findIndex((v) => v.state !== 'free'))] ^= 1;
      snapshots.push({ tag: mark.note, regs: regsNow });
    }
    if (i === sensingAt) {
      const timeout = model.sensingTimeout();
      events.push(...timeout);
      regs.step(null, timeout, model);
    }
  });
  if (quit) snapshots.push({ tag: QUIT_TAG, regs: quitImage(regs.image()) });
  events.push(...freeReleased(model, regs));
  if (script === 'badsteal') {
    const cut = events.find((e) => e.kind === KIND.CUT);
    if (cut) cut.note = (cut.note + 1) & 0x7f;
  }
  const log = encodeEvents(events);

  const notes = messages.filter((m) => m.kind === 'channel' && (m.status & 0xf0) === 0x90 && m.d1 > 0).length;
  const { four, four2, layered } = shapeMasks(model.shapes());
  const parts = model.parts();
  const deep = script !== 'staledepth' && typed.filter((key) => key === 'f4').length % 2 === 1;
  const rows = overviewRows({ version, route, port, parts, programs: working, deep });
  const screen = screenCells(rows, display, typed.includes('f3'));
  if (script === 'badvideo') screen.video.blocks = screen.video.blocks === 0 ? 16 : 0;
  if (script === 'badcells') screen.card[2 * (3 * 80 + 10)] ^= 0x01;

  return [
    `RESULT bytes=${cable.length} overrun=0 lost=0 errors=${errors} polled=${polled}`,
    `ENGINE notes=${notes} voices=0 held=0 keyon=${script === 'stuck' ? 1 : 0} sensing=1 feed=${feed.length} four=${four} four2=${four2} layered=${layered} wait=${script === 'slowa' ? WAIT_LIMIT_US : WAIT_US}`,
    ...parts.map((p, i) => chanLine(i, script !== 'badmulti' ? p : i === 1 ? { ...p, pgm: p.pgm + 1 } : i === 9 ? { ...p, drums: 0 } : p)),
    ...drumLines(drumRecords(model)),
    ...rows.map((row) => `SCREEN ${row}`),
    ...videoLines(screen),
    ...Array.from({ length: Math.ceil(log.length / 64) }, (_, k) => `DATA ${hex(log.subarray(k * 64, k * 64 + 64))}`),
    ...snapshotLines(snapshots),
    `END crc=${crc32(log).toString(16).toUpperCase().padStart(8, '0')}`,
  ];
}

/**
 * The file a `/DUMP=dice` run writes: 1,000 rolls and 1,000 mutations for 2- and 4-operator voices, every multiplier 1. A
 * roll differs from the voice it replaced in its feedback, and so does a mutation. `bad` gives one heard operator of one
 * roll MULT 3.
 */
export function diceDump(bad = false) {
  const voice = (fb) => {
    const out = Buffer.alloc(50);
    out[1] = fb;
    for (let k = 0; k < 4; k++) out[2 + k * 12 + 6] = 1;
    return out;
  };
  const records = [2, 4].flatMap((ops) =>
    [0, 1].flatMap((mutated) =>
      Array.from({ length: 1000 }, (_, i) => Buffer.concat([Buffer.from([ops, mutated]), voice(i & 1), voice(1 - (i & 1))]))));
  // Operator 2 of a two-operator FM voice is heard.
  if (bad) records[0][2 + 50 + 2 + 12 + 6] = 3;
  return Buffer.concat(records);
}

/**
 * The file a `/DUMP=kits` run writes: bank, slot, key, rings and ring ticks for every drum of each bank's kit. `bad` has
 * F1's open hi-hat (key 46) ring.
 */
export function kitsDump(bad = false) {
  return Buffer.from(BANKS.flatMap((bank, i) => {
    const kit = KITS[bank.kit];
    return kit.drums.flatMap((drum, k) => [i, 0, kit.low + k, bad && i === 0 && kit.low + k === 46 ? 1 : Number(programRings(drum)), programRingTicks(drum)]);
  }));
}

/**
 * The 4000 bytes of a `/DUMP=<screen>` run, in the colour or the mono view: they depend on the screen and the view
 * alone. `bad` changes one cell's colour.
 */
export function screenDump(screen, mono, bad = false) {
  const cells = Buffer.alloc(4000);
  for (let i = 0; i < 2000; i++) {
    cells[i * 2] = i === 0 ? screen.charCodeAt(0) : 0x20 + (i % 95);
    cells[i * 2 + 1] = mono ? 0x07 : 0x0b;
  }
  if (bad) cells[(3 * 80 + 10) * 2 + 1] = 0x0c;
  return cells;
}

const EXT = 0x100;
const GREY = { UP: 0x48, DOWN: 0x50, LEFT: 0x4b, RIGHT: 0x4d, PGUP: 0x49, PGDN: 0x51, HOME: 0x47, END: 0x4f, INS: 0x52, DEL: 0x53 };
const LETTER_ROWS = [['QWERTYUIOP', 0x10], ['ASDFGHJKL', 0x1e], ['ZXCVBNM', 0x2c]];
/** The key names of a key script, as the set-1 scan codes `src/synblast/keyscr.c` sends (EXT for a grey key). */
const KEY_CODES = {
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`F${i + 1}`, 0x3b + i])),
  F11: 0x57,
  F12: 0x58,
  ESC: 0x01,
  ENTER: 0x1c,
  TAB: 0x0f,
  SPACE: 0x39,
  BKSP: 0x0e,
  ...Object.fromEntries(Object.entries(GREY).map(([name, code]) => [name, code | EXT])),
  CTRL: 0x1d,
  ALT: 0x38,
  SHIFT: 0x2a,
  ...Object.fromEntries([...'1234567890'].map((c, i) => [c, 0x02 + i])),
  ...Object.fromEntries(LETTER_ROWS.flatMap(([row, first]) => [...row].map((c, i) => [c, first + i]))),
};
const MODIFIERS = new Set(['CTRL', 'ALT', 'SHIFT']);
const MAX_STEPS = 1024;
const MAX_LINE = 127;
const MAX_SHOTS = 24;
/** The presses and releases one CHORD may send. */
const MAX_EVENTS = 8;

/** A combination's scan codes, the modifiers first, or `{ why }` it is no combination for `verb`. */
function readCombo(combo, verb) {
  if (combo === '') return { why: `${verb} needs a key` };
  const parts = combo.split('+');
  const keys = [];
  for (const [k, part] of parts.entries()) {
    if (part === '') return { why: 'a key name is missing in the combination' };
    if (k < parts.length - 1 && !MODIFIERS.has(part.toUpperCase())) return { why: `'${part.slice(0, 20)}' is not a modifier` };
    const code = KEY_CODES[part.toUpperCase()];
    if (code === undefined) return { why: `unknown key '${part.slice(0, 20)}'` };
    if (keys.length === 4) return { why: 'at most 3 modifiers before the key' };
    keys.push(code);
  }
  return { keys };
}

/** A `MIDI` step's bytes: a channel message with as many data bytes as its status takes, or null. */
function readMidi(hexText) {
  const bytes = /^(?:[0-9A-F]{4}|[0-9A-F]{6})$/i.test(hexText) ? [...Buffer.from(hexText, 'hex')] : [];
  const [status, ...data] = bytes;
  const whole = bytes.length === ((status & 0xe0) === 0xc0 ? 2 : 3);
  return whole && status >= 0x80 && status <= 0xef && data.every((byte) => byte <= 0x7f) ? bytes : null;
}

/**
 * Reads a key script as `src/synblast/keyscr.c` does, with its messages. Returns `{ steps }`, each one of `{ kind: 'TAP',
 * keys }` (scan codes, the modifiers first), `{ kind: 'CHORD', combos }` (each as a TAP's `keys`), `{ kind: 'DOWN' | 'UP',
 * key }`, `{ kind: 'WAIT', ticks }`, `{ kind: 'SHOT', name }`, `{ kind: 'MIDI', bytes }` or `{ kind: 'AWAIT' }`; or
 * `{ error }`, what follows `FAIL ` for the first bad line.
 */
export function parseKeyScript(text) {
  const steps = [];
  const shots = [];
  const lines = text.split('\n');
  for (const [i, raw] of lines.entries()) {
    const bad = (why) => ({ error: `key script line ${i + 1}: ${why}` });
    if (raw.length >= MAX_LINE) return bad('the line is too long');
    const [verbText = '', ...rest] = raw.split(';')[0].trim().split(/\s+/);
    if (verbText === '') continue;
    if (rest.length > 1) return bad('a step has one argument at most');
    const verb = verbText.toUpperCase();
    const arg = rest[0] ?? '';
    const code = (name) => KEY_CODES[name.toUpperCase()];
    let step;
    if (verb === 'AWAIT') {
      if (arg) return bad('AWAIT takes no argument');
      step = { kind: 'AWAIT' };
    } else if (verb === 'TAP') {
      const { keys, why } = readCombo(arg, verb);
      if (why) return bad(why);
      step = { kind: verb, keys };
    } else if (verb === 'CHORD') {
      const combos = [];
      let events = 0;
      for (const combo of arg.split(',')) {
        const { keys, why } = readCombo(combo, verb);
        if (why) return bad(why);
        events += 2 * keys.length;
        if (events > MAX_EVENTS) return bad('a CHORD has at most 8 events');
        combos.push(keys);
      }
      step = { kind: verb, combos };
    } else if (verb === 'MIDI') {
      const bytes = readMidi(arg);
      if (!bytes) return bad('MIDI takes a channel message of 2 or 3 bytes in hex');
      step = { kind: verb, bytes };
    } else if (verb === 'WAIT') {
      if (!/^\d+$/.test(arg)) return bad('WAIT needs a number of ticks');
      if (arg.length > 5 || Number(arg) > 65535) return bad('WAIT takes 0 to 65535 ticks');
      step = { kind: 'WAIT', ticks: Number(arg) };
    } else if (verb === 'SHOT') {
      const name = arg.toLowerCase();
      if (!arg) return bad('SHOT needs a name');
      if (!/^[a-z0-9]{1,8}$/.test(name)) return bad('a shot name is 1 to 8 of a-z and 0-9');
      if (shots.includes(name)) return bad('a shot name can be used once');
      if (shots.length === MAX_SHOTS) return bad('at most 24 shots');
      shots.push(name);
      step = { kind: 'SHOT', name };
    } else if (verb === 'DOWN' || verb === 'UP') {
      if (!arg) return bad('DOWN and UP need a key');
      if (code(arg) === undefined) return bad(`unknown key '${arg.slice(0, 20)}'`);
      step = { kind: verb, key: code(arg) };
    } else {
      return bad(`unknown step '${verbText.slice(0, 20)}'`);
    }
    if (steps.length === MAX_STEPS) return bad('too many steps (at most 1024)');
    steps.push(step);
  }
  return { steps };
}

/** The 58-byte record of one layer: octave, fixed, layers, curve, trim, ops, detune, interval, conn, fb, then 12 values for each of 4 operators. */
function layerRecord({ octave, fixed, layers, curve, trim, ops, detune, interval, conn, fb, op }) {
  const record = Buffer.alloc(58);
  record.writeInt8(octave, 0);
  record.writeUInt8(fixed, 1);
  record.writeUInt8(layers, 2);
  record.writeUInt8(curve, 3);
  record.writeUInt8(trim, 4);
  record.writeUInt8(ops, 5);
  record.writeInt8(detune, 6);
  record.writeInt8(interval, 7);
  record.writeUInt8(conn, 8);
  record.writeUInt8(fb, 9);
  op.forEach((o, j) => Object.values(o).forEach((value, i) => record.writeUInt8(value, 10 + j * 12 + i)));
  return record;
}

/** Each layer of `program` as the fields a PROGRAM or DRUM line holds. */
const layersOf = (program) => program.layers.map((layer, k) => ({
  ...layer,
  // As a decoded line holds them: 4 operators of 12 values, zero for those a two-operator layer lacks.
  op: [0, 1, 2, 3].map((j) => (layer.op[j] ? Object.values(layer.op[j]) : new Array(12).fill(0))),
  layer: k + 1,
  octave: program.octave,
  fixed: program.fixed,
  layers: program.layers.length,
  curve: program.curve,
  trim: program.trim,
}));

/** The fields of the DRUM lines of one edited drum, a line for each layer. */
const drumFields = ({ ch, key, program }) => layersOf(program).map((fields) => ({ ...fields, ch, key }));

/** The fields of the DRUM lines of `model`'s edited drums. */
export const drumRecords = (model) => model.drumEdits().flatMap(({ part, key, program }) => drumFields({ ch: part + 1, key, program }));

/** DRUM lines of `records`, as `drumRecords` gives them or a decoded report's `drums`. */
export const drumLines = (records) => records.map((fields) => `DRUM ${fields.ch}.${fields.key}.${fields.layer} ${hex(layerRecord(fields))}`);

/** The PROGRAM lines of `programs`, channel 1's first: one for each layer a program has. */
export const programLines = (programs) =>
  programs.flatMap((program, i) => layersOf(program).map((fields) => `PROGRAM ${i + 1}.${fields.layer} ${hex(layerRecord(fields))}`));

/** A shot's screen: light grey on black, `rows` (`{ row, col, includes }`) written into their rows: at `col` when one names it, else one after another from column 1. */
function shotScreen(rows, display) {
  const back = Buffer.alloc(4000);
  for (let at = 0; at < 4000; at += 2) {
    back[at] = 0x20;
    back[at + 1] = 0x07;
  }
  const next = new Map();
  for (const { row, col, includes = '' } of rows) {
    const from = col ?? next.get(row) ?? 1;
    [...includes].forEach((ch, k) => {
      back[(row * 80 + from + k) * 2] = ch.charCodeAt(0);
    });
    if (col === undefined) next.set(row, from + includes.length + 2);
  }
  return { back, card: display === 'mono' ? monoCardCells(back) : Buffer.from(back) };
}

/**
 * Report B of a run with a key script as a faithful SYNBLAST sends it, without the `SBLAB ` prefix: what
 * `interfaceScript().expect` asks for, worked out from `before` (report A decoded) and the script's shots (`shotNames`, in
 * order), ending with the quit snapshot of a silent chip and an empty log's CRC. `script`: `unrestored` leaves channel 2
 * edited, `noshot` leaves the last shot out, `badcard` has a cell of the card differ from the back buffer, `keyheld`
 * reports a held note and a key on, `loudquit` a quit snapshot with a key on, `deepquit` one that leaves the depth Deep, `slowb` a longest MIDI wait at the limit.
 * `bytes` is the RESULT's cable bytes (default: report A's); a run that sends a load after report A has more.
 */
export function keysReport({ before, shotNames, script, display = 'vga', bytes = before.result.bytes }) {
  const { expect } = interfaceScript();
  const channels = before.channels.map((c) => ({ ...c }));
  for (const { ch, volDelta, pan, xfade, mute } of expect.channels) {
    if (volDelta !== undefined) channels[ch - 1].vol = Math.min(127, Math.max(0, channels[ch - 1].vol + volDelta));
    if (pan !== undefined) channels[ch - 1].pan = pan;
    if (xfade !== undefined) channels[ch - 1].xfade = xfade;
    if (mute !== undefined) channels[ch - 1].mute = mute;
  }
  const edited = new Map(expect.programs.filter((p) => p.is === 'edited').map((p) => [p.ch, p.layers]));
  if (script === 'unrestored') edited.set(2, [1]);
  const made = new Map(expect.programs.filter((p) => p.program).map((p) => [p.ch, p.program]));
  const walked = new Set(expect.drums.map((drum) => drum.ch));
  const drums = [...(before.drums ?? []).filter((line) => !walked.has(line.ch)), ...expect.drums.flatMap(drumFields)];
  const programs = expect.programs.map(({ ch, slot = LINEUP[ch - 1], kit }, i) => {
    const picked = BANKS[slot.bank].programs[slot.number];
    const program = cloneProgram(made.get(ch) ?? picked);
    for (const layer of edited.get(ch) ?? []) program.layers[layer - 1].fb = (program.layers[layer - 1].fb + 1) & 7;
    const changed = isDeepStrictEqual(program, picked) ? 0 : 1;
    const drumEdits = drums.some((line) => line.ch === ch);
    const shown = kit ? { bank: kit.bank, pgm: kit.number, edited: walked.has(ch) ? 1 : 0, drums: 1 } : { bank: slot.bank, pgm: slot.number, edited: changed, drums: 0 };
    Object.assign(channels[i], shown, { unsaved: changed || drumEdits ? 1 : 0 });
    return program;
  });
  const shots = (script === 'noshot' ? shotNames.slice(0, -1) : shotNames).flatMap((name) => {
    const { back, card } = shotScreen(expect.shots.find((s) => s.name === name)?.rows ?? [], display);
    if (script === 'badcard') card[2 * (3 * 80 + 10)] ^= 0x01;
    return [...cellLines(`${name}.back`, back), ...cellLines(`${name}.card`, card)];
  });
  const quit = quitImage(createRegisterModel().image());
  if (script === 'loudquit') quit[chReg(0xb0, 0)] |= 0x20;
  if (script === 'deepquit') quit[0xbd] = 0xc0;
  const { result, engine } = before;
  const keyOn = script === 'keyheld' ? 1 : 0;
  return [
    `RESULT bytes=${bytes} overrun=0 lost=0 errors=${result.errors} polled=0`,
    `ENGINE notes=${engine.notes} voices=0 held=${keyOn} keyon=${keyOn} sensing=${engine.sensing} feed=${engine.feed} four=${engine.four} four2=${engine.four2} layered=${engine.layered} wait=${script === 'slowb' ? WAIT_LIMIT_US : WAIT_US}`,
    ...channels.map((p, i) => chanLine(i, p)),
    ...drumLines(drums),
    ...programLines(programs),
    ...shots,
    ...snapshotLines([{ tag: QUIT_TAG, regs: quit }]),
    'END crc=00000000',
  ];
}
