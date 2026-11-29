/** MIDI cable speed: 31,250 baud, ten bits per byte. */
export const CABLE_BYTES_PER_SECOND = 3125;

/** How many bytes MIDITEST's /CHECK mode can record (`REC_SIZE` in `src/miditest/main.c`); a longer set cannot pass. */
export const MIDITEST_RECORD_BYTES = 60000;

const CHANNELS = [0, 9, 15];
/** F0 through F7. 86Box b11186 stalls its MIDI input on a SysEx over 1,024 bytes, the host API's buffer size. */
const SYSEX_LONG_BYTES = 1024;

/** Every channel message type on channels 1, 10 and 16, plus song position and song select. No real-time bytes; full status on each message. */
function shortMessages() {
  const out = [];
  CHANNELS.forEach((ch, i) => {
    const note = 0x30 + i * 0x10;
    out.push(
      [0x80 | ch, note, 0x40],
      [0x90 | ch, note, 0x64],
      [0xa0 | ch, note, 0x20 + i],
      [0xb0 | ch, 0x07, 0x7f - i],
      [0xc0 | ch, 0x05 + i],
      [0xd0 | ch, 0x40 + i],
      [0xe0 | ch, 0x01 + i, 0x40 + i],
    );
  });
  out.push([0xf2, 0x34, 0x12], [0xf3, 0x07]);
  return out.map((m) => Buffer.from(m));
}

function sysexLong() {
  const body = Buffer.alloc(SYSEX_LONG_BYTES);
  body[0] = 0xf0;
  body[1] = 0x7d;
  for (let i = 2; i < SYSEX_LONG_BYTES - 1; i++) body[i] = (i - 2) & 0x7f;
  body[SYSEX_LONG_BYTES - 1] = 0xf7;
  return [body];
}

/** Nonstop note-on/note-off pairs on channel 1, filling `seconds` of cable time. */
function burst(seconds) {
  const pairs = Math.max(1, Math.round((seconds * CABLE_BYTES_PER_SECOND) / 6));
  const out = [];
  for (let i = 0; i < pairs; i++) {
    const note = 0x24 + (i % 61);
    out.push(Buffer.from([0x90, note, 0x64]), Buffer.from([0x80, note, 0x00]));
  }
  return out;
}

/**
 * The known test set: `parts` (`short`, `sysex-short`, `sysex-long`, `burst`), every message in
 * order, and `bytes`, the concatenation that must arrive. The same options give the same bytes.
 */
export function testSet({ burstSeconds = 4 } = {}) {
  const parts = [
    { name: 'short', messages: shortMessages() },
    { name: 'sysex-short', messages: [Buffer.from([0xf0, 0x7d, 0x01, 0x02, 0x03, 0x04, 0xf7])] },
    { name: 'sysex-long', messages: sysexLong() },
    { name: 'burst', messages: burst(burstSeconds) },
  ];
  const messages = parts.flatMap((p) => p.messages);
  return { parts, messages, bytes: Buffer.concat(messages) };
}

/** How many bytes of `bytes` lie in a SysEx, F0 through F7 inclusive. */
export function sysexBytes(bytes) {
  let count = 0;
  let inside = false;
  for (const b of bytes) {
    if (b === 0xf0) inside = true;
    if (inside) count++;
    if (b === 0xf7) inside = false;
  }
  return count;
}

const hexWindow = (buf, from, to) => [...buf.subarray(from, to)].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');

function byteCounts(buf) {
  const counts = new Array(256).fill(0);
  for (const b of buf) counts[b]++;
  return counts;
}

/**
 * Compares the bytes that were sent with the bytes that arrived. `missing` and `extra` count byte
 * values expected but absent and received but unexpected, so a reordering has neither but is not
 * `ok`. `firstDifference` gives the offset and a hex window (4 bytes before to 8 after) of each side.
 */
export function compareBytes(expected, got) {
  const a = byteCounts(expected);
  const b = byteCounts(got);
  let missing = 0;
  let extra = 0;
  for (let v = 0; v < 256; v++) {
    if (a[v] > b[v]) missing += a[v] - b[v];
    else extra += b[v] - a[v];
  }
  const common = Math.min(expected.length, got.length);
  let at = 0;
  while (at < common && expected[at] === got[at]) at++;
  const same = at === expected.length && at === got.length;
  const from = Math.max(0, at - 4);
  return {
    ok: same,
    expectedBytes: expected.length,
    gotBytes: got.length,
    missing,
    extra,
    firstDifference: same ? null : { at, expected: hexWindow(expected, from, at + 8), got: hexWindow(got, from, at + 8) },
  };
}
