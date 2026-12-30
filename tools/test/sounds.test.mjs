import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  DETUNE_ADDED, PROGRAMS, SCRIPTED_EDITS, SHAPE_FOUR, SHAPE_LAYERED, addLayer, applyEdit, cloneProgram, programShape, removeLayer, setOps,
} from '../lib/sounds.mjs';

const WARM_STRINGS = 2;
const JAZZ_ELECTRIC = 3;
const SQUARE_LEAD = 5;
const SOFT_PAD = 6;
const ORGAN = 4;
const SUB_BASS = 11;
const ONE_LAYER = PROGRAMS.filter((p) => p.layers.length === 1);

/** A layer of `ops` operators, whose operators each hold a distinct value in every field. */
function marked(ops, conn) {
  const op = (n) => Object.fromEntries(['AR', 'DR', 'SL', 'RR', 'OL', 'KSL', 'MULT', 'WAVE', 'TREM', 'VIB', 'SUS', 'KSR'].map((k, i) => [k, n * 10 + i]));
  return { ops, detune: 0, interval: 0, conn, fb: 3, op: Array.from({ length: ops }, (_, i) => op(i + 1)) };
}
const silent = (o) => ({ ...o, AR: 0, OL: 0 });

describe('the built-in programs', () => {
  test('are in octave 0, but Sub Bass an octave down', () => {
    assert.deepEqual(PROGRAMS.map((p) => p.octave), PROGRAMS.map((_, i) => (i === SUB_BASS ? -1 : 0)));
  });

  test('hold as many operators as their layers say', () => {
    for (const p of PROGRAMS) for (const layer of p.layers) assert.equal(layer.op.length, layer.ops, p.name);
  });
});

describe('cloneProgram', () => {
  test('shares nothing with its source, layers included', () => {
    const source = addLayer(cloneProgram(PROGRAMS[0]));
    const kept = cloneProgram(source);
    const copy = cloneProgram(source);
    copy.layers[1].op[0].OL = 1;
    copy.layers[0].fb = 7;
    copy.layers.pop();
    assert.deepEqual(source, kept);
  });
});

describe('setOps', () => {
  test('2 -> 4 turns an FM voice into FM-AM, with operators 3 and 4 silent copies of 1 and 2', () => {
    const l = marked(2, 0);
    const [a, b] = l.op;
    assert.equal(setOps(l, 4), l);
    assert.deepEqual([l.ops, l.conn, l.fb], [4, 2, 3]);
    assert.deepEqual(l.op, [a, b, silent(a), silent(b)]);
  });

  test('2 -> 4 turns an AM voice into AM-AM: operator 2 moves to 4, and 2 and 3 are silent copies of 1 and 2', () => {
    const l = marked(2, 1);
    const [a, b] = l.op;
    setOps(l, 4);
    assert.deepEqual([l.ops, l.conn, l.fb], [4, 3, 3]);
    assert.deepEqual(l.op, [a, silent(a), silent(b), b]);
  });

  test('silent operators have attack rate 0 and output level 0', () => {
    const l = setOps(marked(2, 0), 4);
    for (const o of l.op.slice(2)) assert.deepEqual([o.AR, o.OL], [0, 0]);
  });

  test('4 -> 2 keeps operators 1 and 4 of AM-AM as AM, operators 1 and 2 of FM-AM and FM-FM as FM, and those of AM-FM as AM', () => {
    for (const [conn, kept, want] of [[3, [0, 3], 1], [2, [0, 1], 0], [0, [0, 1], 0], [1, [0, 1], 1]]) {
      const l = marked(4, conn);
      const ops = kept.map((i) => l.op[i]);
      setOps(l, 2);
      assert.deepEqual([l.ops, l.conn, l.fb], [2, want, 3], `conn ${conn}`);
      assert.deepEqual(l.op, ops, `conn ${conn}`);
    }
  });

  test('does nothing when the layer already has that many operators', () => {
    for (const l of [marked(2, 1), marked(4, 2)]) {
      const copy = structuredClone(l);
      setOps(l, l.ops);
      assert.deepEqual(l, copy);
    }
  });

  test('2 -> 4 -> 2 gives every two-op built-in back byte for byte', () => {
    for (const original of PROGRAMS.filter((p) => p.layers[0].ops === 2)) {
      const p = cloneProgram(original);
      setOps(setOps(p.layers[0], 4), 2);
      assert.deepEqual(p, original, original.name);
    }
  });
});

describe('adding and removing a layer', () => {
  test('adds a copy of layer 1, at its interval so the two stay in tune, detuned by what a new layer gets', () => {
    const p = cloneProgram(PROGRAMS[JAZZ_ELECTRIC]);
    p.layers[0].interval = 5;
    p.fixed = 77;
    addLayer(p);
    assert.equal(p.fixed, 77);
    assert.equal(p.layers.length, 2);
    assert.deepEqual(p.layers[1], { ...p.layers[0], detune: DETUNE_ADDED });
    p.layers[1].op[0].OL = 1;
    assert.notEqual(p.layers[0].op[0].OL, 1, 'its operators are its own');
  });

  test('changes nothing on a program that has both, or on a one-layer program to remove from', () => {
    const two = addLayer(cloneProgram(PROGRAMS[0]));
    two.layers[1].interval = 7;
    const before = cloneProgram(two);
    assert.deepEqual(addLayer(two), before);
    assert.deepEqual(removeLayer(cloneProgram(PROGRAMS[0])), PROGRAMS[0]);
  });

  test('add then remove leaves the program as it was', () => {
    for (const p of ONE_LAYER) assert.deepEqual(removeLayer(addLayer(cloneProgram(p))), p, p.name);
  });
});

describe('programShape', () => {
  test('has a bit for each four-operator layer and one for the second layer', () => {
    const p = cloneProgram(PROGRAMS[0]);
    assert.equal(programShape(p), 0);
    addLayer(p);
    assert.equal(programShape(p), SHAPE_LAYERED);
    setOps(p.layers[1], 4);
    assert.equal(programShape(p), SHAPE_LAYERED | (SHAPE_FOUR << 1));
    setOps(p.layers[0], 4);
    assert.equal(programShape(p), SHAPE_LAYERED | (SHAPE_FOUR << 1) | SHAPE_FOUR);
    removeLayer(p);
    assert.equal(programShape(p), SHAPE_FOUR);
  });
});

describe('the scripted edits', () => {
  test('are the eighteen of the pinned table, in order', () => {
    assert.deepEqual(SCRIPTED_EDITS.map((e) => e.name), [
      'operator 1 OL = 20', 'operator 2 AR = 9', 'operator 2 RR = 3', 'operator 1 WAVE = 4', 'operator 1 MULT = 3', 'FB = 6', 'CONN = 1',
      'octave = +1', 'ops = 4', 'ops = 2', 'operator 4 OL = 50 (four-op only)', 'the built-in program again',
      'add layer 2', 'remove layer 2', 'layer 2 detune = -7', 'layer 2 interval = +7', 'layer 2 ops = 4', 'layer 2 operator 2 OL = 40',
    ]);
  });

  test('each sets its value on a copy, whatever the value was, and leaves the program it was given alone', () => {
    const base = PROGRAMS[SQUARE_LEAD];
    const before = cloneProgram(base);
    const set = (k) => applyEdit(base, k, base);
    assert.equal(set(0).layers[0].op[0].OL, 20);
    assert.equal(set(1).layers[0].op[1].AR, 9);
    assert.equal(set(2).layers[0].op[1].RR, 3);
    assert.equal(set(3).layers[0].op[0].WAVE, 4);
    assert.equal(set(4).layers[0].op[0].MULT, 3);
    assert.equal(set(5).layers[0].fb, 6);
    assert.equal(set(6).layers[0].conn, 1);
    assert.equal(set(7).octave, 1);
    assert.deepEqual(base, before);
    assert.equal(applyEdit(PROGRAMS[SUB_BASS], 7, PROGRAMS[SUB_BASS]).octave, 1, 'sets, not adds');
  });

  test('0 to 10 change layer 1 alone on a two-layer program', () => {
    const base = addLayer(cloneProgram(PROGRAMS[SQUARE_LEAD]));
    for (let k = 0; k <= 10; k++) assert.deepEqual(applyEdit(base, k, PROGRAMS[SQUARE_LEAD]).layers[1], base.layers[1], `edit ${k}`);
  });

  test('8 and 9 switch the shape by the rule, and 10 sets operator 4 of a four-op layer only', () => {
    const four = applyEdit(PROGRAMS[SOFT_PAD], 8, PROGRAMS[SOFT_PAD]);
    assert.deepEqual([four.layers[0].ops, four.layers[0].conn, four.layers[0].op.length], [4, 2, 4]);
    assert.deepEqual(applyEdit(four, 9, PROGRAMS[SOFT_PAD]), PROGRAMS[SOFT_PAD]);
    assert.equal(applyEdit(PROGRAMS[WARM_STRINGS], 10, PROGRAMS[WARM_STRINGS]).layers[0].op[3].OL, 50);
    assert.deepEqual(applyEdit(PROGRAMS[ORGAN], 10, PROGRAMS[ORGAN]), PROGRAMS[ORGAN]);
  });

  test('11 gives the channel its built-in program again, as a copy, whatever layers it had', () => {
    const edited = [8, 7, 12].reduce((p, k) => applyEdit(p, k, PROGRAMS[SOFT_PAD]), PROGRAMS[SOFT_PAD]);
    const back = applyEdit(edited, 11, PROGRAMS[SOFT_PAD]);
    assert.deepEqual(back, PROGRAMS[SOFT_PAD]);
    back.layers[0].op[0].OL = 0;
    assert.notEqual(PROGRAMS[SOFT_PAD].layers[0].op[0].OL, 0);
  });

  test('12 adds layer 2, 13 removes it, and 14 to 17 change it', () => {
    const pad = PROGRAMS[SOFT_PAD];
    const two = applyEdit(pad, 12, pad);
    assert.equal(two.layers.length, 2);
    assert.deepEqual(applyEdit(two, 13, pad), pad);
    const edited = [14, 15, 16, 17].reduce((p, k) => applyEdit(p, k, pad), two);
    const [first, second] = edited.layers;
    assert.deepEqual([second.detune, second.interval, second.ops, second.op[1].OL], [-7, 7, 4, 40]);
    assert.deepEqual(first, two.layers[0]);
  });

  test('14 to 17 change nothing on a one-layer program', () => {
    for (let k = 14; k <= 17; k++) assert.deepEqual(applyEdit(PROGRAMS[SOFT_PAD], k, PROGRAMS[SOFT_PAD]), PROGRAMS[SOFT_PAD], `edit ${k}`);
  });

  test('an unknown edit is none: it gives null', () => {
    for (const k of [18, 19, 127]) assert.equal(applyEdit(PROGRAMS[0], k, PROGRAMS[0]), null);
  });
});
