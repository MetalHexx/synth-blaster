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

/** Absolute paths of everything under a home folder. Creates nothing. */
export function layout(home) {
  const root = path.resolve(home);
  const tools = path.join(root, 'tools');
  return {
    home: root,
    tools,
    cache: path.join(root, 'cache'),
    tool: (name, version) => path.join(tools, segment('tool', name), segment('version', version)),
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
    manifest: path.join(env, 'manifest.json'),
    toolsTest: path.join(root, 'tools', 'test'),
  };
}
