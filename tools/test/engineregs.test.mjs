import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { createModel, firstCandidate, layerVoices } from '../lib/enginemodel.mjs';
import { ATT, BEND, FNUM, GENTLE, KEY_ON, OP_BASES, chReg, createRegisterModel, describeRegister, fadeLevel, opReg, pitchRegs } from '../lib/engineregs.mjs';
import { BANKS, DEFAULTS, KITS } from '../lib/banks.mjs';
import { SHAPE_FOUR, SHAPE_LAYERED, addLayer, cloneProgram, programShape, removeLayer, setOps } from '../lib/sounds.mjs';

const channel = (status, d0, d1 = 0) => ({ kind: 'channel', status, d0, d1 });
const on = (p, n, velocity = 100) => channel(0x90 | p, n, velocity);
const off = (p, n) => channel(0x80 | p, n, 0x40);
const cc = (p, number, value) => channel(0xb0 | p, number, value);
const bend = (p, value) => channel(0xe0 | p, (value + 8192) & 0x7f, (value + 8192) >> 7);

const GRAND_PIANO = 0;
const WARM_STRINGS = 2;
const ORGAN = 4;
const SUB_BASS = 11;

/** One operator's values in the order AR DR SL RR OL KSL MULT WAVE TREM VIB SUS KSR. */
const op = (...values) => Object.fromEntries(['AR', 'DR', 'SL', 'RR', 'OL', 'KSL', 'MULT', 'WAVE', 'TREM', 'VIB', 'SUS', 'KSR'].map((field, i) => [field, values[i]]));
const oneLayer = (name, ops, octave, conn, fb, ...operators) => ({ name, octave, fixed: 0, curve: 0, trim: 0, layers: [{ ops, detune: 0, interval: 0, conn, fb, op: operators }] });

/** The bank these tests play, one layer each, so that the factory banks can change: every part is the piano but the three the tests name. */
const PIANO = oneLayer('Piano', 2, 0, 0, 3, op(15, 6, 8, 6, 40, 1, 1, 0, 0, 0, 0, 1), op(15, 4, 4, 6, 63, 1, 1, 0, 0, 0, 0, 1));
const OTHERS = {
  [WARM_STRINGS]: oneLayer('Strings', 4, 0, 1, 2, op(7, 2, 13, 4, 45, 0, 1, 0, 0, 1, 1, 0), op(8, 3, 12, 4, 28, 0, 1, 0, 0, 1, 1, 0), op(8, 3, 12, 5, 30, 0, 2, 0, 0, 0, 1, 0), op(8, 2, 14, 4, 58, 0, 1, 0, 0, 1, 1, 0)),
  [ORGAN]: oneLayer('Organ', 2, 0, 1, 1, op(15, 0, 15, 6, 50, 0, 1, 0, 0, 0, 1, 0), op(15, 0, 15, 6, 50, 0, 2, 0, 0, 1, 1, 0)),
  [SUB_BASS]: oneLayer('Sub', 2, -1, 1, 1, op(9, 0, 3, 6, 51, 0, 0, 0, 0, 0, 1, 1), op(6, 6, 5, 8, 58, 0, 1, 5, 1, 0, 1, 0)),
};
const BANK = Array.from({ length: 16 }, (_, part) => OTHERS[part] ?? PIANO);

/** The event model and the register model driven together, as the verifier does, on `programs`. */
function rig(programs = BANK) {
  const model = createModel({ shapes: programs.map(programShape) });
  const regs = createRegisterModel({ programs });
  return {
    model,
    regs,
    send(msg, pick = firstCandidate) {
      const events = model.message(msg, pick);
      regs.step(msg, events, model);
      return events;
    },
    reg: (reg) => regs.image()[reg],
  };
}

/** Strikes `count` Grand Piano notes (all two-op), each on the model's first candidate voice. */
function fill(r, count, base = 30) {
  for (let i = 0; i < count; i++) r.send(on(GRAND_PIANO, base + i, 100));
}

describe('the lookup tables', () => {
  // The formulas the comments of `engine.c` give. A model that shares its tables with the code under test cannot catch a
  // wrong entry in them, so both are held to the formulas here.
  const formulas = {
    att: Array.from({ length: 128 }, (_, x) => (x === 0 ? 63 : Math.min(63, Math.round((40 * Math.log10(127 / x)) / 0.75)))),
    gentle: Array.from({ length: 128 }, (_, x) => (x === 0 ? 63 : Math.min(63, Math.round((20 * Math.log10(127 / x)) / 0.75)))),
    bend: Array.from({ length: 32 }, (_, i) => Math.round(2 ** (i / 384) * 32768)),
    // C to B of MIDI octave 4 from A = 440 Hz, as F-numbers inside 512-1023: block 3 for C to F#, block 4 for G to B.
    fnum: Array.from({ length: 12 }, (_, k) => Math.round((440 * 2 ** ((k - 9) / 12) * 2 ** (20 - (k < 7 ? 3 : 4))) / 49716)),
  };
  const source = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'src', 'synblast', 'engine.c'), 'utf8');
  /** The numbers of the C table `name` in engine.c. */
  const cTable = (name) => {
    const body = new RegExp(`${name}\\[[^\\]]*\\]\\s*=\\s*\\{([^}]*)\\}`).exec(source)?.[1] ?? '';
    return body.match(/\d+/g)?.map(Number) ?? [];
  };

  test("the register model's are what the formulas give", () => {
    assert.deepEqual(ATT, formulas.att);
    assert.deepEqual(GENTLE, formulas.gentle);
    assert.deepEqual(BEND, formulas.bend);
    assert.deepEqual(FNUM, formulas.fnum);
  });

  test("engine.c's are what the formulas give", () => {
    assert.deepEqual(cTable('att_tab'), formulas.att);
    assert.deepEqual(cTable('gentle_tab'), formulas.gentle);
    assert.deepEqual(cTable('bend_tab'), formulas.bend);
    assert.deepEqual(cTable('fnum_tab'), formulas.fnum);
  });
});

describe('the pitch at a bend range', () => {
  /** Part 0 on a one-layer two-op program at `octave`, its range set by RPN 0, with `note` held on voice 6. */
  const held = (note, range, octave = 0) => {
    const r = rig(BANK.map((program, part) => (part === 0 ? { ...program, octave } : program)));
    for (const [number, value] of [[101, 0], [100, 0], [6, range]]) r.send(cc(0, number, value));
    r.send(on(0, note));
    return r;
  };
  const registers = (r) => [r.reg(chReg(0xa0, 6)), r.reg(chReg(0xb0, 6))];
  const bent = (r, value) => {
    r.send(bend(0, value));
    return registers(r);
  };
  /** What the chip plays, in F-number units of block 0. */
  const frequency = ([lo, hi]) => (((hi & 3) << 8) | lo) * 2 ** ((hi >> 2) & 7);

  test('a full bend at range 12 is an octave either way, and at range 0 nothing', () => {
    const r = held(60, 12);
    const [lo, hi] = registers(r);
    assert.deepEqual(bent(r, 8191), [lo, hi + 4]);
    assert.deepEqual(bent(r, -8192), [lo, hi - 4]);
    assert.deepEqual(bent(held(60, 0), 8191), [lo, hi]);
  });

  test('a range change moves a bent note at once', () => {
    const r = held(60, 2);
    r.send(bend(0, 8191));
    r.send(cc(0, 6, 12));
    assert.deepEqual(registers(r), registers(held(72, 2)));
  });

  for (const note of [0, 60, 127]) {
    for (const octave of [3, -4]) {
      test(`never steps down in frequency while a bend rises at range 24: note ${note}, octave ${octave}`, () => {
        const r = held(note, 24, octave);
        let last = 0;
        for (let value = -8192; value <= 8191; value += 8) {
          const now = frequency(bent(r, value));
          assert.ok(now >= last, `bend ${value}: ${now} after ${last}`);
          last = now;
        }
        assert.ok(last > frequency(bent(r, -8192)));
      });
    }
  }

  test('a note over the chip\'s top drops its octaves without the bend, which then stops at F-number 1023 of block 7', () => {
    const r = held(120, 24);
    assert.deepEqual(registers(r), [0xb2, 0x3e]);
    assert.deepEqual(bent(r, 8191), [0xff, 0x3f]);
    assert.deepEqual(bent(r, -8192), [0xb2, 0x36], 'two octaves under the note as it sounds');
  });

  test('a bend that crosses the top holds there instead of jumping down an octave', () => {
    const r = held(113, 2);
    assert.equal((registers(r)[1] >> 2) & 7, 7);
    assert.deepEqual(bent(r, 8191), [0xff, 0x3f]);
  });

  test('a full bend down on note 0 halves the F-number into block 0', () => {
    const r = held(0, 24, -4);
    const [lo, hi] = bent(r, -8192);
    assert.deepEqual([(hi >> 2) & 7, frequency([lo, hi]) > 0], [0, true]);
  });
});

describe('the start image', () => {
  const image = createRegisterModel({ programs: BANK }).image();

  test("is fm_init's: OPL3 mode on, no pairs, every TL at 3Fh, every other operator and channel register 0", () => {
    assert.deepEqual([image[0x105], image[0x104], image[0x01], image[0x08], image[0xbd]], [0x01, 0x00, 0x20, 0x00, 0x00]);
    for (const bank of [0, 0x100]) {
      for (let i = 0; i < 0x16; i++) {
        assert.equal(image[bank + 0x40 + i], 0x3f, `40h+${i}`);
        for (const base of [0x20, 0x60, 0x80, 0xe0]) assert.equal(image[bank + base + i], 0, `${base}+${i}`);
      }
      for (const base of [0xa0, 0xb0, 0xc0]) for (let i = 0; i < 9; i++) assert.equal(image[bank + base + i], 0);
    }
  });

  test('is a copy each time', () => {
    const regs = createRegisterModel({ programs: BANK });
    regs.image()[0x105] = 0xff;
    assert.equal(regs.image()[0x105], 0x01);
  });
});

describe('a two-op note', () => {
  const struck = (message, setup = () => {}) => {
    const r = rig();
    setup(r);
    r.send(message);
    return r;
  };

  test('writes its pitch at no bend: note 60 is F-number 690 (B2h) at block 3, and the key goes on', () => {
    const r = struck(on(GRAND_PIANO, 60, 127));
    assert.deepEqual([r.reg(chReg(0xa0, 6)), r.reg(chReg(0xb0, 6))], [0xb2, 0x2e]);
  });

  test('bends a whole tone either way at the extremes of the wheel', () => {
    const up = struck(on(GRAND_PIANO, 60, 127), (r) => r.send(bend(GRAND_PIANO, 8191)));
    assert.deepEqual([up.reg(chReg(0xa0, 6)), up.reg(chReg(0xb0, 6))], [0x06, 0x2f]);
    const down = struck(on(GRAND_PIANO, 60, 127), (r) => r.send(bend(GRAND_PIANO, -8192)));
    assert.deepEqual([down.reg(chReg(0xa0, 6)), down.reg(chReg(0xb0, 6))], [0x67, 0x2e]);
  });

  test('a bend moves a sounding note, keeping its key bit, and a fading note keeps it off', () => {
    const r = rig();
    r.send(on(GRAND_PIANO, 60));
    r.send(bend(GRAND_PIANO, 8191));
    assert.deepEqual([r.reg(chReg(0xa0, 6)), r.reg(chReg(0xb0, 6))], [0x06, 0x2f]);
    r.send(off(GRAND_PIANO, 60));
    assert.equal(r.reg(chReg(0xb0, 6)), 0x0f);
    r.send(bend(GRAND_PIANO, 0));
    assert.deepEqual([r.reg(chReg(0xa0, 6)), r.reg(chReg(0xb0, 6))], [0xb2, 0x0e]);
  });

  test('octave -1 sounds an octave down, and a pitch below block 0 halves the F-number into block 0', () => {
    const octave = struck(on(SUB_BASS, 60));
    assert.deepEqual([octave.reg(chReg(0xa0, 6)), octave.reg(chReg(0xb0, 6))], [0xb2, 0x2a]);
    const low = struck(on(SUB_BASS, 30));
    assert.deepEqual([low.reg(chReg(0xa0, 6)), low.reg(chReg(0xb0, 6))], [0xe8, 0x21]);
  });

  test('a pitch above block 7 stays at block 7, and a bend past 1023 doubles the block', () => {
    const high = struck(on(15, 120));
    assert.deepEqual([high.reg(chReg(0xa0, 6)), high.reg(chReg(0xb0, 6))], [0xb2, 0x3e]);
    const carried = struck(on(GRAND_PIANO, 54), (r) => r.send(bend(GRAND_PIANO, 3904)));
    assert.deepEqual([carried.reg(chReg(0xa0, 6)), carried.reg(chReg(0xb0, 6)) & ~KEY_ON], [0x04, 0x0e]);
  });

  test('writes every operator register and C0h with the pan bits', () => {
    const r = struck(on(GRAND_PIANO, 60, 127));
    const at = (base, op) => r.reg(opReg(base, 6, op));
    assert.deepEqual([at(0x20, 0), at(0x20, 1)], [0x11, 0x11]);
    assert.deepEqual([at(0x60, 0), at(0x60, 1)], [0xf6, 0xf4]);
    assert.deepEqual([at(0x80, 0), at(0x80, 1)], [0x76, 0xb6]);
    assert.deepEqual([at(0xe0, 0), at(0xe0, 1)], [0, 0]);
    assert.equal(at(0x40, 0), 0x80 | (63 - 40), 'the modulator keeps its level, with KSL 1 as bits 7-6 = 2');
    assert.equal(r.reg(chReg(0xc0, 6)), 0x30 | (3 * 2));
  });

  test("attenuates the carrier by velocity, volume and expression, and never past TL 63", () => {
    const loud = struck(on(GRAND_PIANO, 60, 127));
    assert.equal(loud.reg(opReg(0x40, 6, 1)), 0x80 | 6, 'velocity 127 and expression 127 cost nothing; volume 100 costs 6');
    const soft = struck(on(GRAND_PIANO, 60, 20));
    assert.equal(soft.reg(opReg(0x40, 6, 1)), 0x80 | (43 + 6), 'velocity 20 costs 43');
    const capped = struck(on(GRAND_PIANO, 60, 1), (r) => r.send(cc(GRAND_PIANO, 11, 0)));
    assert.equal(capped.reg(opReg(0x40, 6, 1)), 0x80 | 63, '63 + 6 + 63 is capped at 63, keeping the KSL bits');
  });

  test('a FM sound attenuates its second operator only; an AM sound both', () => {
    const fm = struck(on(GRAND_PIANO, 60, 1));
    assert.equal(fm.reg(opReg(0x40, 6, 0)), 0x80 | (63 - 40));
    const am = struck(on(ORGAN, 60, 1));
    assert.equal(am.reg(opReg(0x40, 6, 0)), 63, 'TL 13 plus 69 is capped: the first operator of an AM sound is heard too');
  });

  test('a note struck again rewrites only the carrier level and the pitch', () => {
    const r = rig();
    r.send(on(GRAND_PIANO, 60, 127));
    const before = Uint8Array.from(r.regs.image());
    const events = r.send(on(GRAND_PIANO, 60, 20));
    assert.equal(events[0].cause, 0, 'a reuse');
    const after = r.regs.image();
    const changed = [...after.keys()].filter((i) => after[i] !== before[i]);
    assert.deepEqual(changed, [opReg(0x40, 6, 1)]);
    assert.equal(after[opReg(0x40, 6, 1)], 0x80 | (43 + 6));
    r.send(off(GRAND_PIANO, 60));
    r.send(on(GRAND_PIANO, 60, 20));
    assert.equal(r.reg(chReg(0xb0, 6)) & KEY_ON, KEY_ON, 'the key goes on again');
  });

  test('releases with the key off and nothing else', () => {
    const r = rig();
    r.send(on(GRAND_PIANO, 60));
    const before = Uint8Array.from(r.regs.image());
    r.send(off(GRAND_PIANO, 60));
    const after = r.regs.image();
    assert.deepEqual([...after.keys()].filter((i) => after[i] !== before[i]), [chReg(0xb0, 6)]);
    assert.equal(after[chReg(0xb0, 6)], before[chReg(0xb0, 6)] & ~KEY_ON);
  });
});

describe('a four-op note', () => {
  const strings = () => {
    const r = rig();
    r.send(on(WARM_STRINGS, 60, 127));
    return r;
  };

  test('writes operators 1 and 2 on its first voice and 3 and 4 on the partner, and sets its pair bit', () => {
    const r = strings();
    const at = (base, v, op) => r.reg(opReg(base, v, op));
    assert.equal(r.reg(0x104), 0x01);
    assert.deepEqual([at(0x20, 0, 0), at(0x20, 0, 1), at(0x20, 3, 0), at(0x20, 3, 1)], [0x61, 0x61, 0x22, 0x61]);
    assert.deepEqual([at(0x60, 0, 0), at(0x60, 0, 1), at(0x60, 3, 0), at(0x60, 3, 1)], [0x72, 0x83, 0x83, 0x82]);
    assert.deepEqual([at(0x80, 0, 0), at(0x80, 0, 1), at(0x80, 3, 0), at(0x80, 3, 1)], [0x24, 0x34, 0x35, 0x14]);
  });

  test('attenuates the heard operators 1 and 4, by volume 100 alone', () => {
    const r = strings();
    const at = (base, v, op) => r.reg(opReg(base, v, op));
    assert.deepEqual([at(0x40, 0, 0), at(0x40, 0, 1), at(0x40, 3, 0), at(0x40, 3, 1)], [0x12 + 6, 0x23, 0x21, 0x05 + 6]);
  });

  test("writes each voice's C0h: the feedback and first connection on the first, the second connection on the partner", () => {
    const r = strings();
    assert.deepEqual([r.reg(chReg(0xc0, 0)), r.reg(chReg(0xc0, 3))], [0x30 | (2 * 2 + 1), 0x30]);
  });

  test("writes the pitch on the first voice only, leaving the partner's A0h and B0h alone", () => {
    const r = strings();
    assert.deepEqual([r.reg(chReg(0xa0, 0)), r.reg(chReg(0xb0, 0))], [0xb2, 0x2e]);
    assert.deepEqual([r.reg(chReg(0xa0, 3)), r.reg(chReg(0xb0, 3))], [0, 0]);
  });

  test('a pan change reaches both voices, and the first voice alone is bent', () => {
    const r = strings();
    r.send(cc(WARM_STRINGS, 10, 0));
    assert.deepEqual([r.reg(chReg(0xc0, 0)), r.reg(chReg(0xc0, 3))], [0x10 | 5, 0x10]);
    r.send(bend(WARM_STRINGS, 8191));
    assert.deepEqual([r.reg(chReg(0xa0, 0)), r.reg(chReg(0xa0, 3))], [0x06, 0]);
  });

  test('a two-op note on a pair voice clears the pair bit; the partner stays as the four-op note left it', () => {
    const q = rig();
    for (let i = 0; i < 6; i++) q.send(on(GRAND_PIANO, 30 + i));
    q.send(on(WARM_STRINGS, 60));
    assert.equal(q.reg(0x104), 0x01);
    q.send(off(WARM_STRINGS, 60));
    q.model.free(0);
    const events = q.send(on(GRAND_PIANO, 70));
    assert.equal(events[0].voice, 0);
    assert.equal(q.reg(0x104), 0x00);
    assert.equal(q.reg(chReg(0xc0, 0)), 0x30 | (3 * 2));
  });
});

describe('a steal and a cut', () => {
  test('a stolen voice ends as the new note leaves it, not damped', () => {
    const r = rig();
    fill(r, 18);
    const events = r.send(on(ORGAN, 90));
    assert.deepEqual(events.map((e) => e.kind), [4, 1]);
    const v = events[1].voice;
    assert.deepEqual([r.reg(opReg(0x80, v, 0)), r.reg(opReg(0x80, v, 1))], [0x06, 0x06], "the organ's release rate, not the damp's");
    assert.equal(r.reg(chReg(0xb0, v)) & KEY_ON, KEY_ON);
  });

  test('CC 120 damps every voice of the cut note: the fastest release, then key off', () => {
    const r = rig();
    r.send(on(GRAND_PIANO, 60));
    r.send(cc(GRAND_PIANO, 120, 0));
    assert.deepEqual([r.reg(opReg(0x80, 6, 0)), r.reg(opReg(0x80, 6, 1))], [0x7f, 0xbf]);
    assert.equal(r.reg(chReg(0xb0, 6)) & KEY_ON, 0);
  });

  test('a two-op note taking a four-op note leaves the partner damped', () => {
    const r = rig();
    r.send(on(WARM_STRINGS, 60));
    for (let i = 0; i < 16; i++) r.send(on(GRAND_PIANO, 30 + i));
    const events = r.send(on(GRAND_PIANO, 99));
    assert.deepEqual(events.map((e) => [e.kind, e.shape]), [[4, SHAPE_FOUR], [1, 0]]);
    assert.equal(r.reg(0x104), 0x00);
    assert.deepEqual([r.reg(opReg(0x80, 3, 0)) & 0x0f, r.reg(opReg(0x80, 3, 1)) & 0x0f], [0x0f, 0x0f]);
    assert.equal(r.reg(chReg(0xb0, 3)) & KEY_ON, 0);
  });

  test('a sensing timeout keys off every held note, through the batch with no message', () => {
    const r = rig();
    r.send(on(GRAND_PIANO, 60));
    r.send(on(WARM_STRINGS, 62));
    r.send({ kind: 'realtime', status: 0xfe, d0: 0, d1: 0 });
    r.regs.step(null, r.model.sensingTimeout(), r.model);
    assert.deepEqual([r.reg(chReg(0xb0, 6)) & KEY_ON, r.reg(chReg(0xb0, 0)) & KEY_ON], [0, 0]);
  });
});

describe('controllers', () => {
  test('a pan change rewrites the output bits of a fading voice, keeping feedback and connection', () => {
    const r = rig();
    r.send(on(GRAND_PIANO, 60));
    r.send(off(GRAND_PIANO, 60));
    const c0 = chReg(0xc0, 6);
    assert.equal(r.reg(c0), 0x36);
    r.send(cc(GRAND_PIANO, 10, 0));
    assert.equal(r.reg(c0), 0x16);
    r.send(cc(GRAND_PIANO, 10, 127));
    assert.equal(r.reg(c0), 0x26);
    r.send(cc(GRAND_PIANO, 10, 64));
    assert.equal(r.reg(c0), 0x36);
  });

  test('volume and expression rewrite the carrier level of a held or fading voice', () => {
    const r = rig();
    r.send(on(GRAND_PIANO, 60, 127));
    r.send(cc(GRAND_PIANO, 7, 127));
    assert.equal(r.reg(opReg(0x40, 6, 1)), 0x80);
    r.send(off(GRAND_PIANO, 60));
    r.send(cc(GRAND_PIANO, 11, 64));
    assert.equal(r.reg(opReg(0x40, 6, 1)), 0x80 | 16);
  });

  test('a free voice is not refreshed, and a free does not write', () => {
    const r = rig();
    r.send(on(GRAND_PIANO, 60));
    r.send(off(GRAND_PIANO, 60));
    r.model.free(6);
    const before = Uint8Array.from(r.regs.image());
    r.send(cc(GRAND_PIANO, 10, 0));
    r.send(cc(GRAND_PIANO, 7, 0));
    r.send(bend(GRAND_PIANO, 100));
    assert.deepEqual(r.regs.image(), before);
  });

  test('another part, sustain and unlisted controllers write nothing', () => {
    const r = rig();
    r.send(on(GRAND_PIANO, 60));
    const before = Uint8Array.from(r.regs.image());
    for (const m of [cc(1, 7, 0), cc(1, 10, 0), bend(1, 4000), cc(GRAND_PIANO, 64, 127), cc(GRAND_PIANO, 1, 90), cc(GRAND_PIANO, 102, 3), cc(GRAND_PIANO, 0, 2), cc(GRAND_PIANO, 32, 1), channel(0xd0, 20)]) r.send(m);
    assert.deepEqual(r.regs.image(), before);
  });

  test('CC 121 puts the pitch and the level back, and leaves the pan', () => {
    const r = rig();
    r.send(on(GRAND_PIANO, 60, 127));
    r.send(cc(GRAND_PIANO, 11, 0));
    r.send(bend(GRAND_PIANO, 8191));
    r.send(cc(GRAND_PIANO, 10, 0));
    assert.deepEqual([r.reg(chReg(0xa0, 6)), r.reg(opReg(0x40, 6, 1))], [0x06, 0x80 | 63]);
    r.send(cc(GRAND_PIANO, 121, 0));
    assert.deepEqual([r.reg(chReg(0xa0, 6)), r.reg(chReg(0xb0, 6)), r.reg(opReg(0x40, 6, 1))], [0xb2, 0x2e, 0x80 | 6]);
    assert.equal(r.reg(chReg(0xc0, 6)), 0x10 | 6);
  });
});

describe('describeRegister', () => {
  test('names the voice, operator and register of an operator register, from either bank', () => {
    assert.equal(describeRegister(0x143), '143h (voice 9, second operator, 40h)');
    assert.equal(describeRegister(0x020), '020h (voice 0, first operator, 20h)');
    assert.equal(describeRegister(0x035), '035h (voice 8, second operator, 20h)');
    assert.equal(describeRegister(0x1f5), '1F5h (voice 17, second operator, E0h)');
  });

  test('names the voice of a channel register, and the chip-wide ones', () => {
    assert.equal(describeRegister(0x1b2), '1B2h (voice 11, B0h)');
    assert.equal(describeRegister(0x0a0), '0A0h (voice 0, A0h)');
    assert.equal(describeRegister(0x0c8), '0C8h (voice 8, C0h)');
    assert.equal(describeRegister(0x104), '104h (four-op pairs)');
    assert.match(describeRegister(0x105), /^105h \(/);
  });

  test('gives only the number of one that is none of those', () => {
    for (const reg of [0x006, 0x026, 0x02f, 0x0e6, 0x1f7, 0x0bf]) assert.equal(describeRegister(reg), `${reg.toString(16).toUpperCase().padStart(3, '0')}h`);
  });

  test('gives every operator register its own voice and operator, 18 voices by 2 operators by 5 registers', () => {
    const seen = new Set();
    for (let v = 0; v < 18; v++) {
      for (const op of [0, 1]) {
        for (const base of [0x20, 0x40, 0x60, 0x80, 0xe0]) {
          const reg = opReg(base, v, op);
          assert.ok(describeRegister(reg).includes(`(voice ${v}, ${op ? 'second' : 'first'} operator, ${base.toString(16).toUpperCase()}h)`), describeRegister(reg));
          seen.add(reg);
        }
      }
    }
    assert.equal(seen.size, 180);
  });
});

describe('a fixed-pitch program', () => {
  const fixed = (change = {}) => BANK.map(() => ({ ...PIANO, fixed: 60, ...change }));
  /** A0h and B0h of the first voice a note-on of `key` takes, after the `before` messages. */
  const struck = (programs, key, ...before) => {
    const r = rig(programs);
    for (const message of before) r.send(message);
    r.send(on(GRAND_PIANO, key, 127));
    return [r.reg(chReg(0xa0, 6)), r.reg(chReg(0xb0, 6))];
  };

  test('plays its own note on every key, whatever its octave', () => {
    const middle = struck(BANK, 60);
    assert.deepEqual([struck(fixed(), 30), struck(fixed(), 90), struck(fixed({ octave: 2 }), 90)], [middle, middle, middle]);
  });

  test('still bends', () => {
    const up = bend(GRAND_PIANO, 4096);
    assert.deepEqual(struck(fixed(), 30, up), struck(BANK, 60, up));
    assert.notDeepEqual(struck(fixed(), 30, up), struck(fixed(), 30));
  });

  test("still adds a layer's interval and detune", () => {
    const [layer] = PIANO.layers;
    const moved = [{ ...layer, interval: 12, detune: 16 }];
    assert.deepEqual(struck(fixed({ layers: moved }), 30), struck(BANK.map((p) => ({ ...p, layers: moved })), 60));
  });

  test('keeps two keys as two notes on their own voices', () => {
    const r = rig(fixed());
    const [first] = r.send(on(GRAND_PIANO, 30));
    const [second] = r.send(on(GRAND_PIANO, 90));
    assert.notEqual(first.voice, second.voice);
    assert.deepEqual([r.reg(chReg(0xa0, first.voice)), r.reg(chReg(0xb0, first.voice))], [r.reg(chReg(0xa0, second.voice)), r.reg(chReg(0xb0, second.voice))]);
    assert.ok(r.reg(chReg(0xb0, second.voice)) & KEY_ON);
  });
});

describe('the pitch lift', () => {
  /** A0h and B0h of `note` on part 0 once its program has `octave` and the part is bent by `value`. */
  const pitch = (octave, note, value) => {
    const programs = BANK.map((p) => ({ ...p, octave }));
    const regs = createRegisterModel({ programs });
    const model = createModel({ shapes: programs.map(programShape) });
    for (const msg of [bend(GRAND_PIANO, value), on(GRAND_PIANO, note)]) regs.step(msg, model.message(msg, firstCandidate), model);
    return [regs.image()[chReg(0xa0, 6)], regs.image()[chReg(0xb0, 6)]];
  };

  test('octave -4 with note 0 and a full bend down halves the F-number into block 0', () => {
    assert.deepEqual(pitch(-4, 0, -8192), [0x0a, KEY_ON]);
  });

  test('octave +3 with note 127 and a full bend up stays at block 7', () => {
    assert.deepEqual(pitch(3, 127, 8191), [0x44, KEY_ON | 0x1e]);
  });

  test('an octave moves a note by 12 semitones: the same F-number one block away', () => {
    const [lo, hi] = pitch(0, 60, 0);
    assert.deepEqual(pitch(1, 60, 0), [lo, hi + 4]);
    assert.deepEqual(pitch(-1, 60, 0), [lo, hi - 4]);
  });

  test('registers are what the lift of 24 gave for octave 0 or -1: every note with no bend, and every bend under the chip\'s top', () => {
    const FNUM = [690, 731, 774, 820, 869, 921, 975, 517, 547, 580, 615, 651];
    const growth = (i) => Math.round(2 ** (i / 384) * 32768);
    /** The F-number and block before the block is held to the chip's range. */
    const unheld = (note, transpose, value) => {
      const p = (note + transpose + 24) * 32 + Math.floor((value + 8192 + 64) / 128) - 64;
      const semi = Math.floor(p / 32);
      const key = semi % 12;
      let block = Math.floor(semi / 12) - (key < 7 ? 4 : 3);
      let f = (FNUM[key] * growth(p % 32) + 16384) >> 15;
      if (f > 1023) {
        f = (f + 1) >> 1;
        block++;
      }
      return [f, block];
    };
    const old = (note, transpose, value) => {
      let [f, block] = unheld(note, transpose, value);
      if (block > 7) block = 7;
      else if (block < 0) {
        f = (f + (1 << (-block - 1))) >> -block;
        block = 0;
      }
      return [f & 0xff, KEY_ON | (block << 2) | (f >> 8)];
    };
    for (const [octave, transpose] of [[0, 0], [-1, -12]]) {
      for (let note = 0; note < 128; note++) {
        for (const value of [-8192, -1000, 0, 777, 8191]) {
          // Over the top a bend now stops there, and a note already over it drops its octaves before it bends.
          if (value && Math.max(unheld(note, transpose, 0)[1], unheld(note, transpose, value)[1]) > 7) continue;
          assert.deepEqual(pitch(octave, note, value), old(note, transpose, value), `${octave} ${note} ${value}`);
        }
      }
    }
  });
});

describe('a program edit', () => {
  /** The program of `part` with `change` applied. */
  const edited = (part, change) => {
    const program = cloneProgram(BANK[part]);
    change(program);
    return program;
  };
  const opRegs = (r, v) => OP_BASES.flatMap((base) => [r.reg(opReg(base, v, 0)), r.reg(opReg(base, v, 1))]);
  const voiceRegs = (r, v) => [...opRegs(r, v), r.reg(chReg(0xa0, v)), r.reg(chReg(0xb0, v)), r.reg(chReg(0xc0, v))];
  /** The registers that differ between two images, as text. */
  const changed = (before, after) => [...after.keys()].filter((i) => after[i] !== before[i]).map(describeRegister);

  /** Part 0 panned left and bent, with a fading note on voice 6, a sustained one on voice 7 and a held one on voice 8. */
  function chord() {
    const r = rig();
    r.send(cc(GRAND_PIANO, 7, 90));
    r.send(cc(GRAND_PIANO, 10, 0));
    r.send(bend(GRAND_PIANO, 2000));
    r.send(on(GRAND_PIANO, 67, 50));
    r.send(off(GRAND_PIANO, 67));
    r.send(cc(GRAND_PIANO, 64, 127));
    r.send(on(GRAND_PIANO, 64, 80));
    r.send(off(GRAND_PIANO, 64));
    r.send(on(GRAND_PIANO, 60, 110));
    return r;
  }
  const edit = (r, part, sound) => {
    r.regs.edit(part, sound, r.model);
  };

  test('with the shape unchanged rewrites every operator register and C0h of held, sustained and fading voices, keeping their key bits, pitch and level', () => {
    const r = chord();
    const before = r.regs.image();
    assert.equal(r.reg(opReg(0x40, 8, 0)), 0x80 | (63 - 40));
    edit(r, GRAND_PIANO, edited(GRAND_PIANO, (s) => { s.layers[0].op[0].OL = 20; s.layers[0].op[1].RR = 3; s.layers[0].fb = 6; s.layers[0].op[1].WAVE = 4; }));
    for (const v of [6, 7, 8]) {
      assert.equal(r.reg(opReg(0x40, v, 0)), 0x80 | (63 - 20), `voice ${v}: operator 1 level`);
      assert.equal(r.reg(opReg(0x80, v, 1)) & 0x0f, 3, `voice ${v}: operator 2 release`);
      assert.equal(r.reg(opReg(0xe0, v, 1)), 4, `voice ${v}: operator 2 wave`);
      assert.equal(r.reg(chReg(0xc0, v)), 0x10 | (6 * 2), `voice ${v}: C0h with the part's pan`);
      for (const reg of [opReg(0x40, v, 1), chReg(0xa0, v), chReg(0xb0, v)]) assert.equal(r.reg(reg), before[reg], `voice ${v}: ${describeRegister(reg)} is as it was`);
    }
    assert.deepEqual([6, 7, 8].map((v) => r.reg(chReg(0xb0, v)) & KEY_ON), [0, KEY_ON, KEY_ON]);
  });

  test('leaves a freed voice and another part alone', () => {
    const r = chord();
    r.send(on(1, 50));
    r.model.free(6);
    const before = r.regs.image();
    edit(r, GRAND_PIANO, edited(GRAND_PIANO, (s) => { s.layers[0].op[0].OL = 20; }));
    const touched = changed(before, r.regs.image());
    assert.equal(touched.length, 2, touched.join('; '));
    assert.ok(touched.every((text) => /voice [78],/.test(text)), touched.join('; '));
  });

  test('an octave edit moves the pitch of every voice one block and keeps its key bit', () => {
    const r = chord();
    const before = [6, 7, 8].map((v) => [r.reg(chReg(0xa0, v)), r.reg(chReg(0xb0, v))]);
    edit(r, GRAND_PIANO, edited(GRAND_PIANO, (s) => { s.octave = 1; }));
    [6, 7, 8].forEach((v, i) => {
      assert.equal(r.reg(chReg(0xa0, v)), before[i][0], `voice ${v}: F-number`);
      assert.equal(r.reg(chReg(0xb0, v)), before[i][1] + 4, `voice ${v}: one block up, key bit as it was`);
    });
  });

  test("rewrites a four-op note's second voice too, and its pitch on the first voice only", () => {
    const r = rig();
    r.send(on(WARM_STRINGS, 60, 127));
    const second = [r.reg(chReg(0xa0, 3)), r.reg(chReg(0xb0, 3))];
    edit(r, WARM_STRINGS, edited(WARM_STRINGS, (s) => { s.layers[0].op[2].OL = 10; s.layers[0].op[3].WAVE = 6; s.octave = -1; }));
    assert.equal(r.reg(opReg(0x40, 3, 0)), 63 - 10, 'operator 3 level');
    assert.equal(r.reg(opReg(0xe0, 3, 1)), 6, 'operator 4 wave');
    assert.deepEqual([r.reg(chReg(0xa0, 3)), r.reg(chReg(0xb0, 3))], second, "the second voice's pitch is left alone");
    assert.deepEqual([r.reg(chReg(0xa0, 0)), r.reg(chReg(0xb0, 0))], [0xb2, 0x2a], 'the first voice is an octave down, key on');
  });

  /** `chord()` switched to four operators: its sustained and held notes are released with OFF edit, and nothing else changes. */
  function switched() {
    const r = chord();
    const sound = edited(GRAND_PIANO, (s) => setOps(s.layers[0], 4));
    r.regs.step(cc(GRAND_PIANO, 103, 8), r.model.edit(GRAND_PIANO, SHAPE_FOUR), r.model);
    r.regs.edit(GRAND_PIANO, sound, r.model);
    return { r, sound };
  }

  test('a switch of shape writes nothing but the key-offs of the notes it releases', () => {
    const r = chord();
    const before = r.regs.image();
    const sound = edited(GRAND_PIANO, (s) => setOps(s.layers[0], 4));
    r.regs.step(cc(GRAND_PIANO, 103, 8), r.model.edit(GRAND_PIANO, SHAPE_FOUR), r.model);
    r.regs.edit(GRAND_PIANO, sound, r.model);
    const after = r.regs.image();
    assert.deepEqual(changed(before, after), [describeRegister(chReg(0xb0, 7)), describeRegister(chReg(0xb0, 8))]);
    assert.deepEqual([7, 8].map((v) => after[chReg(0xb0, v)] & KEY_ON), [0, 0]);
  });

  test('a note fading in the old shape is skipped by the refreshes of controllers and by a later edit, and the new note follows them', () => {
    const { r, sound } = switched();
    r.send(on(GRAND_PIANO, 72));
    const old = [6, 7, 8].map((v) => voiceRegs(r, v));
    for (const msg of [cc(GRAND_PIANO, 7, 20), cc(GRAND_PIANO, 10, 127), bend(GRAND_PIANO, -3000), cc(GRAND_PIANO, 121, 0)]) r.send(msg);
    sound.layers[0].op[0].OL = 10;
    edit(r, GRAND_PIANO, sound);
    assert.deepEqual([6, 7, 8].map((v) => voiceRegs(r, v)), old);
    assert.equal(r.reg(opReg(0x40, 0, 0)), 0x80 | (63 - 10), 'the new four-op note took the edit');
    assert.equal(r.reg(chReg(0xc0, 0)) & 0x30, 0x20, 'and the pan');
  });

  test('a switch back makes the old shape match again, and those notes follow the sound once more', () => {
    const { r } = switched();
    r.send(on(GRAND_PIANO, 72));
    const four = voiceRegs(r, 0);
    r.regs.step(cc(GRAND_PIANO, 103, 9), r.model.edit(GRAND_PIANO, 0), r.model);
    r.regs.edit(GRAND_PIANO, cloneProgram(BANK[GRAND_PIANO]), r.model);
    r.send(cc(GRAND_PIANO, 7, 20));
    assert.equal(r.reg(opReg(0x40, 8, 1)), 0x80 | (3 + 43), 'voice 8 again: velocity 110 costs 3, volume 20 costs 43');
    assert.deepEqual(voiceRegs(r, 0).slice(0, 8), four.slice(0, 8), 'the four-op note, now in the old shape, is left alone');
  });

  test('a switch back to a different two-op sound rewrites the notes still fading, so a note-on for one of their keys sounds the new sound', () => {
    const { r, sound } = switched();
    sound.layers[0].op[0].OL = 10;
    edit(r, GRAND_PIANO, sound);
    const back = edited(GRAND_PIANO, (s) => { s.layers[0].op[0].OL = 20; s.layers[0].op[1].RR = 3; s.layers[0].fb = 6; s.layers[0].op[1].WAVE = 4; });
    r.regs.step(cc(GRAND_PIANO, 103, 9), r.model.edit(GRAND_PIANO, 0), r.model);
    r.regs.edit(GRAND_PIANO, back, r.model);
    const check = (label) => {
      for (const v of [6, 7, 8]) {
        assert.equal(r.reg(opReg(0x40, v, 0)), 0x80 | (63 - 20), `${label}, voice ${v}: operator 1 level`);
        assert.equal(r.reg(opReg(0x80, v, 1)) & 0x0f, 3, `${label}, voice ${v}: operator 2 release`);
        assert.equal(r.reg(opReg(0xe0, v, 1)), 4, `${label}, voice ${v}: operator 2 wave`);
        assert.equal(r.reg(chReg(0xc0, v)), 0x10 | (6 * 2), `${label}, voice ${v}: C0h with the part's pan`);
      }
    };
    check('after the switch back');
    assert.deepEqual([6, 7, 8].map((v) => r.reg(chReg(0xb0, v)) & KEY_ON), [0, 0, 0], 'the keys stay off');
    const events = r.send(on(GRAND_PIANO, 64, 80));
    assert.equal(events[0].cause, 0, 'key 64 was still fading: the same voice sounds again');
    assert.equal(r.reg(chReg(0xb0, 7)) & KEY_ON, KEY_ON);
    check('after the note-on');
  });
});

describe('a layered note', () => {
  /** `change` applied to a second layer on every part of the bank named in `parts`. */
  const bank = (parts, change = () => {}) => BANK.map((program, part) => {
    if (!parts.includes(part)) return program;
    const two = addLayer(cloneProgram(program));
    two.layers[1].detune = 0;
    change(two.layers[1], two);
    return two;
  });
  const pitchOf = (r, v) => [r.reg(chReg(0xa0, v)), r.reg(chReg(0xb0, v))];
  const released = (r, v) => [0, 1].map((o) => r.reg(opReg(0x80, v, o)) & 0x0f);

  test('writes each layer on its own voices, with its own operators and pitch', () => {
    const r = rig(bank([GRAND_PIANO], (second) => {
      second.interval = 12;
      second.op[0].OL = 30;
    }));
    r.send(on(GRAND_PIANO, 60, 127));
    assert.deepEqual([pitchOf(r, 6), pitchOf(r, 7)], [[0xb2, 0x2e], [0xb2, 0x32]], 'layer 2 an octave up, one block');
    assert.deepEqual([r.reg(opReg(0x40, 6, 0)), r.reg(opReg(0x40, 7, 0))], [0x80 | (63 - 40), 0x80 | (63 - 30)]);
    assert.deepEqual([r.reg(chReg(0xc0, 6)), r.reg(chReg(0xc0, 7))], [0x36, 0x36]);
  });

  test('the detune is in the same steps as the bend: 16 of them raise a note as a bend of half a semitone does', () => {
    const detuned = rig(bank([GRAND_PIANO], (second) => { second.detune = 16; }));
    detuned.send(on(GRAND_PIANO, 60, 127));
    const bent = rig();
    bent.send(bend(GRAND_PIANO, 2048));
    bent.send(on(GRAND_PIANO, 60, 127));
    assert.deepEqual(pitchOf(detuned, 7), pitchOf(bent, 6));
    assert.deepEqual(pitchOf(detuned, 6), [0xb2, 0x2e], 'layer 1 is not moved');
  });

  test('a layer reaches both ends of the range: the lowest pitch halves into block 0, the highest stays at block 7', () => {
    const at = (octave, note, value, interval, detune) => {
      const r = rig(bank([GRAND_PIANO], (second, program) => {
        program.octave = octave;
        second.interval = interval;
        second.detune = detune;
      }));
      r.send(bend(GRAND_PIANO, value));
      r.send(on(GRAND_PIANO, note, 127));
      return pitchOf(r, 7);
    };
    assert.deepEqual(at(-4, 0, -8192, -24, -16), [0x02, KEY_ON]);
    assert.deepEqual(at(3, 127, 8191, 24, 16), [0x55, KEY_ON | 0x1e]);
  });

  test('a bend, a level and a position reach both layers, on the pair of a four-op one too', () => {
    const r = rig(bank([GRAND_PIANO], (second) => { setOps(second, 4); }));
    const events = r.send(on(GRAND_PIANO, 60, 127));
    assert.deepEqual([events[0].voice, events[0].voice2, events[0].shape], [6, 0, SHAPE_LAYERED | (SHAPE_FOUR << 1)]);
    assert.equal(r.reg(0x104), 0x01);
    r.send(cc(GRAND_PIANO, 10, 0));
    assert.deepEqual([6, 0, 3].map((v) => r.reg(chReg(0xc0, v)) & 0x30), [0x10, 0x10, 0x10]);
    r.send(bend(GRAND_PIANO, 8191));
    assert.deepEqual([pitchOf(r, 6), pitchOf(r, 0)], [[0x06, 0x2f], [0x06, 0x2f]]);
    assert.deepEqual(pitchOf(r, 3), [0, 0], "the partner's pitch is left alone");
    const before = [r.reg(opReg(0x40, 6, 1)), r.reg(opReg(0x40, 0, 1))];
    r.send(cc(GRAND_PIANO, 7, 20));
    assert.ok(r.reg(opReg(0x40, 6, 1)) > before[0] && r.reg(opReg(0x40, 0, 1)) > before[1], 'both heard operators get quieter');
    r.send(off(GRAND_PIANO, 60));
    assert.deepEqual([6, 0].map((v) => r.reg(chReg(0xb0, v)) & KEY_ON), [0, 0]);
  });

  test('a cut note is damped on every voice, and only the voices the new note takes are programmed again', () => {
    const r = rig(bank([GRAND_PIANO], (second) => { setOps(second, 4); }));
    r.send(on(GRAND_PIANO, 60));
    for (let i = 0; i < 15; i++) r.send(on(1, 30 + i));
    const events = r.send(on(1, 90));
    assert.deepEqual(events.map((e) => e.kind), [4, 1]);
    assert.equal(events[1].voice, 6);
    for (const v of [0, 3]) {
      assert.deepEqual(released(r, v), [0x0f, 0x0f], `voice ${v}: the fastest release`);
      assert.equal(r.reg(chReg(0xb0, v)) & KEY_ON, 0, `voice ${v}: key off`);
    }
    assert.deepEqual(released(r, 6), [0x06, 0x06], "the new note's release rate");
  });

  test('struck again rewrites both layers', () => {
    const r = rig(bank([GRAND_PIANO]));
    r.send(on(GRAND_PIANO, 60, 127));
    r.send(off(GRAND_PIANO, 60));
    const events = r.send(on(GRAND_PIANO, 60, 20));
    assert.equal(events[0].cause, 0);
    assert.deepEqual([6, 7].map((v) => [r.reg(opReg(0x40, v, 1)), r.reg(chReg(0xb0, v)) & KEY_ON]), [[0x80 | 49, KEY_ON], [0x80 | 49, KEY_ON]]);
  });

  test('a one-layer note fading after a layer was added is left alone, though it looks like layer 1 of the new notes', () => {
    const r = rig();
    r.send(on(GRAND_PIANO, 60));
    const program = addLayer(cloneProgram(PIANO));
    r.regs.step(cc(GRAND_PIANO, 103, 12), r.model.edit(GRAND_PIANO, programShape(program)), r.model);
    r.regs.edit(GRAND_PIANO, program, r.model);
    const old = [r.reg(opReg(0x40, 6, 1)), r.reg(chReg(0xa0, 6)), r.reg(chReg(0xc0, 6))];
    r.send(on(GRAND_PIANO, 72));
    for (const msg of [bend(GRAND_PIANO, 3000), cc(GRAND_PIANO, 7, 20), cc(GRAND_PIANO, 10, 0)]) r.send(msg);
    program.layers[0].fb = 7;
    r.regs.edit(GRAND_PIANO, program, r.model);
    assert.deepEqual([r.reg(opReg(0x40, 6, 1)), r.reg(chReg(0xa0, 6)), r.reg(chReg(0xc0, 6))], old);
    assert.deepEqual([7, 8].map((v) => r.reg(chReg(0xc0, v))), [0x10 | 14, 0x10 | 6], 'the new note follows: layer 1 has the new feedback');
  });
});

describe('the crossfader and the mutes', () => {
  /** The piano of this bank with a second two-op layer on part 0; `four` makes its first layer four-operator. */
  const layered = ({ four = false } = {}) => BANK.map((program, part) => {
    if (part !== GRAND_PIANO) return program;
    const two = addLayer(cloneProgram(program));
    if (four) setOps(two.layers[0], 4);
    return two;
  });
  const bits = (r, ...voices) => voices.map((v) => r.reg(chReg(0xc0, v)) & 0x30);
  const send = (r, part, ...controllers) => controllers.forEach(([number, value]) => r.send(cc(part, number, value)));
  /** Makes `program` part's, as SYNBLAST's scripted edit does. */
  const edit = (r, part, program) => {
    r.regs.step(cc(part, 103, 0), r.model.edit(part, programShape(program)), r.model);
    r.regs.edit(part, program, r.model);
  };

  test('the fading layer falls from 127 to nothing at the far end and never rises; both are full at 64', () => {
    const second = Array.from({ length: 128 }, (_, x) => fadeLevel(x, 1));
    const first = Array.from({ length: 128 }, (_, x) => fadeLevel(x, 0));
    assert.deepEqual([first[64], second[64], second[0], first[127]], [127, 127, 0, 0]);
    assert.ok(second.every((level, x) => x === 0 || level >= second[x - 1]));
    assert.ok(first.every((level, x) => x === 0 || level <= first[x - 1]));
    assert.ok(second.slice(64).every((level) => level === 127) && first.slice(0, 65).every((level) => level === 127));
  });

  test('CC 80 at 64 changes nothing, and elsewhere attenuates the far layer as channel volume or expression would', () => {
    const r = rig(layered());
    r.send(on(GRAND_PIANO, 60, 127));
    const centre = r.regs.image();
    send(r, GRAND_PIANO, [80, 64]);
    assert.deepEqual(r.regs.image(), centre);
    send(r, GRAND_PIANO, [80, 32]);
    const faded = r.reg(opReg(0x40, 7, 1));
    assert.equal(r.reg(opReg(0x40, 6, 1)), centre[opReg(0x40, 6, 1)], 'layer 1 keeps its level');
    send(r, GRAND_PIANO, [80, 64], [11, fadeLevel(32, 1)]);
    assert.equal(faded, r.reg(opReg(0x40, 7, 1)));
  });

  test('at the far end a layer has no output bits on any voice, held, sustained or fading, and a pan leaves it so', () => {
    const r = rig(layered({ four: true }));
    r.send(on(GRAND_PIANO, 60));
    r.send(off(GRAND_PIANO, 60));
    send(r, GRAND_PIANO, [64, 127]);
    r.send(on(GRAND_PIANO, 62));
    r.send(off(GRAND_PIANO, 62));
    r.send(on(GRAND_PIANO, 64));
    const first = [0, 3, 1, 4, 2, 5];
    const second = [6, 7, 8];
    send(r, GRAND_PIANO, [80, 127]);
    assert.deepEqual(bits(r, ...first), Array(6).fill(0));
    assert.deepEqual(bits(r, ...second), Array(3).fill(0x30));
    send(r, GRAND_PIANO, [10, 0]);
    assert.deepEqual(bits(r, ...first), Array(6).fill(0));
    assert.deepEqual(bits(r, ...second), Array(3).fill(0x10));
    send(r, GRAND_PIANO, [80, 126]);
    assert.deepEqual(bits(r, ...first), Array(6).fill(0x10), 'one step in from the end it sounds, at the position the part has now');
    send(r, GRAND_PIANO, [80, 0]);
    assert.deepEqual(bits(r, ...first, ...second), [...Array(6).fill(0x10), ...Array(3).fill(0)]);
  });

  test('a muted layer stays silent through pan, level, CC 121, a retrigger, a later note and an edit, until its own controller', () => {
    const programs = layered();
    const r = rig(programs);
    r.send(on(GRAND_PIANO, 60));
    send(r, GRAND_PIANO, [81, 127]);
    send(r, GRAND_PIANO, [10, 127], [7, 50], [121, 0]);
    r.send(on(GRAND_PIANO, 60));
    r.send(on(GRAND_PIANO, 62));
    const changed = cloneProgram(programs[GRAND_PIANO]);
    changed.layers[0].fb = 6;
    edit(r, GRAND_PIANO, changed);
    assert.deepEqual(bits(r, 6, 8), [0, 0]);
    assert.deepEqual(bits(r, 7, 15), [0x20, 0x20]);
    assert.equal(r.reg(chReg(0xc0, 6)) & 0x0f, 12, 'the edit still reached its feedback');
    send(r, GRAND_PIANO, [82, 127]);
    assert.deepEqual(bits(r, 6, 8, 7, 15), [0, 0, 0, 0], 'both muted is silence');
    send(r, GRAND_PIANO, [81, 0]);
    assert.deepEqual(bits(r, 6, 8, 7, 15), [0x20, 0x20, 0, 0]);
  });

  test('a one-layer part writes nothing for CC 80 and CC 82, and CC 81 silences it', () => {
    const r = rig();
    r.send(on(GRAND_PIANO, 60));
    const before = r.regs.image();
    send(r, GRAND_PIANO, [80, 0], [80, 127], [82, 127]);
    assert.deepEqual(r.regs.image(), before);
    send(r, GRAND_PIANO, [81, 127]);
    r.send(on(GRAND_PIANO, 62));
    assert.deepEqual(bits(r, 6, 7), [0, 0]);
  });

  /** A held layered note on voices 6 and 7 of part 0, then layer 2 removed: its voice 7 is left fading. */
  function removed(...controllers) {
    const r = rig(layered());
    r.send(on(GRAND_PIANO, 60));
    send(r, GRAND_PIANO, ...controllers);
    edit(r, GRAND_PIANO, PIANO);
    return r;
  }

  for (const [what, controller] of [['muted', [82, 127]], ['faded out', [80, 0]]]) {
    test(`a layer 2 removed while ${what} stays silent through every later pan, mute and crossfader message`, () => {
      const r = removed(controller);
      assert.deepEqual(bits(r, 6, 7), [0x30, 0]);
      for (const message of [[10, 0], [81, 127], [81, 0], [82, 127], [82, 0], [80, 0], [80, 127]]) {
        send(r, GRAND_PIANO, message);
        assert.equal(bits(r, 7)[0], 0, `after CC ${message.join(' ')}`);
      }
      assert.equal(bits(r, 6)[0], 0x10, 'layer 1 was muted and unmuted since, so its old note is back where the part is now');
    });
  }

  test('a layer 1 faded out when layer 2 is removed gets its output bits back, the crossfader centred, but its old note stays at full attenuation', () => {
    const r = removed([80, 127]);
    assert.deepEqual(bits(r, 6, 7), [0x30, 0x30]);
    assert.equal(r.reg(opReg(0x40, 6, 1)) & 0x3f, 63, "the carrier's level");
    assert.equal(r.model.parts()[GRAND_PIANO].xfade, 64);
  });

  test('a removed layer 2 that could be heard fades on; CC 81 silences it with the channel and never brings it back', () => {
    const r = removed();
    assert.deepEqual(bits(r, 6, 7), [0x30, 0x30]);
    send(r, GRAND_PIANO, [81, 127]);
    assert.deepEqual(bits(r, 6, 7), [0, 0]);
    send(r, GRAND_PIANO, [81, 0]);
    assert.deepEqual(bits(r, 6, 7), [0x30, 0]);
  });

  test('a channel muted on layer 1 that loses layer 2 is silent, the removed layer too', () => {
    const r = removed([81, 127]);
    assert.deepEqual(bits(r, 6, 7), [0, 0]);
  });

  test('a layer added again in the old notes\' shape brings their second voices back with it', () => {
    const r = removed([82, 127]);
    edit(r, GRAND_PIANO, addLayer(cloneProgram(PIANO)));
    assert.deepEqual(bits(r, 6, 7), [0x30, 0x30]);
    send(r, GRAND_PIANO, [82, 127], [82, 0]);
    assert.deepEqual(bits(r, 6, 7), [0x30, 0x30], 'they are layer 2 again');
  });

  test('a mute reaches a note fading in an old shape, which keeps its own position while it sounds', () => {
    const programs = layered();
    const r = rig(programs);
    r.send(on(GRAND_PIANO, 60));
    const switched = cloneProgram(programs[GRAND_PIANO]);
    setOps(switched.layers[1], 4);
    edit(r, GRAND_PIANO, switched);
    send(r, GRAND_PIANO, [10, 0], [81, 0]);
    assert.deepEqual(bits(r, 6, 7), [0x30, 0x30], 'neither the pan nor an unmute of a sounding voice moves it');
    send(r, GRAND_PIANO, [81, 127], [82, 127]);
    assert.deepEqual(bits(r, 6, 7), [0, 0]);
    send(r, GRAND_PIANO, [81, 0], [82, 0]);
    assert.deepEqual(bits(r, 6, 7), [0x10, 0x10]);
  });
});

describe("a program's response and level", () => {
  /** The piano with `change` made to it, on every part. */
  const pianos = (change = {}) => BANK.map(() => ({ ...cloneProgram(PIANO), ...change }));
  /** The carrier's total level of a note struck at `velocity` on voice 6, after `controllers` on its part. */
  function level(programs, velocity = 100, ...controllers) {
    const r = rig(programs);
    for (const [number, value] of controllers) r.send(cc(GRAND_PIANO, number, value));
    r.send(on(GRAND_PIANO, 60, velocity));
    return r.reg(opReg(0x40, 6, 1)) & 0x3f;
  }

  test('a gentle program takes half the dB a full one does for velocity, volume and expression', () => {
    // At 100 the full curve takes 6 steps (4.5 dB) and the gentle one 3; PIANO's carrier is at total level 0.
    assert.deepEqual([level(pianos()), level(pianos({ curve: 1 }))], [12, 6]);
    assert.deepEqual([level(pianos(), 127, [11, 100]), level(pianos({ curve: 1 }), 127, [11, 100])], [12, 6]);
    assert.deepEqual([level(pianos(), 127, [7, 127]), level(pianos({ curve: 1 }), 127, [7, 127])], [0, 0]);
  });

  test('the trim is added on either curve, and the sum stops at 63', () => {
    assert.deepEqual([level(pianos({ trim: 10 })), level(pianos({ curve: 1, trim: 10 }))], [22, 16]);
    assert.equal(level(pianos({ trim: 40 }), 10), 63);
    assert.equal(level(pianos({ curve: 1, trim: 40 }), 1), 63);
  });

  test('the crossfader stays on the full curve for a gentle program', () => {
    const r = rig(BANK.map(() => addLayer({ ...cloneProgram(PIANO), curve: 1 })));
    r.send(on(GRAND_PIANO, 60, 127));
    r.send(cc(GRAND_PIANO, 7, 127));
    r.send(cc(GRAND_PIANO, 80, 32));
    assert.equal(r.reg(opReg(0x40, 7, 1)) & 0x3f, ATT[fadeLevel(32, 1)]);
  });

  test('an edit, and a layer added, keep them', () => {
    const r = rig(pianos({ curve: 1, trim: 10 }));
    r.send(on(GRAND_PIANO, 60));
    const changed = cloneProgram({ ...PIANO, curve: 1, trim: 10 });
    changed.layers[0].fb = 6;
    r.regs.edit(GRAND_PIANO, changed, r.model);
    assert.equal(r.reg(opReg(0x40, 6, 1)) & 0x3f, 16);
    const layered = addLayer(cloneProgram(changed));
    r.regs.step(cc(GRAND_PIANO, 103, 12), r.model.edit(GRAND_PIANO, programShape(layered)), r.model);
    r.regs.edit(GRAND_PIANO, layered, r.model);
    r.send(on(GRAND_PIANO, 72));
    assert.deepEqual([7, 8].map((v) => r.reg(opReg(0x40, v, 1)) & 0x3f), [16, 16]);
  });
});

describe('a pick', () => {
  /** A part on a two-layer program of the Default multi; its layers take voices 6 and 7 first. */
  const PART = 8;
  const pc = (p, number) => channel(0xc0 | p, number);

  /** Both models on the factory banks, driven together. */
  function multi() {
    const model = createModel();
    const regs = createRegisterModel();
    const send = (...messages) => messages.map((msg) => {
      const events = model.message(msg, firstCandidate);
      regs.step(msg, events, model);
      return events;
    });
    const voiceRegs = (v) => [...OP_BASES.flatMap((base) => [opReg(base, v, 0), opReg(base, v, 1)]), chReg(0xa0, v), chReg(0xb0, v), chReg(0xc0, v)].map((reg) => regs.image()[reg]);
    const bits = (...voices) => voices.map((v) => regs.image()[chReg(0xc0, v)] & 0x30);
    /** The voices of the notes a pick left behind. */
    const behind = () => model.voices().flatMap((v, i) => (v.leftBehind ? [i] : []));
    return { model, regs, send, voiceRegs, bits, behind };
  }

  test('writes nothing but the key-offs of the notes it releases', () => {
    const m = multi();
    m.send(on(PART, 60), off(PART, 60), on(PART, 62));
    const before = m.regs.image();
    m.send(pc(PART, 7));
    const after = m.regs.image();
    assert.deepEqual([...after.keys()].filter((i) => after[i] !== before[i]).map(describeRegister), [chReg(0xb0, 8), chReg(0xb0, 15)].map(describeRegister));
  });

  test('a note left behind is reached by no bend, volume, expression, position, CC 121, note-on for its key or edit', () => {
    const m = multi();
    m.send(on(PART, 60), off(PART, 60), cc(PART, 64, 127), on(PART, 62), off(PART, 62), on(PART, 64), pc(PART, 7));
    const left = m.behind();
    assert.equal(left.length, 6);
    const kept = left.map(m.voiceRegs);
    m.send(bend(PART, 3000), cc(PART, 7, 30), cc(PART, 11, 40), cc(PART, 10, 0), cc(PART, 121, 0), on(PART, 60), on(PART, 62), on(PART, 64), bend(PART, -3000));
    m.regs.edit(PART, cloneProgram(BANKS[0].programs[7]), m.model);
    m.send(pc(PART, DEFAULTS[PART]), bend(PART, 1000), cc(PART, 7, 90), on(PART, 60));
    assert.deepEqual(left.map(m.voiceRegs), kept);
  });

  test('a mute or a crossfader end silences a note left behind, and nothing gives its output bits back', () => {
    for (const silencer of [[cc(PART, 81, 127), cc(PART, 82, 127)], [cc(PART, 80, 127), cc(PART, 80, 0)]]) {
      const m = multi();
      m.send(on(PART, 60), off(PART, 60), pc(PART, 7), on(PART, 62));
      const left = m.behind();
      assert.deepEqual(m.bits(...left), [0x30, 0x30]);
      m.send(...silencer);
      assert.deepEqual(m.bits(...left), [0, 0]);
      m.send(cc(PART, 81, 0), cc(PART, 82, 0), cc(PART, 80, 64), cc(PART, 10, 0), pc(PART, 8), cc(PART, 81, 0));
      assert.deepEqual(m.bits(...left), [0, 0]);
    }
  });

  test('clearing the mutes in the pick leaves a muted fading voice silent, and the next note is heard', () => {
    const m = multi();
    m.send(on(PART, 60), off(PART, 60), cc(PART, 81, 127), cc(PART, 82, 127), pc(PART, 7), on(PART, 62));
    assert.deepEqual(m.bits(...m.behind()), [0, 0]);
    const fresh = m.model.voices().flatMap((v, i) => (v.note === 62 ? [i] : []));
    assert.deepEqual(m.bits(...fresh), [0x30, 0x30]);
  });

  test('the next note is written from the picked program, and a bank that does not exist from the first bank', () => {
    const written = (...messages) => {
      const m = multi();
      m.send(...messages, on(PART, 60));
      return m.voiceRegs(6);
    };
    const first = written(pc(PART, 40));
    for (const bank of [3, 64, 127]) assert.deepEqual(written(cc(PART, 0, bank), pc(PART, 40)), first, `bank ${bank}`);
    assert.notDeepEqual(written(cc(PART, 0, 1), pc(PART, 40)), first);
    assert.notDeepEqual(written(cc(PART, 0, 2), pc(PART, 40)), first);
  });
});

describe('drums', () => {
  const DRUMS = 9;
  const kit = KITS[BANKS[0].kit];
  const drumAt = (key) => kit.drums[key - kit.low];
  const toDrums = (part, value = 127) => cc(part, 83, value);
  const keyBit = (r, v) => r.reg(chReg(0xb0, v)) & KEY_ON;
  const rigged = () => rig(BANK);
  /** The voices of each layer of the note that the drum on `key` takes. */
  const strike = (r, key, part = DRUMS) => layerVoices(r.send(on(part, key)).at(-1));
  /** As the verifier applies a FREE. */
  const free = (r, voice) => {
    const note = r.model.noteAt(voice);
    r.regs.free({ voice, voice2: note.voice2 }, r.model);
    assert.equal(r.model.free(voice), null);
  };
  const editDrum = (r, key, change, part = DRUMS) => {
    const was = r.model.drum(part, key);
    const program = cloneProgram(was);
    change(program);
    const events = r.model.editDrum(part, key, program);
    r.regs.step(null, events, r.model);
    r.regs.editDrum(part, key, was, r.model);
  };

  test('a drum plays its fixed note, or its key when it has none, whatever the bend, range and octave', () => {
    const r = rigged();
    const [v] = strike(r, 36);
    const pitch = () => [r.reg(chReg(0xa0, v)), r.reg(chReg(0xb0, v)) & ~KEY_ON];
    const drum = drumAt(36);
    const at = (note) => pitchRegs(note, { ...drum, octave: 0, fixed: 0 }, 0, drum.layers[0]);
    assert.ok(drum.fixed, 'the kit gives it a note of its own');
    assert.deepEqual(pitch(), at(drum.fixed));
    for (const msg of [bend(DRUMS, 8191), cc(DRUMS, 101, 0), cc(DRUMS, 100, 0), cc(DRUMS, 6, 12)]) r.send(msg);
    assert.deepEqual(pitch(), at(drum.fixed));
    editDrum(r, 36, (p) => { p.octave = 2; });
    assert.deepEqual(pitch(), at(drum.fixed));
    editDrum(r, 36, (p) => { p.fixed = 0; });
    assert.deepEqual(pitch(), at(36));
  });

  test('a released ringing drum keeps its key bit, and a freed one does not', () => {
    const r = rigged();
    const voices = strike(r, 38);
    r.send(off(DRUMS, 38));
    assert.deepEqual(voices.map((v) => keyBit(r, v)), [KEY_ON, KEY_ON]);
    free(r, voices[0]);
    assert.deepEqual(voices.map((v) => keyBit(r, v)), [0, 0]);
  });

  test('a drum that does not ring is keyed off when it is let go, and a held ringing one when it is freed', () => {
    const r = rigged();
    const sustained = strike(r, 46);
    r.send(off(DRUMS, 46));
    assert.deepEqual(sustained.map((v) => keyBit(r, v)), [0, 0]);
    const [held] = strike(r, 36);
    free(r, held);
    assert.equal(keyBit(r, held), 0);
  });

  test('the choke damps the open hi-hat as a stolen note is damped', () => {
    const r = rigged();
    const open = strike(r, 46);
    r.send(on(0, 60));
    const closed = strike(r, 44);
    for (const v of open.filter((x) => !closed.includes(x))) {
      assert.deepEqual([0, 1].map((op) => r.reg(opReg(0x80, v, op)) & 0x0f), [15, 15]);
      assert.equal(keyBit(r, v), 0);
    }
  });

  test('the crossfader and CC 82 do nothing to a one-layer drum, CC 81 silences it, and a layered drum takes all three', () => {
    const r = rigged();
    const [single] = strike(r, 36);
    const [first, second] = strike(r, 38);
    const regsOf = (v) => [r.reg(opReg(0x40, v, 1)), r.reg(chReg(0xc0, v)) & 0x30];
    const start = [single, first, second].map(regsOf);
    r.send(cc(DRUMS, 80, 0));
    assert.deepEqual([regsOf(single), regsOf(first), regsOf(second)[1]], [start[0], start[1], 0]);
    r.send(cc(DRUMS, 80, 64));
    r.send(cc(DRUMS, 82, 127));
    assert.deepEqual([regsOf(single), regsOf(second)[1]], [start[0], 0]);
    r.send(cc(DRUMS, 81, 127));
    assert.deepEqual([single, first, second].map((v) => regsOf(v)[1]), [0, 0, 0]);
  });

  test('a switch writes nothing but the key offs of the held notes that do not ring', () => {
    const r = rigged();
    const ringing = strike(r, 38);
    const sustained = strike(r, 46);
    const before = r.regs.image();
    r.send(toDrums(DRUMS, 0));
    const after = r.regs.image();
    const changed = [...after.keys()].filter((reg) => after[reg] !== before[reg]);
    assert.deepEqual(changed, sustained.map((v) => chReg(0xb0, v)).sort((a, b) => a - b));
    assert.deepEqual(ringing.map((v) => keyBit(r, v)), [KEY_ON, KEY_ON]);
  });

  test('Sustained on under a released ringing drum keys it off; under a held one it stays on', () => {
    const r = rigged();
    const [released] = strike(r, 36);
    r.send(off(DRUMS, 36));
    const sustain = (p) => { p.layers[0].op[1].SUS = 1; };
    editDrum(r, 36, sustain);
    assert.equal(keyBit(r, released), 0);
    assert.equal(r.reg(opReg(0x20, released, 1)) & 0x20, 0x20, 'rewritten with the new sound');
    const [held] = strike(r, 49);
    editDrum(r, 49, sustain);
    assert.equal(keyBit(r, held), KEY_ON);
    r.send(off(DRUMS, 49));
    assert.equal(keyBit(r, held), 0);
  });

  test('a drum losing layer 2 while it is muted leaves the removed voice silent whatever follows', () => {
    const r = rigged();
    const [first, second] = strike(r, 38);
    r.send(cc(DRUMS, 82, 127));
    editDrum(r, 38, removeLayer);
    r.send(cc(DRUMS, 82, 0));
    r.send(cc(DRUMS, 10, 0));
    assert.deepEqual([first, second].map((v) => r.reg(chReg(0xc0, v)) & 0x30), [0x30, 0], 'the released note keeps its old position');
  });

  test('a mute on the side that plays silences the notes a switch left behind', () => {
    const r = rigged();
    const voices = strike(r, 38);
    r.send(toDrums(DRUMS, 0));
    r.send(cc(DRUMS, 81, 127));
    assert.deepEqual(voices.map((v) => r.reg(chReg(0xc0, v)) & 0x30), [0, 0]);
  });
});
