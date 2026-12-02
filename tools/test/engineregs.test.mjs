import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createModel, firstCandidate } from '../lib/enginemodel.mjs';
import { KEY_ON, chReg, createRegisterModel, describeRegister, opReg } from '../lib/engineregs.mjs';

const channel = (status, d0, d1 = 0) => ({ kind: 'channel', status, d0, d1 });
const on = (p, n, velocity = 100) => channel(0x90 | p, n, velocity);
const off = (p, n) => channel(0x80 | p, n, 0x40);
const cc = (p, number, value) => channel(0xb0 | p, number, value);
const bend = (p, value) => channel(0xe0 | p, (value + 8192) & 0x7f, (value + 8192) >> 7);

const GRAND_PIANO = 0;
const WARM_STRINGS = 2;
const ORGAN = 4;
const SUB_BASS = 11;

/** The event model and the register model driven together, as the verifier does. */
function rig() {
  const model = createModel();
  const regs = createRegisterModel();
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

describe('the start image', () => {
  const image = createRegisterModel().image();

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
    const regs = createRegisterModel();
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

  test('transpose -12 sounds an octave down, and a pitch below block 0 halves the F-number into block 0', () => {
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
    assert.deepEqual(events.map((e) => [e.kind, e.four]), [[4, true], [1, false]]);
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
    for (const m of [cc(1, 7, 0), cc(1, 10, 0), bend(1, 4000), cc(GRAND_PIANO, 64, 127), cc(GRAND_PIANO, 1, 90), cc(GRAND_PIANO, 102, 3), channel(0xc0, 5), channel(0xd0, 20)]) r.send(m);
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
