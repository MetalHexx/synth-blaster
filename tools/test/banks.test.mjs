import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BANKS, DEFAULTS, readBanks } from '../lib/banks.mjs';
import { CliError } from '../lib/cli.mjs';
import { operatorRegs } from '../lib/engineregs.mjs';
import { makeTempDir, removeDir, runSynblast } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const DIR = path.join(ROOT, 'src', 'banks');
const source = (file) => fs.readFileSync(path.join(DIR, file));
const list = () => JSON.parse(source('banks.json').toString('utf8'));
const [GENERAL_MIDI, TWO_OP, FOUR_OP] = BANKS;
/** Program `number` of `bank`, counted from 1 as the screen does. */
const at = (bank, number) => bank.programs[number - 1];

describe('the bank sources', () => {
  test('are the files at the commits src/banks/AGENTS.md records, byte for byte', () => {
    const digests = {
      'GENMIDI.op2': '92fc03c7734c45b1ece2bfad1f79d1abbd2b27ec6b45fbfb1c5a74f5ce0138c9',
      'fatman-2op.woplx': 'cc2febac5964b368c094269db3d6ae3cf36b8df3692b46d732e63f929bb1a5f2',
      'fatman-4op.woplx': 'c52394265e77f509474e1ada817aa435671240d6fd75da8d5e40ccc25553557c',
    };
    for (const [file, digest] of Object.entries(digests)) {
      assert.equal(crypto.createHash('sha256').update(source(file)).digest('hex'), digest, file);
    }
  });
});

// The sources' register values, read here apart from the converter: a swapped operator or a wrong KSL shows.
describe('every converted program encodes back to the registers of its source', () => {
  /** `{ layers: [{ ops: [[20h, 40h, 60h, 80h, E0h]], c0: [] }] }` of a converted program. */
  const encoded = (program) => program.layers.map((layer) => ({
    ops: layer.op.map(operatorRegs),
    c0: layer.ops === 4 ? [layer.fb * 2 + (layer.conn & 1), layer.conn >> 1] : [layer.fb * 2 + layer.conn],
  }));

  test('GENMIDI.op2', () => {
    const bytes = source('GENMIDI.op2');
    for (let i = 0; i < 128; i++) {
      const record = bytes.subarray(8 + i * 36, 8 + (i + 1) * 36);
      const layers = (record[0] & 4 ? [4, 20] : [4]).map((from) => ({
        ops: [from, from + 7].map((o) => [record[o], record[o + 4] | record[o + 5], record[o + 1], record[o + 2], record[o + 3]]),
        c0: [record[from + 6]],
      }));
      assert.deepEqual(encoded(GENERAL_MIDI.programs[i]), layers, `program ${i + 1}`);
    }
  });

  for (const [bank, file, order] of [[TWO_OP, 'fatman-2op.woplx', [1, 0]], [FOUR_OP, 'fatman-4op.woplx', [1, 0, 3, 2]]]) {
    test(file, () => {
      const [melodic] = source(file).toString('latin1').split('MELODIC_BANK_END');
      const instruments = melodic.split(/^INSTRUMENT=/m).slice(1);
      assert.equal(instruments.length, 128);
      for (const text of instruments) {
        const number = Number.parseInt(text, 10);
        const value = (line, key) => Number(new RegExp(`^${line}:.*?\\b${key}=(-?\\d+);`, 'm').exec(text)[1]);
        const ops = order.map((n) => {
          const of = (key) => value(`OP${n}`, key);
          return [
            of('AM') * 128 + of('VB') * 64 + of('EG') * 32 + of('KR') * 16 + of('ML'),
            of('KL') * 64 + of('TL'),
            of('AT') * 16 + of('DC'),
            of('ST') * 16 + of('RL'),
            of('WF'),
          ];
        });
        const c0 = [value('FBCONN', 'FB1') * 2 + value('FBCONN', 'CONN1'), ...(order.length === 4 ? [value('FBCONN', 'CONN2')] : [])];
        assert.deepEqual(encoded(bank.programs[number]), [{ ops, c0 }], `program ${number + 1}`);
      }
    });
  }
});

describe('the factory banks', () => {
  test('are three, of 128 programs under the shared names, with a default program for each channel', () => {
    assert.deepEqual(BANKS.map((b) => b.name), ['General MIDI', 'Fat Man 2-OP', 'Fat Man 4-OP']);
    for (const bank of BANKS) assert.deepEqual(bank.programs.map((p) => p.name), list().names, bank.name);
    assert.deepEqual(DEFAULTS, list().default.map((n) => n - 1));
  });

  test('only General MIDI 123, 126 and 127 have a fixed pitch', () => {
    const fixed = BANKS.flatMap((bank, b) => bank.programs.flatMap((p, i) => (p.fixed ? [[b, i + 1, p.fixed]] : [])));
    assert.deepEqual(fixed, [[0, 123, 77], [0, 126, 29], [0, 127, 77]]);
  });

  test('General MIDI note offsets and fine tunes become octave, interval and detune', () => {
    const pitch = (number) => {
      const { octave, layers } = at(GENERAL_MIDI, number);
      return [octave, ...layers.map((l) => [l.interval, l.detune])];
    };
    assert.deepEqual(pitch(30).slice(2), [[12, 3]]);
    assert.deepEqual([pitch(48)[0], pitch(48)[2]], [-2, [24, 1]]);
    assert.deepEqual(pitch(113).slice(0, 2), [0, [5, 0]]);
    assert.deepEqual(pitch(121).slice(0, 2), [-1, [-2, 0]]);
    assert.equal(GENERAL_MIDI.programs.filter((p) => p.layers.length === 2).length, 100);
  });

  test("a Fat Man note offset becomes the program's octave", () => {
    const octaves = FOUR_OP.programs.flatMap((p, i) => (p.octave ? [[i + 1, p.octave]] : []));
    assert.deepEqual(octaves, [[4, 1], [8, 1], [11, 1], [12, 1], [13, 1], [19, -1], [20, 1], [59, 1]]);
  });

  test("the Fat Man banks' operators come out modulator first", () => {
    assert.deepEqual(at(TWO_OP, 1).layers[0].op.map((o) => o.OL), [48, 57]);
    const [layer] = at(FOUR_OP, 1).layers;
    assert.deepEqual([layer.op.map((o) => o.OL), layer.conn, layer.fb], [[48, 60, 38, 62], 2, 4]);
  });
});

describe('a bank file that cannot be converted', () => {
  // A copy of the CLI and its banks, since the factory banks are the ones beside it.
  const root = makeTempDir();
  after(() => removeDir(root));
  for (const item of ['package.json', 'CHANGELOG.md', 'tools', path.join('src', 'banks')]) {
    fs.cpSync(path.join(ROOT, item), path.join(root, item), { recursive: true });
  }
  fs.appendFileSync(path.join(root, 'src', 'banks', 'fatman-2op.woplx'), 'junk\n');
  const synblast = (...args) => runSynblast(args, { script: path.join(root, 'tools', 'synblast.mjs') });

  test('leaves alone the commands that do not use the banks', () => {
    for (const args of [['--help'], ['version', 'show', '--json']]) {
      const result = synblast(...args);
      assert.equal(result.code, 0, `${args.join(' ')}: ${result.stderr}`);
    }
  });

  test('fails a command that does, naming the file in the JSON envelope', () => {
    const result = synblast('engine', 'check', '--json');
    assert.equal(result.code, 1);
    const { ok, error } = JSON.parse(result.stdout);
    assert.equal(ok, false);
    assert.match(error.message, /fatman-2op\.woplx: unexpected lines/);
  });
});

describe('the converter refuses', () => {
  const dirs = [];
  after(() => dirs.forEach(removeDir));

  /** A folder with a `banks.json` that lists only `file`, holding `content`; `change` alters the list first. */
  const folder = (file, content = source(file), change = () => {}) => {
    const dir = makeTempDir();
    dirs.push(dir);
    const doc = { ...list(), banks: [{ name: 'Test', file }] };
    change(doc);
    fs.writeFileSync(path.join(dir, 'banks.json'), JSON.stringify(doc));
    fs.writeFileSync(path.join(dir, file), content);
    return dir;
  };
  const refuses = (dir, message) => assert.throws(() => readBanks(dir), (err) => {
    assert.ok(err instanceof CliError, String(err));
    assert.match(err.message, message);
    return true;
  });

  /** GENMIDI.op2 with `change` applied to program `number`'s record. */
  const op2 = (number, change) => {
    const bytes = Buffer.from(source('GENMIDI.op2'));
    change(bytes.subarray(8 + (number - 1) * 36, 8 + number * 36));
    return folder('GENMIDI.op2', bytes);
  };
  /** A Fat Man bank with the first `from` in instrument `index` (from 0) replaced by `to`. */
  const woplx = (file, index, from, to) => {
    const text = source(file).toString('latin1');
    const start = text.indexOf(`INSTRUMENT=${index}:`);
    return folder(file, text.slice(0, start) + text.slice(start).replace(from, to));
  };

  test('a short file and a bad magic', () => {
    refuses(folder('GENMIDI.op2', source('GENMIDI.op2').subarray(0, 4000)), /GENMIDI\.op2: 4000 bytes/);
    const bytes = Buffer.from(source('GENMIDI.op2'));
    bytes[0] = 0x21;
    refuses(folder('GENMIDI.op2', bytes), /GENMIDI\.op2: not an OP2 bank/);
    const text = source('fatman-4op.woplx');
    refuses(folder('fatman-4op.woplx', text.subarray(0, 9000)), /fatman-4op\.woplx: program \d+: .*ends before MELODIC_BANK_END/);
    refuses(folder('fatman-2op.woplx', Buffer.concat([Buffer.from('x'), source('fatman-2op.woplx')])), /not a WOPLX bank/);
  });

  test('an unknown flag', () => {
    refuses(op2(5, (record) => { record[0] |= 8; }), /GENMIDI\.op2: program 5: unknown flags/);
  });

  test('a value out of range, a register value or a pitch', () => {
    refuses(op2(7, (record) => { record[4 + 3] = 8; }), /GENMIDI\.op2: program 7: waveform 8/);
    refuses(op2(9, (record) => { record.writeInt16LE(600, 4 + 14); }), /GENMIDI\.op2: program 9: octave/);
    refuses(woplx('fatman-2op.woplx', 2, /TL=\d+/, 'TL=64'), /fatman-2op\.woplx: program 3: OP0: TL=64 is out of range/);
  });

  test('a key or a line it does not know', () => {
    refuses(woplx('fatman-4op.woplx', 4, 'KR=', 'XX=1;KR='), /program 5: OP0: unexpected 'XX=1'/);
    refuses(woplx('fatman-4op.woplx', 4, 'FLAGS:', 'PAN: 1;\nFLAGS:'), /program 5: unexpected line 'PAN: 1;'/);
    refuses(folder('GENMIDI.op2', undefined, (doc) => { doc.extra = 1; }), /banks\.json: expected the keys/);
  });

  test('a missing program', () => {
    const text = source('fatman-2op.woplx').toString('latin1');
    const without = text.slice(0, text.indexOf('INSTRUMENT=7:')) + text.slice(text.indexOf('INSTRUMENT=8:'));
    refuses(folder('fatman-2op.woplx', without), /fatman-2op\.woplx: program 8 \(INSTRUMENT=7\) is missing/);
  });

  test('a name of 17 characters, and a name used twice', () => {
    const named = (name) => folder('GENMIDI.op2', undefined, (doc) => { doc.names[3] = name; });
    refuses(named('A'.repeat(17)), /banks\.json: program 4: the name must be 1 to 16/);
    refuses(named('Grand Piano'), /banks\.json: program 4: .*used twice/);
  });
});
