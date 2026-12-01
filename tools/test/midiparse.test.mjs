import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { parseMidi } from '../lib/midiparse.mjs';

const parse = (...bytes) => parseMidi(Buffer.from(bytes));
const msg = (kind, status, d0 = 0, d1 = 0) => ({ kind, status, d0, d1 });

describe('channel messages', () => {
  test('every channel status completes with its data bytes, one data byte for C0h-DFh', () => {
    for (let status = 0x80; status < 0xf0; status++) {
      const oneByte = status >= 0xc0 && status < 0xe0;
      const r = oneByte ? parse(status, 0x12) : parse(status, 0x12, 0x34);
      assert.deepEqual(r, { messages: [msg('channel', status, 0x12, oneByte ? 0 : 0x34)], errors: 0, sysex: 0 }, status.toString(16));
    }
  });

  test('running status repeats the last status until a status byte changes it', () => {
    const r = parse(0x90, 0x3c, 0x64, 0x40, 0x65, 0xc1, 0x05, 0x06);
    assert.deepEqual(r.messages, [
      msg('channel', 0x90, 0x3c, 0x64),
      msg('channel', 0x90, 0x40, 0x65),
      msg('channel', 0xc1, 0x05),
      msg('channel', 0xc1, 0x06),
    ]);
    assert.equal(r.errors, 0);
  });

  test('a message still unfinished at the end of the input is neither a message nor an error', () => {
    assert.deepEqual(parse(0x90, 0x3c), { messages: [], errors: 0, sysex: 0 });
  });
});

describe('real-time bytes', () => {
  test('F8h-FFh are real-time messages, complete at once', () => {
    for (let status = 0xf8; status <= 0xff; status++) {
      assert.deepEqual(parse(status), { messages: [msg('realtime', status)], errors: 0, sysex: 0 });
    }
  });

  test('they sit between a status byte and its data, and between data bytes, without disturbing the message', () => {
    const r = parse(0x90, 0xf8, 0x3c, 0xfa, 0x64);
    assert.deepEqual(r.messages, [msg('realtime', 0xf8), msg('realtime', 0xfa), msg('channel', 0x90, 0x3c, 0x64)]);
    assert.equal(r.errors, 0);
  });

  test('they keep running status', () => {
    const r = parse(0x90, 0x3c, 0x64, 0xf8, 0x40, 0x65);
    assert.deepEqual(r.messages.map((m) => m.kind), ['channel', 'realtime', 'channel']);
    assert.equal(r.errors, 0);
  });

  test('they do not end a SysEx in progress', () => {
    const r = parse(0xf0, 0x01, 0xfe, 0x02, 0xf7);
    assert.deepEqual(r.messages, [msg('realtime', 0xfe), msg('sysex', 0xf7)]);
    assert.deepEqual([r.errors, r.sysex], [0, 1]);
  });
});

describe('system common', () => {
  test('F1h and F3h take one data byte, F2h two', () => {
    assert.deepEqual(parse(0xf1, 0x25).messages, [msg('common', 0xf1, 0x25)]);
    assert.deepEqual(parse(0xf3, 0x07).messages, [msg('common', 0xf3, 0x07)]);
    assert.deepEqual(parse(0xf2, 0x34, 0x12).messages, [msg('common', 0xf2, 0x34, 0x12)]);
  });

  test('F4h, F5h and F6h complete at once', () => {
    for (const status of [0xf4, 0xf5, 0xf6]) {
      assert.deepEqual(parse(status), { messages: [msg('common', status)], errors: 0, sysex: 0 });
    }
  });

  test('a finished common message clears running status, so later data bytes are stray', () => {
    const r = parse(0x90, 0x3c, 0x64, 0xf3, 0x05, 0x40, 0x64);
    assert.deepEqual(r.messages.map((m) => m.status), [0x90, 0xf3]);
    assert.equal(r.errors, 2);
  });

  test('F4h-F6h clear running status too', () => {
    const r = parse(0x90, 0x3c, 0x64, 0xf6, 0x40, 0x64);
    assert.equal(r.errors, 2);
    assert.deepEqual(r.messages.map((m) => m.status), [0x90, 0xf6]);
  });
});

describe('SysEx', () => {
  test('F0h through F7h is one sysex message with status F7h; its data bytes are absorbed', () => {
    const r = parse(0xf0, 0x7d, 0x01, 0x02, 0xf7);
    assert.deepEqual(r, { messages: [msg('sysex', 0xf7)], errors: 0, sysex: 1 });
  });

  test('a SysEx of any length is one message', () => {
    const body = Buffer.alloc(4096, 0x11);
    body[0] = 0xf0;
    body[4095] = 0xf7;
    assert.deepEqual(parseMidi(body), { messages: [msg('sysex', 0xf7)], errors: 0, sysex: 1 });
  });

  test('F0h clears running status', () => {
    const r = parse(0x90, 0x3c, 0x64, 0xf0, 0x01, 0xf7, 0x40, 0x64);
    assert.equal(r.errors, 2);
    assert.deepEqual(r.messages.map((m) => m.kind), ['channel', 'sysex']);
  });

  test('another status byte cuts it short: one error, and the status is handled as usual', () => {
    const r = parse(0xf0, 0x7d, 0x01, 0x90, 0x3c, 0x64);
    assert.deepEqual(r, { messages: [msg('channel', 0x90, 0x3c, 0x64)], errors: 1, sysex: 0 });
  });

  test('an F0h inside a SysEx cuts it short and starts a new one', () => {
    const r = parse(0xf0, 0x01, 0xf0, 0x02, 0xf7);
    assert.deepEqual(r, { messages: [msg('sysex', 0xf7)], errors: 1, sysex: 1 });
  });

  test('an unfinished SysEx at the end of the input is not an error', () => {
    assert.deepEqual(parse(0xf0, 0x01, 0x02), { messages: [], errors: 0, sysex: 0 });
  });
});

describe('errors', () => {
  test('data bytes with no status are one error each', () => {
    assert.deepEqual(parse(0x40, 0x41, 0x7f), { messages: [], errors: 3, sysex: 0 });
  });

  test('a lone F7h is an error and clears running status', () => {
    const r = parse(0x90, 0x3c, 0x64, 0xf7, 0x40, 0x64);
    assert.deepEqual(r.messages, [msg('channel', 0x90, 0x3c, 0x64)]);
    assert.equal(r.errors, 3);
  });

  test('a message cut short by the next status byte is an error, and its data is dropped', () => {
    const r = parse(0x90, 0x3c, 0x91, 0x40, 0x64);
    assert.deepEqual(r, { messages: [msg('channel', 0x91, 0x40, 0x64)], errors: 1, sysex: 0 });
  });

  test('the same for a common message', () => {
    const r = parse(0xf2, 0x01, 0xf3, 0x05);
    assert.deepEqual(r, { messages: [msg('common', 0xf3, 0x05)], errors: 1, sysex: 0 });
  });

  test('a pending message cut short by a lone F7h counts twice', () => {
    assert.equal(parse(0x90, 0x3c, 0xf7).errors, 2);
  });

  test('a pending message cut short by F4h is one error, and F4h still completes', () => {
    const r = parse(0x90, 0x3c, 0xf4);
    assert.deepEqual(r, { messages: [msg('common', 0xf4)], errors: 1, sysex: 0 });
  });

  test('after an error the parser carries on with new statuses', () => {
    const r = parse(0x40, 0x90, 0x3c, 0x64);
    assert.deepEqual(r, { messages: [msg('channel', 0x90, 0x3c, 0x64)], errors: 1, sysex: 0 });
  });
});
