import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { layout } from '../lib/paths.mjs';
import { isRunning } from '../lib/proc.mjs';
import { hashTree } from '../lib/zip.mjs';
import { makeTempDir, runSynblast } from './helpers.mjs';

export const FAKE_86BOX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake86box.mjs');

export const FAKE_MIDI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fakemidi.mjs');

/** Environment variables that replace the PowerShell MIDI helper with `fakemidi.mjs`; `extra` sets its FAKEMIDI_* knobs. */
export const fakeMidiEnv = (extra = {}) => ({
  SYNBLAST_MIDI_HELPER: process.execPath,
  SYNBLAST_MIDI_HELPER_PREFIX_ARGS: JSON.stringify([FAKE_MIDI]),
  ...extra,
});

export const ROMS = [
  'machines/ficpa2012/113jb16.awd',
  'video/et4000/ET4000.BIN',
  'video/ega/ibm_6277356_ega_card_u44_27128.bin',
  'video/mda/mda.rom',
  'machines/awardsx/Unknown 386SX OPTi291 - Award (original).BIN',
];
const SHA = 'a'.repeat(64);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls `fn` until it returns something truthy; throws after `timeout` ms. */
export async function waitFor(fn, { timeout = 15000, what = 'condition' } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}

export function writeFile(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
}

function tool(version, bin) {
  return {
    version,
    description: 'test tool',
    platforms: { any: { url: 'http://127.0.0.1:9/never-downloaded.zip', sha256: SHA, sha256Source: 'pinned', archive: 'zip', ...(bin ? { bin } : {}) } },
  };
}

/** Deletes a folder, waiting for Windows to release files that a just-killed process had open. */
export async function removeWhenFree(dir, timeout = 15000) {
  const end = Date.now() + timeout;
  for (;;) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch (err) {
      if (Date.now() > end) throw err;
      await sleep(100);
    }
  }
}

export function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

/** Every file's hash and every folder (empty ones too) under `dir`: a preview must leave this unchanged. */
export function snapshotTree(dir) {
  const dirs = [];
  const walk = (abs, rel) => {
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const next = rel ? `${rel}/${e.name}` : e.name;
      dirs.push(next);
      walk(path.join(abs, e.name), next);
    }
  };
  walk(dir, '');
  return { files: hashTree(dir), dirs };
}

/**
 * A throwaway home with placeholder tools (no network, no real binaries), a matching manifest, a
 * small fake seed (`seed/c.img` and a `seed/nvr/<name>/` per machine), and the environment
 * variables that point the CLI at a fake 86Box. `cleanup()` stops any fake still running and
 * deletes everything.
 */
export function seedEnv(prefix = 'synblast-vm-') {
  const tmp = makeTempDir(prefix);
  const home = path.join(tmp, 'home');
  const paths = layout(home);
  const out = path.join(tmp, 'fake-out.json');
  const manifestFile = path.join(tmp, 'manifest.json');

  const manifest = { schema: 1, tools: { '86box': tool('6.0', '86Box.exe'), '86box-roms': tool('6.0'), jemm: tool('5.87'), freedos: tool('1.4') } };
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  for (const [name, def] of Object.entries(manifest.tools)) {
    const dir = paths.tool(name, def.version);
    writeFile(path.join(dir, '.synblast-tool.json'), JSON.stringify({ name, version: def.version, sha256: SHA, files: {} }));
  }
  writeFile(path.join(paths.tool('86box', '6.0'), '86Box.exe'), 'placeholder');
  for (const rom of ROMS) writeFile(path.join(paths.tool('86box-roms', '6.0'), 'roms', ...rom.split('/')), 'rom');

  writeFile(paths.seed.cImg, Buffer.alloc(8192, 0x5a));
  for (const name of ['mirror-msdos', 'mirror-freedos', 'slow-386sx', 'ega-msdos', 'hercules-msdos']) {
    writeFile(path.join(paths.seed.nvr(name), 'machine.nvr'), `seed-bios-${name}`);
  }

  const env = {
    SYNBLAST_HOME: home,
    SYNBLAST_MANIFEST: manifestFile,
    SYNBLAST_86BOX: process.execPath,
    SYNBLAST_86BOX_PREFIX_ARGS: JSON.stringify([FAKE_86BOX]),
    SYNBLAST_FREEDOS_BUILDER: path.join(tmp, 'no-such-builder.mjs'),
    FAKE86BOX_OUT: out,
    ...fakeMidiEnv(),
  };

  const kill = async () => {
    if (!fs.existsSync(paths.vms)) return;
    for (const n of fs.readdirSync(paths.vms)) {
      const pidFile = path.join(paths.vms, n, 'synblast.pid');
      let pid;
      try {
        if (!isRunning(pidFile, { readonly: true })) continue;
        pid = JSON.parse(fs.readFileSync(pidFile, 'utf8')).pid;
        process.kill(pid);
      } catch {
        continue;
      }
      await waitFor(() => !alive(pid), { what: `pid ${pid} to exit` }).catch(() => {});
    }
  };

  return {
    tmp,
    home,
    paths,
    env,
    kill,
    /** Runs the CLI against this home. */
    synblast: (...args) => runSynblast(args, { env }),
    /** Runs the CLI with `--json` and parses the envelope. */
    json(...args) {
      const result = runSynblast([...args, '--json'], { env });
      return { ...result, envelope: result.stdout ? JSON.parse(result.stdout) : null };
    },
    /** Waits for the fake 86Box to record itself, and returns what it recorded. */
    fakeRecord: () => waitFor(() => (fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null), { what: 'the fake 86Box to start' }),
    async cleanup() {
      await kill();
      await removeWhenFree(tmp);
    },
  };
}
