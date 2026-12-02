// What the fake emulators (fake86box.mjs, fakedosbox.mjs) share when they play SYNBLAST in check
// mode: its refusals and its report.
import { KIND, MARK_CAUSE, VOICES, createModel, firstCandidate } from '../lib/enginemodel.mjs';
import { EDIT_CC, QUIT_TAG, SNAP_CC, chReg, createRegisterModel, opReg } from '../lib/engineregs.mjs';
import { encodeEvents } from '../lib/engineverify.mjs';
import { parseMidi } from '../lib/midiparse.mjs';
import { monoCardCells } from '../lib/screens.mjs';
import { SOUNDS, applyEdit, cloneSound } from '../lib/sounds.mjs';
import { crc32 } from '../lib/zip.mjs';

export const OPL2_REFUSAL = 'the FM chip is an OPL2: SYNTH-BLASTER needs an OPL3 for now';
export const MPU_REFUSAL = 'BLASTER has no P field, so there is no MPU-401: SYNTH-BLASTER needs an MPU-401 for now';

const PAN_VALUES = { L: 0, C: 64, R: 127 };

/**
 * The MIDI bytes SYNBLAST's overview sends its engine for `keys` (AUTOTYPE's names) typed at it, as `src/synblast/ui.c`
 * does: channel 1 selected with Volume focused; Up and Down pick a channel, Tab swaps the focus, Left and Right lower or
 * raise the volume by one (controller 7) or move the position one letter (controller 10, 0, 64 or 127).
 */
export function handCable(keys) {
  const parts = createModel().parts().map(({ vol, pan }) => ({ vol, pan }));
  const bytes = [];
  let selected = 0;
  let onPosition = false;
  for (const key of keys) {
    const part = parts[selected];
    if (key === 'up') selected = Math.max(0, selected - 1);
    else if (key === 'down') selected = Math.min(parts.length - 1, selected + 1);
    else if (key === 'tab') onPosition = !onPosition;
    else if (key === 'left' || key === 'right') {
      const dir = key === 'left' ? -1 : 1;
      if (!onPosition) {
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

/** The MARK a CC 102 message makes in SYNBLAST's event log, or null for any other message. */
export function markFor(m) {
  if (m.kind !== 'channel' || (m.status & 0xf0) !== 0xb0 || m.d0 !== SNAP_CC) return null;
  return { kind: KIND.MARK, cause: MARK_CAUSE.SNAPSHOT, part: m.status & 0x0f, note: m.d1, voice: 0, four: false };
}

/**
 * What SYNBLAST does with one message, as its event model and register model do it: the events, in log order, and
 * the snapshot MARK when the message asks for one. A CC 103 logs its edit MARK, then the OFF edit events of a change
 * of shape, and the register model follows the edited sound. `working` is the 16 working sounds, updated in place.
 *
 * @param {object} m A parsed message.
 * @param {{ model: ReturnType<typeof createModel>, regs: ReturnType<typeof createRegisterModel>, working: typeof SOUNDS }} guest
 */
export function playMessage(m, { model, regs, working }) {
  const events = model.message(m, firstCandidate);
  const mark = markFor(m);
  if (mark) events.push(mark);
  const part = m.status & 0x0f;
  let edited = null;
  if (m.kind === 'channel' && (m.status & 0xf0) === 0xb0 && m.d0 === EDIT_CC) {
    events.push({ kind: KIND.MARK, cause: MARK_CAUSE.EDIT, part, note: m.d1, voice: 0, four: false });
    edited = applyEdit(working[part], m.d1, SOUNDS[part]);
    if (edited) {
      working[part] = edited;
      events.push(...model.edit(part, edited.ops));
    }
  }
  regs.step(m, events, model);
  if (edited) regs.edit(part, edited, model);
  return { events, mark };
}

const POSITION_CELLS = { L: '[L]C R ', C: ' L[C]R ', R: ' L C[R]' };

/**
 * The 25 rows of the overview SYNBLAST shows once a run is over, as the check reports them: what the card's memory holds,
 * a byte outside 20h-7Eh sent as '.', trailing spaces dropped. `parts` is the model's, `sounds` the 16 working sounds. Every
 * channel is silent, and the first is the selected one. A row's cells follow `src/synblast/scr_ovw.c`.
 */
export function overviewRows({ version, port, parts, sounds }) {
  const rows = Array.from({ length: 25 }, () => Array(80).fill(' '));
  const put = (y, x, text) => [...text].forEach((ch, k) => { rows[y][x + k] = ch; });
  put(0, 1, `SYNTH-BLASTER ${version}  OPL3  MPU-401 at ${port}h  Dropped 0  Errors 0`);
  for (const [x, head] of [[1, 'CH'], [4, 'SOUND'], [28, 'VOICES'], [50, 'VOLUME'], [70, 'POSITION']]) put(1, x, head);
  parts.forEach((p, i) => {
    const y = 2 + i;
    if (i === 0) put(y, 0, '.');
    put(y, 1, String(i + 1).padStart(2));
    put(y, 4, sounds[i].name);
    if (sounds[i].ops === 4) put(y, 21, '4-OP');
    put(y, 26, '.');
    put(y, 47, ' 0');
    put(y, 50, '.'.repeat(16));
    put(y, 67, String(p.vol).padStart(3));
    put(y, 71, POSITION_CELLS[p.pan]);
  });
  put(19, 4, 'Voices');
  put(19, 28, '.'.repeat(18));
  put(19, 47, ' 0/18');
  put(23, 1, '/CHECK: reporting on COM1');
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
 * screen `rows`: light grey on black, a bright first row, and the selected row in reverse video. The card holds the
 * back buffer, or on a mono card its mono conversion.
 */
export function screenCells(rows, display = 'vga') {
  const back = Buffer.alloc(4000);
  for (let y = 0; y < 25; y++) {
    for (let x = 0; x < 80; x++) {
      back[(y * 80 + x) * 2] = (rows[y] ?? '').charCodeAt(x) || 0x20;
      back[(y * 80 + x) * 2 + 1] = y === 0 ? 0x0b : y === 2 && x >= 1 && x < 20 ? 0x70 : 0x07;
    }
  }
  return { video: { ...VIDEO[display] }, back, card: display === 'mono' ? monoCardCells(back) : Buffer.from(back) };
}

/** `video` and the buffers as the VIDEO line and the CELLS lines (64 bytes each). */
export function videoLines({ video, back, card }) {
  const cells = (tag, buf) =>
    Array.from({ length: Math.ceil(buf.length / 64) }, (_, k) => `CELLS ${tag} ${hex(buf.subarray(k * 64, k * 64 + 64))}`);
  const fields = Object.entries(video).map(([name, value]) => `${name}=${value}`).join(' ');
  return [`VIDEO ${fields}`, ...cells('back', back), ...cells('card', card)];
}

/** The 16 working sounds a guest starts with: the built-in ones. */
export const startSounds = () => SOUNDS.map(cloneSound);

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
 * differ from the back buffer in one cell. `display` (`vga`, `ega` or `mono`) is the machine's; it adds the VIDEO and
 * CELLS lines after the SCREEN rows.
 */
export function engineReport({ feed, cable, script, port, version, display = 'vga' }) {
  const model = createModel();
  const regs = createRegisterModel();
  const working = startSounds();
  const snapshots = [];
  const { messages, errors } = parseMidi(Buffer.concat([feed, cable]));
  const sensingAt = feed.includes(0xfe) ? parseMidi(feed).messages.length - 1 : messages.length - 1;
  const events = [];
  messages.forEach((m, i) => {
    const { events: batch, mark } = playMessage(m, { model, regs, working });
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
  snapshots.push({ tag: QUIT_TAG, regs: quitImage(regs.image()) });
  model.voices().forEach((v, i) => {
    if (v.state === 'released' && model.free(i) === null) events.push({ kind: KIND.FREE, cause: 0, part: v.part, note: v.note, voice: i, four: v.four });
  });
  if (script === 'badsteal') {
    const cut = events.find((e) => e.kind === KIND.CUT);
    if (cut) cut.note = (cut.note + 1) & 0x7f;
  }
  const log = encodeEvents(events);

  const notes = messages.filter((m) => m.kind === 'channel' && (m.status & 0xf0) === 0x90 && m.d1 > 0).length;
  const four = model.fourOpParts().reduce((mask, p) => mask | (1 << p), 0);
  const parts = model.parts();
  const rows = overviewRows({ version, port, parts, sounds: working });
  const screen = screenCells(rows, display);
  if (script === 'badvideo') screen.video.blocks = screen.video.blocks === 0 ? 16 : 0;
  if (script === 'badcells') screen.card[2 * (3 * 80 + 10)] ^= 0x01;

  return [
    `RESULT bytes=${cable.length} overrun=0 lost=0 errors=${errors} polled=0`,
    `ENGINE notes=${notes} voices=0 held=0 keyon=${script === 'stuck' ? 1 : 0} sensing=1 feed=${feed.length} four=${four} wait=${WAIT_US}`,
    ...parts.map((p, i) => `CHAN ch=${i + 1} vol=${p.vol} expr=${p.expr} pan=${p.pan} bend=${p.bend} sus=${p.sus}`),
    ...rows.map((row) => `SCREEN ${row}`),
    ...videoLines(screen),
    ...Array.from({ length: Math.ceil(log.length / 64) }, (_, k) => `DATA ${hex(log.subarray(k * 64, k * 64 + 64))}`),
    ...snapshotLines(snapshots),
    `END crc=${crc32(log).toString(16).toUpperCase().padStart(8, '0')}`,
  ];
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
