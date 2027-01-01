import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { BANKS, KITS } from '../lib/banks.mjs';
import {
  DETUNE_ADDED, SCRIPTED_EDITS, SHAPE_FOUR, SHAPE_LAYERED, addLayer, applyEdit, cloneProgram, programRingTicks, programRings, programShape, removeLayer, setOps,
} from '../lib/sounds.mjs';

const ALL = BANKS.flatMap((bank) => bank.programs);
const [GENERAL_MIDI, TWO_OP, FOUR_OP] = BANKS;
/** A four- plus two-operator program, which no bank holds: two layers with the first switched. */
const STRINGS = cloneProgram(GENERAL_MIDI.programs[49]);
setOps(STRINGS.layers[0], 4);
const ELECTRIC = FOUR_OP.programs[4];
const LEAD = TWO_OP.programs[80];
const PAD = TWO_OP.programs[89];
const ORGAN = TWO_OP.programs[19];
const TIMPANI = GENERAL_MIDI.programs[47];
const ONE_LAYER = ALL.filter((p) => p.layers.length === 1);

/** A layer of `ops` operators, whose operators each hold a distinct value in every field. */
function marked(ops, conn) {
  const op = (n) => Object.fromEntries(['AR', 'DR', 'SL', 'RR', 'OL', 'KSL', 'MULT', 'WAVE', 'TREM', 'VIB', 'SUS', 'KSR'].map((k, i) => [k, n * 10 + i]));
  return { ops, detune: 0, interval: 0, conn, fb: 3, op: Array.from({ length: ops }, (_, i) => op(i + 1)) };
}
const silent = (o) => ({ ...o, AR: 0, OL: 0 });

describe("the banks' programs", () => {
  test('hold as many operators as their layers say', () => {
    for (const p of ALL) for (const layer of p.layers) assert.equal(layer.op.length, layer.ops, p.name);
  });
});

describe('cloneProgram', () => {
  test('shares nothing with its source, layers included', () => {
    const source = addLayer(cloneProgram(LEAD));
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

  test("2 -> 4 -> 2 gives every bank's two-op first layer back byte for byte", () => {
    for (const original of ALL.filter((p) => p.layers[0].ops === 2)) {
      const p = cloneProgram(original);
      setOps(setOps(p.layers[0], 4), 2);
      assert.deepEqual(p, original, original.name);
    }
  });
});

describe('adding and removing a layer', () => {
  test('adds a copy of layer 1, at its interval so the two stay in tune, detuned by what a new layer gets', () => {
    const p = cloneProgram(ELECTRIC);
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
    const two = addLayer(cloneProgram(LEAD));
    two.layers[1].interval = 7;
    const before = cloneProgram(two);
    assert.deepEqual(addLayer(two), before);
    assert.deepEqual(removeLayer(cloneProgram(LEAD)), LEAD);
  });

  test('add then remove leaves the program as it was', () => {
    for (const p of ONE_LAYER) assert.deepEqual(removeLayer(addLayer(cloneProgram(p))), p, p.name);
  });
});

describe("a program's response and level", () => {
  test('stay through a copy, a switch of operators, an added or removed layer and every scripted edit', () => {
    const p = { ...cloneProgram(LEAD), curve: 1, trim: 10 };
    const same = (q, what) => assert.deepEqual([q.curve, q.trim], [1, 10], what);
    same(cloneProgram(p), 'a copy');
    same(removeLayer(addLayer(cloneProgram(p))), 'layers');
    const switched = cloneProgram(p);
    setOps(switched.layers[0], 4);
    same(switched, 'operators');
    SCRIPTED_EDITS.forEach((edit, k) => same(applyEdit(p, k, p), edit.name));
  });
});

describe('programShape', () => {
  test('has a bit for each four-operator layer and one for the second layer', () => {
    const p = cloneProgram(LEAD);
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
  test('are the nineteen of the pinned table, in order', () => {
    assert.deepEqual(SCRIPTED_EDITS.map((e) => e.name), [
      'operator 1 OL = 20', 'operator 2 AR = 9', 'operator 2 RR = 3', 'operator 1 WAVE = 4', 'operator 1 MULT = 3', 'FB = 6', 'CONN = 1',
      'octave = +1', 'ops = 4', 'ops = 2', 'operator 4 OL = 50 (four-op only)', 'the picked program again',
      'add layer 2', 'remove layer 2', 'layer 2 detune = -7', 'layer 2 interval = +7', 'layer 2 ops = 4', 'layer 2 operator 2 OL = 40',
      'the last operator SUS = 1',
    ]);
  });

  test('each sets its value on a copy, whatever the value was, and leaves the program it was given alone', () => {
    const base = LEAD;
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
    assert.equal(applyEdit(TIMPANI, 7, TIMPANI).octave, 1, 'sets, not adds');
  });

  test('0 to 10 change layer 1 alone on a two-layer program', () => {
    const base = addLayer(cloneProgram(LEAD));
    for (let k = 0; k <= 10; k++) assert.deepEqual(applyEdit(base, k, LEAD).layers[1], base.layers[1], `edit ${k}`);
  });

  test('8 and 9 switch the shape by the rule, and 10 sets operator 4 of a four-op layer only', () => {
    const four = applyEdit(PAD, 8, PAD);
    assert.deepEqual([four.layers[0].ops, four.layers[0].conn, four.layers[0].op.length], [4, 2, 4]);
    assert.deepEqual(applyEdit(four, 9, PAD), PAD);
    assert.equal(applyEdit(STRINGS, 10, STRINGS).layers[0].op[3].OL, 50);
    assert.deepEqual(applyEdit(ORGAN, 10, ORGAN), ORGAN);
  });

  test('11 gives the channel its picked program again, as a copy, whatever layers it had', () => {
    const edited = [8, 7, 12].reduce((p, k) => applyEdit(p, k, PAD), PAD);
    const back = applyEdit(edited, 11, PAD);
    assert.deepEqual(back, PAD);
    back.layers[0].op[0].OL = 0;
    assert.notEqual(PAD.layers[0].op[0].OL, 0);
  });

  test('12 adds layer 2, 13 removes it, and 14 to 17 change it', () => {
    const pad = PAD;
    const two = applyEdit(pad, 12, pad);
    assert.equal(two.layers.length, 2);
    assert.deepEqual(applyEdit(two, 13, pad), pad);
    const edited = [14, 15, 16, 17].reduce((p, k) => applyEdit(p, k, pad), two);
    const [first, second] = edited.layers;
    assert.deepEqual([second.detune, second.interval, second.ops, second.op[1].OL], [-7, 7, 4, 40]);
    assert.deepEqual(first, two.layers[0]);
  });

  test('14 to 17 change nothing on a one-layer program', () => {
    for (let k = 14; k <= 17; k++) assert.deepEqual(applyEdit(PAD, k, PAD), PAD, `edit ${k}`);
  });

  test('an unknown edit is none: it gives null', () => {
    for (const k of [19, 20, 127]) assert.equal(applyEdit(LEAD, k, LEAD), null);
  });

  test('18 turns Sustained on on the last operator of layer 1, which is always heard', () => {
    assert.equal(applyEdit(PAD, 18, PAD).layers[0].op[1].SUS, 1);
    assert.equal(applyEdit(STRINGS, 18, STRINGS).layers[0].op[3].SUS, 1);
  });
});

describe('a drum’s ring', () => {
  const kits = KITS.map((kit) => (key) => kit.drums[key - kit.low]);
  const op = (values) => ({ AR: 15, DR: 0, SL: 15, RR: 0, OL: 63, KSL: 0, MULT: 1, WAVE: 0, TREM: 0, VIB: 0, SUS: 0, KSR: 0, ...values });
  const voice = (values, extra = {}) => ({ name: 'Drum', octave: 0, fixed: 0, curve: 0, trim: 0, layers: [{ ops: 2, detune: 0, interval: 0, conn: 0, fb: 0, op: [op({}), op(values)], ...extra }] });

  test('every drum rings but those with a heard, sounding operator that sustains', () => {
    assert.equal(programRings(voice({ SL: 8, DR: 5, RR: 5 })), true);
    assert.equal(programRings(voice({ SUS: 1 })), false);
    assert.equal(programRings(voice({ SUS: 1, AR: 0 })), true, 'an operator that never sounds does not count');
    assert.equal(programRings({ ...voice({}), layers: [{ ...voice({}).layers[0], op: [op({ SUS: 1 }), op({})] }] }), true, 'nor does a modulator');
    assert.equal(programRings(addLayer(voice({ SUS: 1 }))), false);
  });

  test('DMXOPL3’s open hi-hat and long whistle don’t ring, every other drum of both kits does, and the cymbals outlast the snares', () => {
    const [dmx] = KITS;
    for (const kit of KITS) {
      for (const [i, drum] of kit.drums.entries()) {
        assert.equal(programRings(drum), !(kit === dmx && [46, 72].includes(kit.low + i)), `${kit.name} key ${kit.low + i}`);
        const ticks = programRingTicks(drum);
        assert.ok(ticks >= 1 && ticks <= 255, `${kit.name} key ${kit.low + i}: ${ticks}`);
      }
    }
    for (const drumAt of kits) assert.ok(programRingTicks(drumAt(49)) > programRingTicks(drumAt(38)));
  });

  test('the time is the attack, the decay to Sustain Level and the release from there to 48 dB down, of the slowest heard operator', () => {
    // 48 dB at rate r takes 39.3 s / 2^(r-1) / 4, in 55 ms ticks: rate 5 takes 11.2 ticks.
    assert.equal(programRingTicks(voice({ SL: 15, RR: 5 })), 12, 'no decay: the release from 0 dB');
    assert.equal(programRingTicks(voice({ SL: 7, DR: 5, RR: 5 })), 12, 'half each');
    assert.equal(programRingTicks(voice({ SL: 0, DR: 5, RR: 0 })), 12, 'Sustain Level 93 dB: the decay is all of it');
    assert.equal(programRingTicks(voice({ AR: 5, SL: 15, RR: 5 })), 23, 'and the attack');
    assert.equal(programRingTicks(voice({ SL: 7, DR: 0, RR: 5 })), 255, 'a decay that never gets there');
    assert.equal(programRingTicks(voice({ SL: 15, RR: 0 })), 255, 'a release that never does');
    assert.equal(programRingTicks(voice({ SL: 15, RR: 15 })), 1, 'at least one');
    const two = addLayer(voice({ SL: 15, RR: 5 }));
    two.layers[1].op[1].RR = 4;
    assert.equal(programRingTicks(two), 23, 'the slower layer');
  });
});
