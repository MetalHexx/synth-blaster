import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  CUT_CAUSE, KIND, LONE, ModelError, OFF_CAUSE, PAIRS, REASON, createModel, firstCandidate,
} from '../lib/enginemodel.mjs';

const channel = (status, d0, d1 = 0) => ({ kind: 'channel', status, d0, d1 });
const on = (p, n, velocity = 100) => channel(0x90 | p, n, velocity);
const off = (p, n) => channel(0x80 | p, n, 0x40);
const cc = (p, number, value) => channel(0xb0 | p, number, value);
const bend = (p, lsb, msb) => channel(0xe0 | p, lsb, msb);
const realtime = (status) => ({ kind: 'realtime', status, d0: 0, d1: 0 });

const ev = (kind, cause, part, note, voice, four = false) => ({ kind, cause, part, note, voice, four });
const ON = (reason, ...rest) => ev(KIND.ON, reason, ...rest);
const OFF = (cause, ...rest) => ev(KIND.OFF, cause, ...rest);
const CUT = (cause, ...rest) => ev(KIND.CUT, cause, ...rest);

const FOUR = 2;

/** Strikes `count` two-op notes base, base+1, ... on `part`, each on the first candidate voice. */
function fill(m, count, { part = 0, base = 30 } = {}) {
  for (let i = 0; i < count; i++) m.message(on(part, base + i), firstCandidate);
}
const voiceOf = (m, part, note) => m.voices().findIndex((v) => v.state !== 'free' && v.part === part && v.note === note);

describe('a fresh model', () => {
  test('has every voice free and the default controllers on all 16 parts', () => {
    const m = createModel();
    assert.equal(m.voices().length, 18);
    assert.ok(m.voices().every((v) => v.state === 'free'));
    assert.equal(m.heldNotes(), 0);
    assert.equal(m.parts().length, 16);
    assert.ok(m.parts().every((p) => p.vol === 100 && p.expr === 127 && p.pan === 'C' && p.bend === 0 && p.sus === 0));
  });

  test('parts() returns copies', () => {
    const m = createModel();
    m.parts()[0].vol = 1;
    assert.equal(m.parts()[0].vol, 100);
  });
});

describe('choosing a free voice', () => {
  test('a two-op note is offered a free lone voice first, and an empty class (b) when no pair voice has a two-op partner', () => {
    const m = createModel();
    let classes;
    const events = m.message(on(0, 60), (c) => {
      classes = c;
      return 8;
    });
    assert.deepEqual(events, [ON(REASON.FREE, 0, 60, 8)]);
    assert.deepEqual(classes.slice(0, 2), [LONE, []]);
    assert.equal(classes[2].length, 18);
  });

  test('with the lone voices taken, a pair voice whose partner holds a two-op note comes before any free voice', () => {
    const m = createModel();
    fill(m, 6);
    assert.deepEqual(LONE.map((v) => m.voices()[v].state), Array(6).fill('held'));
    let seen;
    m.message(on(0, 90), (c) => (seen = c, 0));
    assert.deepEqual(seen.slice(0, 2), [[], []]);
    m.message(on(0, 91), (c) => (seen = c, 3));
    assert.deepEqual(seen[1], [3], 'voice 3, whose partner 0 holds a note');
    assert.ok(seen[2].includes(1) && seen[2].includes(3));
  });

  test('a released two-op partner counts the same as a held one', () => {
    const m = createModel();
    fill(m, 6);
    m.message(on(0, 90), () => 0);
    m.message(off(0, 90));
    let seen;
    m.message(on(0, 91), (c) => (seen = c, 3));
    assert.deepEqual(seen[1], [3]);
  });

  test('a choice outside the first non-empty class throws a ModelError naming the classes, and changes nothing', () => {
    const m = createModel();
    fill(m, 6);
    m.message(on(0, 90), () => 0);
    assert.throws(() => m.message(on(0, 91), () => 1), (err) => err instanceof ModelError && /\[3\]/.test(err.message) && /voice 1/.test(err.message));
    assert.equal(m.heldNotes(), 7);
    assert.equal(voiceOf(m, 0, 91), -1);
  });

  test('a four-op note is offered the first voices of free pairs only', () => {
    const m = createModel();
    fill(m, 6);
    m.message(on(0, 60), () => 0);
    let seen;
    const events = m.message(on(FOUR, 61), (c) => (seen = c, 10));
    assert.deepEqual(seen, [[1, 2, 9, 10, 11]]);
    assert.deepEqual(events, [ON(REASON.FREE, FOUR, 61, 10, true)]);
    assert.deepEqual(m.voices()[13], { state: 'held', part: FOUR, note: 61, four: true, vel: 100 });
    assert.throws(() => m.message(on(FOUR, 62), () => 4), ModelError, 'a pair is named by its first voice');
  });
});

describe('reuse', () => {
  test('a key struck again keeps its voice with no CUT, whether held or released', () => {
    const m = createModel();
    fill(m, 18);
    const v = voiceOf(m, 0, 33);
    assert.deepEqual(m.message(on(0, 33)), [ON(REASON.REUSE, 0, 33, v)]);
    m.message(off(0, 34));
    assert.deepEqual(m.message(on(0, 34)), [ON(REASON.REUSE, 0, 34, voiceOf(m, 0, 34))]);
    assert.equal(m.heldNotes(), 18);
  });

  test('a reused note becomes the newest, so the next held steal takes another', () => {
    const m = createModel();
    fill(m, 18);
    m.message(on(0, 30));
    const events = m.message(on(0, 99));
    assert.equal(events[0].note, 31);
  });

  test('voices() carries the velocity a note started with, and the one it was struck again with', () => {
    const m = createModel();
    m.message(on(0, 60, 30), () => 6);
    m.message(on(FOUR, 61, 90), () => 1);
    assert.deepEqual([m.voices()[6].vel, m.voices()[1].vel, m.voices()[4].vel, m.voices()[0].vel], [30, 90, 90, -1]);
    m.message(off(0, 60));
    m.message(on(0, 60, 127));
    assert.equal(m.voices()[6].vel, 127);
    assert.equal(m.voices()[1].vel, 90);
  });

  test('a stealing note brings its own velocity', () => {
    const m = createModel();
    fill(m, 18);
    const events = m.message(on(0, 99, 45));
    assert.equal(m.voices()[events[1].voice].vel, 45);
  });

  test('a four-op note retriggered keeps its pair', () => {
    const m = createModel();
    m.message(on(FOUR, 60), () => 1);
    m.message(off(FOUR, 60));
    assert.deepEqual(m.message(on(FOUR, 60)), [ON(REASON.REUSE, FOUR, 60, 1, true)]);
  });
});

describe('stealing', () => {
  test('a two-op note takes the voice of the note released longest ago, cutting it first', () => {
    const m = createModel();
    fill(m, 18);
    const [v35, v33] = [voiceOf(m, 0, 35), voiceOf(m, 0, 33)];
    m.message(off(0, 35));
    m.message(off(0, 33));
    assert.deepEqual(m.message(on(0, 90)), [CUT(CUT_CAUSE.STOLEN, 0, 35, v35), ON(REASON.RELEASED, 0, 90, v35)]);
    assert.deepEqual(m.message(on(0, 91)), [CUT(CUT_CAUSE.STOLEN, 0, 33, v33), ON(REASON.RELEASED, 0, 91, v33)]);
  });

  test('a release counts from the OFF, not from when the note started', () => {
    const m = createModel();
    fill(m, 18);
    m.message(off(0, 40));
    m.message(off(0, 31));
    assert.equal(m.message(on(0, 90))[0].note, 40);
  });

  test('with nothing released, a two-op note takes the held note that started longest ago', () => {
    const m = createModel();
    fill(m, 18);
    const v = voiceOf(m, 0, 30);
    assert.deepEqual(m.message(on(0, 90)), [CUT(CUT_CAUSE.STOLEN, 0, 30, v), ON(REASON.HELD, 0, 90, v)]);
  });

  test('a stolen voice is never freed afterwards: the CUT frees it at once', () => {
    const m = createModel();
    fill(m, 18);
    m.message(off(0, 30));
    m.message(on(0, 90));
    assert.equal(m.free(voiceOf(m, 0, 90)), 'voice ' + voiceOf(m, 0, 90) + ' is not released');
  });

  test('a four-op note takes the pair that holds no held note and whose latest release is longest ago, cutting both notes in voice order', () => {
    const m = createModel();
    fill(m, 18);
    const [xa, xb] = PAIRS[1];
    const [ya, yb] = PAIRS[3];
    const note = (v) => m.voices()[v].note;
    const [nxa, nxb, nya, nyb] = [note(xa), note(xb), note(ya), note(yb)];
    for (const n of [nxa, nya, nyb, nxb]) m.message(off(0, n));
    assert.deepEqual(m.message(on(FOUR, 90)), [
      CUT(CUT_CAUSE.STOLEN, 0, nya, ya),
      CUT(CUT_CAUSE.STOLEN, 0, nyb, yb),
      ON(REASON.RELEASED, FOUR, 90, ya, true),
    ]);
  });

  test('a pair that still holds a held note is not a candidate while another pair holds only released ones', () => {
    const m = createModel();
    fill(m, 18);
    const [a, b] = PAIRS[0];
    const [c, d] = PAIRS[2];
    m.message(off(0, m.voices()[a].note));
    m.message(off(0, m.voices()[c].note));
    m.message(off(0, m.voices()[d].note));
    const events = m.message(on(FOUR, 90));
    assert.deepEqual(events.map((e) => e.voice), [c, d, c]);
    assert.equal(events.at(-1).cause, REASON.RELEASED);
    assert.equal(m.voices()[b].state, 'held');
  });

  test('a four-op pair holding a single released note gets one CUT', () => {
    const m = createModel();
    m.message(on(FOUR, 60), () => 0);
    fill(m, 16);
    m.message(off(FOUR, 60));
    assert.equal(m.voices().filter((v) => v.state === 'free').length, 0);
    const events = m.message(on(FOUR + 1, 90));
    assert.deepEqual(events, [CUT(CUT_CAUSE.STOLEN, FOUR, 60, 0, true), ON(REASON.RELEASED, FOUR + 1, 90, 0, true)]);
  });

  test('with every pair holding a held note, a four-op note takes the pair whose newest held note started longest ago', () => {
    const m = createModel();
    fill(m, 18);
    assert.deepEqual(PAIRS.map(([a, b]) => [m.voices()[a].note, m.voices()[b].note]).slice(0, 2), [[36, 37], [38, 39]]);
    m.message(on(0, 36));
    const [a, b] = PAIRS[1];
    assert.deepEqual(m.message(on(FOUR, 90)), [
      CUT(CUT_CAUSE.STOLEN, 0, 38, a),
      CUT(CUT_CAUSE.STOLEN, 0, 39, b),
      ON(REASON.HELD, FOUR, 90, a, true),
    ]);
  });

  test('a released note in a pair with a held one is cut too when the pair is taken', () => {
    const m = createModel();
    fill(m, 18);
    const [a, b] = PAIRS[0];
    m.message(off(0, m.voices()[a].note));
    for (const [x, y] of PAIRS.slice(1)) {
      m.message(on(0, m.voices()[x].note));
      m.message(on(0, m.voices()[y].note));
    }
    const events = m.message(on(FOUR, 90));
    assert.deepEqual(events.map((e) => [e.kind, e.voice]), [[KIND.CUT, a], [KIND.CUT, b], [KIND.ON, a]]);
    assert.equal(events.at(-1).cause, REASON.HELD);
  });

  test("a two-op note taking a four-op pair takes the pair's first voice and leaves the other free", () => {
    const m = createModel();
    m.message(on(FOUR, 20), () => 0);
    fill(m, 16);
    assert.equal(m.voices().filter((v) => v.state === 'free').length, 0);
    assert.deepEqual(m.message(off(FOUR, 20)), [OFF(OFF_CAUSE.KEY, FOUR, 20, 0, true)]);
    assert.deepEqual(m.message(on(0, 99)), [CUT(CUT_CAUSE.STOLEN, FOUR, 20, 0, true), ON(REASON.RELEASED, 0, 99, 0)]);
    assert.deepEqual(m.voices()[0], { state: 'held', part: 0, note: 99, four: false, vel: 100 });
    assert.equal(m.voices()[3].state, 'free');
    let seen;
    assert.deepEqual(m.message(on(0, 100), (c) => (seen = c, 3)), [ON(REASON.FREE, 0, 100, 3)]);
    assert.deepEqual(seen[1], [3]);
  });

  test('a two-op note can take a held four-op pair too', () => {
    const m = createModel();
    m.message(on(FOUR, 20), () => 0);
    fill(m, 16);
    assert.deepEqual(m.message(on(0, 99)), [CUT(CUT_CAUSE.STOLEN, FOUR, 20, 0, true), ON(REASON.HELD, 0, 99, 0)]);
  });
});

describe('note off, pedal and all-notes-off', () => {
  test('a note off with the pedal up gives OFF key, once; a note that is not held gives nothing', () => {
    const m = createModel();
    m.message(on(0, 60), () => 6);
    assert.deepEqual(m.message(off(0, 61)), []);
    assert.deepEqual(m.message(off(0, 60)), [OFF(OFF_CAUSE.KEY, 0, 60, 6)]);
    assert.deepEqual(m.message(off(0, 60)), []);
    assert.equal(m.voices()[6].state, 'released');
    assert.equal(m.heldNotes(), 0);
  });

  test('a note on with velocity 0 is a note off', () => {
    const m = createModel();
    m.message(on(0, 60), () => 6);
    assert.deepEqual(m.message(on(0, 60, 0)), [OFF(OFF_CAUSE.KEY, 0, 60, 6)]);
  });

  test('with the pedal down a note off sustains the note with no event, and pedal up releases it', () => {
    const m = createModel();
    m.message(on(0, 60), () => 6);
    m.message(on(0, 62), () => 7);
    assert.deepEqual(m.message(cc(0, 64, 64)), []);
    assert.deepEqual(m.message(off(0, 60)), []);
    assert.equal(m.heldNotes(), 2);
    assert.deepEqual(m.message(cc(0, 64, 63)), [OFF(OFF_CAUSE.PEDAL, 0, 60, 6)]);
    assert.equal(m.parts()[0].sus, 0);
    assert.equal(m.voices()[7].state, 'held', 'the key still down');
  });

  test('64 is pedal down and 63 pedal up', () => {
    const m = createModel();
    m.message(cc(2, 64, 64));
    assert.equal(m.parts()[2].sus, 1);
    m.message(cc(2, 64, 63));
    assert.equal(m.parts()[2].sus, 0);
  });

  test('a sustained key struck again is a reuse that puts the key down', () => {
    const m = createModel();
    m.message(cc(0, 64, 127));
    m.message(on(0, 60), () => 6);
    m.message(off(0, 60));
    assert.deepEqual(m.message(on(0, 60)), [ON(REASON.REUSE, 0, 60, 6)]);
    assert.deepEqual(m.message(cc(0, 64, 0)), []);
    assert.deepEqual(m.message(off(0, 60)), [OFF(OFF_CAUSE.KEY, 0, 60, 6)]);
  });

  test("a four-op note's OFF names its pair's first voice and its four flag", () => {
    const m = createModel();
    m.message(on(FOUR, 60), () => 9);
    assert.deepEqual(m.message(off(FOUR, 60)), [OFF(OFF_CAUSE.KEY, FOUR, 60, 9, true)]);
  });

  test('CC123 with the pedal up gives OFF all-notes-off for every held note of the part, in voice order', () => {
    const m = createModel();
    m.message(on(0, 60), () => 17);
    m.message(on(0, 61), () => 6);
    m.message(on(1, 62), () => 7);
    assert.deepEqual(m.message(cc(0, 123, 0)), [
      OFF(OFF_CAUSE.ALL_NOTES_OFF, 0, 61, 6),
      OFF(OFF_CAUSE.ALL_NOTES_OFF, 0, 60, 17),
    ]);
    assert.equal(m.heldNotes(), 1);
  });

  test('CC123 with the pedal down makes no event: the keys count as up and the notes sustain until the pedal lifts', () => {
    const m = createModel();
    m.message(cc(0, 64, 127));
    m.message(on(0, 60), () => 6);
    m.message(on(0, 61), () => 7);
    assert.deepEqual(m.message(cc(0, 123, 0)), []);
    assert.equal(m.heldNotes(), 2);
    assert.deepEqual(m.message(cc(0, 64, 0)), [OFF(OFF_CAUSE.PEDAL, 0, 60, 6), OFF(OFF_CAUSE.PEDAL, 0, 61, 7)]);
  });

  test('pedal-up releases in voice order, which is the order the releases count by', () => {
    const m = createModel();
    fill(m, 18);
    m.message(cc(0, 64, 127));
    m.message(off(0, 35));
    m.message(off(0, 30));
    const batch = m.message(cc(0, 64, 0));
    assert.deepEqual(batch.map((e) => [e.voice, e.note]), [[6, 30], [17, 35]]);
    assert.equal(m.message(on(1, 90))[0].note, 30);
  });
});

describe('CC120 and CC121', () => {
  test('CC120 cuts every note of the part, held or released, one CUT each in voice order, freeing the voices at once', () => {
    const m = createModel();
    m.message(on(5, 70), () => 17);
    m.message(on(5, 72), () => 6);
    m.message(on(5, 74), () => 7);
    m.message(on(6, 80), () => 8);
    m.message(off(5, 72));
    assert.deepEqual(m.message(cc(5, 120, 0)), [
      CUT(CUT_CAUSE.ALL_SOUND_OFF, 5, 72, 6),
      CUT(CUT_CAUSE.ALL_SOUND_OFF, 5, 74, 7),
      CUT(CUT_CAUSE.ALL_SOUND_OFF, 5, 70, 17),
    ]);
    assert.deepEqual([6, 7, 17].map((v) => m.voices()[v].state), ['free', 'free', 'free']);
    assert.equal(m.voices()[8].state, 'held');
  });

  test('CC120 on a four-op note makes one CUT and frees both voices of the pair', () => {
    const m = createModel();
    m.message(on(FOUR, 60), () => 10);
    assert.deepEqual(m.message(cc(FOUR, 120, 0)), [CUT(CUT_CAUSE.ALL_SOUND_OFF, FOUR, 60, 10, true)]);
    assert.ok(m.voices().every((v) => v.state === 'free'));
  });

  test('CC121 resets bend and expression and lifts the pedal, but leaves volume and pan', () => {
    const m = createModel();
    m.message(cc(0, 7, 50));
    m.message(cc(0, 10, 5));
    m.message(cc(0, 11, 20));
    m.message(bend(0, 0x10, 0x50));
    m.message(cc(0, 64, 127));
    m.message(on(0, 60), () => 6);
    m.message(on(0, 62), () => 7);
    m.message(off(0, 60));
    assert.deepEqual(m.message(cc(0, 121, 0)), [OFF(OFF_CAUSE.PEDAL, 0, 60, 6)]);
    assert.deepEqual(m.parts()[0], { vol: 50, expr: 127, pan: 'L', bend: 0, sus: 0 });
    assert.equal(m.voices()[7].state, 'held');
  });
});

describe('controllers', () => {
  test('pan snaps to L for 0-31, C for 32-95 and R for 96-127', () => {
    const m = createModel();
    const pans = [0, 31, 32, 95, 96, 127].map((value) => {
      m.message(cc(3, 10, value));
      return m.parts()[3].pan;
    });
    assert.deepEqual(pans, ['L', 'L', 'C', 'C', 'R', 'R']);
  });

  test('volume and expression follow CC7 and CC11, per part', () => {
    const m = createModel();
    m.message(cc(1, 7, 33));
    m.message(cc(1, 11, 44));
    assert.deepEqual(m.parts()[1], { vol: 33, expr: 44, pan: 'C', bend: 0, sus: 0 });
    assert.equal(m.parts()[0].vol, 100);
  });

  test('pitch bend is (d1 << 7 | d0) - 8192', () => {
    const m = createModel();
    const values = [[0, 0], [0, 0x40], [1, 0x40], [0x7f, 0x7f]].map(([lsb, msb]) => {
      m.message(bend(4, lsb, msb));
      return m.parts()[4].bend;
    });
    assert.deepEqual(values, [-8192, 0, 1, 8191]);
  });

  test('program change, pressure, CC1, other controllers, system messages, SysEx and most real-time bytes do nothing', () => {
    const m = createModel();
    m.message(on(0, 60), () => 6);
    const before = JSON.stringify([m.parts(), m.voices()]);
    const ignored = [
      channel(0xc0, 5), channel(0xd0, 20), channel(0xa0, 60, 30), cc(0, 1, 100), cc(0, 91, 90), cc(0, 0, 3),
      { kind: 'common', status: 0xf2, d0: 1, d1: 2 }, { kind: 'common', status: 0xf6, d0: 0, d1: 0 },
      { kind: 'sysex', status: 0xf7, d0: 0, d1: 0 },
      realtime(0xf8), realtime(0xfa), realtime(0xfb), realtime(0xfc), realtime(0xff),
    ];
    for (const message of ignored) assert.deepEqual(m.message(message), []);
    assert.equal(JSON.stringify([m.parts(), m.voices()]), before);
    assert.deepEqual(m.sensingTimeout(), [], 'none of them is active sensing');
  });
});

describe('active sensing', () => {
  test('the timeout does nothing until FEh has been seen', () => {
    const m = createModel();
    m.message(on(0, 60), () => 6);
    assert.deepEqual(m.sensingTimeout(), []);
    assert.equal(m.heldNotes(), 1);
  });

  test('after FEh it releases every held note, sustained ones included, in voice order, and lifts every pedal', () => {
    const m = createModel();
    m.message(cc(0, 64, 127));
    m.message(cc(9, 64, 127));
    m.message(on(0, 60), () => 17);
    m.message(on(0, 61), () => 7);
    m.message(off(0, 61));
    m.message(on(FOUR, 62), () => 9);
    m.message(on(1, 63), () => 6);
    m.message(on(1, 64), () => 8);
    m.message(off(1, 64));
    m.message(realtime(0xfe));
    assert.deepEqual(m.sensingTimeout(), [
      OFF(OFF_CAUSE.SENSING, 1, 63, 6),
      OFF(OFF_CAUSE.SENSING, 0, 61, 7),
      OFF(OFF_CAUSE.SENSING, FOUR, 62, 9, true),
      OFF(OFF_CAUSE.SENSING, 0, 60, 17),
    ]);
    assert.equal(m.heldNotes(), 0);
    assert.ok(m.parts().every((p) => p.sus === 0));
  });

  test('it fires once: sensing is forgotten until the next FEh', () => {
    const m = createModel();
    m.message(realtime(0xfe));
    assert.deepEqual(m.sensingTimeout(), []);
    m.message(on(0, 60), () => 6);
    assert.deepEqual(m.sensingTimeout(), []);
    m.message(realtime(0xfe));
    assert.equal(m.sensingTimeout().length, 1);
  });

  test('it makes releases newer than any earlier OFF, so they steal in voice order', () => {
    const m = createModel();
    fill(m, 18);
    m.message(off(0, 30));
    m.message(realtime(0xfe));
    m.sensingTimeout();
    assert.equal(m.message(on(1, 90))[0].note, 30, 'the note released before the timeout goes first');
  });
});

describe('free', () => {
  test('frees a released voice, and says why when it cannot', () => {
    const m = createModel();
    m.message(on(0, 60), () => 6);
    assert.match(m.free(6), /not released/);
    m.message(off(0, 60));
    assert.equal(m.free(6), null);
    assert.equal(m.voices()[6].state, 'free');
    assert.match(m.free(6), /already free/);
  });

  test("a four-op note is freed by its pair's first voice, and frees both voices", () => {
    const m = createModel();
    m.message(on(FOUR, 60), () => 1);
    m.message(off(FOUR, 60));
    assert.match(m.free(4), /second voice/);
    assert.equal(m.free(1), null);
    assert.ok(m.voices().every((v) => v.state === 'free'));
  });
});

describe('four-op parts', () => {
  test('fourOpParts chooses which parts take pairs', () => {
    const m = createModel({ fourOpParts: [0] });
    assert.deepEqual(m.message(on(0, 60), () => 0), [ON(REASON.FREE, 0, 60, 0, true)]);
    assert.deepEqual(m.message(on(FOUR, 61), () => 6), [ON(REASON.FREE, FOUR, 61, 6)]);
  });
});

describe('sound edits', () => {
  test('an edit that keeps the shape makes no event and changes nothing', () => {
    const m = createModel();
    m.message(on(0, 60), () => 6);
    m.message(on(FOUR, 61), () => 1);
    assert.deepEqual(m.edit(0, 2), []);
    assert.deepEqual(m.edit(FOUR, 4), []);
    assert.deepEqual(m.fourOpParts(), [2, 3]);
    assert.equal(m.heldNotes(), 2);
  });

  test('a switch to four operators releases the held and the sustained notes of the part in voice order, and skips fading ones and other parts', () => {
    const m = createModel();
    m.message(on(0, 60), () => 17);
    m.message(on(0, 61), () => 6);
    m.message(on(0, 62), () => 7);
    m.message(off(0, 62));
    m.message(cc(0, 64, 127));
    m.message(on(0, 63), () => 8);
    m.message(off(0, 63));
    m.message(on(1, 64), () => 15);
    assert.deepEqual(m.edit(0, 4), [OFF(OFF_CAUSE.EDIT, 0, 61, 6), OFF(OFF_CAUSE.EDIT, 0, 63, 8), OFF(OFF_CAUSE.EDIT, 0, 60, 17)]);
    const states = m.voices().map((v) => v.state);
    assert.deepEqual([6, 7, 8, 17].map((v) => states[v]), ['released', 'released', 'released', 'released']);
    assert.equal(states[15], 'held', 'another part');
    assert.equal(m.parts()[0].sus, 1, 'the pedal stays down');
    assert.equal(m.heldNotes(), 1);
    assert.deepEqual(m.fourOpParts(), [0, 2, 3]);
  });

  test('a switch to two operators does the same for a four-op part, naming the pair and the four-op flag', () => {
    const m = createModel();
    m.message(on(FOUR, 60), () => 9);
    assert.deepEqual(m.edit(FOUR, 2), [OFF(OFF_CAUSE.EDIT, FOUR, 60, 9, true)]);
    assert.deepEqual(m.fourOpParts(), [3]);
    assert.deepEqual(m.edit(FOUR, 2), []);
  });

  test('the next note after a switch to four operators picks from the pairs, and one after a switch back from the free voices', () => {
    const m = createModel();
    let seen;
    assert.deepEqual(m.message(on(0, 60), (c) => (seen = c, 6)), [ON(REASON.FREE, 0, 60, 6)]);
    assert.equal(seen.length, 3);
    m.edit(0, 4);
    assert.deepEqual(m.message(on(0, 61), (c) => (seen = c, 9)), [ON(REASON.FREE, 0, 61, 9, true)]);
    assert.deepEqual(seen, [[0, 1, 2, 9, 10, 11]]);
    m.edit(0, 2);
    assert.deepEqual(m.message(on(0, 62), (c) => (seen = c, 7)), [ON(REASON.FREE, 0, 62, 7)]);
    assert.equal(seen.length, 3);
  });

  test('a note-on for a key fading in the old shape is a new note, and a note-off finds only the new one', () => {
    const m = createModel();
    m.message(on(0, 60), () => 6);
    m.edit(0, 4);
    assert.deepEqual(m.message(on(0, 60), () => 0), [ON(REASON.FREE, 0, 60, 0, true)]);
    assert.deepEqual(m.message(off(0, 60)), [OFF(OFF_CAUSE.KEY, 0, 60, 0, true)]);
    assert.equal(m.voices()[6].state, 'released', 'the old note was never touched');
    assert.deepEqual(m.message(off(0, 60)), [], 'the old note is not held, and the new one is already released');
  });

  test('a note-off with only an old-shape note fading finds nothing, and a switch back makes the old note a reuse target again', () => {
    const m = createModel();
    m.message(on(0, 60), () => 6);
    m.message(off(0, 60));
    m.edit(0, 4);
    assert.deepEqual(m.message(off(0, 60)), []);
    m.edit(0, 2);
    assert.deepEqual(m.message(on(0, 60)), [ON(REASON.REUSE, 0, 60, 6)]);
  });

  test('CC 120 still cuts a note in the old shape, and a FREE ends it', () => {
    const m = createModel();
    m.message(on(0, 60), () => 6);
    m.message(on(0, 61), () => 7);
    m.edit(0, 4);
    m.message(on(0, 62), () => 0);
    assert.equal(m.free(6), null);
    assert.deepEqual(m.message(cc(0, 120, 0)), [CUT(CUT_CAUSE.ALL_SOUND_OFF, 0, 62, 0, true), CUT(CUT_CAUSE.ALL_SOUND_OFF, 0, 61, 7)]);
    assert.ok(m.voices().every((v) => v.state === 'free'));
  });
});
