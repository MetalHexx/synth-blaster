import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CABLE_BYTES_PER_SECOND, compareBytes, sysexBytes, testSet } from '../lib/midiset.mjs';

const b = (...bytes) => Buffer.from(bytes);

describe('compareBytes', () => {
  test('equal bytes are ok with no difference', () => {
    const r = compareBytes(b(1, 2, 3), b(1, 2, 3));
    assert.deepEqual(r, { ok: true, expectedBytes: 3, gotBytes: 3, missing: 0, extra: 0, firstDifference: null });
  });

  test('missing bytes are counted and located', () => {
    const r = compareBytes(b(0x90, 0x3c, 0x64, 0x80), b(0x90, 0x3c, 0x64));
    assert.equal(r.ok, false);
    assert.equal(r.missing, 1);
    assert.equal(r.extra, 0);
    assert.equal(r.firstDifference.at, 3);
    assert.equal(r.firstDifference.expected, '90 3C 64 80');
    assert.equal(r.firstDifference.got, '90 3C 64');
  });

  test('extra bytes are counted', () => {
    const r = compareBytes(b(1, 2), b(1, 2, 9));
    assert.deepEqual([r.ok, r.missing, r.extra, r.firstDifference.at], [false, 0, 1, 2]);
  });

  test('reordered bytes are neither missing nor extra, but not ok', () => {
    const r = compareBytes(b(1, 2, 3, 4), b(1, 3, 2, 4));
    assert.deepEqual([r.ok, r.missing, r.extra, r.firstDifference.at], [false, 0, 0, 1]);
  });

  test('a dropped byte in the middle is found by offset', () => {
    const r = compareBytes(b(1, 2, 3, 4, 5), b(1, 2, 4, 5));
    assert.deepEqual([r.missing, r.extra, r.firstDifference.at], [1, 0, 2]);
  });
});

describe('testSet', () => {
  test('the same options give the same bytes; burst length follows burstSeconds', () => {
    assert.deepEqual(testSet().bytes, testSet().bytes);
    assert.notDeepEqual(testSet({ burstSeconds: 1 }).bytes, testSet().bytes);
  });

  test('parts are in order and bytes is their concatenation', () => {
    const set = testSet();
    assert.deepEqual(set.parts.map((p) => p.name), ['short', 'sysex-short', 'sysex-long', 'burst']);
    assert.deepEqual(set.messages, set.parts.flatMap((p) => p.messages));
    assert.deepEqual(set.bytes, Buffer.concat(set.messages));
  });

  test('sysex parts have the specified sizes and framing', () => {
    const [, short, long] = testSet().parts;
    assert.deepEqual(short.messages, [b(0xf0, 0x7d, 1, 2, 3, 4, 0xf7)]);
    const [sysex] = long.messages;
    assert.equal(sysex.length, 1024);
    assert.deepEqual([...sysex.subarray(0, 3)], [0xf0, 0x7d, 0x00]);
    assert.equal(sysex.at(-1), 0xf7);
    assert.ok(sysex.subarray(1, -1).every((x) => x < 0x80), 'data bytes are 7-bit');
  });

  test('short messages cover every channel type on three channels, with no real-time bytes', () => {
    const { messages } = testSet().parts[0];
    for (const type of [0x8, 0x9, 0xa, 0xb, 0xc, 0xd, 0xe]) {
      const channels = messages.filter((m) => m[0] >> 4 === type).map((m) => m[0] & 0x0f);
      assert.deepEqual(channels, [0, 9, 15], `type ${type.toString(16)}`);
    }
    assert.ok(messages.some((m) => m[0] === 0xf2) && messages.some((m) => m[0] === 0xf3));
    for (const m of messages) {
      const twoBytes = m[0] === 0xf3 || m[0] >> 4 === 0xc || m[0] >> 4 === 0xd;
      assert.equal(m.length, twoBytes ? 2 : 3);
      assert.ok(m[0] >= 0x80 && m[0] < 0xf8 && [...m.subarray(1)].every((x) => x < 0x80));
    }
  });

  test('the burst fills burstSeconds of cable time', () => {
    const burst = testSet({ burstSeconds: 4 }).parts[3];
    const bytes = burst.messages.reduce((n, m) => n + m.length, 0);
    assert.ok(Math.abs(bytes - 4 * CABLE_BYTES_PER_SECOND) <= 6, `${bytes} bytes`);
  });
});

describe('sysexBytes', () => {
  test('counts F0 through F7 inclusive, and the bytes of an unfinished SysEx', () => {
    assert.equal(sysexBytes(b(0x90, 0x40, 0x64, 0xf0, 0x7d, 0x01, 0xf7, 0x80, 0x40, 0x00)), 4);
    assert.equal(sysexBytes(b(0xf0, 0x7d, 0x01)), 3);
  });

  test("the test set's SysEx is the short one plus the 1,024-byte one", () => {
    assert.equal(sysexBytes(testSet({ burstSeconds: 1 }).bytes), 7 + 1024);
  });
});
