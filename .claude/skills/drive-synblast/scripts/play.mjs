// Holds notes on chosen MIDI channels for a while through the lab MIDI port, so the overview has voices to show.
//
//   node play.mjs [--hold <seconds>] [--port <name>] [--cc <channel>:<controller>=<value> ...] <channel>:<note>[,<note>...] ...
//
// A note is a MIDI number (60) or a name (C4, F#3, Bb2; C4 is 60), with an optional velocity (E4@80; default 100).
// --cc sets a controller first (7 volume, 10 pan), and it stays after the notes end. Every note goes on together, is
// held for --hold seconds (default 8), and then every note goes off, even when the script is stopped: it sends All
// Notes Off on each channel it used. The lab port is `synblast midi list`'s lab entry.
//   node play.mjs --hold 10 --cc 1:7=110 --cc 2:10=30 1:C4,E4,G4 2:C2 3:G3,B3 5:D4
import { openSender, labPortName } from '../../../../tools/lib/midi.mjs';

const NAMES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function note(text) {
  const m = /^([A-Ga-g])([#b]?)(-?\d)(?:@(\d{1,3}))?$/.exec(text) ?? /^(\d{1,3})(?:@(\d{1,3}))?$/.exec(text);
  if (!m) throw new Error(`not a note: ${text}`);
  if (m.length === 3) return { key: Number(m[1]), vel: Number(m[2] ?? 100) };
  const key = (Number(m[3]) + 1) * 12 + NAMES[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  return { key, vel: Number(m[4] ?? 100) };
}

const args = process.argv.slice(2);
let hold = 8;
let port;
const parts = [];
const cc = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--hold') hold = Number(args[++i]);
  else if (args[i] === '--port') port = args[++i];
  else if (args[i] === '--cc') cc.push(args[++i]);
  else parts.push(args[i]);
}
if (parts.length === 0) throw new Error('usage: play.mjs [--hold s] <channel>:<note>[,<note>...] ...');

const on = [];
const channels = new Set();
for (const part of parts) {
  const [ch, list] = part.split(':');
  const channel = Number(ch);
  if (!(channel >= 1 && channel <= 16) || !list) throw new Error(`not a channel and notes: ${part}`);
  channels.add(channel - 1);
  for (const n of list.split(',').map(note)) on.push(Buffer.from([0x90 | (channel - 1), n.key, n.vel]));
}

const set = cc.map((text) => {
  const m = /^(\d{1,2}):(\d{1,3})=(\d{1,3})$/.exec(text);
  if (!m || m[1] < 1 || m[1] > 16 || m[2] > 127 || m[3] > 127) throw new Error(`not a controller: ${text}`);
  channels.add(m[1] - 1);
  return Buffer.from([0xb0 | (m[1] - 1), Number(m[2]), Number(m[3])]);
});

const ctx = { opts: { port }, env: process.env };
const sender = await openSender(ctx, labPortName(ctx));
const allOff = () => [...channels].map((c) => Buffer.from([0xb0 | c, 0x7b, 0]));
let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await sender.send(allOff());
  await sender.close();
};
process.on('SIGINT', () => stop().then(() => process.exit(130)));
try {
  if (set.length) await sender.send(set);
  await sender.send(on);
  console.log(`${on.length} notes on ${channels.size} channels, held ${hold} s`);
  await new Promise((resolve) => setTimeout(resolve, hold * 1000));
} finally {
  await stop();
}
