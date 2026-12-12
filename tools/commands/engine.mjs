import { UsageError } from '../lib/cli.mjs';
import { passedLine, renderEngineReport, runEngineCheck } from '../lib/enginecheck.mjs';

async function checkVerb(ctx) {
  const raw = ctx.opts.timeout;
  let timeoutMs;
  if (raw !== undefined) {
    const seconds = Number(raw);
    if (!Number.isFinite(seconds) || seconds <= 0) throw new UsageError(`--timeout must be a number of seconds above 0 (got '${raw}')`);
    timeoutMs = seconds * 1000;
  }
  return runEngineCheck(ctx, { timeoutMs });
}

export default {
  name: 'engine',
  summary: "Check SYNBLAST's engine on the lab machines",
  verbs: [
    {
      name: 'check',
      summary: 'Run each machine and boot choice on a scratch copy with SYNBLAST in check mode and check what its engine did',
      description:
        "For each profile's boots and card routes: copies the machine to runs/, boots it with SYNBLAST in check mode and MIDITEST after it, replays the engine set's feed, plays its MIDI through the lab port, and compares SYNBLAST's reported voice events, controllers and screen with the reference model. SYNBLAST plays each input the card has (the MPU-401 and the Sound Blaster MIDI port); the `sb` run of each OPL3 machine first checks the setup screen from a write-protected floppy (MIDI clock, active sensing, a velocity-0 note-on and a note-off must choose nothing, a note must choose an input, and the failed save must hold nothing up); a card with an OPL2 must be refused with a clear message. Never writes a machine's own files. Writes build/enginecheck/<stamp>/report.json, a log per combination and the decoded events; exits 1 if any combination fails or is not ready.",
      args: [{ name: 'vm', required: false, description: 'Check only this machine' }],
      options: [
        { name: 'boot', type: 'string', valueName: 'BOOT', choices: ['none', 'emm386', 'jemm'], description: 'Check only this boot choice' },
        { name: 'route', type: 'string', valueName: 'ROUTE', choices: ['mpu', 'sb'], description: 'Check only this MIDI route' },
        { name: 'port', type: 'string', valueName: 'NAME', description: 'The lab port (default: $SYNBLAST_MIDI_PORT, then SYNBLAST)' },
        { name: 'timeout', type: 'string', valueName: 'SECONDS', description: 'Time limit for each combination, boot included (default: 300)' },
        { name: 'skip-build', type: 'boolean', description: 'Use the programs already in build/' },
        { name: 'keep', type: 'boolean', description: 'Keep each run folder under runs/' },
      ],
      destructive: false,
      examples: [
        'synblast engine check mirror-msdos',
        'synblast engine check mirror-msdos --boot jemm --skip-build',
        'synblast engine check sbpro2-msdos --route sb',
      ],
      run: checkVerb,
      render: (data, log) => {
        renderEngineReport(data, log);
        log.ok(passedLine(data.combinations));
      },
    },
  ],
};
