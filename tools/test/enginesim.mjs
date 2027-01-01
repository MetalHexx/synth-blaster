import { createModel } from '../lib/enginemodel.mjs';
import { QUIT_TAG, createRegisterModel } from '../lib/engineregs.mjs';
import { encodeEvents, shapeMasks } from '../lib/engineverify.mjs';
import { parseMidi } from '../lib/midiparse.mjs';
import { WAIT_US, drumRecords, freeReleased, overviewRows, playMessage, quitImage, startPrograms } from './fakeguest.mjs';

/**
 * Plays an engine test set through the model the way a faithful guest would: the first candidate
 * for every free voice, the sensing batch at `sensingAt`, then a FREE for every released voice.
 * With `freeEvery` above 0, every released voice is freed after each that many messages.
 * Returns the events in log order (a MARK after each marker message), the model, a transcript
 * report that matches them, with the register model's snapshot at each marker and the quit snapshot
 * last, the model's voices at each marker (`atSnapshots`), and the voices just before each `heldAt`
 * message (`atHeld`) and just before the sensing timeout.
 */
export function simulate(set, { freeEvery = 0, version = '0.0.1', route = 'mpu', port = '330' } = {}) {
  const model = createModel();
  const regs = createRegisterModel();
  const working = startPrograms();
  const snapshots = [];
  const atSnapshots = [];
  const { messages, errors } = parseMidi(Buffer.concat([set.feed, set.bytes]));
  const events = [];
  const atHeld = [];
  let beforeTimeout = null;
  const guest = { model, regs, working };
  const free = () => events.push(...freeReleased(model, regs));
  messages.forEach((m, i) => {
    if (freeEvery && i && i % freeEvery === 0) free();
    if (set.heldAt.some((h) => h.at === i)) atHeld.push(model.voices());
    const { events: batch, mark } = playMessage(m, guest);
    events.push(...batch);
    if (mark) {
      snapshots.push({ tag: mark.note, regs: Buffer.from(regs.image()) });
      atSnapshots.push(model.voices());
    }
    if (i === set.sensingAt) {
      beforeTimeout = model.voices();
      const timeout = model.sensingTimeout();
      events.push(...timeout);
      regs.step(null, timeout, model);
    }
  });
  free();
  snapshots.push({ tag: QUIT_TAG, regs: Buffer.from(quitImage(regs.image())) });

  const notes = messages.filter((m) => m.kind === 'channel' && (m.status & 0xf0) === 0x90 && m.d1 > 0).length;
  const rows = overviewRows({ version, route, port, parts: model.parts(), programs: working });
  const report = {
    complete: true,
    crcOk: true,
    result: { bytes: set.bytes.length, overrun: 0, lost: 0, polled: 0, errors },
    engine: { ...shapeMasks(model.shapes()), notes, feed: set.feed.length, keyon: 0, held: 0, voices: 0, sensing: 1, wait: WAIT_US },
    channels: model.parts().map((p, i) => ({ ch: i + 1, ...p })),
    drums: drumRecords(model),
    screen: rows,
    bytes: encodeEvents(events),
    snapshots,
  };
  return { events, model, report, atHeld, beforeTimeout, atSnapshots };
}
