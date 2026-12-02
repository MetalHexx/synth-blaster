import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SCRIPTED_EDITS, SOUNDS, applyEdit, cloneSound, setOps } from '../lib/sounds.mjs';

const WARM_STRINGS = 2;
const SQUARE_LEAD = 5;
const SOFT_PAD = 6;
const ORGAN = 4;
const SUB_BASS = 11;

/** A sound of `ops` operators, whose operators each hold a distinct value in every field. */
function marked(ops, conn) {
  const op = (n) => Object.fromEntries(['AR', 'DR', 'SL', 'RR', 'OL', 'KSL', 'MULT', 'WAVE', 'TREM', 'VIB', 'SUS', 'KSR'].map((k, i) => [k, n * 10 + i]));
  return { name: 'Marked', ops, octave: 0, conn, fb: 3, op: Array.from({ length: ops }, (_, i) => op(i + 1)) };
}
const silent = (o) => ({ ...o, AR: 0, OL: 0 });

describe('the built-in sounds', () => {
  test('are in octave 0, but Sub Bass an octave down', () => {
    assert.deepEqual(SOUNDS.map((s) => s.octave), SOUNDS.map((_, i) => (i === SUB_BASS ? -1 : 0)));
  });

  test('hold as many operators as they say', () => {
    for (const s of SOUNDS) assert.equal(s.op.length, s.ops, s.name);
  });
});

describe('cloneSound', () => {
  test('shares nothing with its source', () => {
    const copy = cloneSound(SOUNDS[0]);
    assert.deepEqual(copy, SOUNDS[0]);
    copy.op[0].OL = 1;
    copy.fb = 7;
    assert.notEqual(SOUNDS[0].op[0].OL, 1);
    assert.notEqual(SOUNDS[0].fb, 7);
  });
});

describe('setOps', () => {
  test('2 -> 4 turns an FM voice into FM-AM, with operators 3 and 4 silent copies of 1 and 2', () => {
    const s = marked(2, 0);
    const [a, b] = s.op;
    assert.equal(setOps(s, 4), s);
    assert.deepEqual([s.ops, s.conn, s.fb], [4, 2, 3]);
    assert.deepEqual(s.op, [a, b, silent(a), silent(b)]);
  });

  test('2 -> 4 turns an AM voice into AM-AM: operator 2 moves to 4, and 2 and 3 are silent copies of 1 and 2', () => {
    const s = marked(2, 1);
    const [a, b] = s.op;
    setOps(s, 4);
    assert.deepEqual([s.ops, s.conn, s.fb], [4, 3, 3]);
    assert.deepEqual(s.op, [a, silent(a), silent(b), b]);
  });

  test('silent operators have attack rate 0 and output level 0', () => {
    const s = setOps(marked(2, 0), 4);
    for (const o of s.op.slice(2)) assert.deepEqual([o.AR, o.OL], [0, 0]);
  });

  test('4 -> 2 keeps operators 1 and 4 of AM-AM as AM, operators 1 and 2 of FM-AM and FM-FM as FM, and those of AM-FM as AM', () => {
    for (const [conn, kept, want] of [[3, [0, 3], 1], [2, [0, 1], 0], [0, [0, 1], 0], [1, [0, 1], 1]]) {
      const s = marked(4, conn);
      const ops = kept.map((i) => s.op[i]);
      setOps(s, 2);
      assert.deepEqual([s.ops, s.conn, s.fb], [2, want, 3], `conn ${conn}`);
      assert.deepEqual(s.op, ops, `conn ${conn}`);
    }
  });

  test('does nothing when the sound already has that many operators', () => {
    for (const s of [marked(2, 1), marked(4, 2)]) {
      const copy = cloneSound(s);
      setOps(s, s.ops);
      assert.deepEqual(s, copy);
    }
  });

  test('2 -> 4 -> 2 gives every two-op built-in back byte for byte', () => {
    for (const original of SOUNDS.filter((s) => s.ops === 2)) {
      const s = cloneSound(original);
      setOps(setOps(s, 4), 2);
      assert.deepEqual(s, original, original.name);
    }
  });

  test('keeps the name and the octave', () => {
    const s = cloneSound(SOUNDS[SUB_BASS]);
    setOps(s, 4);
    assert.deepEqual([s.name, s.octave], ['Sub Bass', -1]);
  });
});

describe('the scripted edits', () => {
  test('are the twelve of the pinned table, in order', () => {
    assert.equal(SCRIPTED_EDITS.length, 12);
    assert.deepEqual(SCRIPTED_EDITS.map((e) => e.name), [
      'operator 1 OL = 20', 'operator 2 AR = 9', 'operator 2 RR = 3', 'operator 1 WAVE = 4', 'operator 1 MULT = 3', 'FB = 6', 'CONN = 1',
      'octave = +1', 'ops = 4', 'ops = 2', 'operator 4 OL = 50 (four-op only)', 'the built-in sound again',
    ]);
  });

  test('each sets its value on a copy, whatever the value was, and leaves the sound it was given alone', () => {
    const base = SOUNDS[SQUARE_LEAD];
    const before = cloneSound(base);
    const set = (k) => applyEdit(base, k, base);
    assert.equal(set(0).op[0].OL, 20);
    assert.equal(set(1).op[1].AR, 9);
    assert.equal(set(2).op[1].RR, 3);
    assert.equal(set(3).op[0].WAVE, 4);
    assert.equal(set(4).op[0].MULT, 3);
    assert.equal(set(5).fb, 6);
    assert.equal(set(6).conn, 1);
    assert.equal(set(7).octave, 1);
    assert.deepEqual(base, before);
    assert.equal(applyEdit(SOUNDS[SUB_BASS], 7, SOUNDS[SUB_BASS]).octave, 1, 'sets, not adds');
  });

  test('8 and 9 switch the shape by the rule, and 10 sets operator 4 of a four-op sound only', () => {
    const four = applyEdit(SOUNDS[SOFT_PAD], 8, SOUNDS[SOFT_PAD]);
    assert.deepEqual([four.ops, four.conn, four.op.length], [4, 2, 4]);
    assert.deepEqual(applyEdit(four, 9, SOUNDS[SOFT_PAD]), SOUNDS[SOFT_PAD]);
    assert.equal(applyEdit(SOUNDS[WARM_STRINGS], 10, SOUNDS[WARM_STRINGS]).op[3].OL, 50);
    assert.deepEqual(applyEdit(SOUNDS[ORGAN], 10, SOUNDS[ORGAN]), SOUNDS[ORGAN]);
  });

  test('11 gives the channel its built-in sound again, as a copy', () => {
    const edited = applyEdit(applyEdit(SOUNDS[SOFT_PAD], 8, SOUNDS[SOFT_PAD]), 7, SOUNDS[SOFT_PAD]);
    const back = applyEdit(edited, 11, SOUNDS[SOFT_PAD]);
    assert.deepEqual(back, SOUNDS[SOFT_PAD]);
    back.op[0].OL = 0;
    assert.notEqual(SOUNDS[SOFT_PAD].op[0].OL, 0);
  });

  test('an unknown edit is none: it gives null', () => {
    for (const k of [12, 13, 127]) assert.equal(applyEdit(SOUNDS[0], k, SOUNDS[0]), null);
  });
});
