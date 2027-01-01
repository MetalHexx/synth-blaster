import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CliError } from './cli.mjs';

// The factory banks and drum kits: src/banks/banks.json names the bank files, which are converted here into SYNBLAST's
// programs. The files are data from elsewhere and are trusted for nothing.

const PROGRAM_COUNT = 128;
const CHANNELS = 16;
/** The banks before the player's, which start at BANK_USER in src/synblast/bank.h. */
const MAX_BANKS = 64;
const NAME = /^[\x20-\x7e]{1,16}$/;
/** A `response` of banks.json as a program's `curve`: `CURVE_FULL` and `CURVE_GENTLE` in src/synblast/sounds.h. */
const CURVES = { full: 0, gentle: 1 };
/** How far a bank or kit can be turned down, in the chip's total level steps. */
const LEVEL_RANGE = [0, 40];
/** A kit's first key, and the last of the keys banks.json names. An OP2 file stops short of it. */
const KIT_LOW = 35;
const KIT_HIGH = 87;
const DRUM_KEYS = Array.from({ length: KIT_HIGH - KIT_LOW + 1 }, (_, i) => String(KIT_LOW + i));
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

/** An OP2 record as a program without its name. */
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

/** The 128 melodic programs of a DMX OP2 bank, and its drums, key `KIT_LOW` first. */
function readOp2(bytes, file) {
  const size = OP2_MAGIC.length + OP2_RECORDS * (OP2_RECORD_BYTES + OP2_NAME_BYTES);
  if (bytes.length !== size) throw new CliError(`${file}: ${bytes.length} bytes, an OP2 bank has ${size}`);
  if (bytes.toString('latin1', 0, OP2_MAGIC.length) !== OP2_MAGIC) throw new CliError(`${file}: not an OP2 bank (no ${OP2_MAGIC} magic)`);
  const records = Array.from({ length: OP2_RECORDS }, (_, i) => {
    const at = OP2_MAGIC.length + i * OP2_RECORD_BYTES;
    return bytes.subarray(at, at + OP2_RECORD_BYTES);
  });
  const convert = (record, label, drum) => {
    const fail = (message) => {
      throw new CliError(`${file}: ${label}: ${message}`);
    };
    const program = op2Program(record, fail);
    if (drum && !(record.readUInt16LE(0) & OP2_FIXED)) fail('a percussion record without a fixed pitch');
    return program;
  };
  return {
    programs: records.slice(0, PROGRAM_COUNT).map((record, i) => convert(record, `program ${i + 1}`, false)),
    drums: records.slice(PROGRAM_COUNT).map((record, i) => convert(record, `key ${KIT_LOW + i}`, true)),
  };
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

/**
 * One `INSTRUMENT=` block's lines, `{ FLAGS, ATTRS, FBCONN, OP0.. }`, as a program without its name. A drum's `ATTRS`
 * hold its pitch, `DRUM_KEY`, where a melodic program's may hold an octave, `NOTE_OFF_1`.
 */
function woplxProgram(block, fail, drum) {
  const four = block.FLAGS === '4OP;';
  if (!four && block.FLAGS !== '2OP;') fail(`FLAGS must be '2OP;' or '4OP;', not '${block.FLAGS}'`);
  const attrs = woplxFields(
    block.ATTRS ?? '',
    { ...(drum ? { DRUM_KEY: [1, 127] } : { NOTE_OFF_1: [-48, 36] }), DUR_K_ON: WOPLX_DURATION, DUR_K_OFF: WOPLX_DURATION },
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
  return { octave: transpose / 12 + 0, fixed: attrs.DRUM_KEY ?? 0, layers: [layer] };
}

/** The 128 melodic programs of a WOPLX text bank, and the drums of its percussion bank, key `KIT_LOW` first, or null. */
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

  /**
   * The `INSTRUMENT=` blocks up to the line `end`, each number's lines by name. `label` names a number in a message, and
   * `outside` says why a number that `accepts` refuses is wrong.
   */
  const instruments = (end, { label, accepts, outside }) => {
    const blocks = new Map();
    let number = null;
    const where = () => (number === null ? '' : `${label(number)}: `);
    for (let line = next(); line !== end; line = next()) {
      if (line === undefined) fail(`${where()}the file ends before ${end}`);
      const start = /^INSTRUMENT=(\d+):$/.exec(line);
      const field = /^(FLAGS|ATTRS|FBCONN|OP[0-3]):\s*(.*)$/.exec(line);
      if (start) {
        number = Number(start[1]);
        if (!accepts(number)) fail(`INSTRUMENT=${number} is ${outside}`);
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
    return blocks;
  };

  const melodicName = (number) => `program ${number + 1}`;
  const melodic = instruments('MELODIC_BANK_END', {
    label: melodicName,
    accepts: (number) => number < PROGRAM_COUNT,
    outside: `past the ${PROGRAM_COUNT} melodic programs`,
  });

  const drumName = (number) => `key ${number}`;
  let percussion = null;
  const after = next();
  if (after === 'PERCUSSION_BANK:') {
    percussion = instruments('PERCUSSION_BANK_END', {
      label: drumName,
      accepts: (number) => number >= KIT_LOW && number <= KIT_HIGH,
      outside: `outside the drum keys ${KIT_LOW} to ${KIT_HIGH}`,
    });
  } else if (after !== undefined) {
    fail(`unexpected line '${after.slice(0, 40)}' after MELODIC_BANK_END`);
  }
  if (next() !== undefined) fail('unexpected lines after the percussion bank');

  /** The programs of `count` blocks from number `low`, none of which may be missing. */
  const convert = (blocks, low, count, label, missing, drum) => Array.from({ length: count }, (_, i) => {
    const block = blocks.get(low + i);
    if (!block) fail(missing(low + i));
    return woplxProgram(block, (message) => fail(`${label(low + i)}: ${message}`), drum);
  });

  return {
    programs: convert(melodic, 0, PROGRAM_COUNT, melodicName, (n) => `${melodicName(n)} (INSTRUMENT=${n}) is missing`, false),
    drums: percussion && convert(percussion, KIT_LOW, DRUM_KEYS.length, drumName, (n) => `${drumName(n)} is missing`, true),
  };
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

/**
 * `banks.json`, checked: `{ banks: [{ name, file, kit, response, level }], kits: [{ name, file, response, level }],
 * drums: { [key]: name }, default: [16 programs from 1], names: [128] }`.
 */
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
  if (!hasKeys(doc, ['banks', 'kits', 'drums', 'default', 'names'])) {
    fail('expected the keys "banks", "kits", "drums", "default" and "names"');
  }
  /** Checks the list `what`: banks and kits have the same fields, and a bank the ones in `more` too. */
  const entries = (what, more) => {
    const list = doc[what];
    if (!Array.isArray(list) || list.length < 1 || list.length > MAX_BANKS) fail(`"${what}" must list 1 to ${MAX_BANKS} ${what}`);
    const keys = ['name', 'file', ...more, 'response', 'level'];
    list.forEach((entry, i) => {
      const at = `${what}[${i}]`;
      if (!hasKeys(entry, keys)) fail(`${at} must have "${keys.join('", "')}"`);
      if (typeof entry.name !== 'string' || !NAME.test(entry.name)) fail(`${at}.name must be 1 to 16 printable ASCII characters`);
      if (typeof entry.file !== 'string' || path.basename(entry.file) !== entry.file || !Object.hasOwn(READERS, path.extname(entry.file))) {
        fail(`${at}.file must name a ${Object.keys(READERS).join(' or ')} file beside banks.json`);
      }
      if (!Object.hasOwn(CURVES, entry.response)) fail(`${at}.response must be "${Object.keys(CURVES).join('" or "')}"`);
      if (!within(entry.level, LEVEL_RANGE)) fail(`${at}.level must be a whole number from ${LEVEL_RANGE.join(' to ')}`);
    });
  };
  entries('kits', []);
  entries('banks', ['kit']);
  doc.banks.forEach((bank, i) => {
    if (!within(bank.kit, [0, doc.kits.length - 1])) fail(`banks[${i}].kit must be the index of a kit, 0 to ${doc.kits.length - 1}`);
  });
  if (doc.drums === null || typeof doc.drums !== 'object' || Array.isArray(doc.drums)) {
    fail(`"drums" must name the keys ${KIT_LOW} to ${KIT_HIGH}`);
  }
  const extra = Object.keys(doc.drums).find((key) => !DRUM_KEYS.includes(key));
  if (extra !== undefined) fail(`"drums" names the keys ${KIT_LOW} to ${KIT_HIGH}, not '${extra}'`);
  const drumNames = new Set();
  for (const key of DRUM_KEYS) {
    const name = doc.drums[key];
    if (name === undefined) fail(`key ${key}: the drum has no name`);
    if (typeof name !== 'string' || !NAME.test(name)) fail(`key ${key}: the name must be 1 to 16 printable ASCII characters`);
    if (drumNames.has(name)) fail(`key ${key}: the name '${name}' is used twice`);
    drumNames.add(name);
  }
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

/** Throws unless every value of `program` beside its operators fits SYNBLAST's program; `label` names it in the message. */
function checkRanges(program, file, label) {
  const check = (values, ranges, what) => {
    for (const [key, range] of Object.entries(ranges)) {
      if (!within(values[key], range)) {
        throw new CliError(`${file}: ${label}: ${what}${key} ${values[key]} is out of range ${range.join(' to ')}`);
      }
    }
  };
  check(program, PROGRAM_RANGES, '');
  program.layers.forEach((layer, k) => check(layer, LAYER_RANGES, `layer ${k + 1} `));
}

/**
 * Reads `dir`'s `banks.json` and converts the files it names. A program is `sounds.mjs`'s `Program`; a bank's `kit` is an
 * index into `kits`, whose `drums[i]` is the drum on key `low + i`; `defaults` is each channel's program in the first
 * bank, counted from 0.
 * Throws a CliError naming the file, and the program (from 1) or the key, on anything unexpected.
 *
 * @typedef {import('./sounds.mjs').Program} Program
 * @returns {{ banks: { name: string, programs: Program[], kit: number }[], kits: { name: string, low: number, drums: Program[] }[], defaults: number[] }}
 */
export function readBanks(dir) {
  const list = readList(path.join(dir, 'banks.json'));
  const files = new Map();
  /** What `file` holds, read once. */
  const read = (file) => {
    if (!files.has(file)) {
      const source = path.join(dir, file);
      files.set(file, { source, ...READERS[path.extname(file)](readFile(source), source) });
    }
    return files.get(file);
  };
  /** A converted program under its name, with the response and level of its bank or kit. */
  const voiced = (program, source, label, name, { response, level }) => {
    checkRanges(program, source, label);
    return { name, curve: CURVES[response], trim: level, ...program };
  };

  const banks = list.banks.map((bank) => {
    const { source, programs } = read(bank.file);
    return {
      name: bank.name,
      programs: programs.map((program, i) => voiced(program, source, `program ${i + 1}`, list.names[i], bank)),
      kit: bank.kit,
    };
  });
  const kits = list.kits.map((kit) => {
    const { source, drums } = read(kit.file);
    if (!drums) throw new CliError(`${source}: no percussion bank, which the kit '${kit.name}' needs`);
    return {
      name: kit.name,
      low: KIT_LOW,
      drums: drums.map((drum, i) => voiced(drum, source, `key ${KIT_LOW + i}`, list.drums[KIT_LOW + i], kit)),
    };
  });
  return { banks, kits, defaults: list.default.map((n) => n - 1) };
}

const own = readBanks(fileURLToPath(new URL('../../src/banks', import.meta.url)));
/** The repo's own factory banks and kits, and each channel's program in the first bank. */
export const BANKS = own.banks;
export const KITS = own.kits;
export const DEFAULTS = own.defaults;

/** The fields of an operator in P_* order. */
const OP_FIELDS = ['AR', 'DR', 'SL', 'RR', 'OL', 'KSL', 'MULT', 'WAVE', 'TREM', 'VIB', 'SUS', 'KSR'];

const cString = (text) => `"${text.replace(/[\\"?]/g, '\\$&')}"`;
const opInit = (op) => `{{${OP_FIELDS.map((field) => op[field]).join(', ')}}}`;
const layerInit = (l) => `{${l.ops}, ${l.detune}, ${l.interval}, {${l.conn}, ${l.fb}, {${l.op.map(opInit).join(', ')}}}}`;
const programInit = (p) =>
  `{${cString(p.name)}, ${p.octave}, ${p.fixed}, ${p.layers.length}, ${p.curve}, ${p.trim}, {${p.layers.map(layerInit).join(', ')}}}`;
/** `programs` as the far array `name`, `size` long. */
const farArray = (name, size, programs) => [
  `const program_t __far ${name}[${size}] = {`,
  programs.map((p) => `    ${programInit(p)}`).join(',\n'),
  '};',
  '',
];

/** The text of `bankdata.h`, which `src/synblast/bank.c` includes: each bank and kit as far data, their tables and the defaults. */
export function bankHeader({ banks, kits, defaults }) {
  const kitInit = (kit, i) => `{${cString(kit.name)}, ${kit.low}, ${kit.drums.length}, kit_${i + 1}}`;
  return [
    '/* Generated from src/banks by synblast build run. */',
    `#define BANK_COUNT ${banks.length}`,
    `#define KIT_COUNT ${kits.length}`,
    '',
    ...banks.flatMap((bank, i) => farArray(`bank_${i + 1}`, 'BANK_PROGRAMS', bank.programs)),
    ...kits.flatMap((kit, i) => farArray(`kit_${i + 1}`, kit.drums.length, kit.drums)),
    `static const program_t __far *const bank_table[BANK_COUNT] = {${banks.map((_, i) => `bank_${i + 1}`).join(', ')}};`,
    `static const char *const bank_names[BANK_COUNT] = {${banks.map((b) => cString(b.name)).join(', ')}};`,
    `static const kit_t kit_table[KIT_COUNT] = {${kits.map(kitInit).join(', ')}};`,
    `static const unsigned char bank_kits[BANK_COUNT] = {${banks.map((b) => b.kit).join(', ')}};`,
    `const unsigned char bank_default[${defaults.length}] = {${defaults.join(', ')}};`,
    '',
  ].join('\n');
}
