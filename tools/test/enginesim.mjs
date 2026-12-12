import { KIND, createModel } from '../lib/enginemodel.mjs';
import { QUIT_TAG, createRegisterModel } from '../lib/engineregs.mjs';
import { encodeEvents } from '../lib/engineverify.mjs';
import { parseMidi } from '../lib/midiparse.mjs';
import { WAIT_US, overviewRows, playMessage, quitImage, startSounds } from './fakeguest.mjs';

/**
 * Plays an engine test set through the model the way a faithful guest would: the first candidate
 * for every free voice, the sensing batch at `sensingAt`, then a FREE for every released voice.
 * With `freeEvery` above 0, every released voice is freed after each that many messages.
 * Returns the events in log order (a MARK after each marker message), the model, a transcript
 * report that matches them, with the register model's snapshot at each marker and the quit snapshot
 * last, the model's voices at each marker (`atSnapshots`), and the voices just before message
 * `allChannelsAt` and just before the sensing timeout.
 */
export function simulate(set, { freeEvery = 0, version = '0.0.1', route = 'mpu', port = '330' } = {}) {
  const model = createModel();
  const regs = createRegisterModel();
  const working = startSounds();
  const snapshots = [];
  const atSnapshots = [];
  const { messages, errors } = parseMidi(Buffer.concat([set.feed, set.bytes]));
  const events = [];
  let atAllChannels = null;
  let beforeTimeout = null;
  const freeReleased = () => {
    model.voices().forEach((v, i) => {
      if (v.state === 'released' && model.free(i) === null) events.push({ kind: KIND.FREE, cause: 0, part: v.part, note: v.note, voice: i, four: v.four });
    });
  };
  messages.forEach((m, i) => {
    if (freeEvery && i && i % freeEvery === 0) freeReleased();
    if (i === set.allChannelsAt) atAllChannels = model.voices();
    const { events: batch, mark } = playMessage(m, { model, regs, working });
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
  freeReleased();
  snapshots.push({ tag: QUIT_TAG, regs: Buffer.from(quitImage(regs.image())) });

  const notes = messages.filter((m) => m.kind === 'channel' && (m.status & 0xf0) === 0x90 && m.d1 > 0).length;
  const rows = overviewRows({ version, route, port, parts: model.parts(), sounds: working });
  const report = {
    complete: true,
    crcOk: true,
    result: { bytes: set.bytes.length, overrun: 0, lost: 0, polled: 0, errors },
    engine: { four: model.fourOpParts().reduce((mask, p) => mask | (1 << p), 0), notes, feed: set.feed.length, keyon: 0, held: 0, voices: 0, sensing: 1, wait: WAIT_US },
    channels: model.parts().map((p, i) => ({ ch: i + 1, ...p })),
    screen: rows,
    bytes: encodeEvents(events),
    snapshots,
  };
  return { events, model, report, atAllChannels, beforeTimeout, atSnapshots };
}
