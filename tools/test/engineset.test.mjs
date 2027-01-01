import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CUT_CAUSE, KIND, MARK_CAUSE, OFF_CAUSE, PAIRS, REASON, createModel, firstCandidate } from '../lib/enginemodel.mjs';
import { EDIT_CC, KEY_ON, SNAP_CC, chReg, createRegisterModel, opReg, operatorRegs } from '../lib/engineregs.mjs';
import { FOUR_OP_PARTS, LINEUP, engineSet, loadSet } from '../lib/engineset.mjs';
import { verifyEngine } from '../lib/engineverify.mjs';
import { parseMidi } from '../lib/midiparse.mjs';
import { CABLE_BYTES_PER_SECOND, testSet } from '../lib/midiset.mjs';
import { BANKS } from '../lib/banks.mjs';
import { SHAPE_FOUR, SHAPE_LAYERED, applyEdit, cloneProgram, programShape } from '../lib/sounds.mjs';
import { simulate } from './enginesim.mjs';
import { playMessage, startPrograms } from './fakeguest.mjs';

const isRealtime = (m) => m[0] >= 0xf8;
const positions = (buf, byte) => [...buf].flatMap((b, i) => (b === byte ? [i] : []));
const gaps = (list) => list.slice(1).map((p, i) => p - list[i] - 1);
const controlsOf = (messages, number) => messages.filter((m) => m.kind === 'channel' && (m.status & 0xf0) === 0xb0 && m.d0 === number);
const markersOf = (messages) => controlsOf(messages, SNAP_CC);
const editsIn = (set) => controlsOf(parseMidi(Buffer.concat(set.parts.find((p) => p.name === 'edits').messages)).messages, EDIT_CC);
const upTo = (n) => Array.from({ length: n }, (_, i) => i + 1);
const clearBlock = Array.from({ length: 16 }, (_, ch) => [[0xb0 | ch, 0x40, 0x00], [0xb0 | ch, 0x7b, 0x00]]).flat();
const halves = [0, 8].map((from) => Array.from({ length: 8 }, (_, i) => from + i));
const newGuest = () => ({ model: createModel(), regs: createRegisterModel(), working: startPrograms() });
/** The line-up's program of each channel. */
const LINED_UP = LINEUP.map(({ bank, number }) => BANKS[bank].programs[number]);

/** The guest just after it has played the marker tagged `tag`, scripted edits applied. */
function playTo(set, tag) {
  const guest = newGuest();
  parseMidi(Buffer.concat([set.feed, set.bytes])).messages.some((m) => playMessage(m, guest).mark?.note === tag);
  return guest;
}

for (const sensing of ['cable', 'feed']) {
  describe(`engineSet, sensing: '${sensing}'`, () => {
    const set = engineSet({ sensing });
    const sim = simulate(set);
    const names = set.parts.map((p) => p.name);

    test('is deterministic', () => {
      assert.deepEqual(engineSet({ sensing }), set);
    });

    test('has its parts in the pinned order, and messages and bytes follow from them', () => {
      const wanted = ['fresh', 'lineup', 'channels', 'steal', 'sustain', 'controllers', 'range', 'registers', 'edits', 'layers', 'mix', 'picks', 'drums', 'load', 'sysex'];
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

    test('takes 11 to 15 s of cable time', () => {
      const seconds = set.bytes.length / CABLE_BYTES_PER_SECOND;
      assert.ok(seconds >= 11 && seconds <= 15, `${seconds} s`);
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
      for (const part of set.parts.filter((p) => p.name !== 'sensing' && p.name !== 'lineup')) {
        const tail = part.messages.filter((m) => !isRealtime(m)).slice(-32);
        assert.deepEqual(tail.map((m) => [...m]), clearBlock, part.name);
      }
    });

    test('the channels part strikes channels 1 to 8 and releases them, then 9 to 16; each heldAt mark is the message after a half is struck', () => {
      const channels = set.parts.find((p) => p.name === 'channels');
      const events = channels.messages.filter((m) => !isRealtime(m));
      assert.deepEqual(events.slice(0, 32).map((m) => m[0]), halves.flatMap((half) => [0x90, 0x80].flatMap((status) => half.map((ch) => status | ch))));
      const { messages } = parseMidi(Buffer.concat([set.feed, set.bytes]));
      assert.deepEqual(set.heldAt.map((h) => h.parts), halves);
      for (const { at, parts } of set.heldAt) {
        assert.deepEqual([messages[at - 1].status, messages[at - 1].d1 > 0], [0x90 | parts.at(-1), true]);
        assert.notEqual(messages[at].status & 0xf0, 0x90);
      }
    });

    test('holds one note on each of a mark\'s parts, and on no other, at that mark', () => {
      assert.equal(sim.atHeld.length, 2);
      sim.atHeld.forEach((voices, i) => {
        const held = voices.filter((v) => v.state === 'held');
        assert.deepEqual([...new Set(held.map((v) => v.part))].sort((a, b) => a - b), halves[i]);
        assert.equal(new Set(held.map((v) => `${v.part}:${v.note}`)).size, 8);
      });
    });

    test('no part needs more than 18 voices where it promises held notes: none is cut outside steal, layers, drums, load and the edits from edit 8 on', () => {
      const guest = newGuest();
      const { messages } = parseMidi(Buffer.concat([set.feed, set.bytes]));
      let at = parseMidi(set.feed).messages.length;
      messages.slice(0, at).forEach((m) => playMessage(m, guest));
      if (set.sensingAt < at) guest.model.sensingTimeout();
      for (const part of set.parts) {
        const events = messages.slice(at, at += part.messages.length).flatMap((m) => playMessage(m, guest).events);
        if (['steal', 'layers', 'drums', 'load'].includes(part.name)) continue;
        // A four-op note needs a free pair, so the edits part's switch to four operators cuts notes whatever the voice count.
        const promised = part.name === 'edits' ? events.slice(0, events.findIndex((e) => e.cause === MARK_CAUSE.EDIT && e.kind === KIND.MARK && e.part === 6 && e.note === 8)) : events;
        assert.ok(!promised.some((e) => e.kind === KIND.ON && e.cause === REASON.HELD), part.name);
      }
    });

    test('carries its snapshot markers: tags count up from 1, one in fresh, one ending steal, one ending controllers, six in range, four in registers, eleven in edits, fourteen in layers, twenty-seven in mix, twenty-three in picks, thirty in drums', () => {
      const markers = markersOf(parseMidi(Buffer.concat([set.feed, set.bytes])).messages);
      assert.deepEqual(markers.map((m) => m.d1), upTo(118));
      assert.ok(markers.length <= 120, 'the program stores 120');
      assert.equal(set.snapshots, markers.length);
      const inPart = (name) => markersOf(parseMidi(Buffer.concat(set.parts.find((p) => p.name === name).messages)).messages).map((m) => m.d1);
      assert.deepEqual([inPart('fresh'), inPart('steal'), inPart('controllers'), inPart('range'), inPart('registers'), inPart('edits')], [[1], [2], [3], [4, 5, 6, 7, 8, 9], [10, 11, 12, 13], [14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]]);
      assert.deepEqual(inPart('layers'), upTo(38).slice(24));
      assert.deepEqual(inPart('mix'), upTo(65).slice(38));
      assert.deepEqual(inPart('picks'), upTo(88).slice(65));
      assert.deepEqual(inPart('drums'), upTo(118).slice(88));
      const controllers = set.parts.find((p) => p.name === 'controllers').messages.filter((m) => !isRealtime(m));
      assert.equal(controllers.at(-34)[1], SNAP_CC, 'only channel 3\'s edit comes between the marker and the clearing block');
      assert.deepEqual(markersOf(parseMidi(set.feed).messages), [], 'the feed has none');
    });

    test('the range part bends held notes at ranges 2, 12, 24 and 0, keeps them through what must not change them, and leaves every range at 2', () => {
      const guest = newGuest();
      const { messages } = parseMidi(Buffer.concat([set.feed, set.bytes]));
      const from = parseMidi(set.feed).messages.length + set.parts.slice(0, names.indexOf('range')).flatMap((p) => p.messages).length;
      const own = parseMidi(Buffer.concat(set.parts[names.indexOf('range')].messages)).messages.length;
      messages.slice(0, from).forEach((m) => playMessage(m, guest));
      const ranges = () => [4, 5, 8, 10].map((ch) => guest.model.parts()[ch].range);
      const atMarkers = messages.slice(from, from + own).flatMap((m) => (playMessage(m, guest).mark ? [ranges()] : []));
      assert.deepEqual(atMarkers, [[2, 12, 24, 0], [2, 12, 24, 0], [7, 24, 24, 0], [7, 24, 24, 0], [7, 24, 24, 0], [7, 24, 24, 0]]);
      assert.ok(guest.model.parts().every((p) => p.range === 2));
    });

    test('at its first marker the registers part holds a note on each of the 16 channels, in all three pan positions, both four-op channels among them', () => {
      const { model } = playTo(set, 10);
      const held = model.voices().filter((v) => v.state === 'held');
      assert.equal(model.heldNotes(), 16);
      const parts = new Set(held.map((v) => v.part));
      assert.deepEqual([...parts].sort((a, b) => a - b), Array.from({ length: 16 }, (_, i) => i));
      for (const part of FOUR_OP_PARTS) assert.ok(held.some((v) => v.part === part && v.four), `four-op part ${part}`);
      assert.deepEqual([...new Set(model.parts().map((p) => p.pan))].sort(), ['C', 'L', 'R']);
      const velocities = held.map((v) => v.vel);
      assert.ok(Math.min(...velocities) >= 20 && Math.max(...velocities) === 127);
    });

    test('at its fourth marker the registers part holds a note on each two-layer channel, on both layers, each with its own volume, position and bend', () => {
      const { model } = playTo(set, 13);
      const held = model.voices().filter((v) => v.state === 'held');
      assert.equal(model.heldNotes(), 2);
      assert.ok(held.every((v) => v.shape & SHAPE_LAYERED));
      assert.deepEqual([...new Set(held.map((v) => `${v.part}:${v.layer}`))].sort(), ['15:0', '15:1', '2:0', '2:1']);
      const [strings, choir] = [2, 15].map((ch) => model.parts()[ch]);
      for (const field of ['vol', 'pan', 'bend']) assert.notEqual(strings[field], choir[field], field);
      assert.ok(strings.bend !== 0 && choir.bend !== 0);
    });

    test('the steal part’s snapshot follows a stolen four-op note, and the registers part’s last comes with notes fading after a release', () => {
      const { messages } = parseMidi(Buffer.concat([set.feed, set.bytes]));
      const feedCount = parseMidi(set.feed).messages.length;
      const model = createModel();
      let events = [];
      const at = {};
      messages.forEach((m, i) => {
        const made = model.message(m, firstCandidate);
        if (i >= feedCount) events = events.concat(made);
        const [marker] = markersOf([m]);
        if (marker) at[marker.d1] = { events, fading: model.voices().some((v) => v.state === 'released') };
      });
      assert.ok(at[2].events.some((e) => e.kind === KIND.CUT && e.cause === CUT_CAUSE.STOLEN && e.shape === SHAPE_FOUR), 'a four-op note is stolen before snapshot 2');
      assert.ok(at[12].fading, 'a note is fading, released, at snapshot 12');
    });

    test('the edits part switches channel 3, then sends each scripted edit, 0 to 11, and a snapshot follows each of edits 0-7 and 10 and closes each of the two switches', () => {
      const order = set.parts.find((p) => p.name === 'edits').messages.map((m) => parseMidi(m).messages[0]).flatMap((m) => {
        if (controlsOf([m], EDIT_CC).length) return ['E' + m.d1];
        return markersOf([m]).length ? ['S'] : [];
      });
      const first = [0, 1, 2, 3, 4, 5, 6, 7, 10].flatMap((k) => ['E' + k, 'S']);
      assert.deepEqual(order, ['E8', ...first, 'E8', 'S', 'E9', 'S', ...Array(9).fill('E11')]);
    });

    test("every scripted edit but the last changes its channel's current program, and every edited channel ends on its line-up one", () => {
      const working = LINED_UP.map(cloneProgram);
      const edited = new Set();
      for (const m of editsIn(set)) {
        const ch = m.status & 0x0f;
        const next = applyEdit(working[ch], m.d1, LINED_UP[ch]);
        assert.ok(next, `edit ${m.d1} is a scripted edit`);
        if (m.d1 !== 11) assert.notDeepEqual(next, working[ch], `edit ${m.d1} on channel ${ch} changes its program`);
        working[ch] = next;
        edited.add(ch);
      }
      assert.ok(edited.size >= 8);
      working.forEach((program, ch) => assert.deepEqual(program, LINED_UP[ch], `channel ${ch}`));
    });

    test('the layers part sends every edit of layer 2, each changing the program, and ends on the line-up one', () => {
      const edits = controlsOf(parseMidi(Buffer.concat(set.parts.find((p) => p.name === 'layers').messages)).messages, EDIT_CC);
      let program = LINED_UP[6];
      for (const m of edits) {
        assert.equal(m.status & 0x0f, 6, 'all on channel 7');
        const next = applyEdit(program, m.d1, LINED_UP[6]);
        assert.notDeepEqual(next, program, `edit ${m.d1} changes the program`);
        program = next;
      }
      for (const k of [12, 13, 14, 15, 16, 17]) assert.ok(edits.some((m) => m.d1 === k), `edit ${k}`);
      assert.deepEqual(program, LINED_UP[6]);
    });

    test('the layers part reaches every way a layered note starts, is cut and is changed', () => {
      const from = sim.events.findIndex((e) => e.kind === KIND.MARK && e.cause === MARK_CAUSE.EDIT && e.note === 12);
      const to = sim.events.findIndex((e) => e.kind === KIND.MARK && e.cause === MARK_CAUSE.SNAPSHOT && e.note === 38);
      const events = sim.events.slice(from, to);
      const layered = (e) => Boolean(e.shape & SHAPE_LAYERED);
      const stolen = (e) => e?.kind === KIND.CUT && e.cause === CUT_CAUSE.STOLEN;
      /** Each ON with the notes it cut. */
      const ons = events.flatMap((e, i) => {
        if (e.kind !== KIND.ON) return [];
        let first = i;
        while (stolen(events[first - 1])) first--;
        return [{ on: e, cuts: events.slice(first, i) }];
      });
      const some = (what, match) => assert.ok(ons.some(({ on, cuts }) => match(on, cuts)), what);

      for (const reason of Object.values(REASON)) some(`a layered ON with reason ${reason}`, (on) => layered(on) && on.cause === reason);
      for (const fours of [0, SHAPE_FOUR << 1, SHAPE_FOUR | (SHAPE_FOUR << 1)]) some(`a layered note of shape ${fours}`, (on) => on.shape === (SHAPE_LAYERED | fours));
      some('a released layered note is taken', (on, cuts) => on.cause === REASON.RELEASED && layered(on) && cuts.some(layered));
      some('a one-layer note cuts a layered one', (on, cuts) => !layered(on) && cuts.some(layered));
      some('a four-op note takes a pair from two layered notes', (on, cuts) => on.shape === SHAPE_FOUR && cuts.length === 2 && cuts.every(layered));
      some('a layered note cuts two one-layer notes', (on, cuts) => layered(on) && cuts.length === 2 && !cuts.some(layered));
      some('a fourth note of two four-op layers cuts one whole', (on, cuts) => on.shape === (SHAPE_LAYERED | SHAPE_FOUR | (SHAPE_FOUR << 1)) && cuts.length === 1 && cuts[0].shape === on.shape);
      for (const [kind, cause, what] of [
        [KIND.OFF, OFF_CAUSE.EDIT, 'an edit releases'], [KIND.OFF, OFF_CAUSE.ALL_NOTES_OFF, 'all notes off releases'],
        [KIND.OFF, OFF_CAUSE.PEDAL, 'the pedal releases'], [KIND.CUT, CUT_CAUSE.ALL_SOUND_OFF, 'all sound off cuts'],
      ]) assert.ok(events.some((e) => e.kind === kind && e.cause === cause && layered(e)), `${what} a layered note`);
    });

    test('before its first edit the edits part holds notes on several channels, a four-op one among them, and on channel 0 a held, a sustained and a fading note', () => {
      const { messages } = parseMidi(Buffer.concat([set.feed, set.bytes]));
      const from = parseMidi(set.feed).messages.length + set.parts.slice(0, names.indexOf('edits')).flatMap((p) => p.messages).length;
      // Channel 3's switch comes ahead of the notes.
      const first = messages.findIndex((m, i) => i >= from && controlsOf([m], EDIT_CC).length && (m.status & 0x0f) !== 2);
      const guest = newGuest();
      messages.slice(0, first).forEach((m) => playMessage(m, guest));
      const { model } = guest;
      const held = model.voices().filter((v) => v.state === 'held');
      assert.ok(new Set(held.map((v) => v.part)).size >= 8);
      assert.ok(held.some((v) => v.four));
      assert.deepEqual(model.voices().filter((v) => v.part === 0).map((v) => v.state).sort(), ['held', 'held', 'released']);
      assert.equal(model.parts()[0].sus, 1, 'the pedal is down: one of the held notes is sustained');
    });

    test('edit 0 reaches every voice of its channel, held, sustained and fading, and leaves the held key on', () => {
      const index = sim.report.snapshots.findIndex((s) => s.tag === 14);
      const { regs } = sim.report.snapshots[index];
      const voices = sim.atSnapshots[index].flatMap((v, i) => (v.state !== 'free' && v.part === 0 ? [[i, v]] : []));
      assert.deepEqual(voices.map(([, v]) => v.state).sort(), ['held', 'held', 'released']);
      const level = (operatorRegs(LINED_UP[0].layers[0].op[0])[1] & 0xc0) | (63 - 20);
      for (const [i, v] of voices) {
        assert.equal(regs[opReg(0x40, i, 0)], level, `operator 1's 40h on voice ${i}`);
        assert.equal(regs[chReg(0xb0, i)] & KEY_ON, v.state === 'held' ? KEY_ON : 0, `key bit on voice ${i}`);
      }
    });

    test('edit 8 releases its held notes with OFF edit and cuts nothing, the next note takes a pair, and a key fading in the old shape starts a new note; edit 9 does the reverse', () => {
      const markAt = (k) => sim.events.findIndex((e) => e.kind === KIND.MARK && e.cause === MARK_CAUSE.EDIT && e.part === 6 && e.note === k);
      const after = (k, n) => sim.events.slice(markAt(k) + 1, markAt(k) + 1 + n);
      const snapshotOf = (tag) => sim.report.snapshots.findIndex((s) => s.tag === tag);

      const released = after(8, 2);
      assert.deepEqual(released.map((e) => [e.kind, e.cause, e.part, e.shape]), Array(2).fill([KIND.OFF, OFF_CAUSE.EDIT, 6, 0]));
      assert.deepEqual(released.map((e) => e.note).sort(), [60, 64]);
      const ons = sim.events.slice(markAt(8)).filter((e) => e.kind === KIND.ON && e.part === 6).slice(0, 2);
      assert.deepEqual(ons.map((e) => [e.note, e.shape]), [[67, SHAPE_FOUR], [60, SHAPE_FOUR]]);
      assert.notEqual(ons[1].cause, REASON.REUSE, 'key 60 still fades in the old shape: a new note');
      const four = snapshotOf(23);
      for (const e of ons) assert.ok(sim.report.snapshots[four].regs[0x104] & (1 << PAIRS.findIndex(([a]) => a === e.voice)), `104h has the pair of voice ${e.voice}`);

      const back = after(9, 2);
      assert.deepEqual(back.map((e) => [e.kind, e.cause, e.part, e.shape]), Array(2).fill([KIND.OFF, OFF_CAUSE.EDIT, 6, SHAPE_FOUR]));
      const next = sim.events.slice(markAt(9)).find((e) => e.kind === KIND.ON && e.part === 6);
      assert.deepEqual([next.note, next.shape], [72, 0]);
      assert.equal(sim.atSnapshots[snapshotOf(24)].filter((v) => v.part === 6 && v.state === 'held').length, 1);
    });

    test('the mix part has a snapshot of a silent layer at every kind of note, and of a removed layer 2 left silent and left audible', () => {
      const first = sim.report.snapshots.findIndex((s) => s.tag === 39);
      const mixed = sim.atSnapshots.slice(first, first + 27).map((voices, i) => ({ voices, regs: sim.report.snapshots[first + i].regs }));
      const silent = ({ regs }, v) => (regs[chReg(0xc0, v)] & 0x30) === 0;
      const some = (what, match) => assert.ok(mixed.some((snap) => snap.voices.some((voice, v) => voice.state !== 'free' && match(voice, silent(snap, v)))), what);
      for (const layer of [0, 1]) {
        for (const state of ['held', 'released']) some(`a silent ${state} voice of layer ${layer + 1}`, (voice, quiet) => quiet && voice.layer === layer && voice.state === state);
        some(`a silent four-op voice`, (voice, quiet) => quiet && voice.four);
      }
      some('a removed layer 2 left silent', (voice, quiet) => quiet && voice.removed);
      some('a removed layer 2 left audible', (voice, quiet) => !quiet && voice.removed);
      some('a silent note of a one-layer part', (voice, quiet) => quiet && voice.part === 0);
      const sent = parseMidi(Buffer.concat(set.parts.find((p) => p.name === 'mix').messages)).messages;
      for (const number of [80, 81, 82]) assert.ok(controlsOf(sent, number).length, `CC ${number}`);
    });

    test('the line-up gives each channel the role the parts need', () => {
      LINED_UP.forEach((program, ch) => {
        const channel = `channel ${ch + 1}`;
        if (ch === 3) assert.equal(programShape(program), SHAPE_FOUR, channel);
        else if (ch === 2 || ch === 15) assert.equal(programShape(program), SHAPE_LAYERED, channel);
        else assert.equal(programShape(program), 0, channel);
      });
      assert.ok(LINED_UP[15].octave >= 0, 'the top note on channel 16 reaches the top of the range');
      for (const ch of [6, 7]) {
        const [{ conn, op }] = LINED_UP[ch].layers;
        assert.ok((conn ? op : op.slice(1)).every((o) => o.RR <= 4), `channel ${ch + 1} fades slowly`);
      }
      assert.deepEqual(FOUR_OP_PARTS, [2, 3]);
    });

    test('the line-up switches channel 10 to its normal side, then picks a program for each channel, with no note among them', () => {
      const lineup = set.parts.find((p) => p.name === 'lineup');
      const messages = parseMidi(Buffer.concat(lineup.messages)).messages.filter((m) => m.kind === 'channel');
      assert.deepEqual([messages[0].status, messages[0].d0, messages[0].d1], [0xb9, 83, 0]);
      assert.deepEqual(messages.slice(1).map((m) => m.status), LINEUP.flatMap((_, ch) => [0xb0 | ch, 0xc0 | ch]));
      const model = createModel();
      messages.forEach((m) => model.message(m));
      assert.deepEqual(model.parts().map(({ bank, pgm, edited, drums }) => ({ bank, pgm, edited, drums })), LINEUP.map(({ bank, number }) => ({ bank, pgm: number, edited: 0, drums: 0 })));
    });

    test('opens with a fresh start: channel 10’s drums alone, then again after bank 0 and program 0 on all 16, both on DMXOPL3’s kit', () => {
      const [fresh] = set.parts;
      assert.equal(fresh.name, 'fresh');
      const model = createModel();
      const messages = parseMidi(Buffer.concat(fresh.messages)).messages.filter((m) => m.kind === 'channel');
      const struck = messages.flatMap((m) => {
        const events = model.message(m, firstCandidate);
        return events.some((e) => e.kind === KIND.ON) ? [[m.status, model.parts()[9].drums, model.parts()[9].bank]] : [];
      });
      assert.deepEqual(struck, Array(4).fill([0x99, 1, 0]));
      const at = messages.findIndex((m) => (m.status & 0xf0) === 0xc0);
      assert.deepEqual(messages.slice(at - 1, at + 31).map((m) => m.status), Array.from({ length: 16 }, (_, ch) => [0xb0 | ch, 0xc0 | ch]).flat());
    });

    test('the drums part reaches the chokes, a hi-hat struck again, drums stolen from and giving way to another channel, and ends with one drum edited', () => {
      const names = set.parts.map((p) => p.name);
      const { messages } = parseMidi(Buffer.concat([set.feed, set.bytes]));
      const from = parseMidi(set.feed).messages.length + set.parts.slice(0, names.indexOf('drums')).flatMap((p) => p.messages).length;
      const own = set.parts[names.indexOf('drums')].messages.length;
      const guest = newGuest();
      messages.slice(0, from).forEach((m) => playMessage(m, guest));
      const events = messages.slice(from, from + own).flatMap((m) => playMessage(m, guest).events);
      const count = (match) => events.filter(match).length;
      assert.ok(count((e) => e.kind === KIND.CUT && e.cause === CUT_CAUSE.CHOKE) >= 4);
      assert.ok(count((e) => e.kind === KIND.ON && e.cause === REASON.REUSE && e.note === 42) > 0, '42 struck again');
      assert.ok(events.some((e, i) => e.kind === KIND.ON && e.part === 9 && e.cause === REASON.HELD && events[i - 1].part === 6), 'a drum steals from channel 7');
      assert.ok(events.some((e, i) => e.kind === KIND.ON && e.part === 6 && e.cause === REASON.RELEASED && events[i - 1].part === 9), 'a released drum gives way');
      assert.deepEqual(guest.model.drumEdits().map(({ part, key }) => [part, key]), [[1, 38]]);
      const parts = guest.model.parts();
      assert.deepEqual([9, 1].map((ch) => [parts[ch].drums, parts[ch].unsaved]), [[0, 0], [0, 1]]);
    });

    test('the load plays channel 10 on DMXOPL3’s drums and puts it back', () => {
      const load = set.parts.find((p) => p.name === 'load');
      const messages = parseMidi(Buffer.concat(load.messages)).messages.filter((m) => m.kind === 'channel');
      assert.deepEqual(messages.slice(0, 3).map((m) => [m.status, m.d0]), [[0xb9, 83], [0xb9, 0], [0xc9, 0]]);
      assert.deepEqual([messages[0].d1, messages[1].d1], [127, 0]);
      const back = messages.slice(-34, -32).map((m) => [m.status, m.d0, m.d1]);
      assert.deepEqual(back, [[0xb9, 120, 0], [0xb9, 83, 0]]);
    });

    test('ends with every channel on its line-up program, unedited', () => {
      assert.deepEqual(sim.model.parts().map(({ bank, pgm, edited }) => ({ bank, pgm, edited })), LINEUP.map(({ bank, number }) => ({ bank, pgm: number, edited: 0 })));
    });

    test('the registers part puts channel 12 below the lowest block, where its F-number is halved', () => {
      const at = sim.report.snapshots.findIndex((s) => s.tag === 10);
      const v = sim.atSnapshots[at].findIndex((voice) => voice.state === 'held' && voice.part === 11);
      const { regs } = sim.report.snapshots[at];
      const b0 = regs[chReg(0xb0, v)];
      assert.equal((b0 >> 2) & 7, 0, 'block 0');
      // Every entry of the F-number table is over 512, so one under it has been halved.
      assert.ok((((b0 & 3) << 8) | regs[chReg(0xa0, v)]) < 512);
    });

    test('the picks part snapshots notes left behind sounding and silenced, held notes of every bank, and a fixed pitch', () => {
      const first = sim.report.snapshots.findIndex((s) => s.tag === 66);
      const picked = sim.atSnapshots.slice(first, first + 23).map((voices, i) => ({ voices, regs: sim.report.snapshots[first + i].regs }));
      for (const audible of [true, false]) {
        assert.ok(picked.some(({ voices, regs }) => voices.some((voice, v) => voice.leftBehind && Boolean(regs[chReg(0xc0, v)] & 0x30) === audible)), `left behind, audible ${audible}`);
      }
      const messages = parseMidi(Buffer.concat(set.parts.find((p) => p.name === 'picks').messages)).messages.filter((m) => m.kind === 'channel');
      const model = createModel();
      const banks = new Set();
      let fixed = false;
      for (const m of messages) {
        model.message(m);
        if ((m.status & 0xf0) !== 0x90) continue;
        const { bank, pgm } = model.parts()[m.status & 0x0f];
        banks.add(bank);
        fixed ||= Boolean(BANKS[bank].programs[pgm].fixed);
      }
      assert.deepEqual([...banks].sort(), [0, 1, 2]);
      assert.ok(fixed, 'a fixed-pitch program is played');
      for (const bank of [3, 64, 127]) assert.ok(controlsOf(messages, 0).some((m) => m.d1 === bank), `bank select ${bank}`);
      assert.ok(controlsOf(messages, 32).length, 'CC 32');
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
      assert.ok(set.heldAt.every((h) => h.at > feedMessages) && set.sensingAt < all.messages.length);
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
      const pairCuts = events.flatMap((e, i) => (e.kind === KIND.ON && e.shape === SHAPE_FOUR && events[i - 1]?.kind === KIND.CUT && events[i - 2]?.kind === KIND.CUT ? [i] : []));
      assert.ok(pairCuts.length > 0, 'a four-op ON after two CUTs');
      const count = (kind, cause) => events.filter((e) => e.kind === kind && e.cause === cause).length;
      assert.ok(count(KIND.CUT, CUT_CAUSE.ALL_SOUND_OFF) > 0);
      assert.ok(count(KIND.OFF, OFF_CAUSE.PEDAL) > 0);
      assert.ok(count(KIND.OFF, OFF_CAUSE.ALL_NOTES_OFF) > 0);
      assert.ok(count(KIND.OFF, OFF_CAUSE.KEY) > 0);
    });

    test('the sensing timeout releases notes held on at least four channels, channels 3 and 4 among them', () => {
      const held = sim.beforeTimeout.filter((v) => v.state === 'held');
      const parts = new Set(held.map((v) => v.part));
      assert.ok(parts.size >= 4);
      for (const part of FOUR_OP_PARTS) assert.ok(parts.has(part), `part ${part}`);
      const notes = new Set(held.map((v) => `${v.part}:${v.note}`));
      const sensingOffs = sim.events.filter((e) => e.kind === KIND.OFF && e.cause === OFF_CAUSE.SENSING);
      assert.equal(sensingOffs.length, notes.size);
    });

    test("stays under the log's 12,800 records counting one FREE for every OFF", () => {
      const made = sim.events.filter((e) => e.kind !== KIND.FREE);
      const offs = made.filter((e) => e.kind === KIND.OFF).length;
      assert.ok(made.length + offs < 12800, `${made.length + offs}`);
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
      assert.ok(parts.some((p) => p.xfade !== 64) && parts.some((p) => p.mute !== 0));
    });
  });
}

describe('the load', () => {
  const channelsOf = (messages, number) => {
    const found = new Set();
    for (const m of parseMidi(Buffer.concat(messages)).messages) {
      if (m.kind === 'channel' && (m.status & 0xf0) === 0xb0 && m.d0 === number) found.add(m.status & 0x0f);
    }
    return found;
  };
  const notesOn = (messages) => parseMidi(Buffer.concat(messages)).messages.filter((m) => m.kind === 'channel' && (m.status & 0xf0) === 0x90 && m.d1 > 0);

  test("the cable set's load part: about 5 s, every channel sounding and sweeping CC 7, 10 and 11, the two layered ones CC 80 too, ending with the clear", () => {
    const part = engineSet().parts.find((p) => p.name === 'load');
    const seconds = Buffer.concat(part.messages).length / CABLE_BYTES_PER_SECOND;
    assert.ok(seconds >= 5 && seconds <= 6, `${seconds} s`);
    for (const number of [7, 10, 11]) assert.equal(channelsOf(part.messages, number).size, 16, `CC ${number}`);
    assert.deepEqual([...channelsOf(part.messages, 80)].sort((a, b) => a - b), [2, 15]);
    assert.equal(new Set(notesOn(part.messages).map((m) => m.status & 0x0f)).size, 16);
    assert.deepEqual(part.messages.filter((m) => !isRealtime(m)).slice(-32).map((m) => [...m]), clearBlock);
  });

  test('opens by swinging each layered channel from end to end and back under as many notes as the pool takes', () => {
    const model = createModel();
    const messages = parseMidi(loadSet().bytes).messages.filter((m) => m.kind === 'channel');
    for (const ch of [2, 15]) {
      const from = messages.findIndex((m) => (m.status & 0x0f) === ch && m.d0 === 80 && (m.status & 0xf0) === 0xb0);
      messages.slice(0, from).forEach((m) => model.message(m, firstCandidate));
      assert.equal(model.voices().filter((v) => v.state === 'held' && v.part === ch).length, 18, `channel ${ch}`);
      const swung = messages.slice(from, from + 512);
      assert.ok(swung.every((m) => m.d0 === 80 && (m.status & 0x0f) === ch), `channel ${ch}`);
      assert.deepEqual([Math.min(...swung.map((m) => m.d1)), Math.max(...swung.map((m) => m.d1))], [0, 127]);
      messages.splice(0, from + 512);
      messages.filter((m) => (m.status & 0x0f) === ch && (m.status & 0xf0) === 0x80).slice(0, 9).forEach((m) => model.message(m, firstCandidate));
    }
  });

  test('on its own through the model it fills the pool, steals, and leaves nothing held', () => {
    const model = createModel();
    const events = parseMidi(loadSet().bytes).messages.flatMap((m) => model.message(m, firstCandidate));
    assert.ok(events.some((e) => e.kind === KIND.CUT), 'steals');
    assert.ok(model.voices().length === 18 && events.filter((e) => e.kind === KIND.ON).length > 1000);
    assert.equal(model.heldNotes(), 0);
  });

  test('loadSet: about 20 s of cable time, in messages that make its bytes, ending with the clear', () => {
    const load = loadSet();
    assert.deepEqual(load.bytes, Buffer.concat(load.messages));
    const seconds = load.bytes.length / CABLE_BYTES_PER_SECOND;
    assert.ok(seconds >= 20 && seconds <= 21, `${seconds} s`);
    assert.equal(parseMidi(load.bytes).errors, 0);
    assert.deepEqual(load.messages.filter((m) => !isRealtime(m)).slice(-32).map((m) => [...m]), clearBlock);
    assert.deepEqual(loadSet(), load);
  });

  test('loadSet({ quiet }) sends no CC 7 or CC 10 on a quiet channel, but still plays notes and CC 11 there', () => {
    const quiet = [4, 5];
    const load = loadSet({ quiet });
    for (const number of [7, 10]) {
      const sent = channelsOf(load.messages, number);
      for (const ch of quiet) assert.ok(!sent.has(ch), `CC ${number} on channel ${ch}`);
      assert.equal(sent.size, 14);
    }
    const played = new Set(notesOn(load.messages).map((m) => m.status & 0x0f));
    const expression = channelsOf(load.messages, 11);
    for (const ch of quiet) assert.ok(played.has(ch) && expression.has(ch), `channel ${ch}`);
  });
});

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
    assert.deepEqual(markersOf(parseMidi(only.feed).messages).map((m) => m.d1), upTo(118));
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

  test('heldAt names the same messages as in the cable layout, with 8 notes held before each', () => {
    const before = parseMidi(Buffer.concat([cable.feed, cable.bytes])).messages;
    assert.deepEqual(only.heldAt, cable.heldAt);
    for (const { at } of only.heldAt) assert.deepEqual(parseMidi(only.feed).messages[at], before[at]);
    for (const voices of sim.atHeld) {
      const held = voices.filter((v) => v.state === 'held');
      assert.equal(new Set(held.map((v) => `${v.part}:${v.note}`)).size, 8);
    }
  });

  test('through the model it covers every reason, the timeout releases the suffix notes, and nothing stays held', () => {
    for (const reason of Object.values(REASON)) assert.ok(sim.events.some((e) => e.kind === KIND.ON && e.cause === reason), `ON reason ${reason}`);
    const sensingOffs = sim.events.filter((e) => e.kind === KIND.OFF && e.cause === OFF_CAUSE.SENSING);
    assert.equal(sensingOffs.length, parseMidi(suffix).messages.filter((m) => m.kind === 'channel').length);
    assert.equal(sim.model.heldNotes(), 0);
    const made = sim.events.filter((e) => e.kind !== KIND.FREE);
    assert.ok(made.length + made.filter((e) => e.kind === KIND.OFF).length < 12800);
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
