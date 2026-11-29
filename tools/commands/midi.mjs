import { UsageError } from '../lib/cli.mjs';
import { labPortName, listPorts, openSender } from '../lib/midi.mjs';
import { renderReport, runMidiCheck } from '../lib/midicheck.mjs';
import { CABLE_BYTES_PER_SECOND, MIDITEST_RECORD_BYTES, testSet } from '../lib/midiset.mjs';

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

async function checkVerb(ctx) {
  const raw = ctx.opts.timeout;
  let timeoutMs;
  if (raw !== undefined) {
    const seconds = Number(raw);
    if (!Number.isFinite(seconds) || seconds <= 0) throw new UsageError(`--timeout must be a number of seconds above 0 (got '${raw}')`);
    timeoutMs = seconds * 1000;
  }
  const burst = burstSeconds(ctx);
  const bytes = testSet({ burstSeconds: burst }).bytes.length;
  if (bytes > MIDITEST_RECORD_BYTES) {
    throw new UsageError(`--burst ${ctx.opts.burst} makes a ${bytes}-byte test set; MIDITEST records at most ${MIDITEST_RECORD_BYTES} bytes`, {
      hint: 'A burst of up to 18 seconds fits.',
    });
  }
  return runMidiCheck(ctx, { burstSeconds: burst, timeoutMs });
}

export default {
  name: 'midi',
  summary: "List the PC's MIDI ports, send MIDI through the virtual cable and check it arrives",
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
    {
      name: 'check',
      summary: 'Run each machine, boot choice and MIDI route on a scratch copy and check the MIDI that arrives',
      description:
        "For each profile's boots and card routes: copies the machine to runs/, boots it with MIDITEST in check mode, sends the test set through the lab port once it is listening and compares what arrived. Never writes a machine's own files. Writes build/midicheck/<stamp>/report.json and a log per combination; exits 1 if any combination fails.",
      args: [{ name: 'vm', required: false, description: 'Check only this machine' }],
      options: [
        { name: 'boot', type: 'string', valueName: 'BOOT', choices: ['none', 'emm386', 'jemm'], description: 'Check only this boot choice' },
        { name: 'route', type: 'string', valueName: 'ROUTE', choices: ['mpu', 'sb'], description: 'Check only this MIDI route' },
        portOption,
        { name: 'burst', type: 'string', valueName: 'SECONDS', description: 'Length of the note burst in cable seconds (default: 4, at most 18)' },
        { name: 'timeout', type: 'string', valueName: 'SECONDS', description: 'Time limit for each combination, boot included (default: 240)' },
        { name: 'skip-build', type: 'boolean', description: 'Use the programs already in build/' },
        { name: 'keep', type: 'boolean', description: 'Keep each run folder under runs/' },
      ],
      destructive: false,
      examples: ['synblast midi check mirror-msdos', 'synblast midi check mirror-msdos --boot emm386 --route sb --skip-build'],
      run: checkVerb,
      render: (data, log) => {
        renderReport(data, log);
        log.ok(`${data.combinations.length} combinations passed`);
      },
    },
  ],
};
