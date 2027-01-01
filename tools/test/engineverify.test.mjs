import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CUT_CAUSE, KIND, MARK_CAUSE, OFF_CAUSE, REASON, createModel, firstCandidate } from '../lib/enginemodel.mjs';
import { FIRST_VOICES, KEY_ON, QUIT_TAG, chReg, createRegisterModel, opReg } from '../lib/engineregs.mjs';
import { engineSet } from '../lib/engineset.mjs';
import { pollAllowance } from '../lib/midicheck.mjs';
import { decodeEvents, describeEvent, encodeEvents, isChannelRow, programCells, shapeMasks, verifyEngine, WAIT_EXCEPTIONS, WAIT_LIMIT_US, waitExceptionFor } from '../lib/engineverify.mjs';
import { BANKS } from '../lib/banks.mjs';
import { LINEUP } from '../lib/engineset.mjs';
import { SHAPE_FOUR, SHAPE_LAYERED } from '../lib/sounds.mjs';
import { parseMidi } from '../lib/midiparse.mjs';
import { simulate } from './enginesim.mjs';
import { drumRecords, freeReleased, playMessage, quitImage, screenCells, startPrograms } from './fakeguest.mjs';

const ev = (kind, cause, part, note, voice, shape = 0, voice2 = -1) => ({ kind, cause, part, note, voice, shape, voice2 });

describe('the event record', () => {
  test('is 5 bytes: kind and cause, part with the shape, note, voice, the second voice or FFh', () => {
    const buf = encodeEvents([ev(KIND.ON, REASON.HELD, 3, 0x40, 10, SHAPE_FOUR), ev(KIND.ON, REASON.FREE, 6, 60, 6, SHAPE_LAYERED | (SHAPE_FOUR << 1), 0), ev(KIND.FREE, 0, 15, 127, 17)]);
    assert.deepEqual([...buf], [0x13, 0x13, 0x40, 10, 0xff, 0x11, 0x66, 60, 6, 0, 0x30, 0x0f, 0x7f, 17, 0xff]);
  });

  test('decodes what it encodes', () => {
    const events = [
      ev(KIND.ON, REASON.REUSE, 0, 0, 0),
      ev(KIND.OFF, OFF_CAUSE.SENSING, 9, 60, 3),
      ev(KIND.OFF, OFF_CAUSE.EDIT, 6, 64, 9, SHAPE_FOUR),
      ev(KIND.CUT, CUT_CAUSE.ALL_SOUND_OFF, 2, 99, 11, SHAPE_LAYERED | SHAPE_FOUR, 17),
      ev(KIND.FREE, 0, 15, 127, 17),
    ];
    assert.deepEqual(decodeEvents(encodeEvents(events)), events);
  });

  test('a MARK has no shape, voice 0 and no second voice', () => {
    const mark = ev(KIND.MARK, MARK_CAUSE.SNAPSHOT, 9, 3, 0);
    assert.deepEqual([...encodeEvents([mark])], [0x50, 9, 3, 0, 0xff]);
    assert.deepEqual([...encodeEvents([ev(KIND.MARK, MARK_CAUSE.EDIT, 0, 127, 0)])], [0x51, 0, 127, 0, 0xff]);
    assert.deepEqual(decodeEvents(encodeEvents([mark])), [mark]);
    assert.throws(() => encodeEvents([ev(6, 0, 0, 0, 0)]), RangeError);
  });

  test('refuses part records, and fields that do not fit', () => {
    assert.throws(() => decodeEvents(Buffer.alloc(8)), RangeError);
    assert.throws(() => encodeEvents([ev(KIND.ON, 0, 16, 0, 0)]), RangeError);
    assert.throws(() => encodeEvents([ev(KIND.ON, 0, 0, 128, 0)]), RangeError);
    assert.throws(() => encodeEvents([ev(KIND.ON, 0, 0, 0, 18)]), RangeError);
    assert.throws(() => encodeEvents([ev(KIND.ON, 0, 0, 0, 0, 8)]), RangeError);
    assert.throws(() => encodeEvents([ev(KIND.ON, 0, 0, 0, 0, SHAPE_LAYERED, 18)]), RangeError);
  });

  test('describeEvent names the kind, cause, part, note and voice, and both layers of a layered note', () => {
    assert.equal(describeEvent(ev(KIND.ON, REASON.RELEASED, 6, 40, 3)), 'ON released p6 n40 v3');
    assert.equal(describeEvent(ev(KIND.CUT, CUT_CAUSE.ALL_SOUND_OFF, 2, 60, 9, SHAPE_FOUR)), 'CUT all-sound-off p2 n60 v9 4op');
    assert.equal(describeEvent(ev(KIND.ON, REASON.HELD, 6, 40, 6, SHAPE_LAYERED, 7)), 'ON held p6 n40 v6+7 2op+2op');
    assert.equal(describeEvent(ev(KIND.FREE, 0, 6, 40, 6, SHAPE_LAYERED | (SHAPE_FOUR << 1), 0)), 'FREE p6 n40 v6+0 2op+4op');
    assert.equal(describeEvent(ev(KIND.OFF, OFF_CAUSE.ALL_NOTES_OFF, 1, 61, 4)), 'OFF all-notes-off p1 n61 v4');
    assert.equal(describeEvent(ev(KIND.OFF, OFF_CAUSE.EDIT, 6, 64, 9, SHAPE_FOUR)), 'OFF edit p6 n64 v9 4op');
    assert.equal(describeEvent(ev(KIND.FREE, 0, 1, 61, 4)), 'FREE p1 n61 v4');
    assert.equal(describeEvent(ev(KIND.MARK, MARK_CAUSE.SNAPSHOT, 0, 3, 0)), 'MARK snapshot p0 n3');
    assert.equal(describeEvent(ev(KIND.MARK, MARK_CAUSE.EDIT, 5, 12, 0)), 'MARK edit p5 n12');
  });
});

const args = (report, set, version = '0.0.1') => ({ report, set, version, port: '330' });

for (const sensing of ['cable', 'feed']) {
  describe(`verifyEngine, sensing: '${sensing}'`, () => {
    const set = engineSet({ sensing });
    const sim = simulate(set);
    const withEvents = (events, over = {}) => ({ ...sim.report, ...over, bytes: encodeEvents(events) });
    const without = (index) => sim.events.filter((_, i) => i !== index);
    const replaceAt = (index, change) => sim.events.map((e, i) => (i === index ? { ...e, ...change } : e));
    const firstIndex = (kind, cause) => sim.events.findIndex((e) => e.kind === kind && e.cause === cause);
    const verdict = (report) => verifyEngine(args(report, set));

    test('passes a log the model produced, with a matching report', () => {
      const r = verdict(sim.report);
      assert.deepEqual(r.problems, []);
      assert.equal(r.ok, true);
    });

    test('passes with FREEs between messages', () => {
      const r = verdict(simulate(set, { freeEvery: 400 }).report);
      assert.deepEqual(r.problems, []);
    });

    test('counts what the log holds', () => {
      const { stats } = verdict(sim.report);
      const count = (kind, cause) => sim.events.filter((e) => e.kind === kind && e.cause === cause).length;
      assert.equal(stats.events, sim.events.length);
      assert.deepEqual(stats.on, {
        reuse: count(KIND.ON, REASON.REUSE),
        free: count(KIND.ON, REASON.FREE),
        released: count(KIND.ON, REASON.RELEASED),
        held: count(KIND.ON, REASON.HELD),
      });
      assert.deepEqual(stats.offs, {
        key: count(KIND.OFF, OFF_CAUSE.KEY),
        pedal: count(KIND.OFF, OFF_CAUSE.PEDAL),
        allNotesOff: count(KIND.OFF, OFF_CAUSE.ALL_NOTES_OFF),
        sensing: count(KIND.OFF, OFF_CAUSE.SENSING),
        edit: count(KIND.OFF, OFF_CAUSE.EDIT),
        pick: count(KIND.OFF, OFF_CAUSE.PICK),
      });
      assert.ok(stats.offs.edit > 0 && stats.offs.pick > 0);
      assert.equal(stats.cutsAllSoundOff, count(KIND.CUT, CUT_CAUSE.ALL_SOUND_OFF));
      assert.ok(stats.pairCuts > 0 && stats.layeredCuts > 0 && stats.layeredTwoCuts > 0);
      assert.ok(Object.values(stats.layeredOn).every((n) => n > 0));
    });

    const snapshotsWith = (change) => sim.report.snapshots.map((s) => ({ ...s, regs: change(Buffer.from(s.regs), s.tag) }));
    const withSnapshots = (snapshots) => ({ ...sim.report, snapshots });
    const flipped = (tag, regs, mask = 0x04) => withSnapshots(snapshotsWith((image, t) => (t === tag ? regs.reduce((b, reg) => Object.assign(b, { [reg]: b[reg] ^ mask }), image) : image)));
    /** The voices the model has a note on at the marker `index`. */
    const owned = (index) => sim.atSnapshots[index].flatMap((v, i) => (v.state === 'free' ? [] : [i]));
    const twoOp = (index) => owned(index).find((i) => !sim.atSnapshots[index][i].four);

    test('compares every snapshot, and counts them', () => {
      const r = verdict(sim.report);
      assert.equal(r.stats.snapshots, set.snapshots);
      assert.equal(sim.events.filter((e) => e.kind === KIND.MARK && e.cause === MARK_CAUSE.SNAPSHOT).length, set.snapshots);
    });

    test("fails a guest that takes an NRPN for an RPN, so that its range came from one", () => {
      const asRpn = (m) => ((m[0] & 0xf0) === 0xb0 && (m[1] === 99 || m[1] === 98) ? Buffer.from([m[0], m[1] + 2, m[2]]) : m);
      const faulty = simulate({ ...set, bytes: Buffer.concat(set.messages.map(asRpn)) });
      const r = verdict(faulty.report);
      assert.equal(r.ok, false);
      assert.match(r.problems[0], /^message \d+ \(B\d 66 07\): snapshot 7 differs from the register model: /);
    });

    test("fails a CHAN line whose bend range is not the model's", () => {
      const channels = sim.report.channels.map((c) => (c.ch === 6 ? { ...c, range: 12 } : c));
      assert.deepEqual(verdict({ ...sim.report, channels }).problems, ['CHAN 6: range is 12, expected 2']);
    });

    test("fails on a snapshot whose tag is not its marker's", () => {
      const r = verdict(withSnapshots(sim.report.snapshots.map((s) => (s.tag === 2 ? { ...s, tag: 9 } : s))));
      assert.equal(r.ok, false);
      assert.match(r.problems[0], /^message \d+ \(B\d 66 02\): expected snapshot tag 2, the next one has tag 9$/);
    });

    test('fails on a missing snapshot', () => {
      const lastTag = set.snapshots;
      const last = sim.report.snapshots.filter((s) => s.tag !== lastTag);
      assert.match(verdict(withSnapshots(last)).problems[0], new RegExp(`^message \\d+ \\(B[0-9A-F] 66 ${lastTag.toString(16).toUpperCase().padStart(2, '0')}\\): the report has no snapshot for this marker$`));
      const middle = sim.report.snapshots.filter((s) => s.tag !== 3);
      assert.match(verdict(withSnapshots(middle)).problems[0], /expected snapshot tag 3, the next one has tag 4/);
    });

    test('fails on a snapshot no marker asked for', () => {
      const extra = [...sim.report.snapshots.slice(0, -1), { tag: set.snapshots + 1, regs: sim.report.snapshots[0].regs }, sim.report.snapshots.at(-1)];
      assert.match(verdict(withSnapshots(extra)).problems.join('\n'), new RegExp(`the report has ${set.snapshots + 1} snapshots for ${set.snapshots} markers`));
    });

    test('fails on a snapshot that is not 512 bytes', () => {
      const short = sim.report.snapshots.map((s) => (s.tag === 4 ? { ...s, regs: s.regs.subarray(0, 448) } : s));
      assert.match(verdict(withSnapshots(short)).problems[0], /snapshot 4 has 448 bytes, expected 512/);
    });

    test('fails on a missing MARK, naming the event', () => {
      const at = sim.events.findIndex((e) => e.kind === KIND.MARK && e.cause === MARK_CAUSE.SNAPSHOT);
      const r = verdict(withEvents(without(at)));
      assert.equal(r.ok, false);
      assert.match(r.problems[0], new RegExp(`^event ${at}: .*expected \\[.*MARK snapshot p1 n1\\], got \\[`));
    });

    test('fails on a wrong byte on an owned voice, naming its voice and operator', () => {
      const v = twoOp(8);
      for (const [reg, named] of [[opReg(0x40, v, 1), 'second operator, 40h'], [opReg(0x60, v, 0), 'first operator, 60h'], [chReg(0xc0, v), 'C0h'], [chReg(0xa0, v), 'A0h']]) {
        const r = verdict(flipped(9, [reg]));
        assert.equal(r.ok, false);
        assert.equal(r.problems.length, 1);
        assert.match(r.problems[0], new RegExp(`^message \\d+ \\(B\\d 66 09\\): snapshot 9 differs from the register model: .*\\(voice ${v}, .*${named}`));
      }
    });

    test('names up to three differing registers, then how many more', () => {
      const v = twoOp(8);
      const r = verdict(flipped(9, [opReg(0x20, v, 0), opReg(0x20, v, 1), opReg(0x60, v, 0), opReg(0x80, v, 1), chReg(0xc0, v)], 1));
      assert.equal(r.problems.length, 1);
      assert.equal(r.problems[0].match(/ is [0-9A-F]{2}h, expected /g).length, 3);
      assert.match(r.problems[0], /; and 2 more$/);
    });

    test("a four-op note's second voice may hold any A0h and B0h, but not another C0h", () => {
      const second = owned(8).find((i) => sim.atSnapshots[8][i].four && !FIRST_VOICES.has(i));
      assert.notEqual(second, undefined);
      assert.deepEqual(verdict(flipped(9, [chReg(0xa0, second)], 0xff)).problems, []);
      assert.deepEqual(verdict(flipped(9, [chReg(0xb0, second)], 0xff)).problems, []);
      assert.equal(verdict(flipped(9, [chReg(0xc0, second)], 0xff)).ok, false);
    });

    test('fails on a chip-wide register that differs', () => {
      for (const reg of [0x104, 0x105, 0x01, 0x08, 0xbd]) {
        const r = verdict(flipped(1, [reg], 0x40));
        assert.equal(r.ok, false, reg.toString(16));
        assert.match(r.problems[0], new RegExp(`snapshot 1 differs .*${reg.toString(16).toUpperCase().padStart(3, '0')}h`));
      }
    });

    test('a free voice is judged by its key bit alone', () => {
      const freed = simulate(set, { freeEvery: 400 });
      const index = freed.atSnapshots.findIndex((voices) => voices.some((v) => v.state === 'free'));
      assert.ok(index >= 0, 'some snapshot has a free voice');
      const v = freed.atSnapshots[index].findIndex((voice) => voice.state === 'free');
      const tag = freed.report.snapshots[index].tag;
      const alter = (reg, to) => ({
        ...freed.report,
        snapshots: freed.report.snapshots.map((s) => (s.tag === tag ? { ...s, regs: Object.assign(Buffer.from(s.regs), { [reg]: to(s.regs[reg]) }) } : s)),
      });
      for (const reg of [opReg(0x40, v, 0), opReg(0x80, v, 1), chReg(0xc0, v), chReg(0xa0, v)]) {
        assert.deepEqual(verifyEngine(args(alter(reg, (b) => b ^ 0x10), set)).problems, [], reg.toString(16));
      }
      const keyOn = verifyEngine(args(alter(chReg(0xb0, v), (b) => b | KEY_ON), set));
      assert.match(keyOn.problems[0], new RegExp(`snapshot ${tag} differs .*voice ${v}, B0h\\) has the key on, but the model's voice ${v} is free`));
    });

    test('fails on a missing quit snapshot, and passes it with quit off', () => {
      const without255 = withSnapshots(sim.report.snapshots.filter((s) => s.tag !== QUIT_TAG));
      assert.deepEqual(verdict(without255).problems, ['the report has no quit snapshot (tag 255)']);
      assert.deepEqual(verifyEngine({ ...args(without255, set), quit: false }).problems, []);
      assert.deepEqual(verifyEngine({ ...args(sim.report, set), quit: false }).problems, []);
    });

    test('fails on a quit snapshot that is not a silent chip', () => {
      const quitWith = (change) => verdict(withSnapshots(snapshotsWith((regs, tag) => (tag === QUIT_TAG ? change(regs) : regs))));
      const keyOn = quitWith((regs) => Object.assign(regs, { [chReg(0xb0, 11)]: KEY_ON | 0x0a }));
      assert.match(keyOn.problems[0], /^the quit snapshot is not a silent chip: 1B2h \(voice 11, B0h\) has the key on$/);
      const level = quitWith((regs) => Object.assign(regs, { [opReg(0x40, 9, 1)]: 0x28 }));
      assert.match(level.problems[0], /143h \(voice 9, second operator, 40h\) is 28h, expected 3Fh$/);
      for (const reg of [0x0bd, 0x104, 0x105]) {
        assert.match(quitWith((regs) => Object.assign(regs, { [reg]: 1 })).problems[0], new RegExp(`${reg.toString(16).toUpperCase()}h \\(.*\\) is 01h, expected 00h`));
      }
      assert.match(quitWith((regs) => regs.subarray(0, 10)).problems[0], /the quit snapshot has 10 bytes, expected 512/);
    });

    /** The index in the log of the first MARK of scripted edit `k` on channel 7, the one the `edits` part switches. */
    const editMark = (k) => sim.events.findIndex((e) => e.kind === KIND.MARK && e.cause === MARK_CAUSE.EDIT && e.part === 6 && e.note === k);

    test("fails on a guest that never applied an edit: the edited sound's registers are in the snapshot after it", () => {
      const index = sim.report.snapshots.findIndex((s) => s.tag === 14);
      const voice = sim.atSnapshots[index].findIndex((v) => v.state === 'held' && v.part === 0);
      const [{ OL }] = BANKS[LINEUP[0].bank].programs[LINEUP[0].number].layers[0].op;
      const edited = sim.report.snapshots[index].regs[opReg(0x40, voice, 0)];
      const unedited = (edited & 0xc0) | (63 - OL);
      const r = verdict(withSnapshots(sim.report.snapshots.map((s, i) => (i === index ? { ...s, regs: Object.assign(Buffer.from(s.regs), { [opReg(0x40, voice, 0)]: unedited }) } : s))));
      assert.equal(r.ok, false);
      const hex = (byte) => `${byte.toString(16).toUpperCase().padStart(2, '0')}h`;
      assert.match(r.problems[0], new RegExp(`snapshot 14 differs from the register model: .*\\(voice ${voice}, first operator, 40h\\) is ${hex(unedited)}, expected ${hex(edited)}`));
    });

    test('fails on a missing MARK for an edit, and on a missing OFF edit', () => {
      const mark = editMark(8);
      assert.match(verdict(withEvents(without(mark))).problems[0], new RegExp(`^event ${mark}: .*MARK edit p6 n8`));
      const off = sim.events.findIndex((e, i) => i > mark && e.kind === KIND.OFF && e.cause === OFF_CAUSE.EDIT);
      assert.match(verdict(withEvents(without(off))).problems[0], new RegExp(`^event ${mark}: .*expected \\[MARK edit p6 n8, OFF edit .*, OFF edit `));
    });

    test('fails on an OFF edit of the wrong cause', () => {
      const off = sim.events.findIndex((e) => e.kind === KIND.OFF && e.cause === OFF_CAUSE.EDIT);
      assert.equal(verdict(withEvents(replaceAt(off, { cause: OFF_CAUSE.KEY }))).ok, false);
    });

    test('fails when a mask of the shapes is not the model\'s at the end', () => {
      const withMask = (name, value) => verdict({ ...sim.report, engine: { ...sim.report.engine, [name]: value } }).problems.join('\n');
      const want = shapeMasks(sim.model.shapes());
      assert.deepEqual(want, { four: 0x8, four2: 0, layered: 0x8004 }, 'channel 4 four-operator, channels 3 and 16 layered');
      assert.match(withMask('four', 0), /engine\.four: expected 8, got 0/);
      assert.match(withMask('four2', 64), /engine\.four2: expected 0, got 64/);
      assert.match(withMask('layered', 64), /engine\.layered: expected 32772, got 64/);
      assert.match(withMask('layered', undefined), /engine\.layered: expected 32772, got undefined/);
    });

    test('fails on a second voice that is not the one the model allows', () => {
      const at = sim.events.findIndex((e) => e.kind === KIND.ON && e.cause === REASON.FREE && e.voice2 >= 0);
      assert.match(verdict(withEvents(replaceAt(at, { voice2: sim.events[at].voice }))).problems[0], new RegExp(`^event ${at}: .*\\(layer 2\\) is not in the first non-empty class`));
    });

    test('fails on a wrong steal victim, naming the event', () => {
      const at = firstIndex(KIND.CUT, CUT_CAUSE.STOLEN);
      const r = verdict(withEvents(replaceAt(at, { voice: (sim.events[at].voice + 1) % 18 })));
      assert.equal(r.ok, false);
      assert.equal(r.problems.length, 1);
      assert.match(r.problems[0], new RegExp(`^event ${at}: message \\d+ \\(.*\\): expected \\[CUT stolen .*\\], got \\[`));
    });

    test('fails on a free voice from the wrong class', () => {
      const at = firstIndex(KIND.ON, REASON.FREE);
      const r = verdict(withEvents(replaceAt(at, { voice: 0 })));
      assert.equal(r.ok, false);
      assert.match(r.problems[0], new RegExp(`^event ${at}: .*first non-empty class \\[6,7,8,15,16,17\\]`));
    });

    test('fails on a missing CUT', () => {
      const at = firstIndex(KIND.CUT, CUT_CAUSE.STOLEN);
      const r = verdict(withEvents(without(at)));
      assert.equal(r.ok, false);
      assert.match(r.problems[0], new RegExp(`^event ${at}: `));
    });

    test('fails on a stuck note, a missing OFF', () => {
      const at = firstIndex(KIND.OFF, OFF_CAUSE.KEY);
      const r = verdict(withEvents(without(at)));
      assert.equal(r.ok, false);
      assert.match(r.problems[0], new RegExp(`^event ${at}: `));
    });

    test('fails on a missing sensing release', () => {
      const r = verdict(withEvents(sim.events.filter((e) => !(e.kind === KIND.OFF && e.cause === OFF_CAUSE.SENSING))));
      assert.equal(r.ok, false);
      assert.match(r.problems[0], /^event \d+: /);
      if (sensing === 'feed') {
        assert.match(r.problems[0], new RegExp(`^event ${firstIndex(KIND.OFF, OFF_CAUSE.SENSING)}: sensing timeout`));
      }
    });

    test('fails on a sensing release that comes at the wrong time', () => {
      const at = firstIndex(KIND.OFF, OFF_CAUSE.SENSING);
      const moved = [...sim.events.slice(0, at - 5), sim.events[at], ...sim.events.slice(at - 5, at), ...sim.events.slice(at + 1)];
      assert.equal(verdict(withEvents(moved)).ok, false);
    });

    test('fails on an extra event, and on a non-FREE event after the last message', () => {
      const r = verdict(withEvents([...sim.events, ev(KIND.OFF, OFF_CAUSE.KEY, 0, 60, 6)]));
      assert.match(r.problems[0], new RegExp(`^event ${sim.events.length}: OFF key p0 n60 v6 after the last message`));
    });

    test('fails on a FREE of a voice that is not released', () => {
      const r = verdict(withEvents([...sim.events, ev(KIND.FREE, 0, 0, 60, 6)]));
      assert.match(r.problems[0], new RegExp(`^event ${sim.events.length}: FREE p0 n60 v6 cannot be applied: voice 6 is already free`));
    });

    test('fails on a stuck voice: a released note never freed', () => {
      const lastFree = sim.events.findLastIndex((e) => e.kind === KIND.FREE);
      const r = verdict(withEvents(without(lastFree)));
      assert.equal(r.ok, false);
      assert.match(r.problems.join('\n'), /voices are not all free at the end/);
    });

    test('fails when a counter is off by one', () => {
      for (const [section, field] of [['result', 'bytes'], ['result', 'errors'], ['engine', 'notes'], ['engine', 'feed'], ['engine', 'four'], ['engine', 'four2'], ['engine', 'layered'], ['engine', 'held'], ['engine', 'sensing']]) {
        const report = { ...sim.report, [section]: { ...sim.report[section], [field]: sim.report[section][field] + 1 } };
        const r = verdict(report);
        assert.equal(r.ok, false, `${section}.${field}`);
        assert.match(r.problems.join('\n'), new RegExp(`${section}.${field}: expected ${sim.report[section][field]}, got ${sim.report[section][field] + 1}`));
      }
      for (const field of ['overrun', 'lost']) {
        assert.equal(verdict({ ...sim.report, result: { ...sim.report.result, [field]: 1 } }).ok, false, field);
      }
    });

    test('takes the input named in the header: a Sound Blaster MIDI run passes with its own text and fails with the MPU-401 text', () => {
      const onSb = simulate(set, { route: 'sb', port: '220' });
      assert.deepEqual(verifyEngine({ report: onSb.report, set, version: '0.0.1', route: 'sb', port: '220' }).problems, []);
      assert.match(verifyEngine({ report: onSb.report, set, version: '0.0.1', port: '220' }).problems[0], /MPU-401 at 220h/);
    });

    test('accepts a polled count up to the allowance and fails one over it', () => {
      const allowance = pollAllowance(set);
      const polled = (n) => verdict({ ...sim.report, result: { ...sim.report.result, polled: n } });
      assert.equal(polled(allowance).ok, true);
      assert.match(polled(allowance + 1).problems[0], new RegExp(`result.polled: expected a count up to ${allowance}, got ${allowance + 1}`));
    });

    test('fails on an incomplete transcript or a bad CRC', () => {
      assert.match(verdict({ ...sim.report, complete: false }).problems[0], /not complete/);
      assert.match(verdict({ ...sim.report, crcOk: false }).problems[0], /CRC/);
    });

    test('fails on a wrong CHAN line', () => {
      const channels = sim.report.channels.map((c) => ({ ...c }));
      channels[3].vol = 0;
      channels[9].pan = sim.report.channels[9].pan === 'R' ? 'L' : 'R';
      const r = verdict({ ...sim.report, channels });
      assert.deepEqual(r.problems, ['CHAN 4: vol is 0, expected ' + sim.report.channels[3].vol, `CHAN 10: pan is ${channels[9].pan}, expected ` + sim.report.channels[9].pan]);
    });

    test('fails on a CHAN line with another crossfader or mute', () => {
      const channels = sim.report.channels.map((c) => ({ ...c }));
      channels[2].xfade += 1;
      channels[13].mute = 0;
      const r = verdict({ ...sim.report, channels });
      assert.deepEqual(r.problems, [`CHAN 3: xfade is ${channels[2].xfade}, expected ${sim.report.channels[2].xfade}`, `CHAN 14: mute is 0, expected ${sim.report.channels[13].mute}`]);
    });

    test('fails on CHAN entries that are not the 16 channels in order', () => {
      assert.match(verdict({ ...sim.report, channels: sim.report.channels.slice(1) }).problems[0], /expected 16 entries/);
      const swapped = [...sim.report.channels];
      [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
      assert.match(verdict({ ...sim.report, channels: swapped }).problems[0], /entry 0 has ch 2/);
    });

    test('fails on a missing screen row', () => {
      const rows = sim.report.screen.filter((row) => !isChannelRow(row, 7));
      assert.deepEqual(verdict({ ...sim.report, screen: rows }).problems, ['screen: no row for channel 7']);
      assert.deepEqual(verdict({ ...sim.report, screen: sim.report.screen.map((r) => r.replace('Voices', '')) }).problems, ["screen: no row with 'Voices'"]);
      assert.deepEqual(verdict({ ...sim.report, screen: sim.report.screen.map((r) => r.replace('/CHECK', '')) }).problems, ["screen: no row with '/CHECK'"]);
    });

    test('fails on a row that shows another bank, number or * than the program its channel ends on, and names it', () => {
      const { bank, number } = LINEUP[4];
      const want = programCells({ bank, pgm: number, edited: 0 }).trimEnd();
      for (const [col, text] of [[4, 'F1'], [8, ' 99'], [28, '*']]) {
        const screen = sim.report.screen.map((r) => (isChannelRow(r, 5) ? r.slice(0, col) + text + r.slice(col + text.length) : r));
        const { problems } = verdict({ ...sim.report, screen });
        assert.equal(problems.length, 1, problems.join('; '));
        assert.match(problems[0], /^screen: channel 5's row shows '.+', expected '/);
        assert.ok(problems[0].endsWith(`expected '${want}'`), problems[0]);
      }
    });

    test("finds a channel's row by its number column, the selected one's marker included", () => {
      assert.equal(sim.report.screen.filter((row) => isChannelRow(row, 1)).length, 1);
      assert.match(sim.report.screen[2], /^\. 1 /);
      assert.equal(isChannelRow('  1 Piano', 1), true);
      assert.equal(isChannelRow('. 1 Piano', 1), true);
      assert.equal(isChannelRow('.11 Piano', 11), true);
      assert.equal(isChannelRow('. 1 Piano', 11), false);
      assert.equal(isChannelRow('11 Piano', 11), false, 'the marker cell comes first');
      assert.equal(isChannelRow('   Piano 1 ', 1), false, 'the number is not in its column');
      const moved = sim.report.screen.map((row) => (isChannelRow(row, 12) ? ` ${row}` : row));
      assert.deepEqual(verdict({ ...sim.report, screen: moved }).problems, ['screen: no row for channel 12']);
    });

    test('fails when the report has no wait, or one that is not a count of microseconds', () => {
      for (const wait of [undefined, -1, 1.5, '1800']) {
        const report = { ...sim.report, engine: { ...sim.report.engine, wait } };
        assert.match(verdict(report).problems.join('\n'), /engine\.wait: expected a count of microseconds/);
      }
      assert.deepEqual(verdict({ ...sim.report, engine: { ...sim.report.engine, wait: 0 } }).problems, []);
    });

    test('fails a longest wait at or over the limit, naming the wait and the limit', () => {
      for (const wait of [WAIT_LIMIT_US, WAIT_LIMIT_US + 1, 250000]) {
        const report = { ...sim.report, engine: { ...sim.report.engine, wait } };
        assert.deepEqual(verdict(report).problems, [`engine.wait: the longest wait of MIDI for service was ${wait} us, not under the 10000 us limit`]);
      }
      assert.deepEqual(verdict({ ...sim.report, engine: { ...sim.report.engine, wait: WAIT_LIMIT_US - 1 } }).problems, []);
    });

    test('a machine with an accepted exception passes over the limit, but its wait must still be a count', () => {
      const waitException = waitExceptionFor('slow-386sx');
      const over = { ...sim.report, engine: { ...sim.report.engine, wait: 15300 } };
      assert.deepEqual(verifyEngine({ ...args(over, set), waitException }).problems, []);
      const bad = { ...sim.report, engine: { ...sim.report.engine, wait: undefined } };
      assert.match(verifyEngine({ ...args(bad, set), waitException }).problems.join(), /expected a count of microseconds/);
    });

    test("an accepted exception has a ceiling: a wait at or over it fails, naming the wait and the ceiling", () => {
      const waitException = waitExceptionFor('slow-386sx');
      const { maxUs } = waitException;
      for (const wait of [maxUs, maxUs + 1]) {
        const over = { ...sim.report, engine: { ...sim.report.engine, wait } };
        assert.deepEqual(verifyEngine({ ...args(over, set), waitException }).problems, [
          `engine.wait: the longest wait of MIDI for service was ${wait} us, over the ${maxUs} us ceiling of this machine's accepted exception to the 10000 us limit`,
        ]);
      }
      const under = { ...sim.report, engine: { ...sim.report.engine, wait: maxUs - 1 } };
      assert.deepEqual(verifyEngine({ ...args(under, set), waitException }).problems, []);
    });

    test('only a machine named in WAIT_EXCEPTIONS has an exception, never an inherited name', () => {
      assert.equal(waitExceptionFor('slow-386sx'), WAIT_EXCEPTIONS['slow-386sx']);
      for (const vm of ['mirror-msdos', 'toString', 'constructor', '__proto__', 'hasOwnProperty']) assert.equal(waitExceptionFor(vm), null, vm);
    });

    test('checks the banner row against the version, the card and the port', () => {
      assert.match(verifyEngine(args(sim.report, set, '9.9.9')).problems[0], /SYNTH-BLASTER 9\.9\.9/);
      assert.match(verifyEngine({ ...args(sim.report, set), port: '220' }).problems[0], /MPU-401 at 220h/);
      assert.match(verifyEngine({ ...args(sim.report, set), route: 'sb', port: '330' }).problems[0], /Sound Blaster MIDI at 330h/);
      const rows = sim.report.screen.map((r, i) => (i ? r : r.replace('OPL3', 'OPL2')));
      assert.match(verdict({ ...sim.report, screen: rows }).problems[0], /OPL3/);
    });

    test('takes the screen as text too', () => {
      assert.deepEqual(verdict({ ...sim.report, screen: sim.report.screen.join('\r\n') }).problems, []);
    });

    test('fails on an event log that is not whole records, without replaying it', () => {
      const r = verdict({ ...sim.report, bytes: sim.report.bytes.subarray(0, 7) });
      assert.match(r.problems[0], /not whole 5-byte records/);
      assert.equal(r.stats.events, 0);
    });

    test("fails when the model does not hold one note on exactly a heldAt mark's parts", () => {
      const [first, second] = set.heldAt;
      const problem = (mark) => verifyEngine(args(sim.report, { ...set, heldAt: [mark] })).problems[0];
      assert.match(problem({ ...first, at: 0 }), /^event 0: before message 0 .*expected one held note on each of parts 0,1,2,3,4,5,6,7, .* on parts none$/);
      for (const parts of [second.parts.slice(1), [0, ...second.parts]]) {
        assert.match(problem({ ...second, parts }), /expected one held note on each of parts .*, the model has 8 held on parts 8,9,10,11,12,13,14,15$/);
      }
    });
  });
}

describe('verifyEngine coverage', () => {
  test('names every kind of event the log lacks', () => {
    const set = {
      feed: Buffer.alloc(0),
      bytes: Buffer.from([0x9b, 60, 100, 0x8b, 60, 0]),
      heldAt: [],
      sensingAt: -1,
    };
    const events = [ev(KIND.ON, REASON.FREE, 11, 60, 6), ev(KIND.OFF, OFF_CAUSE.KEY, 11, 60, 6), ev(KIND.FREE, 0, 11, 60, 6)];
    const report = {
      complete: true,
      crcOk: true,
      result: { bytes: 6, overrun: 0, lost: 0, polled: 0, errors: 0 },
      engine: { four: 12, four2: 0, layered: 32772, notes: 1, feed: 0, keyon: 0, held: 0, voices: 0, sensing: 1, wait: 0 },
      channels: Array.from({ length: 16 }, (_, i) => ({ ch: i + 1, vol: 100, expr: 127, pan: 'C', bend: 0, range: 2, sus: 0, xfade: 64, mute: 0 })),
      screen: [],
      bytes: encodeEvents(events),
    };
    const { problems } = verifyEngine({ report, set, version: '0.0.1', port: '330' });
    const coverage = problems.filter((p) => p.startsWith('coverage:')).map((p) => p.replace('coverage: the log has no ', ''));
    assert.deepEqual(coverage, [
      'ON reuse', 'ON released', 'ON held', 'a four-op ON with two CUTs', 'ON reuse of a layered note', 'ON free of a layered note',
      'ON released of a layered note', 'ON held of a layered note', 'CUT of a layered note', 'a layered ON with two CUTs', 'CUT all-sound-off',
      'CUT choke', 'OFF pedal', 'OFF all-notes-off', 'OFF sensing', 'OFF edit', 'OFF pick', 'snapshot compared',
    ]);
  });
});

/**
 * What a faithful guest logs and snapshots when `buffers` reach it, freeing the released notes right after each message
 * in `frees`.
 */
function play(buffers, frees = []) {
  const guest = { model: createModel(), regs: createRegisterModel(), working: startPrograms() };
  const events = [];
  const snapshots = [];
  parseMidi(Buffer.concat(buffers)).messages.forEach((m, i) => {
    const { events: batch, mark } = playMessage(m, guest);
    events.push(...batch);
    if (mark) snapshots.push({ tag: mark.note, regs: Buffer.from(guest.regs.image()) });
    if (frees.includes(i)) events.push(...freeReleased(guest.model));
  });
  snapshots.push({ tag: QUIT_TAG, regs: Buffer.from(quitImage(guest.regs.image())) });
  return { events, snapshots, model: guest.model };
}

/** The problems verifyEngine finds in a played run of the set `buffers`, leaving out the ones about a set this small. */
function problemsOf(buffers, played, change = (snapshots) => snapshots, extra = { drums: drumRecords(played.model) }) {
  const bytes = Buffer.concat(buffers);
  const report = {
    complete: true,
    crcOk: true,
    result: { bytes: bytes.length, overrun: 0, lost: 0, polled: 0, errors: 0 },
    engine: { ...shapeMasks(played.model.shapes()), notes: parseMidi(bytes).messages.filter((m) => (m.status & 0xf0) === 0x90 && m.d1 > 0).length, feed: 0, keyon: 0, held: 0, voices: 0, sensing: 1, wait: 0 },
    channels: played.model.parts().map((p, i) => ({ ch: i + 1, ...p })),
    screen: [],
    bytes: encodeEvents(played.events),
    snapshots: change(played.snapshots),
    ...extra,
  };
  const set = { feed: Buffer.alloc(0), bytes, heldAt: [], sensingAt: -1 };
  return verifyEngine({ report, set, version: '0.0.1', port: '330' }).problems.filter((p) => !/^(coverage|screen):/.test(p));
}

describe('verifyEngine where the log cannot place a FREE', () => {
  const message = (...bytes) => Buffer.from(bytes);
  const buffers = [message(0x90, 60, 100), message(0x80, 60, 64), message(0xb0, 10, 0), message(0xb0, 7, 20), message(0xb0, 102, 1)];

  const early = play(buffers, [1]);
  const late = play(buffers, [3]);
  const c0 = chReg(0xc0, 6);

  test('a FREE logged after the controller messages around it passes, though the engine refreshed the voice meanwhile', () => {
    assert.notEqual(late.snapshots[0].regs[c0], early.snapshots[0].regs[c0], 'the two runs leave the fading voice different registers');
    assert.deepEqual(problemsOf(buffers, early), []);
    assert.deepEqual(problemsOf(buffers, late), []);
  });

  test('a FREE logged after the marker is not in doubt: the voice is compared in full', () => {
    const owned = play(buffers, [4]);
    assert.deepEqual(problemsOf(buffers, owned), []);
    const [problem] = problemsOf(buffers, owned, (snapshots) => snapshots.map((s) => (s.tag === 1 ? { ...s, regs: Object.assign(Buffer.from(s.regs), { [c0]: s.regs[c0] ^ 0x20 }) } : s)));
    assert.match(problem, /snapshot 1 differs from the register model: [0-9A-F]{3}h \(voice 6, C0h\) is /);
  });
});

describe('verifyEngine and a pick', () => {
  const message = (...bytes) => Buffer.from(bytes);
  /** Channel 1: a note fading and muted, then `bank` selected and program 38 picked (one layer in every bank), bent and played again. */
  const fading = [message(0x90, 60, 100), message(0x80, 60, 64), message(0xb0, 81, 127)];
  const picked = (bank) => [message(0xb0, 0, bank), message(0xc0, 38)];
  const after = [message(0xe0, 0, 0x60), message(0x90, 64, 100), message(0xb0, 102, 1), message(0xb0, 120, 0)];
  const sent = [...fading, ...picked(3), ...after];
  const bent = after[0];

  test("passes a faithful guest, which plays the first bank's program for a bank that does not exist", () => {
    assert.deepEqual(problemsOf(sent, play(sent)), []);
    assert.equal(play(sent).model.parts()[0].bank, 0);
  });

  test('refuses a pick that rewrote a fading note, naming the note left behind and its register', () => {
    // A bend that reaches the note before the pick leaves the registers a guest would write by bending it after.
    const rewrote = [...fading, bent, ...picked(3), ...after];
    const problems = problemsOf(sent, play(rewrote));
    assert.equal(problems.length, 1);
    assert.match(problems[0], /^message \d+ \(B0 66 01\): snapshot 1 differs from the register model: .*\(voice 6, A0h\) is [0-9A-F]{2}h, expected [0-9A-F]{2}h \(a note left behind by a pick\)/);
  });

  test('refuses a pick that kept a mute, naming the mute and the silent register', () => {
    const kept = [...fading, ...picked(3), message(0xb0, 81, 127), ...after];
    const problems = problemsOf(sent, play(kept));
    assert.match(problems[0], /snapshot 1 differs from the register model: .*C0h\) is [0-9A-F]{2}h, expected [0-9A-F]{2}h/);
    assert.ok(problems.includes('CHAN 1: mute is 1, expected 0'), problems.join('; '));
  });

  test("refuses a missing bank's number played from the wrong bank, naming the bank", () => {
    const wrong = [...fading, ...picked(1), ...after];
    const problems = problemsOf(sent, play(wrong));
    assert.match(problems[0], /snapshot 1 differs from the register model/);
    assert.ok(problems.includes('CHAN 1: bank is 1, expected 0'), problems.join('; '));
  });

  test('refuses a CHAN line with another program, or one that says the program was edited', () => {
    const played = play(sent);
    const parts = played.model.parts();
    const altered = { ...played, model: { ...played.model, parts: () => parts.map((p, i) => (i ? p : { ...p, pgm: 39, edited: 1 })) } };
    assert.deepEqual(problemsOf(sent, altered), ['CHAN 1: pgm is 39, expected 38', 'CHAN 1: edited is 1, expected 0']);
  });
});

describe('verifyEngine, the screen read-back', () => {
  const set = engineSet({ sensing: 'feed' });
  const sim = simulate(set);
  const withScreen = (display, change = () => {}) => {
    const { video, back, card } = screenCells(sim.report.screen, display);
    change({ video, back, card });
    return { ...sim.report, video, cells: { back, card } };
  };
  const verdict = (report, display) => verifyEngine({ ...args(report, set), display }).problems;

  test('is skipped without a display, and with no VIDEO or CELLS in the report', () => {
    assert.deepEqual(verdict(sim.report, undefined), []);
    assert.deepEqual(verdict(withScreen('vga'), undefined), []);
  });

  test('passes each display with what that display reads back', () => {
    for (const display of ['vga', 'ega', 'mono']) assert.deepEqual(verdict(withScreen(display), display), [], display);
  });

  test('needs the block lines and card of the display: 16 on VGA, 14 on EGA, a mono card with none', () => {
    assert.match(verdict(withScreen('ega'), 'vga')[0], /VIDEO is mode=3 mono=0 card=0 blocks=14, a vga display needs card=0 blocks=16/);
    assert.match(verdict(withScreen('vga'), 'ega')[0], /a ega display needs card=0 blocks=14/);
    assert.match(verdict(withScreen('vga'), 'mono')[0], /a mono display needs card=1 mono=1 blocks=0/);
    assert.match(verdict(withScreen('mono'), 'vga')[0], /a vga display needs card=0 blocks=16/);
    assert.match(verdict(withScreen('vga', ({ video }) => { video.blocks = 0; }), 'vga')[0], /blocks=0, a vga display needs/);
  });

  test('a colour card must hold the back buffer, and the first differing cell is named', () => {
    const report = withScreen('vga', ({ card }) => { card[(5 * 80 + 7) * 2 + 1] = 0x4f; });
    const problems = verdict(report, 'vga');
    assert.equal(problems.length, 1);
    assert.match(problems[0], /^CELLS: the card's screen differs from what was drawn: row 5 col 7: card holds [0-9A-F]{2}h attr 4Fh, expected [0-9A-F]{2}h attr 07h$/);
  });

  test('a mono card must hold the back buffer as converted for it, not as drawn', () => {
    const report = withScreen('mono');
    assert.notDeepEqual(report.cells.card, report.cells.back);
    assert.deepEqual(verdict(report, 'mono'), []);
    assert.match(verdict({ ...report, cells: { ...report.cells, card: report.cells.back } }, 'mono')[0], /^CELLS: the card's screen differs from what was drawn: row 0 col 0: /);
  });

  test('wants both buffers whole, and a VIDEO line', () => {
    const report = withScreen('vga');
    assert.match(verdict({ ...report, cells: { back: report.cells.back } }, 'vga')[0], /expected 4000 bytes each of back and card, got 4000 and none/);
    assert.match(verdict({ ...report, cells: { ...report.cells, card: report.cells.card.subarray(0, 3998) } }, 'vga')[0], /got 4000 and 3998/);
    assert.deepEqual(verdict({ ...report, video: null }, 'vga'), ['the report has no VIDEO line']);
    assert.match(verdict(report, 'cga')[0], /display: expected one of vga, ega, mono, got cga/);
  });
});

describe('verifyEngine and drums', () => {
  const message = (...bytes) => Buffer.from(bytes);
  const snapshot = message(0xb0, 102, 1);
  const end = message(0xb9, 120, 0);
  /** Channel 10's ringing snare (38) struck and let go. */
  const letGo = [message(0x99, 38, 100), message(0x89, 38, 64), snapshot, end];

  test('passes a faithful guest, whose let-go ringing drum keeps its key bit', () => {
    const played = play(letGo);
    assert.deepEqual(problemsOf(letGo, played), []);
    const keyed = played.snapshots[0].regs;
    assert.ok(played.events.some((e) => e.kind === KIND.OFF) && [...Array(18).keys()].some((v) => keyed[chReg(0xb0, v)] & KEY_ON));
  });

  test('refuses a report that keyed off a ringing drum, naming the drum that rings', () => {
    const keyedOff = (snapshots) => snapshots.map((s) => {
      if (s.tag !== 1) return s;
      const regs = Buffer.from(s.regs);
      for (let v = 0; v < 18; v++) regs[chReg(0xb0, v)] &= ~KEY_ON;
      return { ...s, regs };
    });
    const [problem] = problemsOf(letGo, play(letGo), keyedOff);
    assert.match(problem, /snapshot 1 differs .*B0h\) is [0-9A-F]{2}h, expected [0-9A-F]{2}h \(the drum on key 38 of F1's kit; a ringing drum, whose key stays on/);
  });

  test('refuses a report that left the open hi-hat sounding, naming the choke', () => {
    const sent = [message(0x99, 46, 100), message(0x99, 42, 100), snapshot, end];
    const played = play(sent);
    const unchoked = { ...played, events: played.events.filter((e) => !(e.kind === KIND.CUT && e.cause === CUT_CAUSE.CHOKE)) };
    const [problem] = problemsOf(sent, unchoked);
    assert.match(problem, /the drum on key 42 of F1's kit\): expected \[CUT choke p9 n46 v[0-9+]+ 2op\+2op, ON /);
  });

  test("refuses a missing bank's kit played from the wrong bank, naming the kit it should be", () => {
    const pick = (bank) => [message(0xb9, 0, bank), message(0xc9, 3)];
    const sent = [...pick(1), ...pick(5), message(0x99, 38, 100), snapshot, end];
    // The guest takes the missing bank 6 for F2, so it stays on the Fat Man kit.
    const faulty = [...pick(1), ...pick(1), ...sent.slice(4)];
    assert.deepEqual(problemsOf(sent, play(sent)), []);
    const [problem] = problemsOf(sent, play(faulty));
    assert.match(problem, /^event 0: message 4 \(99 26 64, the drum on key 38 of F1's kit\): /);
    const [kept] = problemsOf([...pick(1), ...pick(5), message(0x99, 36, 100), snapshot, end], play([...pick(1), ...pick(1), message(0x99, 36, 100), snapshot, end]));
    assert.match(kept, /snapshot 1 differs .*the drum on key 36 of F1's kit/, 'with the same shape, the registers tell');
  });

  test('fails a DRUM line that is not the edited drum, a missing one and one for an unedited drum', () => {
    const sent = [message(0xb9, 104, 38), message(0xb9, 103, 0), end];
    const played = play(sent);
    const lines = drumRecords(played.model);
    const verdict = (drums) => problemsOf(sent, played, (s) => s, { drums });
    assert.deepEqual(verdict(lines), []);
    assert.match(verdict([])[0], /^DRUM 10\.38: the report has no line for this edited drum$/);
    assert.match(verdict(lines.map((l) => ({ ...l, trim: 9 })))[0], /^DRUM 10\.38: trim is 9, expected 0/);
    assert.match(verdict([...lines, { ...lines[0], key: 40 }])[0], /^DRUM 10\.40: that drum is not edited$/);
  });
});
