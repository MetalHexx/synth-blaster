// Stand-in for lib/winmidi.ps1: speaks the same JSON-lines protocol on every OS.
// FAKEMIDI_INPUTS / FAKEMIDI_OUTPUTS: JSON arrays of port names (default: one ARTURIA port each).
// FAKEMIDI_LOG: a file that receives each request's JSON on its own line.
// FAKEMIDI_DIE_ON_SEND: when set, writes "boom" to stderr and exits on the first send.
// SYNBLAST_FAKE_MIDI_LOG: a file that receives each message sent, as one hex line (what fake86box.mjs "receives").
import fs from 'node:fs';
import readline from 'node:readline';

const inputs = JSON.parse(process.env.FAKEMIDI_INPUTS ?? '["ARTURIA MIDI In"]');
const outputs = JSON.parse(process.env.FAKEMIDI_OUTPUTS ?? '["ARTURIA MIDI Out"]');
let opened = null;

const reply = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  if (process.env.FAKEMIDI_LOG) fs.appendFileSync(process.env.FAKEMIDI_LOG, `${line}\n`);
  const req = JSON.parse(line);
  if (req.op === 'list') return reply({ ok: true, inputs, outputs });
  if (req.op === 'open') {
    const name = outputs.find((n) => n.toLowerCase() === String(req.name).toLowerCase());
    if (!name) return reply({ ok: false, error: `no MIDI output named ${req.name}` });
    opened = name;
    return reply({ ok: true });
  }
  if (req.op === 'send') {
    if (process.env.FAKEMIDI_DIE_ON_SEND) {
      process.stderr.write('boom\n');
      process.exit(3);
    }
    if (!opened) return reply({ ok: false, error: 'no MIDI output is open' });
    if (process.env.SYNBLAST_FAKE_MIDI_LOG) fs.appendFileSync(process.env.SYNBLAST_FAKE_MIDI_LOG, req.hex.map((h) => `${h}\n`).join(''));
    const bytes = req.hex.reduce((n, h) => n + h.length / 2, 0);
    return reply({ ok: true, messages: req.hex.length, bytes, elapsedMs: 1 });
  }
  if (req.op === 'close') {
    reply({ ok: true });
    process.exit(0);
  }
  reply({ ok: false, error: `unknown op '${req.op}'` });
});
