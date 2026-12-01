// What the fake emulators (fake86box.mjs, fakedosbox.mjs) share when they play SYNBLAST in check
// mode: its refusals and its report.
import { FOUR_OP_PARTS, KIND, createModel, firstCandidate } from '../lib/enginemodel.mjs';
import { encodeEvents } from '../lib/engineverify.mjs';
import { parseMidi } from '../lib/midiparse.mjs';
import { crc32 } from '../lib/zip.mjs';

export const OPL2_REFUSAL = 'the FM chip is an OPL2: SYNTH-BLASTER needs an OPL3 for now';
export const MPU_REFUSAL = 'BLASTER has no P field, so there is no MPU-401: SYNTH-BLASTER needs an MPU-401 for now';

export const hex = (buf) => buf.toString('hex').toUpperCase();

/**
 * What SYNBLAST reports after playing `cable` (the MIDI it received) behind `feed`: the model's
 * events, with the sensing timeout where the verifier expects it and a FREE for every released voice,
 * as the RESULT, ENGINE, CHAN, SCREEN, DATA and END lines, without their `SBLAB ` prefix. `script`
 * `badsteal` makes one CUT name another note; `stuck` reports a key still on.
 */
export function engineReport({ feed, cable, script, port, version }) {
  const model = createModel();
  const { messages, errors } = parseMidi(Buffer.concat([feed, cable]));
  const sensingAt = feed.includes(0xfe) ? parseMidi(feed).messages.length - 1 : messages.length - 1;
  const events = [];
  messages.forEach((m, i) => {
    events.push(...model.message(m, firstCandidate));
    if (i === sensingAt) events.push(...model.sensingTimeout());
  });
  model.voices().forEach((v, i) => {
    if (v.state === 'released' && model.free(i) === null) events.push({ kind: KIND.FREE, cause: 0, part: v.part, note: v.note, voice: i, four: v.four });
  });
  if (script === 'badsteal') {
    const cut = events.find((e) => e.kind === KIND.CUT);
    if (cut) cut.note = (cut.note + 1) & 0x7f;
  }
  const log = encodeEvents(events);

  const notes = messages.filter((m) => m.kind === 'channel' && (m.status & 0xf0) === 0x90 && m.d1 > 0).length;
  const four = FOUR_OP_PARTS.reduce((mask, p) => mask | (1 << p), 0);
  const parts = model.parts();
  const rows = [`SYNTH-BLASTER ${version}  OPL3  MPU-401 at ${port}h`, 'Voices 0/18   /CHECK'];
  parts.forEach((p, i) => rows.push(`${String(i + 1).padStart(2)}  vol ${p.vol}`));

  return [
    `RESULT bytes=${cable.length} overrun=0 lost=0 errors=${errors} polled=0`,
    `ENGINE notes=${notes} voices=0 held=0 keyon=${script === 'stuck' ? 1 : 0} sensing=1 feed=${feed.length} four=${four}`,
    ...parts.map((p, i) => `CHAN ch=${i + 1} vol=${p.vol} expr=${p.expr} pan=${p.pan} bend=${p.bend} sus=${p.sus}`),
    ...rows.map((row) => `SCREEN ${row}`),
    ...Array.from({ length: Math.ceil(log.length / 64) }, (_, k) => `DATA ${hex(log.subarray(k * 64, k * 64 + 64))}`),
    `END crc=${crc32(log).toString(16).toUpperCase().padStart(8, '0')}`,
  ];
}
