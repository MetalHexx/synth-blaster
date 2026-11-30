import fs from 'node:fs';
import path from 'node:path';
import { CliError } from './cli.mjs';
import { resolveTool } from './manifest.mjs';
import { templatePath } from './profiles.mjs';
import { launchDetached } from './proc.mjs';
import { resolveBinary } from './run.mjs';
import { globalCfgText, renderVmCfg } from './vmcfg.mjs';

/** Returns the fetched ROM folder, or throws a `CliError` naming every ROM the profile needs that it lacks. */
export function requireRoms(ctx, profile) {
  const romsDir = path.join(resolveTool(ctx, '86box-roms').dir, 'roms');
  const missing = profile.roms.filter((rom) => !fs.existsSync(path.join(romsDir, ...rom.split('/'))));
  if (missing.length) {
    throw new CliError(`missing ROM${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`, {
      hint: 'A missing ROM makes 86Box silently switch machines. Run `synblast tool fetch 86box-roms --force`.',
    });
  }
  return romsDir;
}

/**
 * Starts 86Box, detached, on `dir`: the machine's own folder or a scratch run's. `dir` must hold
 * `c.img`, and `d.img` unless `attachD` is false. Checks the profile's ROMs, writes `<dir>/86box.cfg` (disks relative to
 * `dir`) and the global cfg when it is missing, then starts 86Box and records it in `pidFile`.
 * `midiIn` is a host MIDI input index (or `undefined` for none); `pipePath` adds the named-pipe
 * serial port. `floppy` (a file in `<dir>/floppy`) is put in A:; `attachD: false` leaves D: out of the cfg. Resolves to `{ pid, cfg }`. The caller has already checked the machine is stopped.
 */
export async function launch86Box(ctx, { profile, dir, pidFile, midiIn, pipePath, floppy, attachD }) {
  const romsDir = requireRoms(ctx, profile);
  const { bin, prefix } = await resolveBinary(ctx, '86box', 'SYNBLAST_86BOX');
  const template = fs.readFileSync(templatePath(ctx.repo, profile.name), 'utf8');
  const cfgText = renderVmCfg(profile, template, { midiIn, pipePath, floppy, attachD });

  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(ctx.paths.box86, { recursive: true });
  if (!fs.existsSync(ctx.paths.globalCfg)) fs.writeFileSync(ctx.paths.globalCfg, globalCfgText());
  const cfg = path.join(dir, '86box.cfg');
  fs.writeFileSync(cfg, cfgText);

  const args = [...prefix, '-P', dir, '-R', romsDir, '-O', ctx.paths.globalCfg, '-N', '-V', profile.name];
  const { pid } = await launchDetached(bin, args, { cwd: dir, pidFile });
  return { pid, cfg };
}
