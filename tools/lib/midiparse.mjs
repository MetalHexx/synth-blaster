/**
 * @typedef {object} MidiMessage
 * @property {'channel' | 'common' | 'realtime' | 'sysex'} kind
 * @property {number} status 80h-EFh with the channel, F1h-F6h, F8h-FFh, or F7h for a finished SysEx.
 * @property {number} d0 First data byte; 0 when absent.
 * @property {number} d1 Second data byte; 0 when absent.
 */

/**
 * The host's mirror of the guest's MIDI parser (`src/common/parse.c`), rule for rule. Feeds `bytes`
 * through one fresh parser and returns every completed message, the count of errors (stray data
 * bytes, messages cut short by a new status byte, SysEx cut short, a lone F7h) and the count of
 * finished SysEx.
 *
 * @param {Iterable<number>} bytes
 * @returns {{ messages: MidiMessage[], errors: number, sysex: number }}
 */
export function parseMidi(bytes) {
  const messages = [];
  let errors = 0;
  let sysex = 0;

  let status = 0;
  let need = 0;
  let got = 0;
  const data = [0, 0];
  let inSysex = false;

  const complete = (kind, s, d0, d1) => {
    messages.push({ kind, status: s, d0, d1 });
  };

  const statusByte = (byte) => {
    if (inSysex) {
      if (byte === 0xf7) {
        inSysex = false;
        sysex++;
        complete('sysex', byte, 0, 0);
        return;
      }
      inSysex = false;
      errors++;
    }
    if (got) errors++;
    got = 0;

    switch (byte) {
      case 0xf0:
        inSysex = true;
        status = 0;
        break;
      case 0xf7:
        errors++;
        status = 0;
        break;
      case 0xf1:
      case 0xf3:
        status = byte;
        need = 1;
        break;
      case 0xf2:
        status = byte;
        need = 2;
        break;
      case 0xf4:
      case 0xf5:
      case 0xf6:
        status = 0;
        complete('common', byte, 0, 0);
        break;
      default:
        status = byte;
        need = byte >= 0xc0 && byte < 0xe0 ? 1 : 2;
    }
  };

  const dataByte = (byte) => {
    if (inSysex) return;
    if (!status) {
      errors++;
      return;
    }
    data[got++] = byte;
    if (got < need) return;
    got = 0;
    const d1 = need === 2 ? data[1] : 0;
    if (status >= 0xf0) {
      const s = status;
      status = 0;
      complete('common', s, data[0], d1);
      return;
    }
    complete('channel', status, data[0], d1);
  };

  for (const byte of bytes) {
    if (byte >= 0xf8) complete('realtime', byte, 0, 0);
    else if (byte & 0x80) statusByte(byte);
    else dataByte(byte);
  }
  return { messages, errors, sysex };
}
