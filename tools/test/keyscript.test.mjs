import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { BANKS, KITS } from '../lib/banks.mjs';
import { LINEUP, engineSet } from '../lib/engineset.mjs';
import { waitExceptionFor } from '../lib/engineverify.mjs';
import { decodeReport } from '../lib/guestlink.mjs';
import { interfaceScript, verifyKeys } from '../lib/keyscript.mjs';
import { DETUNE_ADDED, programRingTicks } from '../lib/sounds.mjs';
import { engineReport, keysReport, parseKeyScript } from './fakeguest.mjs';

const prefixed = (lines) => lines.map((text) => `SBLAB ${text}`);
const EXT = 0x100;
/** The line-up's program of each channel, from channel 1. */
const LINED_UP = LINEUP.map(({ bank, number }) => BANKS[bank].programs[number]);

describe('interfaceScript', () => {
  const { text, expect } = interfaceScript();
  const { steps } = parseKeyScript(text);
  const kinds = (kind) => steps.filter((step) => step.kind === kind);
  const index = (match) => steps.findIndex(match);

  test('is a script the grammar accepts, in ASCII with CRLF line ends', () => {
    assert.equal(parseKeyScript(text).error, undefined);
    assert.ok([...text].every((ch) => ch.charCodeAt(0) < 128));
    assert.ok(text.endsWith('\r\n') && !/[^\r]\n/.test(text));
  });

  test('waits for the host at its start and again before it quits, and takes the shots the expectations name', () => {
    assert.equal(steps[0].kind, 'AWAIT');
    assert.equal(kinds('AWAIT').length, 2);
    assert.deepEqual(kinds('SHOT').map((step) => step.name), expect.shots.map((shot) => shot.name));
    const last = index((step) => step.kind === 'AWAIT' && step !== steps[0]);
    assert.deepEqual(steps.slice(last + 1).map((step) => step.kind).slice(-3), ['TAP', 'SHOT', 'TAP']);
    assert.deepEqual(steps.at(-1).keys, [0x15]);
  });

  test('redraws the channel view for over ten seconds, and waits out the longest fade (55 ticks) after the last piano release', () => {
    const open = index((step) => step.kind === 'TAP' && step.keys[0] === 0x1c);
    const leave = index((step, i) => i > open && step.kind === 'TAP' && step.keys[0] === 0x3c);
    const ticks = steps.slice(open, leave).filter((step) => step.kind === 'WAIT').reduce((sum, step) => sum + step.ticks, 0);
    assert.ok(ticks >= 182, `${ticks} ticks of redraws`);

    const lastRelease = steps.findLastIndex((step) => step.kind === 'UP' || (step.kind === 'TAP' && step.keys.at(-1) === 0x57));
    const fade = index((step, i) => i > lastRelease && step.kind === 'WAIT' && step.ticks > 55);
    assert.ok(fade > lastRelease && fade < steps.findLastIndex((step) => step.kind === 'AWAIT'));
  });

  test('undoes the Random of channel 2 with a CHORD of Ctrl+Z, so every event of it is queued before the interface sees the first', () => {
    const at = index((step) => step.kind === 'CHORD');
    assert.deepEqual(steps[at].combos, [[0x1d, 0x2c]]);
    assert.deepEqual(steps.slice(at - 6, at).map((step) => step.kind), ['TAP', 'DOWN', 'WAIT', 'TAP', 'WAIT', 'UP'], 'right after the piano key is released');
    assert.deepEqual(expect.programs.find((p) => p.ch === 2), { ch: 2, is: 'lineup' });
  });

  test('every key it presses it releases, and it leaves no modifier down', () => {
    const down = new Set();
    for (const step of steps) {
      if (step.kind === 'DOWN') down.add(step.key);
      if (step.kind === 'UP') down.delete(step.key);
    }
    assert.deepEqual([...down], []);
  });

  test('expects channels 3, 9, 10 and 16 revoiced in their layers, 4, 5, 7, 8 and 11 to 15 as the walk makes them and the rest on the line-up, channel 1 muted, channel 5 at L and channel 6 five steps quieter', () => {
    assert.deepEqual(expect.programs.filter((p) => p.is !== 'lineup').map((p) => [p.ch, p.is, p.layers]), [
      [3, 'edited', [1, 2]],
      [4, 'program', undefined],
      [5, 'program', undefined],
      [7, 'program', undefined],
      [8, 'program', undefined],
      [9, 'edited', [1, 2]],
      [10, 'edited', [1]],
      [11, 'program', undefined],
      [12, 'program', undefined],
      [13, 'program', undefined],
      [14, 'program', undefined],
      [15, 'program', undefined],
      [16, 'edited', [2]],
    ]);
    const restored = expect.programs[7].program;
    const wave = LINED_UP[7].layers[0].op[0].WAVE;
    assert.deepEqual(restored.layers.map((layer) => layer.op[0].WAVE), [wave, wave + 1], 'the layer the undo brings back holds the edit made before its removal');
    assert.equal(expect.programs.length, 16);
    const { program } = expect.programs[6];
    const [first, second] = program.layers;
    assert.deepEqual([program.octave, first.ops, first.op[0].WAVE, second.detune, second.interval, second.ops], [1, 2, 1, 4, 1, 4]);
    assert.equal(LINED_UP[6].layers.length, 1, "the bank's program is left alone");
    assert.deepEqual(expect.channels, [
      { ch: 1, xfade: 64, mute: 1 },
      { ch: 5, pan: 'L' },
      { ch: 6, volDelta: -5 },
      { ch: 8, xfade: 64, mute: 1 },
      { ch: 9, xfade: 21, mute: 3 },
      { ch: 10, xfade: 64, mute: 0 },
    ]);
    assert.deepEqual(expect.programs[9].kit, { bank: 2, number: 0 }, 'channel 10 ends on drums, on F3’s kit');
    const shot = index((step) => step.kind === 'SHOT' && step.name === 'overview');
    const isLeft = (step) => step.kind === 'TAP' && step.keys.length === 1 && step.keys[0] === 0x4b + EXT;
    let counted = 0;
    while (isLeft(steps[shot - 1 - counted])) counted++;
    assert.equal(counted, 5, 'the presses of Left right before the overview shot');
  });

  test('ends by putting channel 10 on drums and striking a closed hi-hat with no note-off, then sends it nothing and waits past its ring', () => {
    const drumsAt = steps.findLastIndex((step) => step.kind === 'MIDI' && step.bytes[0] === 0xb9);
    assert.deepEqual(steps.slice(drumsAt, drumsAt + 2).map((step) => step.bytes), [[0xb9, 83, 127], [0x99, 42, 100]]);
    assert.equal(steps[drumsAt + 2].kind, 'WAIT');
    const { drums } = KITS[BANKS[1].kit];
    assert.ok(steps[drumsAt + 2].ticks > programRingTicks(drums[42 - 35]), `${steps[drumsAt + 2].ticks} ticks`);
    assert.ok(steps.slice(drumsAt + 2).every((step) => step.kind !== 'MIDI'));
    assert.ok(drumsAt > steps.findLastIndex((step) => step.kind === 'AWAIT'), 'after the load');
  });

  test('silences channel 10 straight after the second AWAIT, ahead of its last strike: the load’s drums ring past its all-notes-off', () => {
    const last = steps.findLastIndex((step) => step.kind === 'AWAIT');
    assert.deepEqual(steps[last + 1], { kind: 'MIDI', bytes: [0xb9, 120, 0] });
    assert.ok(last + 1 < steps.findLastIndex((step) => step.kind === 'MIDI' && step.bytes[0] === 0x99));
  });

  test('switches channel 10 by F5 from the overview and the channel view, once for a held key, and by CC 83 with the kit list open and closed', () => {
    const F5 = 0x3f;
    const held = index((step) => step.kind === 'DOWN' && step.key === F5);
    assert.deepEqual(steps.slice(held, held + 3).map((step) => [step.kind, step.key]), [['DOWN', F5], ['DOWN', F5], ['UP', F5]]);
    const closes = index((step) => step.kind === 'MIDI' && step.bytes[0] === 0xb9 && step.bytes[1] === 83);
    assert.deepEqual(steps.slice(closes, closes + 2).map((step) => step.bytes), [[0xb9, 83, 0], [0xb9, 83, 127]]);
    assert.deepEqual(steps[closes - 1].keys, [0x1d, 0x51 + EXT], 'the list has just moved a bank');
    assert.deepEqual(steps.slice(closes + 2, closes + 5).map((step) => step.keys), [[0x1c], [F5], [0x01]], 'F5 in the channel view');
  });

  test('takes three shots of channel 10 on drums and back and five of its drums, which fills the script’s room', () => {
    const names = expect.shots.map((shot) => shot.name);
    assert.deepEqual(names.slice(names.indexOf('list') + 1), ['drums', 'kits', 'normal', 'top', 'edited', 'plain', 'kitback', 'replaced', 'prompt']);
    assert.equal(names.length, 24);
  });

  test('chooses channel 10’s drums by X, C and P, steps past the kit’s last one, then sends notes over MIDI before the shot', () => {
    const { low, drums } = KITS[BANKS[1].kit];
    const ups = low + drums.length - 1 - 64 + 1;
    const at = index((step) => step.kind === 'SHOT' && step.name === 'top');
    const chosen = steps.slice(at - ups - 6, at);
    assert.deepEqual(chosen.slice(0, 3).map((step) => step.keys), [[0x2d], [0x2e], [0x19]]);
    assert.ok(chosen.slice(3, 3 + ups).every((step) => step.keys.join() === [0x1d, 0x48 + EXT].join()));
    assert.deepEqual(chosen.slice(3 + ups).map((step) => step.bytes ?? step.kind), [[0x99, 45, 100], [0x99, 50, 100], 'WAIT']);
  });

  test('leaves the kick of channel 5’s kit and two snares of channel 10’s edited, each by what the walk did to it', () => {
    const kit = KITS[BANKS[2].kit];
    const factory = (key) => kit.drums[key - kit.low];
    assert.deepEqual(expect.drums.map(({ ch, key }) => [ch, key]), [[5, 36], [10, 38], [10, 40]]);
    const [, first, second] = expect.drums.map((drum) => drum.program);
    assert.deepEqual([first.layers.length, first.fixed, first.layers[1].detune], [2, factory(38).fixed, DETUNE_ADDED]);
    assert.deepEqual([second.layers.length, second.fixed, second.layers[0].op[0].OL], [1, factory(40).fixed + 1, factory(40).layers[0].op[0].OL - 1]);
  });

  test('switches every channel it puts on drums back, but channel 10, which ends there', () => {
    const onDrums = new Set();
    for (const { bytes } of kinds('MIDI')) {
      if ((bytes[0] & 0xf0) !== 0xb0 || bytes[1] !== 83) continue;
      if (bytes[2] >= 64) onDrums.add((bytes[0] & 0x0f) + 1);
      else onDrums.delete((bytes[0] & 0x0f) + 1);
    }
    assert.deepEqual([...onDrums], [10]);
  });

  test('expects the banks and numbers the walk leaves, edited only where an edit followed the pick', () => {
    const moved = expect.programs.filter((p) => p.slot).map((p) => [p.ch, p.slot.bank, p.slot.number, p.edited]);
    assert.deepEqual(moved, [[4, 2, 5, false], [5, 1, 5, false], [11, 2, 16, true], [13, 1, 126, false], [14, 0, 5, false], [15, 2, 98, false]]);
    const { program } = expect.programs[11];
    assert.equal(program.layers[0].op[0].OL, LINED_UP[11].layers[0].op[0].OL - 2, "channel 12 stops two edits down: the history keeps ten steps");
  });
});

describe('the key script grammar, as the fake guest reads it', () => {
  const parse = (...lines) => parseKeyScript(lines.join('\n'));
  const error = (...lines) => parse(...lines).error;

  test('reads each step, ignoring blank lines, comments and the case of names, CRLF or LF', () => {
    const script = ['; a walk', '', 'await', '  tap F1   ; help', 'Down a', 'UP A', 'wait 12', 'shot Help1'];
    const want = [
      { kind: 'AWAIT' },
      { kind: 'TAP', keys: [0x3b] },
      { kind: 'DOWN', key: 0x1e },
      { kind: 'UP', key: 0x1e },
      { kind: 'WAIT', ticks: 12 },
      { kind: 'SHOT', name: 'help1' },
    ];
    assert.deepEqual(parseKeyScript(script.join('\n')).steps, want);
    assert.deepEqual(parseKeyScript(`${script.join('\r\n')}\r\n`).steps, want);
  });

  test('maps combinations to set-1 scan codes, modifiers first, the grey keys with the extended bit', () => {
    const steps = parse('TAP CTRL+Z', 'TAP SHIFT+TAB', 'TAP ALT+2', 'TAP CTRL+RIGHT', 'TAP ctrl+alt+shift+F12', 'TAP 0', 'TAP SPACE', 'TAP DEL').steps;
    assert.deepEqual(steps.map((step) => step.keys), [
      [0x1d, 0x2c],
      [0x2a, 0x0f],
      [0x38, 0x03],
      [0x1d, 0x4d + EXT],
      [0x1d, 0x38, 0x2a, 0x58],
      [0x0b],
      [0x39],
      [0x53 + EXT],
    ]);
  });

  test('reads CHORD as TAP does, with the verb in its own messages, and several combinations up to 8 events', () => {
    assert.deepEqual(parse('CHORD CTRL+Z', 'chord F1', 'CHORD PGDN,CTRL+Z').steps, [
      { kind: 'CHORD', combos: [[0x1d, 0x2c]] },
      { kind: 'CHORD', combos: [[0x3b]] },
      { kind: 'CHORD', combos: [[0x51 + EXT], [0x1d, 0x2c]] },
    ]);
    assert.equal(error('CHORD'), 'key script line 1: CHORD needs a key');
    assert.equal(error('CHORD F1,'), 'key script line 1: CHORD needs a key');
    assert.equal(error('CHORD A+Z'), "key script line 1: 'A' is not a modifier");
    assert.equal(error('CHORD CTRL+ALT+SHIFT+CTRL+Z'), 'key script line 1: at most 3 modifiers before the key');
    assert.equal(error('CHORD CTRL+ALT+SHIFT+Z'), undefined);
    assert.equal(error('CHORD CTRL+ALT+SHIFT+Z,F1'), 'key script line 1: a CHORD has at most 8 events');
  });

  test('reads MIDI as a channel message of two or three bytes in hex, as many as its status takes', () => {
    assert.deepEqual(parse('MIDI C230', 'midi ba0002').steps, [{ kind: 'MIDI', bytes: [0xc2, 0x30] }, { kind: 'MIDI', bytes: [0xba, 0, 2] }]);
    for (const bad of ['MIDI', 'MIDI C2', 'MIDI C23000', 'MIDI B007', 'MIDI 3040', 'MIDI F001', 'MIDI C280', 'MIDI B00780', 'MIDI XY30', 'MIDI C2,30']) {
      assert.equal(error(bad), 'key script line 1: MIDI takes a channel message of 2 or 3 bytes in hex', bad);
    }
  });

  test('knows every key name of the grammar', () => {
    const names = [...Array.from({ length: 12 }, (_, i) => `F${i + 1}`), 'ESC', 'ENTER', 'TAB', 'SPACE', 'BKSP', 'UP', 'DOWN', 'LEFT', 'RIGHT', 'PGUP', 'PGDN', 'HOME', 'END', 'INS', 'DEL', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 'CTRL', 'ALT', 'SHIFT'];
    assert.equal(parse(...names.map((name) => `TAP ${name}`)).error, undefined);
  });

  test('names the line and the reason for a bad step, counting blank and comment lines', () => {
    assert.equal(error('AWAIT', '', '; note', 'JUMP 3'), "key script line 4: unknown step 'JUMP'");
    assert.equal(error('TAP F13'), "key script line 1: unknown key 'F13'");
    assert.equal(error('DOWN CTRL+Z'), "key script line 1: unknown key 'CTRL+Z'");
    assert.equal(error('TAP'), 'key script line 1: TAP needs a key');
    assert.equal(error('DOWN'), 'key script line 1: DOWN and UP need a key');
    assert.equal(error('TAP A+Z'), "key script line 1: 'A' is not a modifier");
    assert.equal(error('TAP CTRL+'), 'key script line 1: a key name is missing in the combination');
    assert.equal(error('TAP CTRL+ALT+SHIFT+CTRL+Z'), 'key script line 1: at most 3 modifiers before the key');
    assert.equal(error('AWAIT now'), 'key script line 1: AWAIT takes no argument');
    assert.equal(error('TAP A B'), 'key script line 1: a step has one argument at most');
  });

  test('takes WAIT as 0 to 65535 ticks and nothing else', () => {
    assert.deepEqual(parse('WAIT 0', 'WAIT 65535').steps.map((step) => step.ticks), [0, 65535]);
    for (const bad of ['WAIT', 'WAIT x', 'WAIT -1', 'WAIT 1.5']) assert.match(error(bad), /^key script line 1: WAIT needs a number of ticks$/);
    for (const bad of ['WAIT 65536', 'WAIT 000001']) assert.match(error(bad), /^key script line 1: WAIT takes 0 to 65535 ticks$/);
  });

  test('takes shot names of 1 to 8 of a-z and 0-9, each once, and at most twenty-four shots', () => {
    assert.equal(parse('SHOT a', 'SHOT abcdefg8').error, undefined);
    assert.equal(error('SHOT'), 'key script line 1: SHOT needs a name');
    for (const bad of ['SHOT abcdefghi', 'SHOT a-b', 'SHOT a_b']) assert.match(error(bad), /a shot name is 1 to 8 of a-z and 0-9$/);
    assert.equal(error('SHOT one', 'SHOT ONE'), 'key script line 2: a shot name can be used once');
    const shots = Array.from({ length: 25 }, (_, i) => `SHOT s${i}`);
    assert.equal(parse(...shots.slice(0, 24)).error, undefined);
    assert.equal(error(...shots), 'key script line 25: at most 24 shots');
  });

  test('takes 1,024 steps at most, counting steps and not lines, and lines of under 127 characters', () => {
    assert.equal(parse(...Array(1024).fill('AWAIT'), '', '; end').error, undefined);
    assert.equal(error(...Array(1025).fill('AWAIT')), 'key script line 1025: too many steps (at most 1024)');
    assert.equal(parse(`; ${'x'.repeat(123)}`).error, undefined);
    assert.equal(error(`; ${'x'.repeat(125)}`), 'key script line 1: the line is too long');
  });
});

describe('verifyKeys', () => {
  const set = engineSet({ sensing: 'feed-only' });
  const before = decodeReport(prefixed(engineReport({ feed: set.feed, cable: Buffer.alloc(0), port: '330', version: '0.0.1', quit: false })));
  const { text, expect } = interfaceScript();
  const shotNames = parseKeyScript(text).steps.filter((step) => step.kind === 'SHOT').map((step) => step.name);
  const report = (options = {}) => decodeReport(prefixed(keysReport({ before, shotNames, ...options })));
  const verify = (given, options = {}) => verifyKeys({ report: given, before, expect, display: 'vga', ...options });

  test('passes a faithful report B, on a colour display and on a mono one', () => {
    assert.deepEqual(verify(report()), { ok: true, problems: [] });
    assert.deepEqual(verify(report({ display: 'mono' }), { display: 'mono' }), { ok: true, problems: [] });
  });

  test('wants the card to hold the back buffer as that display shows it', () => {
    const given = report();
    for (const tag of ['help.back', 'help.card']) given.cells[tag][1] = 0x0b;
    assert.deepEqual(verify(given).problems, []);
    assert.match(verify(given, { display: 'mono' }).problems.join(), /shot help: the card's screen differs from what was drawn at row 0 col 0/);
    assert.match(verify(report(), { display: 'amber' }).problems.join(), /display: expected one of vga, ega, mono, got amber/);
  });

  test('fails a program that is not back on its line-up one, and names what differs', () => {
    const { problems } = verify(report({ script: 'unrestored' }));
    const { fb } = LINED_UP[1].layers[0];
    assert.deepEqual(problems, [`program 2: expected its line-up program (Finger Bass), but fb is ${(fb + 1) & 7}, line-up ${fb}`, 'CHAN 2: edited: expected 0, got 1']);
  });

  test('judges a revoiced program layer by layer: each revoiced layer changed, every other value as the line-up has it', () => {
    const problems = (ch, layer, change) => {
      const given = report();
      const at = given.programs.findIndex((line) => line.ch === ch && line.layer === layer);
      const picked = LINED_UP[ch - 1].layers[layer - 1];
      given.programs[at] = { ...given.programs[at], ...change(picked) };
      return verify(given).problems;
    };
    const asBuilt = (layer) => ({ fb: layer.fb });
    const wrong = (name, layers, what) => [`program ${name === 'Slow Strings' ? 3 : 16}: expected its line-up program (${name}) with a new voice in layer ${layers}, but ${what}`];
    assert.deepEqual(problems(3, 2, asBuilt), wrong('Slow Strings', '1 and 2', 'layer 2 has no new voice'));
    assert.deepEqual(problems(16, 2, asBuilt), wrong('Choir Pad', '2', 'layer 2 has no new voice'));
    const { fb } = LINED_UP[15].layers[0];
    assert.deepEqual(problems(16, 1, () => ({ fb: fb ^ 1 })), wrong('Choir Pad', '2', `layer 1 fb is ${fb ^ 1}, line-up ${fb}`));
    const { detune } = LINED_UP[2].layers[1];
    assert.deepEqual(problems(3, 2, () => ({ detune: detune + 1 })), wrong('Slow Strings', '1 and 2', `layer 2 detune is ${detune + 1}, line-up ${detune}`));
  });

  test("refuses a revoiced layer whose heard operator has a multiplier that puts the note out of tune", () => {
    /** The verdict once channel 16's revoiced layer 2 has FM or AM connection `conn` and MULT 3 on operator `k` (from 0). */
    const problems = (conn, k) => {
      const given = report();
      const at = given.programs.findIndex((line) => line.ch === 16 && line.layer === 2);
      const line = given.programs[at];
      const op = line.op.map((values, j) => (j === k ? values.map((value, i) => (i === 6 ? 3 : value)) : values));
      given.programs[at] = { ...line, conn, op };
      return verify(given).problems;
    };
    assert.deepEqual(problems(0, 0), [], 'a modulator may have any multiplier');
    for (const [conn, k] of [[0, 1], [1, 0]]) {
      assert.deepEqual(problems(conn, k), [`program 16: expected its line-up program (Choir Pad) with a new voice in layer 2, but layer 2 operator ${k + 1} is heard with MULT 3, which is out of tune`]);
    }
  });

  test('judges a layer the walk added and revoiced against the program it added it to', () => {
    const { program } = expect.programs.find((p) => p.ch === 10);
    const [, added] = program.layers;
    const given = report();
    const at = given.programs.findIndex((line) => line.ch === 10 && line.layer === 2);
    given.programs[at] = { ...given.programs[at], fb: added.fb ^ 1 };
    assert.deepEqual(verify(given).problems, [`program 10: expected the program the walk makes of ${LINED_UP[9].name} with a new voice in layer 1, but layer 2 fb is ${added.fb ^ 1}, expected ${added.fb}`]);
  });

  test('fails a shot whose row still holds the text it must lack', () => {
    const given = report();
    for (const tag of ['released.back', 'released.card']) given.cells[tag].write('C\x074\x07', (24 * 80 + 40) * 2, 'latin1');
    assert.match(verify(given).problems.join(), /^shot released: row 24 still has 'C4': '.*C4'$/);
  });

  test('judges a shot row from the column it names', () => {
    const given = report();
    for (const tag of ['overview.back', 'overview.card']) given.cells[tag].write(' \x07', (9 * 80 + 78) * 2, 'latin1');
    assert.match(verify(given).problems.join(), /^shot overview: row 9 from column 78 lacks 'M': /);
  });

  test('compares the whole program: a layer too many, a detune and an interval', () => {
    const given = report();
    given.programs[0] = { ...given.programs[0], detune: 3, interval: -7 };
    assert.deepEqual(verify(given).problems, ['program 1: expected its line-up program (Nylon Guitar), but detune is 3, line-up 0; interval is -7, line-up 0']);

    const layered = report();
    layered.programs[1] = { ...layered.programs[1], layers: 2 };
    layered.programs.splice(2, 0, { ...layered.programs[1], layer: 2 });
    assert.deepEqual(verify(layered).problems, ['program 2: expected its line-up program (Finger Bass), but layers is 2, line-up 1']);
  });

  test("names a curve or a trim that is not the program's", () => {
    const given = report();
    const [first] = given.programs;
    given.programs[0] = { ...first, curve: first.curve ^ 1, trim: first.trim + 1 };
    assert.deepEqual(verify(given).problems, [
      `program 1: expected its line-up program (${LINED_UP[0].name}), but curve is ${first.curve ^ 1}, line-up ${first.curve}; trim is ${first.trim + 1}, line-up ${first.trim}`,
    ]);
  });

  test('names the layer of a wrong detune, interval or shape in a program the walk made, and of an edit on the wrong layer', () => {
    const problems = (layer, change) => {
      const given = report();
      const at = given.programs.findIndex((line) => line.ch === 7 && line.layer === layer);
      given.programs[at] = { ...given.programs[at], ...change };
      return verify(given).problems;
    };
    const wrong = (what) => [`program 7: expected the program the walk makes of Warm Pad, but ${what}`];
    assert.deepEqual(problems(2, { detune: 3 }), wrong('layer 2 detune is 3, expected 4'));
    assert.deepEqual(problems(2, { interval: 0 }), wrong('layer 2 interval is 0, expected 1'));
    assert.deepEqual(problems(2, { ops: 2 }), wrong('layer 2 ops is 2, expected 4'));
    assert.deepEqual(problems(1, { detune: 4 }), wrong('layer 1 detune is 4, expected 0'));
    assert.deepEqual(problems(1, { fixed: 60 }), wrong('fixed is 60, expected 0'));
  });

  test('names a layer the program the walk made has lost', () => {
    const given = report();
    given.programs = given.programs.filter((line) => line.ch !== 7 || line.layer === 1).map((line) => (line.ch === 7 ? { ...line, layers: 1 } : line));
    assert.deepEqual(verify(given).problems, ['program 7: expected the program the walk makes of Warm Pad, but layers is 1, expected 2; layer 2 has no PROGRAM line']);
  });

  test('fails a channel without its lines, and one whose lines are not as many as its layers', () => {
    const missing = report();
    missing.programs = missing.programs.filter((line) => line.ch !== 5);
    assert.deepEqual(verify(missing).problems, ['the report has PROGRAM lines for 15 channels, expected 16', 'program 5: the report has no PROGRAM line for it']);

    const short = report();
    short.programs[0] = { ...short.programs[0], layers: 2 };
    assert.match(verify(short).problems.join(), /program 1: .*layers is 2, line-up 1; 1 PROGRAM lines came for 2 layers/);
  });

  test('fails a missing shot, and a shot without its card or back cells', () => {
    assert.deepEqual(verify(report({ script: 'noshot' })).problems, ['shot prompt: the report lacks prompt.back and prompt.card']);
    const given = report();
    delete given.cells['help.card'];
    assert.deepEqual(verify(given).problems, ['shot help: the report lacks help.card']);
    given.cells['help.card'] = Buffer.alloc(10);
    assert.match(verify(given).problems.join(), /shot help: expected 4000 bytes each of back and card, got 4000 and 10/);
  });

  test('fails a card that differs from the back buffer, and a row without its text', () => {
    assert.match(verify(report({ script: 'badcard' })).problems[0], /^shot held: the card's screen differs from what was drawn at row 3 col 10$/);
    const given = report();
    for (const tag of ['prompt.back', 'prompt.card']) given.cells[tag].fill(0x20, 0, 4000);
    assert.match(verify(given).problems.join(), /shot prompt: row 10 lacks 'Quit\? Your edits will be lost\.': ''/);
  });

  test('fails a note held and a key on at the end', () => {
    assert.deepEqual(verify(report({ script: 'keyheld' })).problems, [
      'key script report: engine.held: expected 0, got 1',
      'key script report: engine.keyon: expected 0, got 1',
    ]);
  });

  test('fails a quit snapshot that is not a silent chip, or none', () => {
    assert.match(verify(report({ script: 'loudquit' })).problems.join(), /the quit snapshot is not a silent chip: .*has the key on/);
    assert.match(verify(report({ script: 'deepquit' })).problems.join(), /the quit snapshot is not a silent chip: 0BDh \(rhythm\) is C0h, expected 00h$/);
    const given = report();
    given.snapshots = [];
    assert.deepEqual(verify(given).problems, ['the report has no quit snapshot (tag 255)']);
  });

  test('fails an overrun, a parse error phase B added, an event log and a snapshot phase B took', () => {
    const given = report();
    given.result = { ...given.result, overrun: 2, errors: before.result.errors + 1 };
    given.bytes = Buffer.from([1, 2, 3, 4]);
    given.snapshots = [{ tag: 3, regs: Buffer.alloc(512) }, ...given.snapshots];
    assert.deepEqual(verify(given).problems, [
      'key script report: event log bytes: expected 0, got 4',
      'key script report: result.overrun: expected 0, got 2',
      `key script report: result.errors: expected ${before.result.errors}, got ${before.result.errors + 1}`,
      'the key script report has 2 snapshots, expected only the quit snapshot',
    ]);
  });

  test('fails a report that is incomplete', () => {
    const given = report();
    given.complete = false;
    given.crcOk = false;
    assert.deepEqual(verify(given).problems.slice(0, 2), ['the key script report is not complete', 'the key script report CRC does not match']);
  });

  test("report B's wait over the limit passes for a machine with an accepted exception, up to its ceiling", () => {
    const waitException = waitExceptionFor('slow-386sx');
    assert.deepEqual(verify(report({ script: 'slowb' }), { waitException }), { ok: true, problems: [] });
    const given = report();
    given.engine.wait = waitException.maxUs;
    assert.deepEqual(verify(given, { waitException }).problems, [
      `key script report: engine.wait: the longest wait of MIDI for service was ${waitException.maxUs} us, over the ${waitException.maxUs} us ceiling of this machine's accepted exception to the 10000 us limit`,
    ]);
  });

  test("fails report B's longest MIDI wait at or over the limit, or one that is no count", () => {
    assert.deepEqual(verify(report({ script: 'slowb' })).problems, ['key script report: engine.wait: the longest wait of MIDI for service was 10000 us, not under the 10000 us limit']);
    const given = report();
    given.engine.wait = undefined;
    assert.match(verify(given).problems.join(), /key script report: engine\.wait: expected a count of microseconds/);
  });

  test("wants every channel's CHAN line to name the line-up's program, edited only where the walk leaves it so", () => {
    const given = report();
    const channel = (ch) => given.channels.find((c) => c.ch === ch);
    channel(1).bank = 0;
    channel(2).pgm += 1;
    channel(3).edited = 0;
    channel(4).edited = 1;
    assert.deepEqual(verify(given).problems, [
      'CHAN 1: bank: expected 1, got 0',
      `CHAN 2: pgm: expected ${LINEUP[1].number}, got ${LINEUP[1].number + 1}`,
      'CHAN 3: edited: expected 1, got 0',
      'CHAN 4: edited: expected 0, got 1',
    ]);
  });

  test('names a wrong bank, number or fixed pitch of a channel the walk picked a program on', () => {
    const given = report();
    const channel = given.channels.find((c) => c.ch === 4);
    Object.assign(channel, { bank: 1, pgm: 4, edited: 1 });
    const at = given.programs.findIndex((line) => line.ch === 13);
    given.programs[at] = { ...given.programs[at], fixed: 60 };
    assert.deepEqual(verify(given).problems, [
      `program 13: expected the program the walk makes of ${BANKS[1].programs[126].name}, but fixed is 60, expected 0`,
      'CHAN 4: bank: expected 2, got 1',
      'CHAN 4: pgm: expected 5, got 4',
      'CHAN 4: edited: expected 0, got 1',
    ]);
  });

  test("fails a shot whose row lacks the edited program's *", () => {
    const given = report();
    for (const tag of ['back.back', 'back.card']) given.cells[tag].write(' \x07', 76 * 2, 'latin1');
    assert.match(verify(given).problems.join(), /^shot back: row 0 from column 24 lacks 'F3 Fat Man 4-OP \. {2}Program \. {3}5 \. [^']+\*': /);
  });

  test('judges the crossfader and mutes the walk sets', () => {
    const given = report();
    const channel = (ch) => given.channels.find((c) => c.ch === ch);
    channel(8).mute = 3;
    channel(9).xfade = 64;
    assert.deepEqual(verify(given).problems, ['CHAN 8: mute: expected 1, got 3', 'CHAN 9: xfade: expected 21, got 64']);
  });

  test('names a wrong drums setting, kit or hint of channel 10', () => {
    const given = report();
    const channel = (ch) => given.channels.find((c) => c.ch === ch);
    channel(10).bank = 1; // what an undo that went past the dropped kit would leave
    assert.deepEqual(verify(given).problems, ['CHAN 10: bank: expected 2, got 1']);

    const setting = report();
    setting.channels.find((c) => c.ch === 10).drums = 0;
    assert.deepEqual(verify(setting).problems, ['CHAN 10: drums: expected 1, got 0']);

    const hinted = report();
    for (const tag of ['drums.back', 'drums.card']) {
      const at = hinted.cells[tag].indexOf(Buffer.from('O\x07n\x07', 'latin1'), 23 * 160);
      hinted.cells[tag].write('O\x07f\x07', at, 'latin1');
    }
    assert.match(verify(hinted).problems.join(), /^shot drums: row 23 lacks 'F5 Drums: On': '.*F5 Drums: Of.*'$/);

    const unmarked = report();
    for (const tag of ['drums.back', 'drums.card']) unmarked.cells[tag].write(' \x07', (11 * 80 + 31) * 2, 'latin1');
    assert.match(verify(unmarked).problems.join(), /^shot drums: row 11 from column 31 lacks 'DRUM': /);

    const named = report();
    for (const tag of ['kits.back', 'kits.card']) named.cells[tag].fill(Buffer.from(' \x07', 'latin1'), 4 * 160, 5 * 160);
    assert.match(verify(named).problems.join(), /^shot kits: row 4 lacks '1 Fat Man Kit': ''$/);
  });

  test('names a wrong slot, mute or undo step left by the sound list', () => {
    const given = report();
    const channel = (ch) => given.channels.find((c) => c.ch === ch);
    channel(15).pgm = 82; // what the last Ctrl+Z would leave if the list recorded a step for each move
    channel(9).mute = 0; // the mutes Esc did not restore
    const at = given.programs.findIndex((line) => line.ch === 9 && line.layer === 2);
    given.programs[at] = { ...given.programs[at], detune: DETUNE_ADDED }; // the Right after Esc missed layer 2's Detune
    assert.deepEqual(verify(given).problems, [
      `program 9: expected the program the walk makes of ${LINED_UP[8].name} with a new voice in layer 1 and 2, but layer 2 detune is ${DETUNE_ADDED}, expected ${DETUNE_ADDED + 1}`,
      'CHAN 15: pgm: expected 98, got 82',
      'CHAN 9: mute: expected 3, got 0',
    ]);
  });

  test('judges the hand-set CHAN values: the position absolutely, the volume against report A, clamped to 0-127', () => {
    const given = report();
    const channel = (ch) => given.channels.find((c) => c.ch === ch);
    channel(5).pan = 'C';
    channel(6).vol += 1;
    assert.deepEqual(verify(given).problems, ['CHAN 5: pan: expected L, got C', `CHAN 6: vol: expected ${channel(6).vol - 1}, got ${channel(6).vol}`]);

    const quiet = { ...before, channels: before.channels.map((c) => (c.ch === 6 ? { ...c, vol: 3 } : c)) };
    const clamped = decodeReport(prefixed(keysReport({ before: quiet, shotNames })));
    assert.equal(clamped.channels[5].vol, 0);
    assert.deepEqual(verifyKeys({ report: clamped, before: quiet, expect, display: 'vga' }), { ok: true, problems: [] });
    const loud = { ...before, channels: before.channels.map((c) => (c.ch === 6 ? { ...c, vol: 126 } : c)) };
    const raised = report();
    raised.channels[5].vol = 127;
    assert.deepEqual(verifyKeys({ report: raised, before: loud, expect: { ...expect, channels: [{ ch: 6, volDelta: 5 }] }, display: 'vga' }), { ok: true, problems: [] });
  });
});

describe('verifyKeys and drums', () => {
  const set = engineSet({ sensing: 'feed-only' });
  const before = decodeReport(prefixed(engineReport({ feed: set.feed, cable: Buffer.alloc(0), port: '330', version: '0.0.1', quit: false })));
  const { expect, text } = interfaceScript();
  const shotNames = parseKeyScript(text).steps.filter((step) => step.kind === 'SHOT').map((step) => step.name);
  const verify = (report) => verifyKeys({ report, before, expect, display: 'vga' });
  const faithful = () => decodeReport(prefixed(keysReport({ before, shotNames })));

  test('wants channel 10 on drums, its CHAN line the kit’s, and channel 2’s kit edit still unsaved', () => {
    assert.deepEqual(verify(faithful()).problems, []);
    const with_ = (ch, change) => ({ ...faithful(), channels: faithful().channels.map((c) => (c.ch === ch ? { ...c, ...change } : c)) });
    assert.deepEqual(verify(with_(10, { drums: 0 })).problems, ['CHAN 10: drums: expected 1, got 0']);
    assert.deepEqual(verify(with_(2, { unsaved: 0 })).problems, ['CHAN 2: unsaved: expected 1, got 0']);
  });

  test('fails a drum that never dies: a voice still in use at the end', () => {
    const report = faithful();
    assert.match(verify({ ...report, engine: { ...report.engine, voices: 2 } }).problems.join(), /engine\.voices: expected 0, got 2/);
  });

  /** The problems of a faithful report whose DRUM lines are `change`d. */
  const withDrums = (change) => {
    const report = faithful();
    return verify({ ...report, drums: change(report.drums) }).problems;
  };
  const snare2 = (line) => line.ch === 10 && line.key === 40;

  test('wants report A’s DRUM lines on the channels whose drums the walk leaves alone', () => {
    assert.ok(before.drums.length > 0, 'the set leaves one drum edited');
    assert.deepEqual(withDrums((drums) => drums.filter((line) => line.ch === 5 || line.ch === 10)), [
      'key script report: the DRUM lines differ from report A\'s on a channel whose drums the walk leaves alone',
    ]);
  });

  test('names a wrong drum, a wrong pitch and a second changed key', () => {
    assert.deepEqual(withDrums((drums) => drums.map((line) => (snare2(line) ? { ...line, key: 41 } : line))), [
      'DRUM 10.40: the report has no line for this edited drum',
      'DRUM 10.41: that drum is not edited',
    ]);
    const { fixed } = expect.drums.find((drum) => drum.ch === 10 && drum.key === 40).program;
    assert.deepEqual(withDrums((drums) => drums.map((line) => (snare2(line) ? { ...line, fixed: fixed + 1 } : line))), [
      `DRUM 10.40: fixed is ${fixed + 1}, expected ${fixed}`,
    ]);
    assert.deepEqual(withDrums((drums) => [...drums, { ...drums.find(snare2), key: 41 }]), ['DRUM 10.41: that drum is not edited']);
  });

  test('names a lost * of an edited drum', () => {
    const report = faithful();
    for (const tag of ['edited.back', 'edited.card']) report.cells[tag].write(' \x07', 78 * 2, 'latin1');
    assert.match(verify(report).problems.join(), /^shot edited: row 0 from column 24 lacks 'F3 Fat Man 4-OP \. Kit [^']+\*': /);
  });

  test('wants channel 5 back on its normal side, unedited there and unsaved for its drum', () => {
    const report = faithful();
    const channel = report.channels.find((c) => c.ch === 5);
    assert.deepEqual([channel.drums, channel.edited, channel.unsaved], [0, 0, 1]);
    Object.assign(channel, { unsaved: 0 });
    assert.deepEqual(verify(report).problems, ['CHAN 5: unsaved: expected 1, got 0']);
    assert.deepEqual(withDrums((drums) => drums.filter((line) => line.ch !== 5)), ['DRUM 5.36: the report has no line for this edited drum']);
  });
});
