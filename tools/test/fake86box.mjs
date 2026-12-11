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
// through the reference model. The first `S` makes SYNBLAST report (report A). Without `/KEYS=` MIDITEST then starts; with
// it, each AWAIT of the key script takes an `S`, and the last makes SYNBLAST send report B (its RESULT counting every cable
// byte), after which MIDITEST starts. When RUN.BAT starts with `A:\SYNBLAST.EXE /CHECK /SETUP` the guest first plays the setup screen:
// SETUP from the card in ENV/BOOT.BAT, then CHOSE once a note-on with a velocity above 0 has arrived (MPU on a card with an MPU-401, else SB), and only then
// the engine's READY, the notes before it no longer counting. The next `S` makes MIDITEST report, with SYNBLAST.OUT as the batch file would have left it. Scripts, on the same
// selector: pass, hang, wrongboot, plus nonote (the setup screen never chooses), earlychoose (it chooses on any message, as a
// screen that took MIDI clock or a velocity-0 note-on for a note would), saved (it reports that the write-protected floppy
// took the save), badroute (it chooses MPU on any card), plus badsteal (one CUT names another note), badregs (one register of a
// snapshot differs), badvideo (VIDEO has the wrong block lines for the card), badcells (one cell of the card's
// screen differs from the back buffer), stuck (ENGINE keyon=1), refuse (refuses although the card is fine) and tailfail
// (MIDITEST drops a byte), and slowa and slowb (report A's or report B's longest MIDI wait is at the limit).
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { readImage } from '../lib/fat.mjs';
import { crc32 } from '../lib/zip.mjs';
import { decodeReport } from '../lib/guestlink.mjs';
import { MPU_REFUSAL, OPL2_REFUSAL, engineReport, hex, keysReport, parseKeyScript } from './fakeguest.mjs';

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
    const keys = /\/KEYS=D:\\ENV\\KEYS\.TXT/i.test(batch) ? parseKeyScript(d.readFile('ENV/KEYS.TXT').toString('latin1')) : null;
    const setup = /^(?:@ECHO OFF\r?\n)?A:\\SYNBLAST\.EXE \/CHECK \/SETUP/im.test(batch);
    state.engine = { feed: d.readFile('ENV/FEED.BIN'), blaster: blaster.split(/\s+/), keys, setup };
  }
  return state;
}

/** The refusal SYNBLAST gives for this BLASTER on `route` (in the order C's `main` checks), or null when it plays. */
function refusalFor(blaster, script, route) {
  if (blaster.some((t) => /^T[13]$/i.test(t)) || script === 'refuse') return OPL2_REFUSAL;
  return route === 'mpu' && !blaster.some((t) => /^P\d+/i.test(t)) ? MPU_REFUSAL : null;
}

/** The bytes of `buf`'s SysEx messages. */
function sysexBytes(buf) {
  let n = 0;
  for (let at = 0; at < buf.length; at++) {
    if (buf[at] !== 0xf0) continue;
    const end = buf.indexOf(0xf7, at);
    const last = end < 0 ? buf.length - 1 : end;
    n += last - at + 1;
    at = last;
  }
  return n;
}

function scriptFor({ boot, route }) {
  const [name, selector] = (process.env.FAKE86BOX_SCRIPT ?? 'pass').split('@');
  return !selector || selector === boot || selector === `${boot}-${route}` ? name : 'pass';
}

const SYNBLAST_OUT = 'SYNBLAST.OUT';

/** The display the run folder's 86box.cfg gives: an EGA or a Hercules card, else a VGA. */
function displayOf(dir) {
  const card = /^gfxcard\s*=\s*(\S+)/m.exec(fs.readFileSync(path.join(dir, '86box.cfg'), 'utf8'))?.[1];
  return card === 'ega' ? 'ega' : card === 'hercules' ? 'mono' : 'vga';
}

function playGuest({ dir, pipe }) {
  const state = bootedState(dir);
  const script = state.waits ? 'hang' : scriptFor(state);
  const midiLog = process.env.SYNBLAST_FAKE_MIDI_LOG;
  let startAt = midiLog && fs.existsSync(midiLog) ? fs.statSync(midiLog).size : 0;
  const version = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'package.json'), 'utf8')).version;
  const synblastOut = process.env.FAKE86BOX_SYNBLAST_OUT ?? `SYNTH-BLASTER ${version} (fake)\r\n`;
  const engine = state.engine;
  const refusal = engine ? refusalFor(engine.blaster, script, state.route) : null;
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
    const extra = script === 'polled' ? Number(process.env.FAKE86BOX_POLLED_EXTRA ?? 0) : 0;
    if (script !== 'polled' && !(engine && state.route === 'sb')) return 0;
    return sysexBytes(received()) + extra;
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
  const inputPort = engine?.blaster.find((t) => (state.route === 'mpu' ? /^P\d+/i : /^A\d+/i).test(t))?.slice(1);
  const miditestReady = () =>
    `READY route=${state.route.toUpperCase()} type=6 dsp=${process.env.FAKE86BOX_DSP ?? '4.13'} irq=5 port=${state.route === 'mpu' ? '330' : '220'} boot=${boot.toUpperCase()} v86=${v86} ver=${version}`;
  const synblastReady = () => `READY prog=SYNBLAST route=${state.route.toUpperCase()} chip=3 irq=5 port=${inputPort} boot=${boot.toUpperCase()} v86=${v86} ver=${version}`;

  let sent = 0;
  const keys = engine?.keys;
  const awaits = keys?.steps.filter((step) => step.kind === 'AWAIT').length ?? 0;
  const display = displayOf(dir);
  /** Report A as decoded, once SYNBLAST has sent it in a run with a key script. */
  let before = null;
  let stops = 0;
  const startMiditest = () => {
    miditestAt = logText().length;
    sent = 0;
    line(miditestReady());
  };
  socket.on('data', (chunk) => {
    for (const byte of chunk) {
      if (byte !== 0x53) continue;
      if (!engine || refusal || miditestAt !== null) {
        report();
      } else if (!before) {
        const lines = engineReport({ feed: engine.feed, cable: received(), script, route: state.route, port: inputPort, polled: polledBytes(), version, display, quit: !keys });
        for (const text of lines) line(text);
        if (keys) before = decodeReport(lines.map((text) => `SBLAB ${text}`));
        else startMiditest();
      } else if (++stops === awaits) {
        const shotNames = keys.steps.filter((step) => step.kind === 'SHOT').map((step) => step.name);
        for (const text of keysReport({ before, shotNames, script, display, bytes: received().length })) line(text);
        startMiditest();
      }
    }
  });
  if (script === 'hang') return;

  const startCounting = () =>
    setInterval(() => {
      const count = received().length;
      if (count !== sent) {
        sent = count;
        line(`COUNT ${count}`);
      }
    }, 50).unref();

  /** The setup screen: SETUP, then CHOSE once a note-on with a velocity above 0 has arrived; the engine run starts after, counting only what comes later. */
  const playSetup = () => {
    const port = (field) => engine.blaster.find((t) => t[0].toUpperCase() === field && /^\d+$/.test(t.slice(1)))?.slice(1);
    const mpu = port('P');
    line(`SETUP prog=SYNBLAST mpu=${mpu ?? 0} mpuok=${mpu ? 1 : 0} sb=${port('A')} sbok=1 boot=${boot.toUpperCase()} v86=${v86} ver=${version}`);
    if (script === 'nonote') return;
    const waiting = setInterval(() => {
      const heard = script === 'earlychoose' ? /./ : /^9[0-9a-f][0-9a-f]{2}(?!00$)[0-9a-f]{2}$/i;
      if (!logText().split('\n').some((h) => heard.test(h))) return;
      clearInterval(waiting);
      line(`CHOSE route=${mpu || script === 'badroute' ? 'MPU' : 'SB'} by=note saved=${script === 'saved' ? 1 : 0}`);
      setTimeout(() => {
        startAt = midiLog && fs.existsSync(midiLog) ? fs.statSync(midiLog).size : 0;
        line(synblastReady());
        startCounting();
      }, 400);
    }, 20);
    waiting.unref();
  };

  if (engine && refusal) {
    miditestAt = 0;
    line(`REFUSE ${refusal}`);
    line(miditestReady());
  } else if (engine?.setup) {
    playSetup();
    return;
  } else {
    line(engine ? synblastReady() : miditestReady());
  }
  startCounting();
}

const target = pipeTarget();
if (target) playGuest(target);

// Do not keep the machine's folder locked (Windows) once it has been recorded.
process.chdir(os.tmpdir());
setTimeout(() => {}, 60000);
