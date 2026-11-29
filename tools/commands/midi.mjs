import { UsageError } from '../lib/cli.mjs';
import { labPortName, listPorts, openSender } from '../lib/midi.mjs';
import { CABLE_BYTES_PER_SECOND, testSet } from '../lib/midiset.mjs';

const PARTS = ['short', 'sysex-short', 'sysex-long', 'burst'];
const portOption = { name: 'port', type: 'string', valueName: 'NAME', description: 'The lab port (default: $SYNBLAST_MIDI_PORT, then SYNBLAST)' };

async function listVerb(ctx) {
  const port = labPortName(ctx);
  const { inputs, outputs } = await listPorts(ctx);
  const rows = (kind, names) =>
    names.map((name, index) => ({ kind, index, name, lab: name.toLowerCase() === port.toLowerCase() }));
  return { port, ports: [...rows('input', inputs), ...rows('output', outputs)] };
}

function renderList(data, log) {
  log.table(
    data.ports.map((p) => ({ ...p, name: p.lab ? `${p.name}  (lab port)` : p.name })),
    [
      { key: 'kind', label: 'KIND' },
      { key: 'index', label: 'INDEX' },
      { key: 'name', label: 'NAME' },
    ],
  );
  if (!data.ports.some((p) => p.kind === 'input' && p.lab) || !data.ports.some((p) => p.kind === 'output' && p.lab)) {
    log.warn(`no input and output named ${data.port}: install loopMIDI and add a port with that name`);
  }
}

function burstSeconds(ctx) {
  const raw = ctx.opts.burst;
  if (raw === undefined) return undefined;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new UsageError(`--burst must be a number of seconds above 0 (got '${raw}')`);
  }
  return seconds;
}

async function runVerb(ctx) {
  const set = testSet({ burstSeconds: burstSeconds(ctx) });
  const wanted = ctx.opts.part === 'all' ? set.parts : set.parts.filter((p) => p.name === ctx.opts.part);
  const port = labPortName(ctx);
  const sender = await openSender(ctx, port);
  const sent = [];
  try {
    for (const part of wanted) {
      const result = await sender.send(part.messages);
      sent.push({ part: part.name, ...result });
      ctx.log.info(`${part.name}: ${result.messages} messages, ${result.bytes} bytes in ${result.elapsedMs} ms`);
    }
  } finally {
    await sender.close();
  }
  const bytes = sent.reduce((n, s) => n + s.bytes, 0);
  const elapsedMs = sent.reduce((n, s) => n + s.elapsedMs, 0);
  return { port, sent, bytes, elapsedMs, cableMs: Math.round((bytes / CABLE_BYTES_PER_SECOND) * 1000) };
}

export default {
  name: 'midi',
  summary: "List the PC's MIDI ports and send MIDI through the virtual cable",
  verbs: [
    {
      name: 'list',
      summary: "List the PC's MIDI inputs and outputs",
      description: "An INDEX is the port's number, which is also the `midi_input` 86Box takes.",
      args: [],
      options: [portOption],
      destructive: false,
      examples: ['synblast midi list'],
      run: listVerb,
      render: renderList,
    },
    {
      name: 'run',
      summary: 'Send the known test set into the lab port at MIDI cable speed',
      description:
        'Plays the test set (short messages, short and long SysEx, a nonstop note burst) into the lab port, to be played into MIDITEST by hand. Reports bytes and time.',
      args: [],
      options: [
        { name: 'part', type: 'string', valueName: 'PART', choices: [...PARTS, 'all'], default: 'all', description: 'Which part to send' },
        { name: 'burst', type: 'string', valueName: 'SECONDS', description: 'Length of the note burst in cable seconds (default: 4)' },
        portOption,
      ],
      destructive: false,
      examples: ['synblast midi run --part all', 'synblast midi run --part burst --burst 10'],
      run: runVerb,
      render: (data, log) => log.ok(`sent ${data.bytes} bytes to ${data.port} in ${data.elapsedMs} ms (cable time ${data.cableMs} ms)`),
    },
  ],
};
