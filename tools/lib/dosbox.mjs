import path from 'node:path';
import { runTool } from './run.mjs';

// Headless DOSBox-X: a generated configuration, and the process. SDL's dummy drivers mean no window
// and no sound.

/** DOSBox-X's own log, in the run folder. */
export const DOSBOX_LOG = 'dosbox.log';
/** How long past its own time limit a DOSBox-X that ignored it lives, in seconds. */
const KILL_AFTER_S = 30;
/** The sub-folder of a run's folder that `readOnly` mounts as D:. */
export const READ_ONLY_DIR = 'RO';

/**
 * The configuration of one run: a Sound Blaster 16 at A220 I7 D1 H5 whose FM chip is `oplmode`, an
 * MPU-401 at 330h with no MIDI device behind it, `dir` mounted as C:, then `commands` run from
 * AUTOEXEC.BAT with `BLASTER` set to `blaster`. `serialPort` connects COM1, byte for byte, to that
 * TCP port on this machine, which must be listening before DOSBox-X starts. With `readOnly`, `dir`'s `RO` sub-folder
 * (which must exist) is also mounted, read-only, as D:. Given as `-conf`, this is the only configuration DOSBox-X
 * reads: the user's own is left out.
 */
export function dosboxConf({ dir, commands, blaster, oplmode = 'opl3', serialPort, readOnly = false }) {
  const serial = ['[serial]', `serial1=nullmodem server:127.0.0.1 port:${serialPort} sock:0 transparent:1`];
  return [
    '[sdl]',
    'output=surface', // drawn in software: no GPU needed
    '[log]',
    `logfile=${path.join(dir, DOSBOX_LOG)}`,
    '[cpu]',
    'cycles=max', // nothing waits on the emulated CPU's speed: timeouts and fades run on the BIOS clock
    '[mixer]',
    'nosound=true', // keeps the Sound Blaster and its OPL emulated
    '[midi]',
    'mpu401=intelligent',
    'mididevice=none',
    '[sblaster]',
    'sbtype=sb16',
    'sbbase=220',
    'irq=7',
    'dma=1',
    'hdma=5',
    `oplmode=${oplmode}`,
    ...(serialPort === undefined ? [] : serial),
    '[autoexec]',
    '@ECHO OFF',
    `MOUNT C "${dir}"`,
    ...(readOnly ? [`MOUNT D "${path.join(dir, READ_ONLY_DIR)}" -ro`] : []),
    'C:',
    `SET BLASTER=${blaster}`,
    ...commands,
    '',
  ].join('\r\n');
}

/**
 * Starts DOSBox-X headless on `confFile`, working in `dir`. It gets no `-exit`: it waits at the DOS
 * prompt until `stop()`, because quitting on its own drops the serial bytes still on their way.
 * `-time-limit` ends it after `timeLimitS` seconds when nobody stops it, so an interrupted run leaves
 * no emulator behind. `dosbox` is `resolveBinary`'s result. Returns `{ exited, stop() }`: `exited`,
 * which `stop()` also returns, resolves to `runProcess`'s result once the process is gone.
 */
export function startDosbox(ctx, dosbox, { dir, confFile, timeLimitS }) {
  const done = new AbortController();
  const args = [
    '-conf',
    confFile,
    '-fastlaunch', // no BIOS logo or welcome banner
    '-nogui',
    '-nomenu',
    '-nopromptfolder', // never a dialog that asks for a working folder
    '-time-limit',
    String(timeLimitS),
  ];
  const exited = runTool(dosbox, args, {
    cwd: dir,
    env: { ...ctx.env, SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy' },
    timeoutMs: (timeLimitS + KILL_AFTER_S) * 1000,
    signal: done.signal,
  });
  return {
    exited,
    stop() {
      done.abort();
      return exited;
    },
  };
}
