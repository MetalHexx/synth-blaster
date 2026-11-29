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
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { readImage } from '../lib/fat.mjs';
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
  const route = /\/(MPU|SB)\b/i.exec(d.readFile('ENV/RUN.BAT').toString('latin1'))?.[1].toLowerCase();
  return { boot: names[menu[1].toUpperCase()], waits: Number(menu[2]) !== 0, route };
}

function scriptFor({ boot, route }) {
  const [name, selector] = (process.env.FAKE86BOX_SCRIPT ?? 'pass').split('@');
  return !selector || selector === boot || selector === `${boot}-${route}` ? name : 'pass';
}

const hex = (buf) => buf.toString('hex').toUpperCase();

function playGuest({ dir, pipe }) {
  const state = bootedState(dir);
  const script = state.waits ? 'hang' : scriptFor(state);
  const midiLog = process.env.SYNBLAST_FAKE_MIDI_LOG;
  const startAt = midiLog && fs.existsSync(midiLog) ? fs.statSync(midiLog).size : 0;
  const version = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'package.json'), 'utf8')).version;
  const synblastOut = process.env.FAKE86BOX_SYNBLAST_OUT ?? `SYNTH-BLASTER ${version} (fake)\r\n`;

  const socket = net.connect(pipe);
  socket.on('error', () => {});
  const line = (text) => socket.write(`SBLAB ${text}\r\n`);

  const received = () => {
    if (!midiLog || !fs.existsSync(midiLog)) return Buffer.alloc(0);
    const text = fs.readFileSync(midiLog, 'latin1').slice(startAt);
    const messages = text.split('\n').filter(Boolean).map((h) => Buffer.from(h, 'hex'));
    let bytes = Buffer.concat(messages);
    if (script === 'drop' && bytes.length > 100) bytes = Buffer.concat([bytes.subarray(0, 100), bytes.subarray(101)]);
    if (script === 'extra' && bytes.length > 0) bytes = Buffer.concat([bytes, Buffer.from([0x90])]);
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

  const report = () => {
    const bytes = received();
    line(`RESULT bytes=${bytes.length} overrun=0 lost=0 errors=0 polled=${polledBytes()}`);
    for (let at = 0; at < bytes.length; at += 64) line(`DATA ${hex(bytes.subarray(at, at + 64))}`);
    const file = Buffer.from(synblastOut, 'latin1');
    for (let at = 0; at < file.length; at += 64) line(`FILE SYNBLAST.OUT ${hex(file.subarray(at, at + 64))}`);
    line(`END crc=${crc32(bytes).toString(16).toUpperCase().padStart(8, '0')}`);
  };

  socket.on('data', (chunk) => {
    if (chunk.includes('S')) report();
  });
  if (script === 'hang') return;

  const boot = script === 'wrongboot' ? ['none', 'emm386', 'jemm'].find((b) => b !== state.boot) : state.boot;
  line(
    `READY route=${state.route.toUpperCase()} type=6 dsp=${process.env.FAKE86BOX_DSP ?? '4.13'} irq=5 port=${state.route === 'mpu' ? '330' : '220'} boot=${boot.toUpperCase()} v86=${state.boot === 'none' ? 0 : 1} ver=${version}`,
  );
  let sent = 0;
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
