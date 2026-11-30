// Stand-in for 86Box in tests. Records its arguments and working folder to the JSON file named by
// FAKE86BOX_OUT, then sleeps until it is killed (60 seconds at most).
//
// When the rendered 86box.cfg has a named-pipe serial port, it also plays MIDITEST's /CHECK guest
// on that pipe. What it "boots" is read from the run folder's own images (the MENUDEFAULT= line of
// C:'s boot menu, and ENV/RUN.BAT on D:), and the MIDI it "receives" is the hex lines that
// fakemidi.mjs appends to SYNBLAST_FAKE_MIDI_LOG after this process started.
//   FAKE86BOX_SCRIPT   `<script>` or `<script>@<boot>` or `<script>@<boot>-<route>`; other
//                      combinations get `pass`. Scripts: pass, drop (loses one byte), extra
//                      (one byte too many), wrongboot (READY names another boot), hang (never says
//                      READY), polled (reports the SysEx bytes, plus FAKE86BOX_POLLED_EXTRA, as polled),
//                      pollall (reports every byte as polled).
//   FAKE86BOX_POLLED_EXTRA   non-SysEx bytes the `polled` script adds to its polled count (default 0)
//   FAKE86BOX_DSP      the DSP version READY reports (default 4.13)
//   FAKE86BOX_SYNBLAST_OUT   the text of SYNBLAST.OUT (default: the banner with package.json's version)
//
// When D:'s ENV/RUN.BAT runs `SYNBLAST.EXE /CHECK`, the guest is SYNBLAST's engine check followed by
// MIDITEST on the same link. The BLASTER string in ENV/BOOT.BAT decides what SYNBLAST does: T1 or T3
// (an OPL2) or no P (no MPU-401) is a refusal; anything else plays ENV/FEED.BIN and the logged MIDI
// through the reference model. The first `S` makes SYNBLAST report and MIDITEST start; the next `S`
// makes MIDITEST report, with SYNBLAST.OUT as the batch file would have left it. Scripts, on the same
// selector: pass, hang, wrongboot, plus badsteal (one CUT names another note), stuck (ENGINE keyon=1),
// refuse (refuses although the card is fine) and tailfail (MIDITEST drops a byte).
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { FOUR_OP_PARTS, KIND, createModel, firstCandidate } from '../lib/enginemodel.mjs';
import { encodeEvents } from '../lib/engineverify.mjs';
import { readImage } from '../lib/fat.mjs';
import { parseMidi } from '../lib/midiparse.mjs';
import { crc32 } from '../lib/zip.mjs';

const out = process.env.FAKE86BOX_OUT;
if (out) {
  fs.writeFileSync(out, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), pid: process.pid }));
}

/** The folder after `-P`, when its cfg has a named-pipe port: `{ dir, pipe }`; otherwise null. */
function pipeTarget() {
  const at = process.argv.indexOf('-P');
  if (at < 0) return null;
  const dir = process.argv[at + 1];
  let cfg;
  try {
    cfg = fs.readFileSync(path.join(dir, '86box.cfg'), 'utf8');
  } catch {
    return null;
  }
  const section = cfg.indexOf('[Named Pipe (COM) #1]');
  const given = section < 0 ? null : /^path\s*=\s*(.+?)\s*$/m.exec(cfg.slice(section))?.[1];
  if (!given) return null;
  return { dir, pipe: process.platform === 'win32' ? `\\\\.\\pipe\\${given}` : given };
}

/** The boot choice and menu timeout C: is set to, and the route D:'s RUN.BAT asks for. */
function bootedState(dir) {
  const c = readImage(fs.readFileSync(path.join(dir, 'c.img')));
  const file = ['CONFIG.SYS', 'FDCONFIG.SYS'].find((f) => c.exists(f));
  const menu = /^MENUDEFAULT=([A-Z0-9]+),(\d+)/im.exec(c.readFile(file).toString('latin1'));
  const names = file === 'CONFIG.SYS' ? { NONE: 'none', EMM386: 'emm386', JEMM: 'jemm' } : { 1: 'none', 2: 'jemm' };
  const d = readImage(fs.readFileSync(path.join(dir, 'd.img')));
  const batch = d.readFile('ENV/RUN.BAT').toString('latin1');
  const route = /\/(MPU|SB)\b/i.exec(batch)?.[1].toLowerCase();
  const state = { boot: names[menu[1].toUpperCase()], waits: Number(menu[2]) !== 0, route, engine: null };
  if (/SYNBLAST\.EXE \/CHECK/i.test(batch)) {
    const blaster = /^SET BLASTER=(.*?)\r?$/im.exec(d.readFile('ENV/BOOT.BAT').toString('latin1'))?.[1] ?? '';
    state.engine = { feed: d.readFile('ENV/FEED.BIN'), blaster: blaster.split(/\s+/) };
  }
  return state;
}

const OPL2_REFUSAL = 'the FM chip is an OPL2: SYNTH-BLASTER needs an OPL3 for now';
const MPU_REFUSAL = 'BLASTER has no P field, so there is no MPU-401: SYNTH-BLASTER needs an MPU-401 for now';

/** The refusal SYNBLAST gives for this BLASTER (in the order C's `main` checks), or null when it plays. */
function refusalFor(blaster, script) {
  if (blaster.some((t) => /^T[13]$/i.test(t)) || script === 'refuse') return OPL2_REFUSAL;
  return blaster.some((t) => /^P\d+/i.test(t)) ? null : MPU_REFUSAL;
}

/**
 * What SYNBLAST reports after playing `cable` (the logged MIDI) behind `feed`: the model's events,
 * with the sensing timeout where the verifier expects it and a FREE for every released voice, as the
 * RESULT, ENGINE, CHAN, SCREEN, DATA and END lines.
 */
function engineReport({ feed, cable, script, port, version }) {
  const model = createModel();
  const { messages, errors } = parseMidi(Buffer.concat([feed, cable]));
  const sensingAt = feed.includes(0xfe) ? parseMidi(feed).messages.length - 1 : messages.length - 1;
  const events = [];
  messages.forEach((m, i) => {
    events.push(...model.message(m, firstCandidate));
    if (i === sensingAt) events.push(...model.sensingTimeout());
  });
  model.voices().forEach((v, i) => {
    if (v.state === 'released' && model.free(i) === null) events.push({ kind: KIND.FREE, cause: 0, part: v.part, note: v.note, voice: i, four: v.four });
  });
  if (script === 'badsteal') {
    const cut = events.find((e) => e.kind === KIND.CUT);
    if (cut) cut.note = (cut.note + 1) & 0x7f;
  }
  const log = encodeEvents(events);

  const notes = messages.filter((m) => m.kind === 'channel' && (m.status & 0xf0) === 0x90 && m.d1 > 0).length;
  const four = FOUR_OP_PARTS.reduce((mask, p) => mask | (1 << p), 0);
  const parts = model.parts();
  const rows = [`SYNTH-BLASTER ${version}  OPL3  MPU-401 at ${port}h`, 'Voices 0/18   /CHECK'];
  parts.forEach((p, i) => rows.push(`${String(i + 1).padStart(2)}  vol ${p.vol}`));

  return [
    `RESULT bytes=${cable.length} overrun=0 lost=0 errors=${errors} polled=0`,
    `ENGINE notes=${notes} voices=0 held=0 keyon=${script === 'stuck' ? 1 : 0} sensing=1 feed=${feed.length} four=${four}`,
    ...parts.map((p, i) => `CHAN ch=${i + 1} vol=${p.vol} expr=${p.expr} pan=${p.pan} bend=${p.bend} sus=${p.sus}`),
    ...rows.map((row) => `SCREEN ${row}`),
    ...Array.from({ length: Math.ceil(log.length / 64) }, (_, k) => `DATA ${hex(log.subarray(k * 64, k * 64 + 64))}`),
    `END crc=${crc32(log).toString(16).toUpperCase().padStart(8, '0')}`,
  ];
}

function scriptFor({ boot, route }) {
  const [name, selector] = (process.env.FAKE86BOX_SCRIPT ?? 'pass').split('@');
  return !selector || selector === boot || selector === `${boot}-${route}` ? name : 'pass';
}

const SYNBLAST_OUT = 'SYNBLAST.OUT';
const hex = (buf) => buf.toString('hex').toUpperCase();

function playGuest({ dir, pipe }) {
  const state = bootedState(dir);
  const script = state.waits ? 'hang' : scriptFor(state);
  const midiLog = process.env.SYNBLAST_FAKE_MIDI_LOG;
  const startAt = midiLog && fs.existsSync(midiLog) ? fs.statSync(midiLog).size : 0;
  const version = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'package.json'), 'utf8')).version;
  const synblastOut = process.env.FAKE86BOX_SYNBLAST_OUT ?? `SYNTH-BLASTER ${version} (fake)\r\n`;
  const engine = state.engine;
  const refusal = engine ? refusalFor(engine.blaster, script) : null;
  /** Engine mode: where MIDITEST's part of the MIDI log starts, once SYNBLAST has reported. */
  let miditestAt = null;

  const socket = net.connect(pipe);
  socket.on('error', () => {});
  const line = (text) => socket.write(`SBLAB ${text}\r\n`);

  const logText = () => (midiLog && fs.existsSync(midiLog) ? fs.readFileSync(midiLog, 'latin1').slice(startAt) : '');
  const received = () => {
    const text = logText().slice(miditestAt ?? 0);
    const messages = text.split('\n').filter(Boolean).map((h) => Buffer.from(h, 'hex'));
    let bytes = Buffer.concat(messages);
    if (script === 'drop' && bytes.length > 100) bytes = Buffer.concat([bytes.subarray(0, 100), bytes.subarray(101)]);
    if (script === 'extra' && bytes.length > 0) bytes = Buffer.concat([bytes, Buffer.from([0x90])]);
    if (script === 'tailfail' && miditestAt !== null && bytes.length > 1) bytes = Buffer.concat([bytes.subarray(0, 1), bytes.subarray(2)]);
    return bytes;
  };
  const polledBytes = () => {
    if (script === 'pollall') return received().length;
    if (script !== 'polled') return 0;
    const sysex = (fs.existsSync(midiLog) ? fs.readFileSync(midiLog, 'latin1').slice(startAt).split('\n') : [])
      .filter((h) => h.startsWith('F0'))
      .reduce((n, h) => n + h.length / 2, 0);
    return sysex + Number(process.env.FAKE86BOX_POLLED_EXTRA ?? 0);
  };

  const outText = () => {
    if (!engine) return synblastOut;
    return refusal ? `SYNBLAST: ${refusal}\r\nSBEXIT ERROR\r\n` : '';
  };
  const report = () => {
    const bytes = received();
    line(`RESULT bytes=${bytes.length} overrun=0 lost=0 errors=0 polled=${polledBytes()}`);
    for (let at = 0; at < bytes.length; at += 64) line(`DATA ${hex(bytes.subarray(at, at + 64))}`);
    const file = Buffer.from(outText(), 'latin1');
    if (file.length === 0) line(`FILE ${SYNBLAST_OUT}`);
    for (let at = 0; at < file.length; at += 64) line(`FILE ${SYNBLAST_OUT} ${hex(file.subarray(at, at + 64))}`);
    line(`END crc=${crc32(bytes).toString(16).toUpperCase().padStart(8, '0')}`);
  };

  const boot = script === 'wrongboot' ? ['none', 'emm386', 'jemm'].find((b) => b !== state.boot) : state.boot;
  const v86 = state.boot === 'none' ? 0 : 1;
  const mpuPort = engine?.blaster.find((t) => /^P\d+/i.test(t))?.slice(1);
  const miditestReady = () =>
    `READY route=${state.route.toUpperCase()} type=6 dsp=${process.env.FAKE86BOX_DSP ?? '4.13'} irq=5 port=${state.route === 'mpu' ? '330' : '220'} boot=${boot.toUpperCase()} v86=${v86} ver=${version}`;
  const synblastReady = () => `READY prog=SYNBLAST route=MPU chip=3 irq=5 port=${mpuPort} boot=${boot.toUpperCase()} v86=${v86} ver=${version}`;

  let sent = 0;
  socket.on('data', (chunk) => {
    if (!chunk.includes('S')) return;
    if (engine && !refusal && miditestAt === null) {
      const cable = received();
      miditestAt = logText().length;
      for (const text of engineReport({ feed: engine.feed, cable, script, port: mpuPort, version })) line(text);
      sent = 0;
      line(miditestReady());
    } else {
      report();
    }
  });
  if (script === 'hang') return;

  if (engine && refusal) {
    miditestAt = 0;
    line(`REFUSE ${refusal}`);
    line(miditestReady());
  } else {
    line(engine ? synblastReady() : miditestReady());
  }
  setInterval(() => {
    const count = received().length;
    if (count !== sent) {
      sent = count;
      line(`COUNT ${count}`);
    }
  }, 50).unref();
}

const target = pipeTarget();
if (target) playGuest(target);

// Do not keep the machine's folder locked (Windows) once it has been recorded.
process.chdir(os.tmpdir());
setTimeout(() => {}, 60000);
