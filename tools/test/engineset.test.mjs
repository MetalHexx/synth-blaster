import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CUT_CAUSE, FOUR_OP_PARTS, KIND, OFF_CAUSE, REASON, createModel, firstCandidate } from '../lib/enginemodel.mjs';
import { SNAP_CC } from '../lib/engineregs.mjs';
import { engineSet } from '../lib/engineset.mjs';
import { verifyEngine } from '../lib/engineverify.mjs';
import { parseMidi } from '../lib/midiparse.mjs';
import { CABLE_BYTES_PER_SECOND, testSet } from '../lib/midiset.mjs';
import { simulate } from './enginesim.mjs';

const isRealtime = (m) => m[0] >= 0xf8;
const positions = (buf, byte) => [...buf].flatMap((b, i) => (b === byte ? [i] : []));
const gaps = (list) => list.slice(1).map((p, i) => p - list[i] - 1);
const markersOf = (messages) => messages.filter((m) => m.kind === 'channel' && (m.status & 0xf0) === 0xb0 && m.d0 === SNAP_CC);
const clearBlock = Array.from({ length: 16 }, (_, ch) => [[0xb0 | ch, 0x40, 0x00], [0xb0 | ch, 0x7b, 0x00]]).flat();

for (const sensing of ['cable', 'feed']) {
  describe(`engineSet, sensing: '${sensing}'`, () => {
    const set = engineSet({ sensing });
    const sim = simulate(set);
    const names = set.parts.map((p) => p.name);

    test('is deterministic', () => {
      assert.deepEqual(engineSet({ sensing }), set);
    });

    test('has its parts in the pinned order, and messages and bytes follow from them', () => {
      const wanted = ['channels', 'steal', 'sustain', 'controllers', 'registers', 'sysex'];
      assert.deepEqual(names, sensing === 'cable' ? [...wanted, 'sensing'] : wanted);
      assert.deepEqual(set.messages, set.parts.flatMap((p) => p.messages));
      assert.deepEqual(set.bytes, Buffer.concat(set.messages));
    });

    test('every cable message is one complete full-status message of at most 3 bytes, or a SysEx, and the cable parses clean', () => {
      for (const m of set.messages) {
        const r = parseMidi(m);
        assert.equal(r.messages.length, 1, [...m].join(' '));
        assert.equal(r.errors, 0);
        assert.ok(m.length <= 3 || (m[0] === 0xf0 && m.at(-1) === 0xf7), 'a long message is a SysEx');
        assert.ok(m[0] >= 0x80);
      }
      const all = parseMidi(set.bytes);
      assert.equal(all.errors, 0);
      assert.equal(all.messages.length, set.messages.length);
    });

    test('takes 6 to 10 s of cable time', () => {
      const seconds = set.bytes.length / CABLE_BYTES_PER_SECOND;
      assert.ok(seconds >= 6 && seconds <= 10, `${seconds} s`);
    });

    test('a clock runs through it: FAh first, F8h about every 64 bytes, one FCh just before sensing', () => {
      assert.equal(set.messages[0][0], 0xfa);
      const clocks = positions(set.bytes, 0xf8);
      assert.ok(clocks.length > 100);
      for (const gap of gaps(clocks)) assert.ok(gap >= 64 && gap <= 80, `gap ${gap}`);
      const stops = set.messages.flatMap((m, i) => (m[0] === 0xfc ? [i] : []));
      assert.equal(stops.length, 1);
      const sensingStart = set.messages.length - (sensing === 'cable' ? set.parts.at(-1).messages.length : 0);
      assert.equal(stops[0], sensingStart - 1);
    });

    test('each part before sensing ends with the pedal up and all notes off on all 16 channels', () => {
      for (const part of set.parts.filter((p) => p.name !== 'sensing')) {
        const tail = part.messages.filter((m) => !isRealtime(m)).slice(-32);
        assert.deepEqual(tail.map((m) => [...m]), clearBlock, part.name);
      }
    });

    test('the channels part strikes one note on each of the 16 channels before it releases any; allChannelsAt is the message after the 16th', () => {
      const [channels] = set.parts;
      const events = channels.messages.filter((m) => !isRealtime(m));
      assert.deepEqual(events.slice(0, 16).map((m) => m[0]), Array.from({ length: 16 }, (_, ch) => 0x90 | ch));
      assert.ok(events.slice(16, 32).every((m) => (m[0] & 0xf0) === 0x80));
      const { messages } = parseMidi(Buffer.concat([set.feed, set.bytes]));
      const before = messages[set.allChannelsAt - 1];
      assert.deepEqual([before.status, before.d1 > 0], [0x9f, true]);
      assert.notEqual(messages[set.allChannelsAt].status & 0xf0, 0x90);
    });

    test('holds one note on every part at allChannelsAt', () => {
      const held = sim.atAllChannels.filter((v) => v.state === 'held');
      assert.deepEqual([...new Set(held.map((v) => v.part))].sort((a, b) => a - b), Array.from({ length: 16 }, (_, i) => i));
      assert.equal(new Set(held.map((v) => `${v.part}:${v.note}`)).size, 16);
    });

    test('carries its snapshot markers: tags count up from 1, one ending steal, one ending controllers, three in registers', () => {
      const markers = markersOf(parseMidi(Buffer.concat([set.feed, set.bytes])).messages);
      assert.deepEqual(markers.map((m) => m.d1), [1, 2, 3, 4, 5]);
      assert.equal(set.snapshots, markers.length);
      const inPart = (name) => markersOf(parseMidi(Buffer.concat(set.parts.find((p) => p.name === name).messages)).messages).map((m) => m.d1);
      assert.deepEqual([inPart('steal'), inPart('controllers'), inPart('registers')], [[1], [2], [3, 4, 5]]);
      const controllers = set.parts.find((p) => p.name === 'controllers').messages.filter((m) => !isRealtime(m));
      assert.equal(controllers.at(-33)[1], SNAP_CC, 'the marker comes just before the clearing block');
      assert.deepEqual(markersOf(parseMidi(set.feed).messages), [], 'the feed has none');
    });

    test('at its first marker the registers part holds a note on each of the 16 channels, in all three pan positions, both four-op channels among them', () => {
      const { messages } = parseMidi(Buffer.concat([set.feed, set.bytes]));
      const at = messages.findIndex((m) => markersOf([m]).length && m.d1 === 3);
      const model = createModel();
      messages.slice(0, at + 1).forEach((m) => model.message(m, firstCandidate));
      const held = model.voices().filter((v) => v.state === 'held');
      assert.equal(model.heldNotes(), 16);
      const parts = new Set(held.map((v) => v.part));
      assert.deepEqual([...parts].sort((a, b) => a - b), Array.from({ length: 16 }, (_, i) => i));
      for (const part of FOUR_OP_PARTS) assert.ok(held.some((v) => v.part === part && v.four), `four-op part ${part}`);
      assert.deepEqual([...new Set(model.parts().map((p) => p.pan))].sort(), ['C', 'L', 'R']);
      const velocities = held.map((v) => v.vel);
      assert.ok(Math.min(...velocities) >= 20 && Math.max(...velocities) === 127);
    });

    test('carries one short SysEx mid-stream', () => {
      const sysexes = set.messages.filter((m) => m[0] === 0xf0);
      assert.equal(sysexes.length, 1);
      assert.ok(sysexes[0].length <= 64 && sysexes[0][1] === 0x7d && sysexes[0].at(-1) === 0xf7);
      const part = set.parts.find((p) => p.name === 'sysex').messages.filter((m) => !isRealtime(m));
      const at = part.indexOf(sysexes[0]);
      assert.ok(at > 0 && at < part.length - 1);
      assert.ok(part[at - 1][0] < 0xf0 && part[at + 1][0] < 0xf0, 'channel messages either side');
    });

    test('the parse of feed and cable together has the cable messages after the feed ones', () => {
      const feedMessages = parseMidi(set.feed).messages.length;
      const all = parseMidi(Buffer.concat([set.feed, set.bytes]));
      assert.equal(all.messages.length, feedMessages + set.messages.length);
      assert.equal(all.errors, parseMidi(set.feed).errors);
      assert.ok(set.allChannelsAt > feedMessages && set.sensingAt < all.messages.length);
    });

    test("MIDITEST's set is the tail", () => {
      const short = testSet().parts[0];
      assert.deepEqual(set.tail.messages, short.messages);
      assert.deepEqual(set.tail.bytes, Buffer.concat(short.messages));
    });

    test('through the model with first-candidate picks and no early FREE it covers every reason and a two-note pair cut', () => {
      const events = sim.events;
      const on = (reason) => events.filter((e) => e.kind === KIND.ON && e.cause === reason).length;
      for (const reason of Object.values(REASON)) assert.ok(on(reason) > 0, `ON reason ${reason}`);
      const pairCuts = events.flatMap((e, i) => (e.kind === KIND.ON && e.four && events[i - 1]?.kind === KIND.CUT && events[i - 2]?.kind === KIND.CUT ? [i] : []));
      assert.ok(pairCuts.length > 0, 'a four-op ON after two CUTs');
      const count = (kind, cause) => events.filter((e) => e.kind === kind && e.cause === cause).length;
      assert.ok(count(KIND.CUT, CUT_CAUSE.ALL_SOUND_OFF) > 0);
      assert.ok(count(KIND.OFF, OFF_CAUSE.PEDAL) > 0);
      assert.ok(count(KIND.OFF, OFF_CAUSE.ALL_NOTES_OFF) > 0);
      assert.ok(count(KIND.OFF, OFF_CAUSE.KEY) > 0);
    });

    test('the sensing timeout releases notes held on at least four channels, both four-op channels among them', () => {
      const held = sim.beforeTimeout.filter((v) => v.state === 'held');
      const parts = new Set(held.map((v) => v.part));
      assert.ok(parts.size >= 4);
      for (const part of FOUR_OP_PARTS) assert.ok(parts.has(part), `part ${part}`);
      const notes = new Set(held.map((v) => `${v.part}:${v.note}`));
      const sensingOffs = sim.events.filter((e) => e.kind === KIND.OFF && e.cause === OFF_CAUSE.SENSING);
      assert.equal(sensingOffs.length, notes.size);
    });

    test('stays under 16,000 events counting one FREE for every OFF', () => {
      const made = sim.events.filter((e) => e.kind !== KIND.FREE);
      const offs = made.filter((e) => e.kind === KIND.OFF).length;
      assert.ok(made.length + offs < 16000, `${made.length + offs}`);
    });

    test('ends with nothing held, and every voice free once the released ones are freed', () => {
      assert.equal(sim.model.heldNotes(), 0);
      assert.ok(sim.model.voices().every((v) => v.state === 'free'));
    });

    test('leaves non-default controllers on several channels for the CHAN check', () => {
      const parts = sim.model.parts();
      assert.ok(parts.filter((p) => p.vol !== 100 || p.expr !== 127 || p.pan !== 'C' || p.bend !== 0).length >= 4);
      assert.ok(parts.some((p) => p.pan === 'L') && parts.some((p) => p.pan === 'R'));
      assert.ok(parts.some((p) => p.bend < 0) && parts.some((p) => p.bend > 0));
    });
  });
}

describe('engineSet layouts', () => {
  const cable = engineSet();
  const feed = engineSet({ sensing: 'feed' });

  test("the default layout is 'cable'", () => {
    assert.deepEqual(engineSet({ sensing: 'cable' }), cable);
  });

  test('any other layout is refused', () => {
    assert.throws(() => engineSet({ sensing: 'both' }), RangeError);
  });

  test('cable: no FEh in the feed; on the cable FEh only in the sensing part, about every 100 bytes, and the set ends with one', () => {
    assert.ok(!cable.feed.includes(0xfe));
    for (const part of cable.parts) {
      assert.equal(part.messages.some((m) => m[0] === 0xfe), part.name === 'sensing', part.name);
    }
    const marks = positions(cable.bytes, 0xfe);
    assert.ok(marks.length >= 20);
    for (const gap of gaps(marks)) assert.ok(gap >= 100 && gap <= 110, `gap ${gap}`);
    assert.equal(cable.messages.at(-1)[0], 0xfe);
    const { messages } = parseMidi(Buffer.concat([cable.feed, cable.bytes]));
    assert.equal(cable.sensingAt, messages.length - 1);
  });

  test('feed: no FEh on the cable; in the feed FEh only in its last part, after the end that leaves nothing held', () => {
    assert.ok(!feed.bytes.includes(0xfe));
    assert.ok(!cable.feed.includes(0xfe));
    assert.deepEqual(feed.feed.subarray(0, cable.feed.length), cable.feed);
    const suffix = feed.feed.subarray(cable.feed.length);
    const marks = positions(suffix, 0xfe);
    assert.ok(marks.length >= 4);
    const noteOns = parseMidi(suffix).messages.filter((m) => m.kind === 'channel');
    assert.ok(noteOns.length >= 4 && noteOns.every((m) => (m.status & 0xf0) === 0x90 && m.d1 > 0));
    assert.ok(new Set(noteOns.map((m) => m.status & 0x0f)).size >= 4);
    const { messages } = parseMidi(feed.feed);
    assert.equal(feed.sensingAt, messages.length - 1);
    assert.equal(messages.at(-1).status, 0xfe);
    assert.deepEqual(feed.bytes, cable.bytes.subarray(0, feed.bytes.length));
  });

  test('feed: FEh sit between the held notes, not after all of them', () => {
    const suffix = engineSet({ sensing: 'feed' }).feed.subarray(cable.feed.length);
    const kinds = parseMidi(suffix).messages.map((m) => m.kind);
    assert.ok(kinds.indexOf('realtime') < kinds.lastIndexOf('channel'));
  });
});

describe("engineSet, sensing: 'feed-only'", () => {
  const cable = engineSet();
  const split = engineSet({ sensing: 'feed' });
  const only = engineSet({ sensing: 'feed-only' });
  /** The `feed` layout's own end: the held notes and their FEh. */
  const suffix = split.feed.subarray(cable.feed.length);
  const sim = simulate(only);

  test('is the feed, then the cable bytes, then the sensing suffix last', () => {
    assert.ok(suffix.length > 0 && split.bytes.length > 0);
    assert.deepEqual(only.feed, Buffer.concat([cable.feed, split.bytes, suffix]));
  });

  test('holds the same markers, in the feed', () => {
    assert.equal(only.snapshots, cable.snapshots);
    assert.deepEqual(markersOf(parseMidi(only.feed).messages).map((m) => m.d1), [1, 2, 3, 4, 5]);
  });

  test('has nothing for the cable', () => {
    assert.deepEqual([only.parts, only.messages, only.bytes], [[], [], Buffer.alloc(0)]);
    assert.deepEqual(only.tail, split.tail);
  });

  test('sensingAt is the last message, an FEh, and nothing but the suffix follows the cable set', () => {
    const { messages, errors } = parseMidi(only.feed);
    assert.equal(only.sensingAt, messages.length - 1);
    assert.equal(messages.at(-1).status, 0xfe);
    assert.equal(errors, parseMidi(cable.feed).errors);
    const after = parseMidi(suffix).messages;
    assert.equal(messages.length, parseMidi(cable.feed).messages.length + parseMidi(split.bytes).messages.length + after.length);
    assert.deepEqual(messages.slice(-after.length), after);
  });

  test('allChannelsAt names the same message as in the cable layout, with 16 notes held before it', () => {
    const before = parseMidi(Buffer.concat([cable.feed, cable.bytes])).messages;
    assert.equal(only.allChannelsAt, cable.allChannelsAt);
    assert.deepEqual(parseMidi(only.feed).messages[only.allChannelsAt], before[cable.allChannelsAt]);
    const held = sim.atAllChannels.filter((v) => v.state === 'held');
    assert.equal(new Set(held.map((v) => `${v.part}:${v.note}`)).size, 16);
  });

  test('through the model it covers every reason, the timeout releases the suffix notes, and nothing stays held', () => {
    for (const reason of Object.values(REASON)) assert.ok(sim.events.some((e) => e.kind === KIND.ON && e.cause === reason), `ON reason ${reason}`);
    const sensingOffs = sim.events.filter((e) => e.kind === KIND.OFF && e.cause === OFF_CAUSE.SENSING);
    assert.equal(sensingOffs.length, parseMidi(suffix).messages.filter((m) => m.kind === 'channel').length);
    assert.equal(sim.model.heldNotes(), 0);
    const made = sim.events.filter((e) => e.kind !== KIND.FREE);
    assert.ok(made.length + made.filter((e) => e.kind === KIND.OFF).length < 16000);
  });

  test('the verifier passes what the model made of it', () => {
    for (const freeEvery of [0, 400]) {
      const { report } = simulate(only, { freeEvery });
      assert.deepEqual(verifyEngine({ report, set: only, version: '0.0.1', port: '330' }).problems, []);
    }
  });
});

describe("engineSet's feed", () => {
  const { feed } = engineSet();

  test('starts with malformed fragments, and the whole parse reports errors', () => {
    assert.ok(feed[0] < 0x80, 'stray data bytes before any status');
    assert.equal(parseMidi(feed.subarray(0, 3)).errors, 3);
    assert.ok(parseMidi(feed).errors >= 6);
  });

  test('holds one SysEx of 4,096 bytes, which the parser skips as one message', () => {
    const at = feed.findIndex((b, i) => b === 0xf0 && feed[i + 4095] === 0xf7);
    assert.ok(at >= 0);
    assert.ok(feed.subarray(at + 1, at + 4095).every((b) => b < 0x80));
    assert.ok(parseMidi(feed).sysex >= 1);
  });

  test('has real-time bytes inside note-on, controller and bend messages', () => {
    const { messages } = parseMidi(feed);
    const inside = messages.flatMap((m, i) => (m.kind === 'realtime' && messages[i + 1]?.kind === 'realtime' && messages[i + 2]?.kind === 'channel' ? [messages[i + 2].status & 0xf0] : []));
    for (const type of [0x90, 0xb0, 0xe0]) assert.ok(inside.includes(type), type.toString(16));
    for (const status of [0xf8, 0xfa, 0xfb, 0xfc]) assert.ok(messages.some((m) => m.status === status), status.toString(16));
  });

  test('uses running status for note-ons, note-offs, controllers and bends', () => {
    const { messages } = parseMidi(feed);
    for (const type of [0x90, 0xb0, 0xe0]) {
      const best = Math.max(...Array.from({ length: 16 }, (_, ch) => {
        const status = type | ch;
        return messages.filter((m) => m.status === status).length - positions(feed, status).length;
      }));
      assert.ok(best >= 3, `type ${type.toString(16)}`);
    }
  });

  test('ends with the pedal up and all notes off on all 16 channels', () => {
    const { messages } = parseMidi(feed);
    const tail = messages.slice(-32).map((m) => [m.status, m.d0, m.d1]);
    assert.deepEqual(tail, clearBlock);
  });
});
