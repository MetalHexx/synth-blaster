import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CUT_CAUSE, KIND, OFF_CAUSE, REASON } from '../lib/enginemodel.mjs';
import { engineSet } from '../lib/engineset.mjs';
import { decodeEvents, describeEvent, encodeEvents, verifyEngine } from '../lib/engineverify.mjs';
import { simulate } from './enginesim.mjs';

const ev = (kind, cause, part, note, voice, four = false) => ({ kind, cause, part, note, voice, four });

describe('the event record', () => {
  test('is 4 bytes: kind and cause, part with the four-op flag, note, voice', () => {
    const buf = encodeEvents([ev(KIND.ON, REASON.HELD, 3, 0x40, 10, true), ev(KIND.FREE, 0, 15, 127, 17)]);
    assert.deepEqual([...buf], [0x13, 0x83, 0x40, 10, 0x30, 0x0f, 0x7f, 17]);
  });

  test('decodes what it encodes', () => {
    const events = [
      ev(KIND.ON, REASON.REUSE, 0, 0, 0),
      ev(KIND.OFF, OFF_CAUSE.SENSING, 9, 60, 3),
      ev(KIND.CUT, CUT_CAUSE.ALL_SOUND_OFF, 2, 99, 11, true),
      ev(KIND.FREE, 0, 15, 127, 17),
    ];
    assert.deepEqual(decodeEvents(encodeEvents(events)), events);
  });

  test('refuses part records, and fields that do not fit', () => {
    assert.throws(() => decodeEvents(Buffer.alloc(6)), RangeError);
    assert.throws(() => encodeEvents([ev(KIND.ON, 0, 16, 0, 0)]), RangeError);
    assert.throws(() => encodeEvents([ev(KIND.ON, 0, 0, 128, 0)]), RangeError);
    assert.throws(() => encodeEvents([ev(KIND.ON, 0, 0, 0, 18)]), RangeError);
  });

  test('describeEvent names the kind, cause, part, note and voice', () => {
    assert.equal(describeEvent(ev(KIND.ON, REASON.RELEASED, 6, 40, 3)), 'ON released p6 n40 v3');
    assert.equal(describeEvent(ev(KIND.CUT, CUT_CAUSE.ALL_SOUND_OFF, 2, 60, 9, true)), 'CUT all-sound-off p2 n60 v9 4op');
    assert.equal(describeEvent(ev(KIND.OFF, OFF_CAUSE.ALL_NOTES_OFF, 1, 61, 4)), 'OFF all-notes-off p1 n61 v4');
    assert.equal(describeEvent(ev(KIND.FREE, 0, 1, 61, 4)), 'FREE p1 n61 v4');
  });
});

const args = (report, set, version = '0.0.1') => ({ report, set, version, port: '330' });

for (const sensing of ['cable', 'feed']) {
  describe(`verifyEngine, sensing: '${sensing}'`, () => {
    const set = engineSet({ sensing });
    const sim = simulate(set);
    const withEvents = (events, over = {}) => ({ ...sim.report, ...over, bytes: encodeEvents(events) });
    const without = (index) => sim.events.filter((_, i) => i !== index);
    const replaceAt = (index, change) => sim.events.map((e, i) => (i === index ? { ...e, ...change } : e));
    const firstIndex = (kind, cause) => sim.events.findIndex((e) => e.kind === kind && e.cause === cause);
    const verdict = (report) => verifyEngine(args(report, set));

    test('passes a log the model produced, with a matching report', () => {
      const r = verdict(sim.report);
      assert.deepEqual(r.problems, []);
      assert.equal(r.ok, true);
    });

    test('passes with FREEs between messages', () => {
      const r = verdict(simulate(set, { freeEvery: 400 }).report);
      assert.deepEqual(r.problems, []);
    });

    test('counts what the log holds', () => {
      const { stats } = verdict(sim.report);
      const count = (kind, cause) => sim.events.filter((e) => e.kind === kind && e.cause === cause).length;
      assert.equal(stats.events, sim.events.length);
      assert.deepEqual(stats.on, {
        reuse: count(KIND.ON, REASON.REUSE),
        free: count(KIND.ON, REASON.FREE),
        released: count(KIND.ON, REASON.RELEASED),
        held: count(KIND.ON, REASON.HELD),
      });
      assert.deepEqual(stats.offs, {
        key: count(KIND.OFF, OFF_CAUSE.KEY),
        pedal: count(KIND.OFF, OFF_CAUSE.PEDAL),
        allNotesOff: count(KIND.OFF, OFF_CAUSE.ALL_NOTES_OFF),
        sensing: count(KIND.OFF, OFF_CAUSE.SENSING),
      });
      assert.equal(stats.cutsAllSoundOff, count(KIND.CUT, CUT_CAUSE.ALL_SOUND_OFF));
      assert.ok(stats.pairCuts > 0);
    });

    test('fails on a wrong steal victim, naming the event', () => {
      const at = firstIndex(KIND.CUT, CUT_CAUSE.STOLEN);
      const r = verdict(withEvents(replaceAt(at, { voice: (sim.events[at].voice + 1) % 18 })));
      assert.equal(r.ok, false);
      assert.equal(r.problems.length, 1);
      assert.match(r.problems[0], new RegExp(`^event ${at}: message \\d+ \\(.*\\): expected \\[CUT stolen .*\\], got \\[`));
    });

    test('fails on a free voice from the wrong class', () => {
      const at = firstIndex(KIND.ON, REASON.FREE);
      const r = verdict(withEvents(replaceAt(at, { voice: 0 })));
      assert.equal(r.ok, false);
      assert.match(r.problems[0], new RegExp(`^event ${at}: .*first non-empty class \\[6,7,8,15,16,17\\]`));
    });

    test('fails on a missing CUT', () => {
      const at = firstIndex(KIND.CUT, CUT_CAUSE.STOLEN);
      const r = verdict(withEvents(without(at)));
      assert.equal(r.ok, false);
      assert.match(r.problems[0], new RegExp(`^event ${at}: `));
    });

    test('fails on a stuck note, a missing OFF', () => {
      const at = firstIndex(KIND.OFF, OFF_CAUSE.KEY);
      const r = verdict(withEvents(without(at)));
      assert.equal(r.ok, false);
      assert.match(r.problems[0], new RegExp(`^event ${at}: `));
    });

    test('fails on a missing sensing release', () => {
      const r = verdict(withEvents(sim.events.filter((e) => !(e.kind === KIND.OFF && e.cause === OFF_CAUSE.SENSING))));
      assert.equal(r.ok, false);
      assert.match(r.problems[0], /^event \d+: /);
      if (sensing === 'feed') {
        assert.match(r.problems[0], new RegExp(`^event ${firstIndex(KIND.OFF, OFF_CAUSE.SENSING)}: sensing timeout`));
      }
    });

    test('fails on a sensing release that comes at the wrong time', () => {
      const at = firstIndex(KIND.OFF, OFF_CAUSE.SENSING);
      const moved = [...sim.events.slice(0, at - 5), sim.events[at], ...sim.events.slice(at - 5, at), ...sim.events.slice(at + 1)];
      assert.equal(verdict(withEvents(moved)).ok, false);
    });

    test('fails on an extra event, and on a non-FREE event after the last message', () => {
      const r = verdict(withEvents([...sim.events, ev(KIND.OFF, OFF_CAUSE.KEY, 0, 60, 6)]));
      assert.match(r.problems[0], new RegExp(`^event ${sim.events.length}: OFF key p0 n60 v6 after the last message`));
    });

    test('fails on a FREE of a voice that is not released', () => {
      const r = verdict(withEvents([...sim.events, ev(KIND.FREE, 0, 0, 60, 6)]));
      assert.match(r.problems[0], new RegExp(`^event ${sim.events.length}: FREE p0 n60 v6 cannot be applied: voice 6 is already free`));
    });

    test('fails on a stuck voice: a released note never freed', () => {
      const lastFree = sim.events.findLastIndex((e) => e.kind === KIND.FREE);
      const r = verdict(withEvents(without(lastFree)));
      assert.equal(r.ok, false);
      assert.match(r.problems.join('\n'), /voices are not all free at the end/);
    });

    test('fails when a counter is off by one', () => {
      for (const [section, field] of [['result', 'bytes'], ['result', 'errors'], ['engine', 'notes'], ['engine', 'feed'], ['engine', 'four'], ['engine', 'held'], ['engine', 'sensing']]) {
        const report = { ...sim.report, [section]: { ...sim.report[section], [field]: sim.report[section][field] + 1 } };
        const r = verdict(report);
        assert.equal(r.ok, false, `${section}.${field}`);
        assert.match(r.problems.join('\n'), new RegExp(`${section}.${field}: expected ${sim.report[section][field]}, got ${sim.report[section][field] + 1}`));
      }
      for (const field of ['overrun', 'lost', 'polled']) {
        assert.equal(verdict({ ...sim.report, result: { ...sim.report.result, [field]: 1 } }).ok, false, field);
      }
    });

    test('fails on an incomplete transcript or a bad CRC', () => {
      assert.match(verdict({ ...sim.report, complete: false }).problems[0], /not complete/);
      assert.match(verdict({ ...sim.report, crcOk: false }).problems[0], /CRC/);
    });

    test('fails on a wrong CHAN line', () => {
      const channels = sim.report.channels.map((c) => ({ ...c }));
      channels[3].vol = 0;
      channels[9].pan = 'R';
      const r = verdict({ ...sim.report, channels });
      assert.deepEqual(r.problems, ['CHAN 4: vol is 0, expected ' + sim.report.channels[3].vol, 'CHAN 10: pan is R, expected ' + sim.report.channels[9].pan]);
    });

    test('fails on CHAN entries that are not the 16 channels in order', () => {
      assert.match(verdict({ ...sim.report, channels: sim.report.channels.slice(1) }).problems[0], /expected 16 entries/);
      const swapped = [...sim.report.channels];
      [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
      assert.match(verdict({ ...sim.report, channels: swapped }).problems[0], /entry 0 has ch 2/);
    });

    test('fails on a missing screen row', () => {
      const rows = sim.report.screen.filter((row) => !row.startsWith(' 7  '));
      assert.deepEqual(verdict({ ...sim.report, screen: rows }).problems, ['screen: no row for channel 7']);
      assert.deepEqual(verdict({ ...sim.report, screen: sim.report.screen.map((r) => r.replace('Voices', '')) }).problems, ["screen: no row with 'Voices'"]);
      assert.deepEqual(verdict({ ...sim.report, screen: sim.report.screen.map((r) => r.replace('/CHECK', '')) }).problems, ["screen: no row with '/CHECK'"]);
    });

    test('checks the banner row against the version, the card and the port', () => {
      assert.match(verifyEngine(args(sim.report, set, '9.9.9')).problems[0], /SYNTH-BLASTER 9\.9\.9/);
      assert.match(verifyEngine({ ...args(sim.report, set), port: '220' }).problems[0], /MPU-401 at 220h/);
      const rows = sim.report.screen.map((r, i) => (i ? r : r.replace('OPL3', 'OPL2')));
      assert.match(verdict({ ...sim.report, screen: rows }).problems[0], /OPL3/);
    });

    test('takes the screen as text too', () => {
      assert.deepEqual(verdict({ ...sim.report, screen: sim.report.screen.join('\r\n') }).problems, []);
    });

    test('fails on an event log that is not whole records, without replaying it', () => {
      const r = verdict({ ...sim.report, bytes: sim.report.bytes.subarray(0, 7) });
      assert.match(r.problems[0], /not whole 4-byte records/);
      assert.equal(r.stats.events, 0);
    });

    test('fails when the model does not hold one note on every part at allChannelsAt', () => {
      const r = verifyEngine(args(sim.report, { ...set, allChannelsAt: 0 }));
      assert.match(r.problems[0], /^event 0: before message 0 .*expected one held note on each of 16 parts/);
    });
  });
}

describe('verifyEngine coverage', () => {
  test('names every kind of event the log lacks', () => {
    const set = {
      feed: Buffer.alloc(0),
      bytes: Buffer.from([0x90, 60, 100, 0x80, 60, 0]),
      allChannelsAt: -1,
      sensingAt: -1,
    };
    const events = [ev(KIND.ON, REASON.FREE, 0, 60, 6), ev(KIND.OFF, OFF_CAUSE.KEY, 0, 60, 6), ev(KIND.FREE, 0, 0, 60, 6)];
    const report = {
      complete: true,
      crcOk: true,
      result: { bytes: 6, overrun: 0, lost: 0, polled: 0, errors: 0 },
      engine: { four: 12, notes: 1, feed: 0, keyon: 0, held: 0, voices: 0, sensing: 1 },
      channels: Array.from({ length: 16 }, (_, i) => ({ ch: i + 1, vol: 100, expr: 127, pan: 'C', bend: 0, sus: 0 })),
      screen: [],
      bytes: encodeEvents(events),
    };
    const { problems } = verifyEngine({ report, set, version: '0.0.1', port: '330' });
    const coverage = problems.filter((p) => p.startsWith('coverage:')).map((p) => p.replace('coverage: the log has no ', ''));
    assert.deepEqual(coverage, [
      'ON reuse', 'ON released', 'ON held', 'a four-op ON with two CUTs', 'CUT all-sound-off', 'OFF pedal', 'OFF all-notes-off', 'OFF sensing',
    ]);
  });
});
