import assert from 'node:assert/strict';
import net from 'node:net';
import { afterEach, describe, test } from 'node:test';
import { decodeReport, linkPaths, newLinkId, openLink, parseLine, splitReports } from '../lib/guestlink.mjs';
import { crc32 } from '../lib/zip.mjs';

const hex = (buf) => buf.toString('hex').toUpperCase();
const crcText = (buf) => crc32(buf).toString(16).toUpperCase().padStart(8, '0');

/** A guest's report for `bytes`, as the lines MIDITEST sends. */
function reportLines(bytes, { files = {}, crc = crcText(bytes) } = {}) {
  const lines = [`SBLAB RESULT bytes=${bytes.length} overrun=0 lost=0 errors=0 polled=3`];
  for (let at = 0; at < bytes.length; at += 64) lines.push(`SBLAB DATA ${hex(bytes.subarray(at, at + 64))}`);
  for (const [name, content] of Object.entries(files)) {
    for (let at = 0; at < content.length; at += 64) lines.push(`SBLAB FILE ${name} ${hex(content.subarray(at, at + 64))}`);
  }
  if (crc) lines.push(`SBLAB END crc=${crc}`);
  return lines;
}

describe('link ids and paths', () => {
  test('ids count up within a process and stay short', () => {
    const first = newLinkId();
    const second = newLinkId();
    assert.match(first, /^\d+-\d+$/);
    assert.notEqual(first, second);
    assert.ok(Number(second.split('-')[1]) === Number(first.split('-')[1]) + 1);
    assert.ok(first.length < 20);
  });

  test('paths hold the id, in the form the platform wants', () => {
    const { listen, cfg } = linkPaths('12-3');
    if (process.platform === 'win32') {
      assert.equal(listen, '\\\\.\\pipe\\synblast-12-3');
      assert.equal(cfg, 'synblast-12-3');
    } else {
      assert.equal(listen, cfg);
      assert.match(listen, /sb-12-3\.sock$/);
      assert.ok(Buffer.byteLength(listen) < 104);
    }
  });
});

describe('parseLine', () => {
  test('reads READY as key=value strings', () => {
    const line = 'SBLAB READY route=MPU type=6 dsp=4.13 irq=5 port=330 boot=NONE v86=0 ver=0.0.1\r\n';
    assert.deepEqual(parseLine(line), {
      kind: 'READY',
      fields: { route: 'MPU', type: '6', dsp: '4.13', irq: '5', port: '330', boot: 'NONE', v86: '0', ver: '0.0.1' },
    });
  });

  test('reads SETUP and CHOSE as key=value strings; a line without its anchor field is ignored', () => {
    assert.deepEqual(parseLine('SBLAB SETUP prog=SYNBLAST mpu=330 mpuok=1 sb=220 sbok=1 boot=NONE v86=0 ver=0.0.1\r\n'), {
      kind: 'SETUP',
      fields: { prog: 'SYNBLAST', mpu: '330', mpuok: '1', sb: '220', sbok: '1', boot: 'NONE', v86: '0', ver: '0.0.1' },
    });
    assert.deepEqual(parseLine('SBLAB CHOSE route=SB by=note saved=0'), { kind: 'CHOSE', fields: { route: 'SB', by: 'note', saved: '0' } });
    assert.equal(parseLine('SBLAB SETUP mpu=330'), null);
    assert.equal(parseLine('SBLAB CHOSE by=note'), null);
  });

  test('reads COUNT as a number', () => {
    assert.deepEqual(parseLine('SBLAB COUNT 2055'), { kind: 'COUNT', fields: { count: 2055 } });
  });

  test('reads RESULT as numbers', () => {
    assert.deepEqual(parseLine('SBLAB RESULT bytes=14600 overrun=0 lost=0 errors=0 polled=2055'), {
      kind: 'RESULT',
      fields: { bytes: 14600, overrun: 0, lost: 0, errors: 0, polled: 2055 },
    });
  });

  test('reads DATA and FILE with their hex', () => {
    assert.deepEqual(parseLine('SBLAB DATA F07D01F7'), { kind: 'DATA', fields: {}, hex: 'F07D01F7' });
    assert.deepEqual(parseLine('SBLAB FILE TRACE.CFG 0A0B'), { kind: 'FILE', fields: { name: 'TRACE.CFG' }, hex: '0A0B' });
    assert.deepEqual(parseLine('SBLAB FILE EMPTY.TXT'), { kind: 'FILE', fields: { name: 'EMPTY.TXT' }, hex: '' });
  });

  test('reads END as an unsigned CRC and FAIL as its reason', () => {
    assert.deepEqual(parseLine('SBLAB END crc=FFFFFFFF'), { kind: 'END', fields: { crc: 0xffffffff } });
    assert.deepEqual(parseLine('SBLAB FAIL the DSP did not answer'), { kind: 'FAIL', fields: { reason: 'the DSP did not answer' } });
  });

  test('reads ENGINE as numbers, CHAN with a signed bend and a pan letter, and SCREEN and REFUSE as text', () => {
    assert.deepEqual(parseLine('SBLAB ENGINE notes=9 voices=0 held=0 keyon=0 sensing=1 feed=4300 four=12 wait=1840'), {
      kind: 'ENGINE',
      fields: { notes: 9, voices: 0, held: 0, keyon: 0, sensing: 1, feed: 4300, four: 12, wait: 1840 },
    });
    assert.deepEqual(parseLine('SBLAB CHAN ch=3 vol=100 expr=127 pan=L bend=-4096 range=24 sus=1 xfade=0 mute=3 bank=2 pgm=127 edited=1 drums=1 unsaved=0'), {
      kind: 'CHAN',
      fields: { ch: 3, vol: 100, expr: 127, bend: -4096, range: 24, sus: 1, xfade: 0, mute: 3, bank: 2, pgm: 127, edited: 1, drums: 1, unsaved: 0, pan: 'L' },
    });
    assert.deepEqual(parseLine('SBLAB SCREEN  1  vol 100'), { kind: 'SCREEN', fields: { text: ' 1  vol 100' } });
    assert.deepEqual(parseLine('SBLAB SCREEN'), { kind: 'SCREEN', fields: { text: '' } });
    assert.deepEqual(parseLine('SBLAB SCREEN \r\n'),{ kind: 'SCREEN', fields: { text: '' } });
    assert.deepEqual(parseLine('SBLAB REFUSE needs an OPL3'), { kind: 'REFUSE', fields: { reason: 'needs an OPL3' } });
  });

  test('reads SNAP as a numeric tag and REGS as hex', () => {
    assert.deepEqual(parseLine('SBLAB SNAP tag=255'), { kind: 'SNAP', fields: { tag: 255 } });
    assert.deepEqual(parseLine('SBLAB SNAP tag=0\r\n'), { kind: 'SNAP', fields: { tag: 0 } });
    assert.deepEqual(parseLine('SBLAB REGS 00FF10'), { kind: 'REGS', fields: {}, hex: '00FF10' });
  });

  test('reads VIDEO as numbers and CELLS as a tag word and hex', () => {
    assert.deepEqual(parseLine('SBLAB VIDEO mode=7 mono=1 card=1 blocks=0'), { kind: 'VIDEO', fields: { mode: 7, mono: 1, card: 1, blocks: 0 } });
    assert.equal(parseLine('SBLAB VIDEO mode=3 mono=0 card=0'), null);
    assert.equal(parseLine('SBLAB VIDEO mode=3 mono=0 card=0 blocks=x'), null);
    assert.deepEqual(parseLine('SBLAB CELLS back 0720FF\r\n'), { kind: 'CELLS', fields: { tag: 'back' }, hex: '0720FF' });
    assert.deepEqual(parseLine('SBLAB CELLS card '), { kind: 'CELLS', fields: { tag: 'card' }, hex: '' });
    assert.equal(parseLine('SBLAB CELLS back 072'), null);
    assert.equal(parseLine('SBLAB CELLS 0720'), null);
    assert.deepEqual(parseLine('SBLAB CELLS help.back 01'), { kind: 'CELLS', fields: { tag: 'help.back' }, hex: '01' });
  });

  test('reads PROGRAM as its channel and layer and the 58 bytes of the layer record', () => {
    const record = Buffer.from([0xfe, 77, 2, 1, 40, 4, 0xf9, 0xe8, 2, 5, ...Array.from({ length: 48 }, (_, i) => i)]);
    assert.deepEqual(parseLine(`SBLAB PROGRAM 12.2 ${hex(record)}`), {
      kind: 'PROGRAM',
      fields: {
        ch: 12,
        layer: 2,
        octave: -2,
        fixed: 77,
        layers: 2,
        curve: 1,
        trim: 40,
        ops: 4,
        detune: -7,
        interval: -24,
        conn: 2,
        fb: 5,
        op: [0, 1, 2, 3].map((k) => Array.from({ length: 12 }, (_, i) => k * 12 + i)),
      },
    });
    for (const args of ['1.1 ', `1 ${hex(record)}`, hex(record), `1.3 ${hex(record)}`, `1.1 ${hex(record.subarray(1))}`, `1.1 ${hex(Buffer.concat([record, Buffer.from([0])]))}`]) {
      assert.equal(parseLine(`SBLAB PROGRAM ${args}`), null, args.slice(0, 6));
    }
  });

  test('reads DRUM as its channel, key and layer and the 58 bytes of the layer record, as PROGRAM has them', () => {
    const record = Buffer.from([0, 60, 2, 0, 0, 2, 3, 0xfe, 1, 5, ...Array.from({ length: 48 }, (_, i) => i)]);
    const { fields: program } = parseLine(`SBLAB PROGRAM 10.2 ${hex(record)}`);
    assert.deepEqual(parseLine(`SBLAB DRUM 10.38.2 ${hex(record)}`), { kind: 'DRUM', fields: { ...program, key: 38 } });
    for (const args of [`10.2 ${hex(record)}`, `10.38.3 ${hex(record)}`, `10.38.1 ${hex(record.subarray(1))}`]) {
      assert.equal(parseLine(`SBLAB DRUM ${args}`), null, args.slice(0, 8));
    }
    const result = 'SBLAB RESULT bytes=0 overrun=0 lost=0 errors=0 polled=0';
    const report = decodeReport([result, `SBLAB DRUM 1.38.1 ${hex(record)}`, result, `SBLAB DRUM 2.40.1 ${hex(record)}`, 'SBLAB END crc=00000000']);
    assert.deepEqual(report.drums.map((line) => [line.ch, line.key, line.layer]), [[2, 40, 1]]);
  });

  test('ignores other text and malformed lines', () => {
    for (const text of [
      '',
      'Starting DOS...',
      'sblab COUNT 1',
      ' SBLAB COUNT 1',
      'SBLAB',
      'SBLAB NOPE 1',
      'SBLAB COUNT many',
      'SBLAB READY',
      'SBLAB RESULT bytes=1',
      'SBLAB DATA F07',
      'SBLAB DATA ZZ',
      'SBLAB END crc=12',
      'SBLAB ENGINE',
      'SBLAB ENGINE notes=9 voices=x',
      'SBLAB ENGINE notes=-1',
      'SBLAB CHAN ch=1 vol=1 expr=1 pan=X bend=0 range=2 sus=0 xfade=64 mute=0 bank=0 pgm=0 edited=0',
      'SBLAB CHAN ch=1 vol=1 expr=1 pan=C bend=0 range=2 xfade=64 mute=0 bank=0 pgm=0 edited=0',
      'SBLAB CHAN ch=1 vol=1 expr=1 pan=C bend=0 range=2 sus=0',
      'SBLAB CHAN ch=1 vol=1 expr=1 pan=C bend=0 range=2 sus=0 xfade=64 mute=0',
      'SBLAB CHAN ch=1 vol=1 expr=1 pan=C bend=up range=2 sus=0 xfade=64 mute=0 bank=0 pgm=0 edited=0',
      'SBLAB SNAP',
      'SBLAB SNAP 3',
      'SBLAB SNAP tag=',
      'SBLAB SNAP tag=x',
      'SBLAB SNAP tag=3 extra',
      'SBLAB REGS 0',
      'SBLAB REGS ZZ',
    ]) {
      assert.equal(parseLine(text), null, text);
    }
  });
});

describe('decodeReport', () => {
  const bytes = Buffer.from(Array.from({ length: 150 }, (_, i) => (i * 7) & 0xff));

  test('joins DATA lines in order and checks the CRC', () => {
    const report = decodeReport(reportLines(bytes));
    assert.deepEqual(report.result, { bytes: 150, overrun: 0, lost: 0, errors: 0, polled: 3 });
    assert.deepEqual(report.bytes, bytes);
    assert.deepEqual(report.files, {});
    assert.equal(report.crcOk, true);
    assert.equal(report.complete, true);
  });

  test('flags a bad CRC but still complete', () => {
    const report = decodeReport(reportLines(bytes, { crc: '00000000' }));
    assert.equal(report.crcOk, false);
    assert.equal(report.complete, true);
    assert.deepEqual(report.bytes, bytes);
  });

  test('without END the report is incomplete and the CRC unproven', () => {
    const report = decodeReport(reportLines(bytes, { crc: null }));
    assert.equal(report.complete, false);
    assert.equal(report.crcOk, false);
    assert.deepEqual(report.bytes, bytes);
  });

  test('without RESULT there is no result', () => {
    const report = decodeReport(['SBLAB COUNT 5', 'SBLAB DATA 0102']);
    assert.equal(report.result, null);
    assert.equal(report.complete, false);
  });

  test('joins FILE lines by name', () => {
    const trace = Buffer.from(Array.from({ length: 100 }, (_, i) => i));
    const note = Buffer.from('hello');
    const report = decodeReport(reportLines(bytes, { files: { 'TRACE.BIN': trace, 'NOTE.TXT': note } }));
    assert.deepEqual(report.files, { 'TRACE.BIN': trace, 'NOTE.TXT': note });
    assert.equal(report.crcOk, true);
  });

  test('ignores other text between the lines and keeps only the last report', () => {
    const first = reportLines(Buffer.from([1, 2, 3]));
    const second = reportLines(bytes);
    const report = decodeReport([...first, 'DOS noise', ...second]);
    assert.deepEqual(report.bytes, bytes);
    assert.equal(report.crcOk, true);
  });

  test('collects ENGINE, CHAN and SCREEN, and a new RESULT starts them afresh', () => {
    const engine = 'SBLAB ENGINE notes=1 voices=0 held=0 keyon=0 sensing=1 feed=0 four=12';
    const chan = (n) => `SBLAB CHAN ch=${n} vol=100 expr=127 pan=C bend=0 range=2 sus=0 xfade=64 mute=0 bank=0 pgm=0 edited=0 drums=0 unsaved=0`;
    const first = ['SBLAB RESULT bytes=0 overrun=0 lost=0 errors=0 polled=0', engine, chan(1), 'SBLAB SCREEN old', 'SBLAB END crc=00000000'];
    const report = decodeReport([...first, 'SBLAB RESULT bytes=0 overrun=0 lost=0 errors=0 polled=0', chan(2), 'SBLAB SCREEN row', 'SBLAB SCREEN', 'SBLAB END crc=00000000']);
    assert.equal(report.engine, null);
    assert.deepEqual(report.channels.map((c) => c.ch), [2]);
    assert.deepEqual(report.screen, ['row', '']);
    assert.equal(decodeReport(first).engine.notes, 1);
    assert.equal(decodeReport([]).engine, null);
  });

  test('assembles the CELLS lines of each tag into one buffer, keeps the VIDEO line, and a new RESULT starts them afresh', () => {
    const result = 'SBLAB RESULT bytes=0 overrun=0 lost=0 errors=0 polled=0';
    const end = 'SBLAB END crc=00000000';
    const video = 'SBLAB VIDEO mode=3 mono=0 card=0 blocks=16';
    const report = decodeReport([result, 'SBLAB CELLS back 0102', video, 'SBLAB CELLS card AA', 'SBLAB CELLS back 03', 'SBLAB CELLS card BB', end]);
    assert.deepEqual(report.cells, { back: Buffer.from([1, 2, 3]), card: Buffer.from([0xaa, 0xbb]) });
    assert.deepEqual(report.video, { mode: 3, mono: 0, card: 0, blocks: 16 });
    const again = decodeReport([result, 'SBLAB CELLS back 01', video, end, result, 'SBLAB CELLS back 04', end]);
    assert.deepEqual(again.cells, { back: Buffer.from([4]) });
    assert.equal(again.video, null);
    assert.deepEqual(decodeReport([]).cells, {});
  });

  test('assembles each SNAP and the REGS lines after it into a 512-byte image, in order', () => {
    const image = (seed) => Buffer.from(Array.from({ length: 512 }, (_, i) => (i * 3 + seed) & 0xff));
    const snap = (tag, regs) => [
      `SBLAB SNAP tag=${tag}`,
      ...Array.from({ length: 8 }, (_, k) => `SBLAB REGS ${hex(regs.subarray(k * 64, k * 64 + 64))}`),
    ];
    const a = image(1);
    const b = image(2);
    const report = decodeReport([
      'SBLAB REGS 0102',
      'SBLAB RESULT bytes=0 overrun=0 lost=0 errors=0 polled=0',
      ...snap(3, a),
      'SBLAB COUNT 7',
      ...snap(255, b),
      'SBLAB END crc=00000000',
    ]);
    assert.deepEqual(report.snapshots.map((s) => s.tag), [3, 255]);
    assert.deepEqual(report.snapshots[0].regs, a);
    assert.deepEqual(report.snapshots[1].regs, b);
    assert.equal(report.snapshots[0].regs.length, 512);
  });

  test('a snapshot keeps whatever REGS lines arrived, and a new RESULT starts the snapshots afresh', () => {
    const result = 'SBLAB RESULT bytes=0 overrun=0 lost=0 errors=0 polled=0';
    const report = decodeReport([result, 'SBLAB SNAP tag=1', 'SBLAB REGS 0A0B', 'SBLAB SNAP tag=2', result, 'SBLAB SNAP tag=9', 'SBLAB REGS 0C', 'SBLAB END crc=00000000']);
    assert.deepEqual(report.snapshots, [{ tag: 9, regs: Buffer.from([0x0c]) }]);
    assert.deepEqual(decodeReport([result, 'SBLAB SNAP tag=1', 'SBLAB REGS 0A0B', 'SBLAB SNAP tag=2']).snapshots, [
      { tag: 1, regs: Buffer.from([0x0a, 0x0b]) },
      { tag: 2, regs: Buffer.alloc(0) },
    ]);
    assert.deepEqual(decodeReport([]).snapshots, []);
  });

  test("collects the PROGRAM lines and each shot's CELLS, and a new RESULT starts them afresh", () => {
    const result = 'SBLAB RESULT bytes=0 overrun=0 lost=0 errors=0 polled=0';
    const program = (ch, layer) => `SBLAB PROGRAM ${ch}.${layer} ${hex(Buffer.alloc(58, ch))}`;
    const report = decodeReport([result, program(1, 1), program(2, 2), 'SBLAB CELLS help.back 0102', 'SBLAB CELLS help.card 03', 'SBLAB CELLS help.back 04', 'SBLAB END crc=00000000']);
    assert.deepEqual(report.programs.map((entry) => [entry.ch, entry.layer, entry.ops, entry.fb]), [[1, 1, 1, 1], [2, 2, 2, 2]]);
    assert.deepEqual(report.cells, { 'help.back': Buffer.from([1, 2, 4]), 'help.card': Buffer.from([3]) });
    assert.deepEqual(decodeReport([result, program(1, 1), result, program(5, 1), 'SBLAB END crc=00000000']).programs.map((entry) => entry.ch), [5]);
    assert.deepEqual(decodeReport([]).programs, []);
  });

  test('an empty record is a valid report', () => {
    const report = decodeReport(reportLines(Buffer.alloc(0)));
    assert.equal(report.bytes.length, 0);
    assert.equal(report.crcOk, true);
    assert.equal(report.complete, true);
  });
});

describe('splitReports', () => {
  const result = (n) => `SBLAB RESULT bytes=${n} overrun=0 lost=0 errors=0 polled=0`;
  const end = 'SBLAB END crc=00000000';

  test('cuts a transcript into one run of lines for each RESULT, which decodes as its own report', () => {
    const transcript = ['SBLAB READY route=MPU', 'SBLAB COUNT 0', result(1), 'SBLAB CHAN ch=1 vol=9 expr=1 pan=C bend=0 range=2 sus=0 xfade=64 mute=0 bank=0 pgm=0 edited=0 drums=0 unsaved=0', end, 'SBLAB COUNT 0', result(2), end];
    const reports = splitReports(transcript);
    assert.equal(reports.length, 2);
    assert.deepEqual(reports.map((lines) => decodeReport(lines).result.bytes), [1, 2]);
    assert.deepEqual(decodeReport(reports[0]).channels.map((c) => c.vol), [9]);
    assert.deepEqual(decodeReport(reports[1]).channels, []);
    assert.deepEqual(reports[0].slice(-2), [end, 'SBLAB COUNT 0']);
  });

  test('has no report before a RESULT, none for a transcript without one, and takes a malformed RESULT for none', () => {
    assert.deepEqual(splitReports([]), []);
    assert.deepEqual(splitReports(['SBLAB READY route=MPU', 'SBLAB COUNT 0']), []);
    assert.deepEqual(splitReports([result(1), 'SBLAB RESULT bytes=1', end]).map((lines) => lines.length), [3]);
  });
});

describe('openLink', () => {
  const open = [];
  const links = [];
  afterEach(async () => {
    for (const socket of open.splice(0)) socket.destroy();
    for (const link of links.splice(0)) await link.close();
  });

  async function start() {
    const { listen } = linkPaths(newLinkId());
    const link = await openLink(listen);
    links.push(link);
    const guest = net.connect(listen);
    guest.setEncoding('latin1');
    open.push(guest);
    await link.connected;
    return { link, guest };
  }

  const wire = (...lines) => `${lines.join('\r\n')}\r\n`;

  test('a scripted guest: READY, COUNT, then the report once it is told to stop', async () => {
    const { link, guest } = await start();
    const payload = Buffer.from([0x90, 0x3c, 0x64, 0x80, 0x3c, 0x00]);
    guest.on('data', (chunk) => {
      if (chunk.includes('S')) guest.write(wire(...reportLines(payload)));
    });

    guest.write('boot noise\r\n');
    guest.write(wire('SBLAB READY route=SB type=6 dsp=4.13 irq=5 port=220 boot=NONE v86=0 ver=0.0.1'));
    guest.write(wire('SBLAB COUNT 3'));
    const ready = await link.waitFor('READY', { timeoutMs: 2000 });
    assert.equal(ready.fields.route, 'SB');
    assert.equal((await link.waitFor('COUNT', { timeoutMs: 2000 })).fields.count, 3);

    const heard = [];
    link.onLine((entry) => heard.push(entry.kind));
    await link.stop();
    await link.waitFor('END', { timeoutMs: 2000 });

    const report = decodeReport(link.transcript());
    assert.deepEqual(report.bytes, payload);
    assert.equal(report.crcOk, true);
    assert.equal(report.complete, true);
    assert.deepEqual(heard, ['RESULT', 'DATA', 'END']);
    assert.ok(!link.transcript().includes('boot noise'));
  });

  test('waitFor hands out each line once, oldest first, even one that arrived before the call', async () => {
    const { link, guest } = await start();
    guest.write(wire('SBLAB COUNT 1', 'SBLAB COUNT 2'));
    assert.equal((await link.waitFor('COUNT', { timeoutMs: 2000 })).fields.count, 1);
    assert.equal((await link.waitFor('COUNT', { timeoutMs: 2000 })).fields.count, 2);
    const next = link.waitFor('COUNT', { timeoutMs: 2000 });
    guest.write(wire('SBLAB COUNT 3'));
    assert.equal((await next).fields.count, 3);
  });

  test('waitFor rejects on a timeout', async () => {
    const { link } = await start();
    await assert.rejects(link.waitFor('READY', { timeoutMs: 50 }), /timed out after 50 ms waiting for READY/);
  });

  test('waitFor rejects with the guest\'s reason when it reports a failure', async () => {
    const { link, guest } = await start();
    const pending = link.waitFor('READY', { timeoutMs: 2000 });
    guest.write(wire('SBLAB FAIL the DSP did not answer a reset with 0xAA'));
    await assert.rejects(pending, /the guest reported a failure: the DSP did not answer a reset with 0xAA/);
    assert.equal((await link.waitFor('FAIL', { timeoutMs: 2000 })).fields.reason, 'the DSP did not answer a reset with 0xAA');
    await assert.rejects(link.waitFor('READY', { timeoutMs: 2000 }), /reported a failure/);
  });

  test('waitFor rejects when the guest hangs up or the link closes', async () => {
    const { link, guest } = await start();
    const hungUp = link.waitFor('READY', { timeoutMs: 2000 });
    guest.destroy();
    await assert.rejects(hungUp, /the guest closed the link/);

    const closing = link.waitFor('COUNT', { timeoutMs: 2000 });
    await link.close();
    await assert.rejects(closing, /the link is closed/);
    await assert.rejects(link.waitFor('COUNT', { timeoutMs: 2000 }), /the link is closed/);
  });

  test('listens on TCP for { host, port: 0 } and says which port it got', async () => {
    const link = await openLink({ host: '127.0.0.1', port: 0 });
    links.push(link);
    assert.equal(link.address.address, '127.0.0.1');
    assert.ok(link.address.port > 0);

    const guest = net.connect({ host: '127.0.0.1', port: link.address.port });
    guest.setEncoding('latin1');
    open.push(guest);
    await link.connected;
    const told = new Promise((resolve) => guest.once('data', resolve));
    guest.write(wire('SBLAB READY prog=SYNBLAST route=MPU chip=3'));
    assert.equal((await link.waitFor('READY', { timeoutMs: 2000 })).fields.chip, '3');
    await link.stop();
    assert.equal(await told, 'S');
  });

  test('address is the path it was given', async () => {
    const { listen } = linkPaths(newLinkId());
    const link = await openLink(listen);
    links.push(link);
    assert.equal(link.address, listen);
  });

  test('stop fails while no guest is connected', async () => {
    const { listen } = linkPaths(newLinkId());
    const link = await openLink(listen);
    links.push(link);
    await assert.rejects(link.stop(), /the guest is not connected/);
  });
});
