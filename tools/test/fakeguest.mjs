// What the fake emulators (fake86box.mjs, fakedosbox.mjs) share when they play SYNBLAST in check
// mode: its refusals and its report.
import { KIND, MARK_CAUSE, VOICES, createModel, firstCandidate } from '../lib/enginemodel.mjs';
import { EDIT_CC, QUIT_TAG, SNAP_CC, chReg, createRegisterModel, opReg } from '../lib/engineregs.mjs';
import { encodeEvents } from '../lib/engineverify.mjs';
import { parseMidi } from '../lib/midiparse.mjs';
import { SOUNDS, applyEdit, cloneSound } from '../lib/sounds.mjs';
import { crc32 } from '../lib/zip.mjs';

export const OPL2_REFUSAL = 'the FM chip is an OPL2: SYNTH-BLASTER needs an OPL3 for now';
export const MPU_REFUSAL = 'BLASTER has no P field, so there is no MPU-401: SYNTH-BLASTER needs an MPU-401 for now';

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
 * register of the second snapshot.
 */
export function engineReport({ feed, cable, script, port, version }) {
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
  const rows = [`SYNTH-BLASTER ${version}  OPL3  MPU-401 at ${port}h`, 'Voices 0/18   /CHECK'];
  parts.forEach((p, i) => rows.push(`${String(i + 1).padStart(2)}  vol ${p.vol}`));

  return [
    `RESULT bytes=${cable.length} overrun=0 lost=0 errors=${errors} polled=0`,
    `ENGINE notes=${notes} voices=0 held=0 keyon=${script === 'stuck' ? 1 : 0} sensing=1 feed=${feed.length} four=${four}`,
    ...parts.map((p, i) => `CHAN ch=${i + 1} vol=${p.vol} expr=${p.expr} pan=${p.pan} bend=${p.bend} sus=${p.sus}`),
    ...rows.map((row) => `SCREEN ${row}`),
    ...Array.from({ length: Math.ceil(log.length / 64) }, (_, k) => `DATA ${hex(log.subarray(k * 64, k * 64 + 64))}`),
    ...snapshotLines(snapshots),
    `END crc=${crc32(log).toString(16).toUpperCase().padStart(8, '0')}`,
  ];
}
