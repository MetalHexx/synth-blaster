import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { CliError } from '../lib/cli.mjs';
import { inputIndex, labPortName, listPorts, openSender } from '../lib/midi.mjs';
import { makeTempDir, removeDir, runSynblast } from './helpers.mjs';
import { fakeMidiEnv } from './vmenv.mjs';

const INPUTS = ['ARTURIA MIDI In', 'SYNBLAST'];
const OUTPUTS = ['Microsoft GS Wavetable Synth', 'ARTURIA MIDI Out', 'SYNBLAST'];

let tmp;
let log;
beforeEach(() => {
  tmp = makeTempDir('synblast-midi-');
  log = path.join(tmp, 'requests.log');
});
afterEach(() => removeDir(tmp));

const helperEnv = (extra = {}) => ({
  ...fakeMidiEnv({
    FAKEMIDI_INPUTS: JSON.stringify(INPUTS),
    FAKEMIDI_OUTPUTS: JSON.stringify(OUTPUTS),
    FAKEMIDI_LOG: log,
    ...extra,
  }),
});
const ctxFor = (extra, opts = {}) => ({ env: { ...helperEnv(), ...extra }, opts });
const requests = () => fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

describe('port name', () => {
  test('--port wins over SYNBLAST_MIDI_PORT, which wins over SYNBLAST', () => {
    assert.equal(labPortName({ env: {}, opts: {} }), 'SYNBLAST');
    assert.equal(labPortName({ env: { SYNBLAST_MIDI_PORT: 'FROM-ENV' }, opts: {} }), 'FROM-ENV');
    assert.equal(labPortName({ env: { SYNBLAST_MIDI_PORT: 'FROM-ENV' }, opts: { port: 'FROM-FLAG' } }), 'FROM-FLAG');
  });
});

describe('helper protocol', () => {
  test('list returns the inputs and outputs', async () => {
    assert.deepEqual(await listPorts(ctxFor()), { inputs: INPUTS, outputs: OUTPUTS });
  });

  test('inputIndex matches ignoring case, and names the inputs when it is absent', async () => {
    assert.equal(await inputIndex(ctxFor(), 'synblast'), 1);
    await assert.rejects(inputIndex(ctxFor(), 'NOPE'), (err) => {
      assert.ok(err instanceof CliError);
      assert.match(err.message, /no MIDI input named NOPE/);
      assert.match(err.hint, /0 ARTURIA MIDI In, 1 SYNBLAST/);
      return true;
    });
  });

  test('open, send and close put hex on the wire and report the totals', async () => {
    const sender = await openSender(ctxFor(), 'SYNBLAST');
    const result = await sender.send([Buffer.from([0x90, 0x3c, 0x64]), Buffer.from([0xf0, 0x7d, 0x01, 0x02, 0xf7])]);
    await sender.close();
    assert.equal(result.messages, 2);
    assert.equal(result.bytes, 8);
    assert.equal(typeof result.elapsedMs, 'number');
    assert.deepEqual(requests(), [
      { op: 'open', name: 'SYNBLAST' },
      { op: 'send', hex: ['903C64', 'F07D0102F7'] },
      { op: 'close' },
    ]);
  });

  test('a missing output is an error carrying the helper message', async () => {
    await assert.rejects(openSender(ctxFor(), 'NOPE'), /no MIDI output named NOPE/);
  });

  test('a helper that dies mid-send is a CliError that carries its stderr', async () => {
    const sender = await openSender(ctxFor({ FAKEMIDI_DIE_ON_SEND: '1' }), 'SYNBLAST');
    await assert.rejects(sender.send([Buffer.from([0x90, 0x3c, 0x64])]), (err) => {
      assert.ok(err instanceof CliError);
      assert.match(err.message, /exited/);
      assert.match(err.message, /boom/);
      return true;
    });
    await sender.close();
  });

  test('a helper that cannot start is a CliError', async () => {
    const env = { SYNBLAST_MIDI_HELPER: path.join(tmp, 'no-such-helper'), SYNBLAST_MIDI_HELPER_PREFIX_ARGS: undefined };
    await assert.rejects(listPorts({ env, opts: {} }), (err) => err instanceof CliError && /could not start/.test(err.message));
  });
});

describe('midi verbs', () => {
  const run = (args, extra) => runSynblast(args, { env: helperEnv(extra) });

  test('list prints KIND, INDEX and NAME and marks the lab port', () => {
    const result = run(['midi', 'list']);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /KIND\s+INDEX\s+NAME/);
    assert.match(result.stdout, /input\s+1\s+SYNBLAST\s+\(lab port\)/);
    assert.match(result.stdout, /output\s+2\s+SYNBLAST\s+\(lab port\)/);
    assert.doesNotMatch(result.stdout, /ARTURIA MIDI In\s+\(lab port\)/);
  });

  test('--port moves the mark', () => {
    const result = run(['midi', 'list', '--port', 'arturia midi out']);
    assert.match(result.stdout, /output\s+1\s+ARTURIA MIDI Out\s+\(lab port\)/);
  });

  test('run --part sysex-short sends only that part', () => {
    const result = run(['midi', 'run', '--part', 'sysex-short', '--json']);
    assert.equal(result.code, 0, result.stderr);
    const data = JSON.parse(result.stdout).data;
    assert.equal(data.bytes, 7);
    assert.deepEqual(data.sent.map((s) => s.part), ['sysex-short']);
    const send = requests().find((r) => r.op === 'send');
    assert.deepEqual(send.hex, ['F07D01020304F7']);
  });

  test('run --part all sends every part in order, and --burst sets the burst length', () => {
    const result = run(['midi', 'run', '--burst', '1', '--json']);
    assert.equal(result.code, 0, result.stderr);
    const data = JSON.parse(result.stdout).data;
    assert.deepEqual(data.sent.map((s) => s.part), ['short', 'sysex-short', 'sysex-long', 'burst']);
    assert.ok(Math.abs(data.sent[3].bytes - 3125) <= 6);
  });

  test('run refuses a bad --burst and an unknown part', () => {
    assert.equal(run(['midi', 'run', '--burst', '0']).code, 2);
    assert.equal(run(['midi', 'run', '--part', 'nope']).code, 2);
  });

  test('check refuses a --burst whose test set MIDITEST cannot record, and midi run does not', () => {
    const check = run(['midi', 'check', '--burst', '30']);
    assert.equal(check.code, 2);
    assert.match(check.stderr, /records at most 60000 bytes/);
    assert.equal(run(['midi', 'run', '--part', 'short', '--burst', '30']).code, 0);
  });

  test('run into a port that is absent fails with the helper message', () => {
    const result = run(['midi', 'run', '--port', 'NOPE']);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /no MIDI output named NOPE/);
  });
});
