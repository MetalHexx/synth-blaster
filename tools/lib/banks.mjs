import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CliError } from './cli.mjs';

// The factory banks: src/banks/banks.json names the bank files, which are converted here into SYNBLAST's programs.
// The files are data from elsewhere and are trusted for nothing.

const PROGRAM_COUNT = 128;
const CHANNELS = 16;
/** The banks before the player's, which start at BANK_USER in src/synblast/bank.h. */
const MAX_BANKS = 64;
const NAME = /^[\x20-\x7e]{1,16}$/;
/** The register's two KSL bits to the editor's value. */
const KSL = [0, 2, 1, 3];

const OP2_MAGIC = '#OPL_II#';
const OP2_RECORDS = 175;
const OP2_RECORD_BYTES = 36;
const OP2_NAME_BYTES = 32;
const OP2_FIXED = 1;
const OP2_DELAYED_VIBRATO = 2; // not carried over
const OP2_TWO_LAYERS = 4;
/** The format's note 0 is this MIDI note. */
const OP2_NOTE_BASE = 12;

const WOPLX_MAGIC = 'WOPLX-BANK';
const WOPLX_SETTINGS = { DEEP_VIBRATO: [0, 1], DEEP_TREMOLO: [0, 1], VOLUME_MODEL: [0, 255] };
const WOPLX_DURATION = [0, 65535];
const WOPLX_OPERATOR = {
  AT: [0, 15], DC: [0, 15], ST: [0, 15], RL: [0, 15], WF: [0, 7], ML: [0, 15], TL: [0, 63], KL: [0, 3],
  VB: [0, 1], AM: [0, 1], EG: [0, 1], KR: [0, 1],
};

/** The range of each value a program holds beside its operators. */
const PROGRAM_RANGES = { octave: [-4, 3], fixed: [0, 127] };
const LAYER_RANGES = { detune: [-16, 16], interval: [-24, 24] };

/** `Math.round` without its negative zero. */
const round = (x) => Math.round(x) + 0;

const within = (value, [low, high]) => Number.isInteger(value) && value >= low && value <= high;

/** One operator's editor values from register values: sustain and total level turn round, so that bigger is louder. */
const operator = ({ AR, DR, sustain, RR, level, ksl, MULT, WAVE, TREM, VIB, SUS, KSR }) =>
  ({ AR, DR, SL: 15 - sustain, RR, OL: 63 - level, KSL: KSL[ksl], MULT, WAVE, TREM, VIB, SUS, KSR });

/** A layer of an OP2 record, 16 bytes: `offset` is in semitones. */
function op2Layer(bytes, fail) {
  // Each operator is 20h 60h 80h E0h, the KSL bits and the total level; C0h lies between the two.
  const op = [0, 7].map((at) => {
    const [r20, r60, r80, wave, ksl, level] = bytes.subarray(at, at + 6);
    if (wave > 7) fail(`waveform ${wave} is over 7`);
    if (ksl & 0x3f) fail(`the KSL byte ${ksl} has bits below 6 set`);
    if (level > 63) fail(`total level ${level} is over 63`);
    return operator({
      AR: r60 >> 4, DR: r60 & 15, sustain: r80 >> 4, RR: r80 & 15, level, ksl: ksl >> 6, MULT: r20 & 15, WAVE: wave,
      TREM: r20 >> 7, VIB: (r20 >> 6) & 1, SUS: (r20 >> 5) & 1, KSR: (r20 >> 4) & 1,
    });
  });
  const c0 = bytes[6];
  if (c0 > 15) fail(`C0h value ${c0} has more than feedback and connection`);
  return { conn: c0 & 1, fb: c0 >> 1, op, offset: bytes.readInt16LE(14) + OP2_NOTE_BASE };
}

/** A melodic OP2 record as a program without its name. */
function op2Program(record, fail) {
  const flags = record.readUInt16LE(0);
  if (flags & ~(OP2_FIXED | OP2_DELAYED_VIBRATO | OP2_TWO_LAYERS)) fail(`unknown flags ${flags}`);
  const [first, second] = (flags & OP2_TWO_LAYERS ? [4, 20] : [4]).map((at) => op2Layer(record.subarray(at, at + 16), fail));
  const fixed = flags & OP2_FIXED ? record[3] + OP2_NOTE_BASE : 0;
  const octave = fixed ? 0 : round(first.offset / 12);
  /** A layer's pitch against the program's octave, in semitones; a fixed pitch ignores the note offsets. */
  const above = (layer) => (fixed ? 0 : layer.offset - 12 * octave);
  const layer = ({ conn, fb, op }, detune, interval) => ({ ops: 2, detune, interval, conn, fb, op });

  const layers = [layer(first, 0, above(first))];
  if (second) {
    const steps = above(second) * 32 + (record[2] >> 1) - 64; // 1/32 semitones, with the fine tune
    const interval = round(steps / 32);
    layers.push(layer(second, steps - interval * 32, interval));
  }
  return { octave, fixed, layers };
}

/** The 128 melodic programs of a DMX OP2 bank. */
function readOp2(bytes, file) {
  const size = OP2_MAGIC.length + OP2_RECORDS * (OP2_RECORD_BYTES + OP2_NAME_BYTES);
  if (bytes.length !== size) throw new CliError(`${file}: ${bytes.length} bytes, an OP2 bank has ${size}`);
  if (bytes.toString('latin1', 0, OP2_MAGIC.length) !== OP2_MAGIC) throw new CliError(`${file}: not an OP2 bank (no ${OP2_MAGIC} magic)`);
  return Array.from({ length: PROGRAM_COUNT }, (_, i) => {
    const at = OP2_MAGIC.length + i * OP2_RECORD_BYTES;
    return op2Program(bytes.subarray(at, at + OP2_RECORD_BYTES), (message) => {
      throw new CliError(`${file}: program ${i + 1}: ${message}`);
    });
  });
}

/**
 * The numbers of a `KEY=value;` list. `ranges` gives every key allowed as `[low, high]`; all must be present but those
 * in `optional`.
 */
function woplxFields(text, ranges, fail, optional = []) {
  const values = {};
  for (const item of text.split(';').map((s) => s.trim()).filter(Boolean)) {
    const match = /^(\w+)=(-?\d+)$/.exec(item);
    if (!match || !Object.hasOwn(ranges, match[1])) fail(`unexpected '${item}'`);
    const [, key, value] = match;
    if (Object.hasOwn(values, key)) fail(`${key} is given twice`);
    values[key] = Number(value);
    if (!within(values[key], ranges[key])) fail(`${key}=${value} is out of range ${ranges[key].join(' to ')}`);
  }
  const missing = Object.keys(ranges).find((key) => !Object.hasOwn(values, key) && !optional.includes(key));
  if (missing) fail(`${missing} is missing`);
  return values;
}

/** One `INSTRUMENT=` block's lines, `{ FLAGS, ATTRS, FBCONN, OP0.. }`, as a program without its name. */
function woplxProgram(block, fail) {
  const four = block.FLAGS === '4OP;';
  if (!four && block.FLAGS !== '2OP;') fail(`FLAGS must be '2OP;' or '4OP;', not '${block.FLAGS}'`);
  const attrs = woplxFields(
    block.ATTRS ?? '',
    { NOTE_OFF_1: [-48, 36], DUR_K_ON: WOPLX_DURATION, DUR_K_OFF: WOPLX_DURATION },
    fail,
    ['NOTE_OFF_1', 'DUR_K_ON', 'DUR_K_OFF'],
  );
  const transpose = attrs.NOTE_OFF_1 ?? 0;
  if (transpose % 12 !== 0) fail(`NOTE_OFF_1=${transpose} is not a whole number of octaves`);
  const pairs = { FB1: [0, 7], CONN1: [0, 1], ...(four ? { FB2: [0, 7], CONN2: [0, 1] } : {}) };
  const link = woplxFields(block.FBCONN ?? '', pairs, fail);

  // The file lists each pair's carrier first: SYNBLAST's operators 1 to 4 are its OP1, OP0, OP3, OP2.
  const order = four ? ['OP1', 'OP0', 'OP3', 'OP2'] : ['OP1', 'OP0'];
  const extra = Object.keys(block).find((key) => key.startsWith('OP') && !order.includes(key));
  if (extra) fail(`${extra} on a two-operator instrument`);
  const op = order.map((key) => {
    if (block[key] === undefined) fail(`${key} is missing`);
    const r = woplxFields(block[key], WOPLX_OPERATOR, (message) => fail(`${key}: ${message}`));
    return operator({
      AR: r.AT, DR: r.DC, sustain: r.ST, RR: r.RL, level: r.TL, ksl: r.KL, MULT: r.ML, WAVE: r.WF,
      TREM: r.AM, VIB: r.VB, SUS: r.EG, KSR: r.KR,
    });
  });
  // FB2 is dropped: a four-operator voice has one feedback, operator 1's.
  const layer = { ops: op.length, detune: 0, interval: 0, conn: link.CONN1 | ((link.CONN2 ?? 0) << 1), fb: link.FB1, op };
  return { octave: transpose / 12 + 0, fixed: 0, layers: [layer] };
}

/** The 128 melodic programs of a WOPLX text bank; its percussion bank is passed over. */
function readWoplx(bytes, file) {
  const lines = bytes.toString('latin1').split('\n').map((line) => line.trim());
  let at = 0;
  const fail = (message) => {
    throw new CliError(`${file}: ${message}`);
  };
  /** The next line that isn't blank, or undefined at the end of the file. */
  const next = () => {
    while (lines[at] === '') at += 1;
    return lines[at++];
  };
  const skipTo = (end) => {
    while (at < lines.length && lines[at] !== end) at += 1;
    if (at >= lines.length) fail(`the file ends before ${end}`);
    at += 1;
  };

  if (next() !== WOPLX_MAGIC) fail(`not a WOPLX bank (no ${WOPLX_MAGIC} magic)`);
  if (next() !== 'BANK_INFO:') fail('BANK_INFO: is missing');
  skipTo('BANK_INFO_END');
  for (let line = next(); line !== 'MELODIC_BANK:'; line = next()) {
    if (line === undefined) fail('the file ends before MELODIC_BANK:');
    const [key] = line.split('=');
    if (!Object.hasOwn(WOPLX_SETTINGS, key)) fail(`unexpected line '${line.slice(0, 40)}' before MELODIC_BANK:`);
    woplxFields(line, { [key]: WOPLX_SETTINGS[key] }, fail);
  }

  const blocks = new Map();
  let number = null;
  const where = () => (number === null ? '' : `program ${number + 1}: `);
  for (let line = next(); line !== 'MELODIC_BANK_END'; line = next()) {
    if (line === undefined) fail(`${where()}the file ends before MELODIC_BANK_END`);
    const start = /^INSTRUMENT=(\d+):$/.exec(line);
    const field = /^(FLAGS|ATTRS|FBCONN|OP[0-3]):\s*(.*)$/.exec(line);
    if (start) {
      number = Number(start[1]);
      if (number >= PROGRAM_COUNT) fail(`INSTRUMENT=${number} is past the ${PROGRAM_COUNT} melodic programs`);
      if (blocks.has(number)) fail(`${where()}INSTRUMENT=${number} is given twice`);
      blocks.set(number, {});
    } else if (field && number !== null) {
      const block = blocks.get(number);
      if (Object.hasOwn(block, field[1])) fail(`${where()}${field[1]} is given twice`);
      block[field[1]] = field[2];
    } else if (number !== null || !/^MIDI_BANK_(MSB|LSB)=0$/.test(line)) {
      fail(`${where()}unexpected line '${line.slice(0, 40)}'`);
    }
  }

  const after = next();
  if (after === 'PERCUSSION_BANK:') skipTo('PERCUSSION_BANK_END');
  else if (after !== undefined) fail(`unexpected line '${after.slice(0, 40)}' after MELODIC_BANK_END`);
  if (next() !== undefined) fail('unexpected lines after the percussion bank');

  return Array.from({ length: PROGRAM_COUNT }, (_, i) => {
    const block = blocks.get(i);
    if (!block) fail(`program ${i + 1} (INSTRUMENT=${i}) is missing`);
    return woplxProgram(block, (message) => fail(`program ${i + 1}: ${message}`));
  });
}

const READERS = { '.op2': readOp2, '.woplx': readWoplx };

function readFile(file) {
  try {
    return fs.readFileSync(file);
  } catch (err) {
    throw new CliError(`cannot read ${file}: ${err.message}`);
  }
}

const hasKeys = (value, keys) =>
  value !== null && typeof value === 'object' && Object.keys(value).sort().join() === [...keys].sort().join();

/** `banks.json`, checked: `{ banks: [{ name, file }], default: [16 programs from 1], names: [128] }`. */
function readList(file) {
  const fail = (message) => {
    throw new CliError(`${file}: ${message}`);
  };
  let doc;
  try {
    doc = JSON.parse(readFile(file).toString('utf8'));
  } catch (err) {
    if (err instanceof CliError) throw err;
    fail(err.message);
  }
  if (!hasKeys(doc, ['banks', 'default', 'names'])) fail('expected the keys "banks", "default" and "names"');
  if (!Array.isArray(doc.banks) || doc.banks.length < 1 || doc.banks.length > MAX_BANKS) fail(`"banks" must list 1 to ${MAX_BANKS} banks`);
  doc.banks.forEach((bank, i) => {
    if (!hasKeys(bank, ['name', 'file'])) fail(`banks[${i}] must have "name" and "file"`);
    if (typeof bank.name !== 'string' || !NAME.test(bank.name)) fail(`banks[${i}].name must be 1 to 16 printable ASCII characters`);
    if (typeof bank.file !== 'string' || path.basename(bank.file) !== bank.file || !Object.hasOwn(READERS, path.extname(bank.file))) {
      fail(`banks[${i}].file must name a ${Object.keys(READERS).join(' or ')} file beside banks.json`);
    }
  });
  if (!Array.isArray(doc.default) || doc.default.length !== CHANNELS || !doc.default.every((n) => within(n, [1, PROGRAM_COUNT]))) {
    fail(`"default" must be ${CHANNELS} program numbers from 1 to ${PROGRAM_COUNT}`);
  }
  if (!Array.isArray(doc.names) || doc.names.length !== PROGRAM_COUNT) fail(`"names" must hold ${PROGRAM_COUNT} names`);
  doc.names.forEach((name, i) => {
    if (typeof name !== 'string' || !NAME.test(name)) fail(`program ${i + 1}: the name must be 1 to 16 printable ASCII characters`);
    if (doc.names.indexOf(name) !== i) fail(`program ${i + 1}: the name '${name}' is used twice`);
  });
  return doc;
}

/** Throws unless every value of `program` beside its operators fits SYNBLAST's program. */
function checkRanges(program, file, number) {
  const check = (values, ranges, what) => {
    for (const [key, range] of Object.entries(ranges)) {
      if (!within(values[key], range)) {
        throw new CliError(`${file}: program ${number}: ${what}${key} ${values[key]} is out of range ${range.join(' to ')}`);
      }
    }
  };
  check(program, PROGRAM_RANGES, '');
  program.layers.forEach((layer, k) => check(layer, LAYER_RANGES, `layer ${k + 1} `));
}

/**
 * Reads `dir`'s `banks.json` and converts the files it names. A program is `sounds.mjs`'s
 * `{ name, octave, fixed, layers }`; `defaults` is each channel's program in the first bank, counted from 0.
 * Throws a CliError naming the file, and the program (from 1), on anything unexpected.
 *
 * @returns {{ banks: { name: string, programs: typeof import('./sounds.mjs').PROGRAMS }[], defaults: number[] }}
 */
export function readBanks(dir) {
  const list = readList(path.join(dir, 'banks.json'));
  const banks = list.banks.map(({ name, file }) => {
    const source = path.join(dir, file);
    const programs = READERS[path.extname(file)](readFile(source), source).map((program, i) => {
      checkRanges(program, source, i + 1);
      return { name: list.names[i], ...program };
    });
    return { name, programs };
  });
  return { banks, defaults: list.default.map((n) => n - 1) };
}

const own = readBanks(fileURLToPath(new URL('../../src/banks', import.meta.url)));
/** The repo's own factory banks, and each channel's program in the first. */
export const BANKS = own.banks;
export const DEFAULTS = own.defaults;

/** The fields of an operator in P_* order. */
const OP_FIELDS = ['AR', 'DR', 'SL', 'RR', 'OL', 'KSL', 'MULT', 'WAVE', 'TREM', 'VIB', 'SUS', 'KSR'];

const cString = (text) => `"${text.replace(/[\\"?]/g, '\\$&')}"`;
const opInit = (op) => `{{${OP_FIELDS.map((field) => op[field]).join(', ')}}}`;
const layerInit = (l) => `{${l.ops}, ${l.detune}, ${l.interval}, {${l.conn}, ${l.fb}, {${l.op.map(opInit).join(', ')}}}}`;
const programInit = (p) => `{${cString(p.name)}, ${p.octave}, ${p.fixed}, ${p.layers.length}, {${p.layers.map(layerInit).join(', ')}}}`;

/** The text of `bankdata.h`, which `src/synblast/bank.c` includes: each bank as far data, their tables and the defaults. */
export function bankHeader({ banks, defaults }) {
  const arrays = banks.flatMap((bank, i) => [
    `const program_t __far bank_${i + 1}[BANK_PROGRAMS] = {`,
    bank.programs.map((p) => `    ${programInit(p)}`).join(',\n'),
    '};',
    '',
  ]);
  return [
    '/* Generated from src/banks by synblast build run. */',
    `#define BANK_COUNT ${banks.length}`,
    '',
    ...arrays,
    `static const program_t __far *const bank_table[BANK_COUNT] = {${banks.map((_, i) => `bank_${i + 1}`).join(', ')}};`,
    `static const char *const bank_names[BANK_COUNT] = {${banks.map((b) => cString(b.name)).join(', ')}};`,
    `const unsigned char bank_default[${defaults.length}] = {${defaults.join(', ')}};`,
    '',
  ].join('\n');
}
