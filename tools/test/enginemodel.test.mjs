import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  CUT_CAUSE, KIND, LONE, ModelError, OFF_CAUSE, PAIRS, REASON, createModel, firstCandidate, noteVoices,
} from '../lib/enginemodel.mjs';
import { BANKS, DEFAULTS, KITS } from '../lib/banks.mjs';
import { SHAPE_FOUR, SHAPE_LAYERED, cloneProgram, programRings, programShape, removeLayer } from '../lib/sounds.mjs';

const channel = (status, d0, d1 = 0) => ({ kind: 'channel', status, d0, d1 });
const on = (p, n, velocity = 100) => channel(0x90 | p, n, velocity);
const off = (p, n) => channel(0x80 | p, n, 0x40);
const cc = (p, number, value) => channel(0xb0 | p, number, value);
const bend = (p, lsb, msb) => channel(0xe0 | p, lsb, msb);
const realtime = (status) => ({ kind: 'realtime', status, d0: 0, d1: 0 });

const ev = (kind, cause, part, note, voice, four = false) => ({ kind, cause, part, note, voice, shape: four ? SHAPE_FOUR : 0, voice2: -1 });
const ON = (reason, ...rest) => ev(KIND.ON, reason, ...rest);
const OFF = (cause, ...rest) => ev(KIND.OFF, cause, ...rest);
const CUT = (cause, ...rest) => ev(KIND.CUT, cause, ...rest);

const FOUR = 2;

/** The one-layer bank of these tests, whatever the Default multi holds: parts 2 and 3 four-operator, the rest two-operator. */
const SHAPES = Array.from({ length: 16 }, (_, part) => (part === FOUR || part === FOUR + 1 ? SHAPE_FOUR : 0));
const fresh = () => createModel({ shapes: SHAPES });
const fourParts = (m) => m.shapes().flatMap((shape, part) => (shape & SHAPE_FOUR ? [part] : []));

/** Strikes `count` two-op notes base, base+1, ... on `part`, each on the first candidate voice. */
function fill(m, count, { part = 0, base = 30 } = {}) {
  for (let i = 0; i < count; i++) m.message(on(part, base + i), firstCandidate);
}
const voiceOf = (m, part, note) => m.voices().findIndex((v) => v.state !== 'free' && v.part === part && v.note === note);

describe('a fresh model', () => {
  test('has every voice free and the default controllers on all 16 parts', () => {
    const m = fresh();
    assert.equal(m.voices().length, 18);
    assert.ok(m.voices().every((v) => v.state === 'free'));
    assert.equal(m.heldNotes(), 0);
    assert.equal(m.parts().length, 16);
    assert.ok(m.parts().every((p) => p.expr === 127 && p.pan === 'C' && p.bend === 0 && p.sus === 0));
  });

  test('parts() returns copies', () => {
    const m = fresh();
    m.parts()[0].vol = 1;
    assert.equal(m.parts()[0].vol, 100);
  });
});

describe('choosing a free voice', () => {
  test('a two-op note is offered a free lone voice first, and an empty class (b) when no pair voice has a two-op partner', () => {
    const m = fresh();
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
    const m = fresh();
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
    const m = fresh();
    fill(m, 6);
    m.message(on(0, 90), () => 0);
    m.message(off(0, 90));
    let seen;
    m.message(on(0, 91), (c) => (seen = c, 3));
    assert.deepEqual(seen[1], [3]);
  });

  test('a choice outside the first non-empty class throws a ModelError naming the classes, and changes nothing', () => {
    const m = fresh();
    fill(m, 6);
    m.message(on(0, 90), () => 0);
    assert.throws(() => m.message(on(0, 91), () => 1), (err) => err instanceof ModelError && /\[3\]/.test(err.message) && /voice 1/.test(err.message));
    assert.equal(m.heldNotes(), 7);
    assert.equal(voiceOf(m, 0, 91), -1);
  });

  test('a four-op note is offered the first voices of free pairs only', () => {
    const m = fresh();
    fill(m, 6);
    m.message(on(0, 60), () => 0);
    let seen;
    const events = m.message(on(FOUR, 61), (c) => (seen = c, 10));
    assert.deepEqual(seen, [[1, 2, 9, 10, 11]]);
    assert.deepEqual(events, [ON(REASON.FREE, FOUR, 61, 10, true)]);
    assert.deepEqual(m.voices()[13], { state: 'held', part: FOUR, note: 61, four: true, vel: 100, layer: 0, shape: SHAPE_FOUR, removed: false, leftBehind: false, drum: false, rings: false });
    assert.throws(() => m.message(on(FOUR, 62), () => 4), ModelError, 'a pair is named by its first voice');
  });
});

describe('reuse', () => {
  test('a key struck again keeps its voice with no CUT, whether held or released', () => {
    const m = fresh();
    fill(m, 18);
    const v = voiceOf(m, 0, 33);
    assert.deepEqual(m.message(on(0, 33)), [ON(REASON.REUSE, 0, 33, v)]);
    m.message(off(0, 34));
    assert.deepEqual(m.message(on(0, 34)), [ON(REASON.REUSE, 0, 34, voiceOf(m, 0, 34))]);
    assert.equal(m.heldNotes(), 18);
  });

  test('a reused note becomes the newest, so the next held steal takes another', () => {
    const m = fresh();
    fill(m, 18);
    m.message(on(0, 30));
    const events = m.message(on(0, 99));
    assert.equal(events[0].note, 31);
  });

  test('voices() carries the velocity a note started with, and the one it was struck again with', () => {
    const m = fresh();
    m.message(on(0, 60, 30), () => 6);
    m.message(on(FOUR, 61, 90), () => 1);
    assert.deepEqual([m.voices()[6].vel, m.voices()[1].vel, m.voices()[4].vel, m.voices()[0].vel], [30, 90, 90, -1]);
    m.message(off(0, 60));
    m.message(on(0, 60, 127));
    assert.equal(m.voices()[6].vel, 127);
    assert.equal(m.voices()[1].vel, 90);
  });

  test('a stealing note brings its own velocity', () => {
    const m = fresh();
    fill(m, 18);
    const events = m.message(on(0, 99, 45));
    assert.equal(m.voices()[events[1].voice].vel, 45);
  });

  test('a four-op note retriggered keeps its pair', () => {
    const m = fresh();
    m.message(on(FOUR, 60), () => 1);
    m.message(off(FOUR, 60));
    assert.deepEqual(m.message(on(FOUR, 60)), [ON(REASON.REUSE, FOUR, 60, 1, true)]);
  });
});

describe('stealing', () => {
  test('a two-op note takes the voice of the note released longest ago, cutting it first', () => {
    const m = fresh();
    fill(m, 18);
    const [v35, v33] = [voiceOf(m, 0, 35), voiceOf(m, 0, 33)];
    m.message(off(0, 35));
    m.message(off(0, 33));
    assert.deepEqual(m.message(on(0, 90)), [CUT(CUT_CAUSE.STOLEN, 0, 35, v35), ON(REASON.RELEASED, 0, 90, v35)]);
    assert.deepEqual(m.message(on(0, 91)), [CUT(CUT_CAUSE.STOLEN, 0, 33, v33), ON(REASON.RELEASED, 0, 91, v33)]);
  });

  test('a release counts from the OFF, not from when the note started', () => {
    const m = fresh();
    fill(m, 18);
    m.message(off(0, 40));
    m.message(off(0, 31));
    assert.equal(m.message(on(0, 90))[0].note, 40);
  });

  test('with nothing released, a two-op note takes the held note that started longest ago', () => {
    const m = fresh();
    fill(m, 18);
    const v = voiceOf(m, 0, 30);
    assert.deepEqual(m.message(on(0, 90)), [CUT(CUT_CAUSE.STOLEN, 0, 30, v), ON(REASON.HELD, 0, 90, v)]);
  });

  test('a stolen voice is never freed afterwards: the CUT frees it at once', () => {
    const m = fresh();
    fill(m, 18);
    m.message(off(0, 30));
    m.message(on(0, 90));
    assert.equal(m.free(voiceOf(m, 0, 90)), 'voice ' + voiceOf(m, 0, 90) + ' is not released');
  });

  test('a four-op note takes the pair that holds no held note and whose latest release is longest ago, cutting both notes in voice order', () => {
    const m = fresh();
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
    const m = fresh();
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
    const m = fresh();
    m.message(on(FOUR, 60), () => 0);
    fill(m, 16);
    m.message(off(FOUR, 60));
    assert.equal(m.voices().filter((v) => v.state === 'free').length, 0);
    const events = m.message(on(FOUR + 1, 90));
    assert.deepEqual(events, [CUT(CUT_CAUSE.STOLEN, FOUR, 60, 0, true), ON(REASON.RELEASED, FOUR + 1, 90, 0, true)]);
  });

  test('with every pair holding a held note, a four-op note takes the pair whose newest held note started longest ago', () => {
    const m = fresh();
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
    const m = fresh();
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
    const m = fresh();
    m.message(on(FOUR, 20), () => 0);
    fill(m, 16);
    assert.equal(m.voices().filter((v) => v.state === 'free').length, 0);
    assert.deepEqual(m.message(off(FOUR, 20)), [OFF(OFF_CAUSE.KEY, FOUR, 20, 0, true)]);
    assert.deepEqual(m.message(on(0, 99)), [CUT(CUT_CAUSE.STOLEN, FOUR, 20, 0, true), ON(REASON.RELEASED, 0, 99, 0)]);
    assert.deepEqual(m.voices()[0], { state: 'held', part: 0, note: 99, four: false, vel: 100, layer: 0, shape: 0, removed: false, leftBehind: false, drum: false, rings: false });
    assert.equal(m.voices()[3].state, 'free');
    let seen;
    assert.deepEqual(m.message(on(0, 100), (c) => (seen = c, 3)), [ON(REASON.FREE, 0, 100, 3)]);
    assert.deepEqual(seen[1], [3]);
  });

  test('a two-op note can take a held four-op pair too', () => {
    const m = fresh();
    m.message(on(FOUR, 20), () => 0);
    fill(m, 16);
    assert.deepEqual(m.message(on(0, 99)), [CUT(CUT_CAUSE.STOLEN, FOUR, 20, 0, true), ON(REASON.HELD, 0, 99, 0)]);
  });
});

describe('note off, pedal and all-notes-off', () => {
  test('a note off with the pedal up gives OFF key, once; a note that is not held gives nothing', () => {
    const m = fresh();
    m.message(on(0, 60), () => 6);
    assert.deepEqual(m.message(off(0, 61)), []);
    assert.deepEqual(m.message(off(0, 60)), [OFF(OFF_CAUSE.KEY, 0, 60, 6)]);
    assert.deepEqual(m.message(off(0, 60)), []);
    assert.equal(m.voices()[6].state, 'released');
    assert.equal(m.heldNotes(), 0);
  });

  test('a note on with velocity 0 is a note off', () => {
    const m = fresh();
    m.message(on(0, 60), () => 6);
    assert.deepEqual(m.message(on(0, 60, 0)), [OFF(OFF_CAUSE.KEY, 0, 60, 6)]);
  });

  test('with the pedal down a note off sustains the note with no event, and pedal up releases it', () => {
    const m = fresh();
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
    const m = fresh();
    m.message(cc(2, 64, 64));
    assert.equal(m.parts()[2].sus, 1);
    m.message(cc(2, 64, 63));
    assert.equal(m.parts()[2].sus, 0);
  });

  test('a sustained key struck again is a reuse that puts the key down', () => {
    const m = fresh();
    m.message(cc(0, 64, 127));
    m.message(on(0, 60), () => 6);
    m.message(off(0, 60));
    assert.deepEqual(m.message(on(0, 60)), [ON(REASON.REUSE, 0, 60, 6)]);
    assert.deepEqual(m.message(cc(0, 64, 0)), []);
    assert.deepEqual(m.message(off(0, 60)), [OFF(OFF_CAUSE.KEY, 0, 60, 6)]);
  });

  test("a four-op note's OFF names its pair's first voice and its four flag", () => {
    const m = fresh();
    m.message(on(FOUR, 60), () => 9);
    assert.deepEqual(m.message(off(FOUR, 60)), [OFF(OFF_CAUSE.KEY, FOUR, 60, 9, true)]);
  });

  test('CC123 with the pedal up gives OFF all-notes-off for every held note of the part, in voice order', () => {
    const m = fresh();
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
    const m = fresh();
    m.message(cc(0, 64, 127));
    m.message(on(0, 60), () => 6);
    m.message(on(0, 61), () => 7);
    assert.deepEqual(m.message(cc(0, 123, 0)), []);
    assert.equal(m.heldNotes(), 2);
    assert.deepEqual(m.message(cc(0, 64, 0)), [OFF(OFF_CAUSE.PEDAL, 0, 60, 6), OFF(OFF_CAUSE.PEDAL, 0, 61, 7)]);
  });

  test('pedal-up releases in voice order, which is the order the releases count by', () => {
    const m = fresh();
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
    const m = fresh();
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
    const m = fresh();
    m.message(on(FOUR, 60), () => 10);
    assert.deepEqual(m.message(cc(FOUR, 120, 0)), [CUT(CUT_CAUSE.ALL_SOUND_OFF, FOUR, 60, 10, true)]);
    assert.ok(m.voices().every((v) => v.state === 'free'));
  });

  test('CC121 resets bend and expression and lifts the pedal, but leaves volume and pan', () => {
    const m = fresh();
    m.message(cc(0, 7, 50));
    m.message(cc(0, 10, 5));
    m.message(cc(0, 11, 20));
    m.message(bend(0, 0x10, 0x50));
    m.message(cc(0, 64, 127));
    m.message(on(0, 60), () => 6);
    m.message(on(0, 62), () => 7);
    m.message(off(0, 60));
    assert.deepEqual(m.message(cc(0, 121, 0)), [OFF(OFF_CAUSE.PEDAL, 0, 60, 6)]);
    assert.deepEqual(m.parts()[0], { vol: 50, expr: 127, pan: 'L', bend: 0, range: 2, sus: 0, xfade: 64, mute: 0, bank: 0, pgm: DEFAULTS[0], edited: 0, drums: 0, unsaved: 0 });
    assert.equal(m.voices()[7].state, 'held');
  });
});

describe('controllers', () => {
  test('pan snaps to L for 0-31, C for 32-95 and R for 96-127', () => {
    const m = fresh();
    const pans = [0, 31, 32, 95, 96, 127].map((value) => {
      m.message(cc(3, 10, value));
      return m.parts()[3].pan;
    });
    assert.deepEqual(pans, ['L', 'L', 'C', 'C', 'R', 'R']);
  });

  test('volume and expression follow CC7 and CC11, per part', () => {
    const m = fresh();
    m.message(cc(1, 7, 33));
    m.message(cc(1, 11, 44));
    assert.deepEqual(m.parts()[1], { vol: 33, expr: 44, pan: 'C', bend: 0, range: 2, sus: 0, xfade: 64, mute: 0, bank: 0, pgm: DEFAULTS[1], edited: 0, drums: 0, unsaved: 0 });
    assert.equal(m.parts()[0].vol, 100);
  });

  test('pitch bend is (d1 << 7 | d0) - 8192', () => {
    const m = fresh();
    const values = [[0, 0], [0, 0x40], [1, 0x40], [0x7f, 0x7f]].map(([lsb, msb]) => {
      m.message(bend(4, lsb, msb));
      return m.parts()[4].bend;
    });
    assert.deepEqual(values, [-8192, 0, 1, 8191]);
  });

  test('pressure, CC1, other controllers, system messages, SysEx and most real-time bytes do nothing', () => {
    const m = fresh();
    m.message(on(0, 60), () => 6);
    const before = JSON.stringify([m.parts(), m.voices()]);
    const ignored = [
      channel(0xd0, 20), channel(0xa0, 60, 30), cc(0, 1, 100), cc(0, 91, 90), cc(0, 32, 3),
      { kind: 'common', status: 0xf2, d0: 1, d1: 2 }, { kind: 'common', status: 0xf6, d0: 0, d1: 0 },
      { kind: 'sysex', status: 0xf7, d0: 0, d1: 0 },
      realtime(0xf8), realtime(0xfa), realtime(0xfb), realtime(0xfc), realtime(0xff),
    ];
    for (const message of ignored) assert.deepEqual(m.message(message), []);
    assert.equal(JSON.stringify([m.parts(), m.voices()]), before);
    assert.deepEqual(m.sensingTimeout(), [], 'none of them is active sensing');
  });
});

describe('the bend range', () => {
  /** Part 0's range after `controls` ([number, value] pairs), each sent on part 0. */
  const rangeAfter = (...controls) => {
    const m = fresh();
    for (const [number, value] of controls) m.message(cc(0, number, value));
    return m.parts()[0].range;
  };
  const RPN0 = [[101, 0], [100, 0]];
  const NRPN0 = [[99, 0], [98, 0]];

  test('every part starts at 2 semitones with no parameter chosen, so that a CC 6 alone changes nothing', () => {
    assert.ok(fresh().parts().every((p) => p.range === 2));
    assert.equal(rangeAfter([6, 12]), 2);
  });

  test('CC 6 sets it once RPN 0 is chosen, on that part alone, and holds it at 24', () => {
    assert.equal(rangeAfter(...RPN0, [6, 12]), 12);
    assert.equal(rangeAfter(...RPN0, [6, 127]), 24);
    assert.equal(rangeAfter(...RPN0, [6, 12], [6, 0]), 0);
    const m = fresh();
    for (const msg of [cc(3, 101, 0), cc(3, 100, 0), cc(3, 6, 7)]) m.message(msg);
    assert.deepEqual([m.parts()[3].range, m.parts()[2].range], [7, 2]);
  });

  test('both bytes must be 0: one alone, and any other registered parameter, choose another', () => {
    assert.equal(rangeAfter([101, 0], [6, 12]), 2);
    assert.equal(rangeAfter([100, 0], [6, 12]), 2);
    assert.equal(rangeAfter([101, 0], [100, 1], [6, 12]), 2);
    assert.equal(rangeAfter([101, 1], [100, 0], [6, 12]), 2);
    assert.equal(rangeAfter(...RPN0, [101, 127], [100, 127], [6, 12]), 2);
  });

  test('the pair touched last is the one chosen: either byte of an NRPN ends the choice, and an RPN byte takes it back', () => {
    assert.equal(rangeAfter(...RPN0, ...NRPN0, [6, 12]), 2);
    assert.equal(rangeAfter(...RPN0, [99, 0], [6, 12]), 2);
    assert.equal(rangeAfter(...RPN0, [98, 0], [6, 12]), 2);
    assert.equal(rangeAfter(...RPN0, ...NRPN0, [100, 0], [6, 12]), 12);
    assert.equal(rangeAfter(...NRPN0, [6, 12]), 2);
  });

  test('CC 38, 96 and 97 are ignored', () => {
    assert.equal(rangeAfter(...RPN0, [38, 12], [96, 0], [97, 0]), 2);
  });

  test('CC 121 keeps it and puts the choice back to none; a program change keeps both', () => {
    assert.equal(rangeAfter(...RPN0, [6, 12], [121, 0]), 12);
    assert.equal(rangeAfter(...RPN0, [6, 12], [121, 0], [6, 5]), 12);
    const m = fresh();
    for (const msg of [cc(0, 101, 0), cc(0, 100, 0), cc(0, 6, 12), channel(0xc0, 40)]) m.message(msg);
    assert.equal(m.parts()[0].range, 12);
    m.message(cc(0, 6, 5));
    assert.equal(m.parts()[0].range, 5);
  });
});

describe('active sensing', () => {
  test('the timeout does nothing until FEh has been seen', () => {
    const m = fresh();
    m.message(on(0, 60), () => 6);
    assert.deepEqual(m.sensingTimeout(), []);
    assert.equal(m.heldNotes(), 1);
  });

  test('after FEh it releases every held note, sustained ones included, in voice order, and lifts every pedal', () => {
    const m = fresh();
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
    const m = fresh();
    m.message(realtime(0xfe));
    assert.deepEqual(m.sensingTimeout(), []);
    m.message(on(0, 60), () => 6);
    assert.deepEqual(m.sensingTimeout(), []);
    m.message(realtime(0xfe));
    assert.equal(m.sensingTimeout().length, 1);
  });

  test('it makes releases newer than any earlier OFF, so they steal in voice order', () => {
    const m = fresh();
    fill(m, 18);
    m.message(off(0, 30));
    m.message(realtime(0xfe));
    m.sensingTimeout();
    assert.equal(m.message(on(1, 90))[0].note, 30, 'the note released before the timeout goes first');
  });
});

describe('free', () => {
  test('frees a released voice, and says why when it cannot', () => {
    const m = fresh();
    m.message(on(0, 60), () => 6);
    assert.match(m.free(6), /not released/);
    m.message(off(0, 60));
    assert.equal(m.free(6), null);
    assert.equal(m.voices()[6].state, 'free');
    assert.match(m.free(6), /already free/);
  });

  test("a four-op note is freed by its pair's first voice, and frees both voices", () => {
    const m = fresh();
    m.message(on(FOUR, 60), () => 1);
    m.message(off(FOUR, 60));
    assert.match(m.free(4), /second voice/);
    assert.equal(m.free(1), null);
    assert.ok(m.voices().every((v) => v.state === 'free'));
  });
});

describe('four-op parts', () => {
  test('shapes chooses which parts take pairs', () => {
    const m = createModel({ shapes: Array.from({ length: 16 }, (_, part) => (part === 0 ? SHAPE_FOUR : 0)) });
    assert.deepEqual(m.message(on(0, 60), () => 0), [ON(REASON.FREE, 0, 60, 0, true)]);
    assert.deepEqual(m.message(on(FOUR, 61), () => 6), [ON(REASON.FREE, FOUR, 61, 6)]);
  });
});

describe('sound edits', () => {
  test('an edit that keeps the shape makes no event and changes nothing', () => {
    const m = fresh();
    m.message(on(0, 60), () => 6);
    m.message(on(FOUR, 61), () => 1);
    assert.deepEqual(m.edit(0, 0), []);
    assert.deepEqual(m.edit(FOUR, SHAPE_FOUR), []);
    assert.deepEqual(fourParts(m), [2, 3]);
    assert.equal(m.heldNotes(), 2);
  });

  test('a switch to four operators releases the held and the sustained notes of the part in voice order, and skips fading ones and other parts', () => {
    const m = fresh();
    m.message(on(0, 60), () => 17);
    m.message(on(0, 61), () => 6);
    m.message(on(0, 62), () => 7);
    m.message(off(0, 62));
    m.message(cc(0, 64, 127));
    m.message(on(0, 63), () => 8);
    m.message(off(0, 63));
    m.message(on(1, 64), () => 15);
    assert.deepEqual(m.edit(0, SHAPE_FOUR), [OFF(OFF_CAUSE.EDIT, 0, 61, 6), OFF(OFF_CAUSE.EDIT, 0, 63, 8), OFF(OFF_CAUSE.EDIT, 0, 60, 17)]);
    const states = m.voices().map((v) => v.state);
    assert.deepEqual([6, 7, 8, 17].map((v) => states[v]), ['released', 'released', 'released', 'released']);
    assert.equal(states[15], 'held', 'another part');
    assert.equal(m.parts()[0].sus, 1, 'the pedal stays down');
    assert.equal(m.heldNotes(), 1);
    assert.deepEqual(fourParts(m), [0, 2, 3]);
  });

  test('a switch to two operators does the same for a four-op part, naming the pair and the four-op flag', () => {
    const m = fresh();
    m.message(on(FOUR, 60), () => 9);
    assert.deepEqual(m.edit(FOUR, 0), [OFF(OFF_CAUSE.EDIT, FOUR, 60, 9, true)]);
    assert.deepEqual(fourParts(m), [3]);
    assert.deepEqual(m.edit(FOUR, 0), []);
  });

  test('the next note after a switch to four operators picks from the pairs, and one after a switch back from the free voices', () => {
    const m = fresh();
    let seen;
    assert.deepEqual(m.message(on(0, 60), (c) => (seen = c, 6)), [ON(REASON.FREE, 0, 60, 6)]);
    assert.equal(seen.length, 3);
    m.edit(0, SHAPE_FOUR);
    assert.deepEqual(m.message(on(0, 61), (c) => (seen = c, 9)), [ON(REASON.FREE, 0, 61, 9, true)]);
    assert.deepEqual(seen, [[0, 1, 2, 9, 10, 11]]);
    m.edit(0, 0);
    assert.deepEqual(m.message(on(0, 62), (c) => (seen = c, 7)), [ON(REASON.FREE, 0, 62, 7)]);
    assert.equal(seen.length, 3);
  });

  test('a note-on for a key fading in the old shape is a new note, and a note-off finds only the new one', () => {
    const m = fresh();
    m.message(on(0, 60), () => 6);
    m.edit(0, SHAPE_FOUR);
    assert.deepEqual(m.message(on(0, 60), () => 0), [ON(REASON.FREE, 0, 60, 0, true)]);
    assert.deepEqual(m.message(off(0, 60)), [OFF(OFF_CAUSE.KEY, 0, 60, 0, true)]);
    assert.equal(m.voices()[6].state, 'released', 'the old note was never touched');
    assert.deepEqual(m.message(off(0, 60)), [], 'the old note is not held, and the new one is already released');
  });

  test('a note-off with only an old-shape note fading finds nothing, and a switch back makes the old note a reuse target again', () => {
    const m = fresh();
    m.message(on(0, 60), () => 6);
    m.message(off(0, 60));
    m.edit(0, SHAPE_FOUR);
    assert.deepEqual(m.message(off(0, 60)), []);
    m.edit(0, 0);
    assert.deepEqual(m.message(on(0, 60)), [ON(REASON.REUSE, 0, 60, 6)]);
  });

  test('CC 120 still cuts a note in the old shape, and a FREE ends it', () => {
    const m = fresh();
    m.message(on(0, 60), () => 6);
    m.message(on(0, 61), () => 7);
    m.edit(0, SHAPE_FOUR);
    m.message(on(0, 62), () => 0);
    assert.equal(m.free(6), null);
    assert.deepEqual(m.message(cc(0, 120, 0)), [CUT(CUT_CAUSE.ALL_SOUND_OFF, 0, 62, 0, true), CUT(CUT_CAUSE.ALL_SOUND_OFF, 0, 61, 7)]);
    assert.ok(m.voices().every((v) => v.state === 'free'));
  });
});

describe('layered notes', () => {
  /** The layered bank: part 0 two two-op layers, 1 two-op and four-op, 2 four-op and two-op, 3 two four-op, 4 to 7 one two-op layer. */
  const TWOS = 0;
  const TWO_FOUR = 1;
  const FOUR_TWO = 2;
  const FOURS = 3;
  const PLAIN = 4;
  const PLAIN_FOUR = 5;
  const LAYERED = [
    SHAPE_LAYERED,
    SHAPE_LAYERED | (SHAPE_FOUR << 1),
    SHAPE_LAYERED | SHAPE_FOUR,
    SHAPE_LAYERED | SHAPE_FOUR | (SHAPE_FOUR << 1),
    0,
    SHAPE_FOUR,
  ];
  const layered = () => createModel({ shapes: Array.from({ length: 16 }, (_, part) => LAYERED[part] ?? 0) });
  /** One event of a layered note. */
  const two = (kind, cause, part, note, voice, voice2) => ({ kind, cause, part, note, voice, shape: LAYERED[part], voice2 });
  const owned = (m) => m.voices().flatMap((v, i) => (v.state === 'free' ? [] : [i]));
  const plain = (m, count, base = 30) => fill(m, count, { part: PLAIN, base });

  test('takes a voice for each layer, asked once a layer with layer 1 already holding its own', () => {
    const m = layered();
    const asked = [];
    const events = m.message(on(TWOS, 60), (classes, layer) => {
      asked.push([layer, classes.find((c) => c.length).length]);
      return firstCandidate(classes);
    });
    assert.deepEqual(events, [two(KIND.ON, REASON.FREE, TWOS, 60, 6, 7)]);
    assert.deepEqual(asked, [[0, 6], [1, 5]]);
    assert.deepEqual(m.voices()[7], { state: 'held', part: TWOS, note: 60, four: false, vel: 100, layer: 1, shape: SHAPE_LAYERED, removed: false, leftBehind: false, drum: false, rings: false });
    assert.equal(m.heldNotes(), 1);
  });

  test("gives a four-op layer its pair, and voices() each voice its own layer's operators", () => {
    const m = layered();
    assert.deepEqual(m.message(on(TWO_FOUR, 60)), [two(KIND.ON, REASON.FREE, TWO_FOUR, 60, 6, 0)]);
    assert.deepEqual([6, 0, 3].map((v) => [m.voices()[v].layer, m.voices()[v].four]), [[0, false], [1, true], [1, true]]);
    assert.deepEqual(m.message(off(TWO_FOUR, 60)), [two(KIND.OFF, OFF_CAUSE.KEY, TWO_FOUR, 60, 6, 0)]);
  });

  test('is freed by its first voice alone, which frees every voice of it', () => {
    const m = layered();
    m.message(on(FOURS, 60));
    m.message(off(FOURS, 60));
    assert.deepEqual(noteVoices({ voice: 0, voice2: 1, shape: LAYERED[FOURS] }), [0, 3, 1, 4]);
    assert.match(m.free(1), /layer 2/);
    assert.match(m.free(3), /second voice/);
    assert.equal(m.free(0), null);
    assert.deepEqual(owned(m), []);
  });

  test('nine two-op layered notes fill the pool, and a tenth cuts the oldest held one whole', () => {
    const m = layered();
    for (let i = 0; i < 9; i++) m.message(on(TWOS, 40 + i));
    assert.equal(owned(m).length, 18);
    assert.deepEqual(m.message(on(TWOS, 49)), [
      two(KIND.CUT, CUT_CAUSE.STOLEN, TWOS, 40, 6, 7),
      two(KIND.ON, REASON.HELD, TWOS, 49, 6, 7),
    ]);
  });

  test('takes released layered notes before held ones, in release order', () => {
    const m = layered();
    for (let i = 0; i < 9; i++) m.message(on(TWOS, 40 + i));
    m.message(off(TWOS, 44));
    m.message(off(TWOS, 42));
    assert.deepEqual([50, 51, 52].map((note) => m.message(on(TWOS, note)).map((e) => [e.kind, e.cause, e.note])), [
      [[KIND.CUT, CUT_CAUSE.STOLEN, 44], [KIND.ON, REASON.RELEASED, 50]],
      [[KIND.CUT, CUT_CAUSE.STOLEN, 42], [KIND.ON, REASON.RELEASED, 51]],
      [[KIND.CUT, CUT_CAUSE.STOLEN, 40], [KIND.ON, REASON.HELD, 52]],
    ]);
  });

  test('a one-layer note cuts a layered one whole, forced onto one voice, and the next finds the other free', () => {
    const m = layered();
    for (let i = 0; i < 9; i++) m.message(on(TWOS, 40 + i));
    let seen;
    const events = m.message(on(PLAIN, 70), (classes) => (seen = classes, firstCandidate(classes)));
    assert.deepEqual(seen, [[6]]);
    assert.deepEqual(events.map((e) => [e.kind, e.voice, e.voice2]), [[KIND.CUT, 6, 7], [KIND.ON, 6, -1]]);
    assert.equal(m.voices()[7].state, 'free');
    assert.deepEqual(m.message(on(PLAIN, 72)).map((e) => [e.kind, e.cause, e.voice]), [[KIND.ON, REASON.FREE, 7]]);
  });

  test('a one-layer note that cuts is offered one voice only, so the second half of a pair is no choice', () => {
    const m = layered();
    m.message(on(PLAIN_FOUR, 20));
    plain(m, 16);
    assert.throws(() => m.message(on(PLAIN, 99), () => 3), (err) => err instanceof ModelError && /\[0\]/.test(err.message));
    assert.equal(owned(m).length, 18, 'a refused choice changes nothing');
    assert.deepEqual(m.message(on(PLAIN, 99), () => 0).map((e) => e.voice), [0, 0]);
  });

  test('a refused choice for layer 2 changes nothing either', () => {
    const m = layered();
    assert.throws(() => m.message(on(TWOS, 60), (classes, layer) => (layer ? 0 : 6)), (err) => err instanceof ModelError && /layer 2/.test(err.message));
    assert.deepEqual(owned(m), []);
  });

  test('a layered note needs a voice for each layer: from one-layer notes it cuts two, released ones first', () => {
    const m = layered();
    plain(m, 18);
    assert.deepEqual(m.message(on(TWOS, 60)).map((e) => [e.kind, e.cause, e.note]), [
      [KIND.CUT, CUT_CAUSE.STOLEN, 30],
      [KIND.CUT, CUT_CAUSE.STOLEN, 31],
      [KIND.ON, REASON.HELD, 60],
    ]);
    m.message(off(PLAIN, 35));
    m.message(off(PLAIN, 33));
    assert.deepEqual(m.message(on(TWOS, 61)).map((e) => [e.cause, e.note]), [[CUT_CAUSE.STOLEN, 35], [CUT_CAUSE.STOLEN, 33], [REASON.RELEASED, 61]]);
  });

  test('one held victim makes the ON a held steal, though another was released', () => {
    const m = layered();
    plain(m, 18);
    m.message(off(PLAIN, 40));
    const events = m.message(on(TWOS, 60));
    assert.deepEqual(events.map((e) => e.note), [40, 30, 60]);
    assert.equal(events.at(-1).cause, REASON.HELD);
  });

  test('with one pair free and no lone voice, a two-op layered note cuts nothing and takes the pair', () => {
    const m = layered();
    plain(m, 18);
    const [a, b] = PAIRS[2];
    for (const v of [a, b]) m.message(off(PLAIN, m.voices()[v].note));
    m.free(a);
    m.free(b);
    assert.deepEqual(m.message(on(TWOS, 60)), [two(KIND.ON, REASON.FREE, TWOS, 60, a, b)]);
  });

  test('with one lone voice and one pair free, a two-op and four-op note takes both, either layer first', () => {
    for (const [part, voice, voice2] of [[TWO_FOUR, 6, PAIRS[2][0]], [FOUR_TWO, PAIRS[2][0], 6]]) {
      const m = layered();
      plain(m, 18);
      for (const v of [6, ...PAIRS[2]]) {
        m.message(off(PLAIN, m.voices()[v].note));
        m.free(v);
      }
      assert.deepEqual(m.message(on(part, 60)), [two(KIND.ON, REASON.FREE, part, 60, voice, voice2)]);
    }
  });

  test('a two-op and four-op note on a full pool clears a whole pair first, and then takes what else it needs', () => {
    const m = layered();
    plain(m, 18);
    const events = m.message(on(TWO_FOUR, 60));
    const [first, second] = PAIRS[0];
    assert.deepEqual(events.slice(0, 2).map((e) => [e.kind, e.voice]), [[KIND.CUT, first], [KIND.CUT, second]]);
    assert.equal(events.length, 4, 'and one more note for its two-op layer');
    assert.equal(events.at(-1).voice2, first);
  });

  test('three notes of two four-op layers fill the six pairs, and a fourth cuts one whole', () => {
    const m = layered();
    for (const note of [40, 41, 42]) m.message(on(FOURS, note));
    assert.equal(owned(m).length, 12);
    assert.deepEqual(m.message(on(FOURS, 43)), [
      two(KIND.CUT, CUT_CAUSE.STOLEN, FOURS, 40, 0, 1),
      two(KIND.ON, REASON.HELD, FOURS, 43, 0, 1),
    ]);
  });

  test('a four-op note cuts the layered notes on its pair whole, and leaves their other voices free', () => {
    const m = layered();
    plain(m, 5);
    for (let i = 0; i < 6; i++) m.message(on(TWOS, 40 + i));
    const events = m.message(on(PLAIN_FOUR, 55));
    assert.deepEqual(events.map((e) => [e.kind, e.note]), [[KIND.CUT, 40], [KIND.CUT, 41], [KIND.ON, 55]]);
    const free = m.voices().flatMap((v, i) => (v.state === 'free' ? [i] : []));
    assert.deepEqual(free, [1, 14, 17]);
    assert.ok(!owned(m).some((v) => [40, 41].includes(m.voices()[v].note)), 'no voice of a cut note is owned');
  });

  test('a pair the first cut left wholly free is no victim of the second', () => {
    const m = layered();
    plain(m, 6);
    for (const note of [80, 81, 82]) m.message(on(TWOS, note));
    plain(m, 6, 50);
    assert.deepEqual(m.message(on(FOURS, 90)).map((e) => [e.kind, e.note]), [[KIND.CUT, 80], [KIND.CUT, 81], [KIND.ON, 90]]);
  });

  test('counts one note however many voices it holds', () => {
    const m = layered();
    m.message(on(FOURS, 60));
    m.message(on(TWOS, 61));
    assert.equal(m.heldNotes(), 2);
    assert.equal(owned(m).length, 6);
  });

  test('all sound off cuts each layered note once, freeing every voice of it', () => {
    const m = layered();
    m.message(on(FOURS, 60));
    m.message(on(FOURS, 62));
    assert.deepEqual(m.message(cc(FOURS, 120, 0)).map((e) => [e.kind, e.cause, e.note]), [[KIND.CUT, CUT_CAUSE.ALL_SOUND_OFF, 60], [KIND.CUT, CUT_CAUSE.ALL_SOUND_OFF, 62]]);
    assert.deepEqual(owned(m), []);
  });

  test('a note is in shape only while the whole shape matches: a fading one-layer note is no reuse target once a layer is added', () => {
    const m = layered();
    m.message(on(PLAIN, 60));
    assert.equal(m.edit(PLAIN, SHAPE_LAYERED).length, 1);
    const [event] = m.message(on(PLAIN, 60));
    assert.deepEqual([event.cause, event.shape], [REASON.FREE, SHAPE_LAYERED]);
    assert.deepEqual(m.edit(PLAIN, SHAPE_LAYERED | (SHAPE_FOUR << 1)).map((e) => e.cause), [OFF_CAUSE.EDIT], 'layer 2 alone changing its operators');
    assert.equal(m.edit(PLAIN, 0).length, 0, 'the released notes are not released again');
  });
});

describe('the crossfader and the mutes', () => {
  /** Part 0 has two layers, the rest one. */
  const two = () => createModel({ shapes: SHAPES.map((shape, part) => (part === 0 ? SHAPE_LAYERED : shape)) });
  const mixOf = (m, part) => [m.parts()[part].xfade, m.parts()[part].mute];
  const send = (m, part, ...controllers) => controllers.forEach(([number, value]) => m.message(cc(part, number, value)));

  test('CC 80 sets the crossfader, and CC 81 and 82 mute layer 1 and layer 2 with 64 or more and unmute them with less', () => {
    const m = two();
    assert.deepEqual(mixOf(m, 0), [64, 0]);
    send(m, 0, [80, 3], [81, 64], [82, 127]);
    assert.deepEqual(mixOf(m, 0), [3, 3]);
    send(m, 0, [81, 63]);
    assert.deepEqual(mixOf(m, 0), [3, 2]);
    send(m, 0, [82, 0]);
    assert.deepEqual(mixOf(m, 0), [3, 0]);
  });

  test('a one-layer part ignores CC 80 and CC 82, and CC 81 mutes it', () => {
    const m = two();
    send(m, 1, [80, 0], [82, 127]);
    assert.deepEqual(mixOf(m, 1), [64, 0]);
    send(m, 1, [81, 127]);
    assert.deepEqual(mixOf(m, 1), [64, 1]);
  });

  test('CC 121 leaves them', () => {
    const m = two();
    send(m, 0, [80, 20], [81, 127], [121, 0]);
    assert.deepEqual(mixOf(m, 0), [20, 1]);
  });

  test('from two layers to one, layer 2\'s mute is cleared and the crossfader centred; its layer-2 voices are removed until a later shape matches theirs', () => {
    const m = two();
    m.message(on(0, 60), (classes) => classes.find((c) => c.length)[0]);
    send(m, 0, [80, 20], [81, 127], [82, 127]);
    const removed = () => m.voices().flatMap((v, i) => (v.removed ? [i] : []));
    assert.deepEqual(removed(), []);
    m.edit(0, 0);
    assert.deepEqual(mixOf(m, 0), [64, 1], 'layer 1 stays muted');
    const second = m.voices().findIndex((v) => v.layer === 1);
    assert.deepEqual(removed(), [second]);
    m.edit(0, SHAPE_LAYERED | (SHAPE_FOUR << 1));
    assert.deepEqual(removed(), [second], 'another shape of two layers is not its layer 2');
    m.edit(0, SHAPE_LAYERED);
    assert.deepEqual(removed(), []);
  });
});

const pc = (p, number) => channel(0xc0 | p, number);
/** The slot part `p` holds, as `[bank, pgm, edited]`. */
const slotOf = (m, p) => [m.parts()[p].bank, m.parts()[p].pgm, m.parts()[p].edited];
const states = (m, part) => m.voices().flatMap((v) => (v.state !== 'free' && v.part === part ? [[v.note, v.state, v.leftBehind]] : []));

describe('picking a program', () => {
  /** Part 8 starts on a two-layer program of the first bank; the second bank's are one two-op layer, the third's one four-op. */
  const PART = 8;
  const real = () => createModel();

  test('every part starts on its program of the Default multi, unedited and in its shape, at volume 100, and channel 10 on drums on F1’s kit', () => {
    const m = real();
    assert.deepEqual(m.parts().map((p) => [p.bank, p.pgm, p.edited, p.drums]), DEFAULTS.map((n, part) => (part === 9 ? [0, 0, 0, 1] : [0, n, 0, 0])));
    assert.deepEqual(m.slot(9), { bank: 0, pgm: DEFAULTS[9] }, 'its normal side');
    assert.deepEqual(m.parts().map((p) => p.vol), DEFAULTS.map(() => 100));
    assert.deepEqual(m.shapes(), DEFAULTS.map((n) => programShape(BANKS[0].programs[n])));
  });

  test('CC 0 only remembers the bank for the next program change, which the channel then stays on; CC 32 and CC 121 leave it', () => {
    const m = real();
    m.message(on(PART, 60));
    assert.deepEqual(m.message(cc(PART, 0, 1)), []);
    assert.deepEqual(slotOf(m, PART), [0, DEFAULTS[PART], 0]);
    m.message(cc(PART, 32, 2));
    m.message(cc(PART, 121, 0));
    m.message(pc(PART, 7));
    assert.deepEqual(slotOf(m, PART), [1, 7, 0]);
    m.message(cc(PART, 32, 2));
    m.message(pc(PART, 8));
    assert.deepEqual(slotOf(m, PART), [1, 8, 0], 'no bank select: the bank the channel is on');
    assert.deepEqual(slotOf(m, PART - 1), [0, DEFAULTS[PART - 1], 0], 'no other part');
  });

  test('a bank that does not exist gives the first, and that is the bank the next program change uses', () => {
    for (const bank of [3, 64, 127]) {
      const m = real();
      m.message(cc(PART, 0, 1));
      m.message(pc(PART, 1));
      m.message(cc(PART, 0, bank));
      m.message(pc(PART, 40));
      assert.deepEqual(slotOf(m, PART), [0, 40, 0], `bank ${bank}`);
      m.message(pc(PART, 41));
      assert.deepEqual(slotOf(m, PART), [0, 41, 0], `bank ${bank}, then none`);
    }
  });

  test('releases the held and sustained notes as OFF pick in voice order, leaves every note of the part behind and no other, and keeps the controllers', () => {
    const m = real();
    for (const msg of [cc(PART, 7, 50), cc(PART, 11, 60), cc(PART, 10, 0), bend(PART, 0, 0x50), on(PART + 1, 60)]) m.message(msg);
    m.message(on(PART, 60));
    m.message(off(PART, 60));
    m.message(cc(PART, 64, 127));
    m.message(on(PART, 62));
    m.message(off(PART, 62));
    m.message(on(PART, 64));
    const before = m.parts()[PART];
    m.message(cc(PART, 0, 1));
    const events = m.message(pc(PART, 7));
    assert.deepEqual(events.map((e) => [e.kind, e.cause]), Array(2).fill([KIND.OFF, OFF_CAUSE.PICK]));
    assert.deepEqual(events.map((e) => e.note).sort(), [62, 64]);
    assert.ok(events[0].voice < events[1].voice);
    assert.ok(states(m, PART).every(([, state, behind]) => state === 'released' && behind));
    assert.ok(states(m, PART + 1).every(([, state, behind]) => state === 'held' && !behind));
    const { bank, pgm, edited, ...kept } = m.parts()[PART];
    const { bank: was, pgm: wasPgm, edited: wasEdited, ...controllers } = before;
    assert.deepEqual(kept, controllers);
  });

  test('clears the mutes and centres the crossfader', () => {
    const m = real();
    for (const msg of [cc(PART, 80, 3), cc(PART, 81, 127), cc(PART, 82, 127), pc(PART, 7)]) m.message(msg);
    assert.deepEqual([m.parts()[PART].xfade, m.parts()[PART].mute], [64, 0]);
  });

  test('a note-on for a key still fading behind is a new note and a note-off finds only it, even once the same program is back', () => {
    const m = real();
    m.message(on(PART, 60));
    m.message(off(PART, 60));
    m.message(pc(PART, 7));
    assert.deepEqual(m.message(off(PART, 60)), [], 'nothing to find');
    m.message(pc(PART, DEFAULTS[PART]));
    const [again] = m.message(on(PART, 60));
    assert.notEqual(again.cause, REASON.REUSE);
    assert.deepEqual(m.message(off(PART, 60)).map((e) => e.voice), [again.voice]);
    m.message(cc(PART, 120, 0));
    assert.deepEqual(states(m, PART), [], 'all sound off still cuts them');
  });

  test('the same program unedited does nothing, held notes and mutes included; edited, the original returns', () => {
    const m = real();
    m.message(cc(PART, 81, 127));
    m.message(on(PART, 60));
    assert.deepEqual(m.message(pc(PART, DEFAULTS[PART])), []);
    assert.deepEqual([m.parts()[PART].mute, states(m, PART).map((v) => v[1])], [1, ['held', 'held']]);
    m.edit(PART, m.shapes()[PART], true);
    assert.equal(m.parts()[PART].edited, 1);
    assert.deepEqual(m.message(pc(PART, DEFAULTS[PART])).map((e) => e.cause), [OFF_CAUSE.PICK]);
    assert.deepEqual([m.parts()[PART].edited, m.parts()[PART].mute], [0, 0]);
  });

  test('the next notes take the shape of the picked program', () => {
    const m = real();
    m.message(cc(PART, 0, 2));
    m.message(pc(PART, 4));
    const [event] = m.message(on(PART, 60));
    assert.equal(event.shape, SHAPE_FOUR);
    assert.equal(m.shapes()[PART], SHAPE_FOUR);
  });
});

describe('drums', () => {
  const DRUMS = 9;
  const F2 = 1; // channel 2's Default program is in the first bank; picking the second bank's puts it on F2
  const kit = (bank) => KITS[BANKS[bank].kit];
  const drumAt = (bank, key) => kit(bank).drums[key - kit(bank).low];
  const drumOn = (key, part = DRUMS) => on(part, key);
  const toDrums = (m, part, value = 127) => m.message(cc(part, 83, value));
  const kinds = (events) => events.map((e) => [e.kind, e.cause, e.note]);
  const held = (m, part) => m.voices().filter((v) => v.part === part && v.state === 'held');
  const shape = (bank, key) => programShape(drumAt(bank, key));

  test('the keys these tests play are as they assume', () => {
    assert.deepEqual([36, 38, 42, 44, 46].map((key) => [shape(0, key), programRings(drumAt(0, key))]), [[0, true], [SHAPE_LAYERED, true], [SHAPE_LAYERED, true], [0, true], [SHAPE_LAYERED, false]]);
  });

  test('a note takes the drum on its key, and a key with none makes no event and takes no voice', () => {
    const m = createModel();
    assert.deepEqual(m.message(drumOn(34)), []);
    assert.deepEqual(m.message(drumOn(88)), []);
    assert.ok(m.voices().every((v) => v.state === 'free'));
    const [event] = m.message(drumOn(38));
    assert.deepEqual([event.kind, event.shape], [KIND.ON, shape(0, 38)]);
    assert.deepEqual(m.voices().filter((v) => v.state === 'held').map((v) => [v.drum, v.rings]), [[true, true], [true, true]]);
  });

  test('a switch to the side the channel is on is no switch: no event, and its held notes stay', () => {
    const m = createModel();
    m.message(drumOn(36));
    m.message(on(0, 60));
    assert.deepEqual(toDrums(m, DRUMS, 127), []);
    assert.deepEqual(toDrums(m, DRUMS, 64), []);
    assert.deepEqual(toDrums(m, 0, 63), []);
    assert.deepEqual([m.heldNotes(), m.parts()[DRUMS].drums, m.parts()[0].drums], [2, 1, 0]);
  });

  test('a switch releases the held and sustained notes as OFF pick, leaves them behind and cuts nothing', () => {
    const m = createModel();
    m.message(cc(0, 64, 127));
    m.message(on(0, 60));
    m.message(off(0, 60));
    m.message(on(0, 62));
    const events = toDrums(m, 0);
    assert.deepEqual(kinds(events), [[KIND.OFF, OFF_CAUSE.PICK, 60], [KIND.OFF, OFF_CAUSE.PICK, 62]]);
    assert.ok(m.voices().filter((v) => v.part === 0).every((v) => v.state === 'released' && v.leftBehind && !v.drum));
    assert.equal(m.message(on(0, 60))[0].cause, REASON.FREE, 'the drum side plays: a new note');
  });

  test('a channel’s first drum side takes slot 1 of the bank its normal side is on, and channel 10 starts on F1’s kit', () => {
    const m = createModel();
    m.message(cc(F2, 0, 1));
    m.message(pc(F2, 40));
    toDrums(m, F2);
    assert.deepEqual([m.parts()[F2].bank, m.parts()[F2].pgm], [1, 0]);
    assert.equal(m.message(drumOn(38, F2))[0].shape, shape(1, 38));
    assert.deepEqual([m.parts()[DRUMS].bank, m.parts()[DRUMS].pgm], [0, 0]);
    toDrums(m, F2, 0);
    m.message(cc(F2, 0, 0));
    m.message(pc(F2, 3));
    toDrums(m, F2);
    assert.equal(m.parts()[F2].bank, 1, 'the kit it had, not the new program’s bank');
  });

  test('each side keeps its own slot, edits, crossfader and mutes, and both come back', () => {
    const m = createModel();
    m.message(cc(2, 0, 0));
    m.message(pc(2, 49));
    m.message(cc(2, 80, 20));
    m.message(cc(2, 82, 127));
    m.edit(2, m.shapes()[2], true);
    m.message(cc(2, 7, 90));
    const normal = m.parts()[2];
    toDrums(m, 2);
    assert.deepEqual(m.parts()[2], { ...normal, drums: 1, pgm: 0, edited: 0, xfade: 64, mute: 0, unsaved: 1 });
    m.message(cc(2, 80, 100));
    m.message(cc(2, 81, 127));
    m.editDrum(2, 38, { ...cloneProgram(drumAt(0, 38)), octave: 1 });
    const drums = m.parts()[2];
    assert.deepEqual([drums.xfade, drums.mute, drums.edited, drums.vol], [100, 1, 1, 90]);
    toDrums(m, 2, 0);
    assert.deepEqual(m.parts()[2], { ...normal, unsaved: 1 });
    toDrums(m, 2);
    assert.deepEqual(m.parts()[2], drums);
    assert.equal(m.drum(2, 38).octave, 1);
  });

  test('CC 121, bank select and program change never change the setting', () => {
    const m = createModel();
    for (const msg of [cc(DRUMS, 121, 0), cc(DRUMS, 0, 1), pc(DRUMS, 5), cc(0, 121, 0), cc(0, 0, 1), pc(0, 5)]) m.message(msg);
    assert.deepEqual([m.parts()[DRUMS].drums, m.parts()[0].drums], [1, 0]);
  });

  test('a pick takes the kit in the slot, slot 1 for an empty one and F1 for a missing bank, and clears the side’s mix', () => {
    const m = createModel();
    m.message(drumOn(36));
    assert.deepEqual(m.message(pc(DRUMS, 24)), [], 'program 25 on an unedited slot 1 does nothing');
    m.message(cc(DRUMS, 0, 1));
    assert.deepEqual(kinds(m.message(pc(DRUMS, 24))), [[KIND.OFF, OFF_CAUSE.PICK, 36]]);
    assert.deepEqual([m.parts()[DRUMS].bank, m.parts()[DRUMS].pgm], [1, 0]);
    m.message(cc(DRUMS, 81, 127));
    m.message(cc(DRUMS, 0, 5));
    m.message(pc(DRUMS, 3));
    assert.deepEqual([m.parts()[DRUMS].bank, m.parts()[DRUMS].pgm, m.parts()[DRUMS].mute], [0, 0, 0]);
  });

  test('a pick of the slot an edited kit is on puts the factory kit back', () => {
    const m = createModel();
    m.editDrum(DRUMS, 38, { ...cloneProgram(drumAt(0, 38)), octave: 1 });
    m.message(drumOn(36));
    assert.deepEqual(kinds(m.message(pc(DRUMS, 24))), [[KIND.OFF, OFF_CAUSE.PICK, 36]]);
    assert.deepEqual([m.parts()[DRUMS].edited, m.drum(DRUMS, 38)], [0, drumAt(0, 38)]);
  });

  test('a bank select waits for the next program change, on whichever side plays then, and a pick ends the wait', () => {
    const m = createModel();
    m.message(cc(0, 0, 2));
    toDrums(m, 0);
    m.message(pc(0, 0));
    assert.equal(m.parts()[0].bank, 2, 'on the drum side');
    toDrums(m, 0, 0);
    assert.equal(m.parts()[0].bank, 0, 'the normal side was not picked');
    toDrums(m, 0);
    m.message(cc(0, 0, 1));
    toDrums(m, 0, 0);
    m.message(pc(0, 7));
    assert.deepEqual([m.parts()[0].bank, m.parts()[0].pgm], [1, 7], 'on the normal side');
    m.message(pc(0, 8));
    assert.equal(m.parts()[0].bank, 1, 'none waiting: the bank of the side that plays');
    toDrums(m, 0);
    m.message(pc(0, 0));
    assert.equal(m.parts()[0].bank, 2, 'and on the drum side its own');
  });

  test('the pedal does not hold a drum, but is followed for the normal side', () => {
    const m = createModel();
    m.message(cc(DRUMS, 64, 127));
    m.message(drumOn(36));
    assert.deepEqual(kinds(m.message(off(DRUMS, 36))), [[KIND.OFF, OFF_CAUSE.KEY, 36]]);
    toDrums(m, DRUMS, 0);
    m.message(on(DRUMS, 60));
    assert.deepEqual(m.message(off(DRUMS, 60)), [], 'sustained on the normal side');
  });

  test('CC 123 and the sensing timeout are a key up for every held drum, and CC 120 cuts them', () => {
    const m = createModel();
    m.message(realtime(0xfe));
    m.message(cc(DRUMS, 64, 127));
    m.message(drumOn(36));
    m.message(drumOn(46));
    assert.deepEqual(m.message(cc(DRUMS, 123, 0)).map((e) => [e.cause, e.note]), [[OFF_CAUSE.ALL_NOTES_OFF, 36], [OFF_CAUSE.ALL_NOTES_OFF, 46]]);
    m.message(drumOn(38));
    assert.deepEqual(m.sensingTimeout().map((e) => [e.cause, e.note]), [[OFF_CAUSE.SENSING, 38]]);
    assert.deepEqual(m.message(cc(DRUMS, 120, 0)).map((e) => e.cause), Array(3).fill(CUT_CAUSE.ALL_SOUND_OFF));
  });

  test('a FREE takes a held drum that rings, and no held one that does not', () => {
    const m = createModel();
    const [ringing] = m.message(drumOn(36));
    const [sustained] = m.message(drumOn(46));
    assert.match(m.free(sustained.voice), /not released/);
    assert.equal(m.free(ringing.voice), null);
    assert.equal(m.voices()[ringing.voice].state, 'free');
  });

  for (const hat of [42, 44]) {
    test(`a hit on ${hat} first cuts every drum on 46 of its channel, held, let go or left behind, and no other note`, () => {
      const m = createModel();
      toDrums(m, 0);
      m.message(drumOn(46, 0));
      m.message(on(1, 46));
      m.message(drumOn(46));
      m.message(cc(DRUMS, 0, 1));
      m.message(pc(DRUMS, 0)); // left behind, sounding
      m.message(drumOn(46));
      m.message(off(DRUMS, 46));
      const events = m.message(drumOn(hat));
      assert.deepEqual(events.map((e) => [e.kind, e.cause, e.part, e.note]), [
        [KIND.CUT, CUT_CAUSE.CHOKE, DRUMS, 46], [KIND.CUT, CUT_CAUSE.CHOKE, DRUMS, 46], [KIND.ON, REASON.FREE, DRUMS, hat],
      ]);
      assert.equal(m.voices().filter((v) => v.state !== 'free' && v.note === 46).length > 0, true, 'channels 1 and 2 keep theirs');
    });
  }

  test('a normal note left behind on key 46 is no drum, and is not choked', () => {
    const m = createModel();
    m.message(on(0, 46));
    toDrums(m, 0);
    assert.deepEqual(m.message(drumOn(42, 0)).map((e) => e.kind), [KIND.ON]);
  });

  test('a hit on a hi-hat struck again chokes as it reuses its voices', () => {
    const m = createModel();
    m.message(drumOn(42));
    m.message(drumOn(46));
    assert.deepEqual(m.message(drumOn(42)).map((e) => [e.kind, e.cause, e.note]), [[KIND.CUT, CUT_CAUSE.CHOKE, 46], [KIND.ON, REASON.REUSE, 42]]);
  });

  test('the choke comes before the steal: the voices it frees are there for the new hit', () => {
    const m = createModel({ shapes: new Array(16).fill(0) }); // one voice a note on the other channel
    m.message(drumOn(46)); // two voices
    for (let note = 0; note < 16; note++) m.message(on(0, 40 + note));
    assert.equal(m.voices().filter((v) => v.state === 'free').length, 0);
    const events = m.message(drumOn(42)); // two voices
    assert.deepEqual(events.map((e) => [e.kind, e.cause, e.note]), [[KIND.CUT, CUT_CAUSE.CHOKE, 46], [KIND.ON, REASON.FREE, 42]]);
  });

  test('a drum channel takes the crossfader and both mutes whatever its drums’ layers', () => {
    const m = createModel();
    for (const msg of [cc(DRUMS, 80, 3), cc(DRUMS, 82, 127), cc(DRUMS, 81, 127)]) m.message(msg);
    assert.deepEqual([m.parts()[DRUMS].xfade, m.parts()[DRUMS].mute], [3, 3]);
  });

  test('editing a drum releases its held notes alone when it changes their shape, and an edit back to the factory is none', () => {
    const m = createModel();
    m.message(drumOn(36));
    m.message(drumOn(38));
    const thinner = removeLayer(cloneProgram(drumAt(0, 38)));
    assert.deepEqual(m.editDrum(DRUMS, 38, thinner).map((e) => [e.cause, e.note]), [[OFF_CAUSE.EDIT, 38]]);
    assert.deepEqual([m.parts()[DRUMS].edited, m.parts()[DRUMS].unsaved, m.drumEdits()], [1, 1, [{ part: DRUMS, key: 38, program: thinner }]]);
    assert.equal(m.message(drumOn(38))[0].shape, 0, 'the next note takes the new shape');
    assert.deepEqual(m.editDrum(DRUMS, 36, { ...cloneProgram(drumAt(0, 36)), octave: 1 }), [], 'same shape');
    m.editDrum(DRUMS, 36, cloneProgram(drumAt(0, 36)));
    m.editDrum(DRUMS, 38, cloneProgram(drumAt(0, 38)));
    assert.deepEqual([m.parts()[DRUMS].edited, m.parts()[DRUMS].unsaved, m.drumEdits()], [0, 0, []]);
    assert.deepEqual(m.editDrum(DRUMS, 34, cloneProgram(drumAt(0, 36))), [], 'no drum on the key');
  });

  test('a drum edit leaves the channel’s crossfader and mutes alone', () => {
    const m = createModel();
    m.message(cc(DRUMS, 80, 0));
    m.message(cc(DRUMS, 82, 127));
    m.editDrum(DRUMS, 38, removeLayer(cloneProgram(drumAt(0, 38))));
    assert.deepEqual([m.parts()[DRUMS].xfade, m.parts()[DRUMS].mute], [0, 2]);
  });

  test('an edit that turns Sustained on stops a drum ringing, held or let go', () => {
    const m = createModel();
    const [let_] = m.message(drumOn(36));
    m.message(off(DRUMS, 36));
    const sustaining = cloneProgram(drumAt(0, 36));
    sustaining.layers[0].op[1].SUS = 1;
    m.editDrum(DRUMS, 36, sustaining);
    assert.equal(m.voices()[let_.voice].rings, false);
    const [heldDrum] = m.message(drumOn(36));
    assert.equal(m.voices()[heldDrum.voice].rings, false);
    assert.match(m.free(heldDrum.voice), /not released/);
  });

  test('an edit of the normal program on a drum channel reaches no note', () => {
    const m = createModel();
    m.message(drumOn(36));
    assert.deepEqual(m.edit(DRUMS, SHAPE_FOUR, true), []);
    assert.deepEqual([held(m, DRUMS).length, m.shapes()[DRUMS], m.parts()[DRUMS].unsaved], [1, SHAPE_FOUR, 1]);
  });
});
