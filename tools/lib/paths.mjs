import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._+-]*$/;
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** A tool or version name that is not safe to use as a folder name. */
export class NameError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NameError';
  }
}

/**
 * Rejects names that could escape the folder they are joined onto, or that Windows treats
 * specially (trailing dot, device names).
 */
function segment(kind, value) {
  const shown = JSON.stringify(value);
  if (typeof value !== 'string' || !SEGMENT.test(value) || value.endsWith('.')) {
    throw new NameError(
      `invalid ${kind} name ${shown}: use letters, digits, '.', '_', '-' and '+', and do not end with '.'`,
    );
  }
  if (WINDOWS_DEVICE.test(value)) {
    throw new NameError(`invalid ${kind} name ${shown}: it is a reserved Windows device name`);
  }
  return value;
}

/**
 * Resolves the synblast home folder: `--home`, then `SYNBLAST_HOME`, then `~/.synblast`, each
 * against `cwd`. Always absolute.
 */
export function resolveHome({ home, env = process.env, cwd = process.cwd() } = {}) {
  if (home) return path.resolve(cwd, home);
  if (env.SYNBLAST_HOME) return path.resolve(cwd, env.SYNBLAST_HOME);
  return path.resolve(cwd, os.homedir(), '.synblast');
}

/**
 * Absolute paths of everything under a home folder. Creates nothing. Every caller-supplied name
 * goes through `segment()`, so an unsafe one raises `NameError`.
 *
 * - `kept` (`<home>/kept`): downloads of tools marked `keep` in the manifest, copied there so a
 *   build server that deletes them cannot strand the lab. `env clean` must never delete it.
 * - `box86`, `globalCfg`: the 86Box working folder and its global config.
 * - `media`: the imported install floppies (`msdos622`, a folder of `DISK1.IMA` to `DISK3.IMA`). `env clean --all` deletes it.
 * - `seed`: the master disk (`cImg`, made by `env setup` from the MS-DOS install on mirror-msdos) and the
 *   BIOS settings saved with it (`nvr(from)`; a machine whose folder is missing starts with empty settings), with `meta`.
 * - `vm(name)`: one lab machine; `baseline(name)`: a saved clean state of a machine.
 * - `run(id)`: a scratch folder for one MIDI check.
 */
export function layout(home) {
  const root = path.resolve(home);
  const tools = path.join(root, 'tools');
  const seed = path.join(root, 'seed');
  const vms = path.join(root, 'vms');
  const baselines = path.join(root, 'baselines');
  const runs = path.join(root, 'runs');
  const box86 = path.join(root, '86box');
  return {
    home: root,
    tools,
    cache: path.join(root, 'cache'),
    tool: (name, version) => path.join(tools, segment('tool', name), segment('version', version)),
    kept: path.join(root, 'kept'),
    media: { dir: path.join(root, 'media'), msdos622: path.join(root, 'media', 'msdos622') },
    box86,
    globalCfg: path.join(box86, '86box_global.cfg'),
    seed: {
      dir: seed,
      cImg: path.join(seed, 'c.img'),
      meta: path.join(seed, 'meta.json'),
      nvr: (from) => path.join(seed, 'nvr', segment('nvr source', from)),
    },
    vms,
    vm: (name) => {
      const dir = path.join(vms, segment('vm', name));
      return {
        dir,
        cfg: path.join(dir, '86box.cfg'),
        cImg: path.join(dir, 'c.img'),
        dImg: path.join(dir, 'd.img'),
        nvr: path.join(dir, 'nvr'),
        floppy: path.join(dir, 'floppy'),
        pid: path.join(dir, 'synblast.pid'),
      };
    },
    baselines,
    baseline: (name) => {
      const dir = path.join(baselines, segment('baseline', name));
      return { dir, cImg: path.join(dir, 'c.img'), nvr: path.join(dir, 'nvr'), meta: path.join(dir, 'meta.json') };
    },
    runs,
    run: (id) => path.join(runs, segment('run', id)),
  };
}

/** The repo root, two levels above `tools/lib/`. */
export function repoRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
}

/** Absolute paths of the repo's own folders and files. */
export function repoLayout(root = repoRoot()) {
  const env = path.join(root, 'env');
  return {
    root,
    src: path.join(root, 'src'),
    targets: path.join(root, 'src', 'targets.json'),
    build: path.join(root, 'build'),
    site: path.join(root, 'site'),
    siteBuild: path.join(root, 'build', 'site'),
    env,
    profiles: path.join(env, 'profiles'),
    dos: path.join(env, 'dos'),
    manifest: path.join(env, 'manifest.json'),
    toolsTest: path.join(root, 'tools', 'test'),
    screens: path.join(root, 'tests', 'screens'),
  };
}
