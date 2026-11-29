import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CliError } from '../lib/cli.mjs';
import { readVersion } from '../lib/version.mjs';
import { compileExe, resolveWatcom, watcomVersion } from '../lib/watcom.mjs';
import { deployCreated } from './disk.mjs';

const NAME_83 = /^[A-Z0-9_]{1,8}\.[A-Z0-9_]{1,3}$/;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export { readVersion as readPackageVersion };

/**
 * Validates `targets.json`'s `targets` and returns them as `{ name, source, format }`. `source` is
 * a folder inside `src/` holding the target's C files; `format` is `exe`, the only one.
 */
function validateTargets(doc, file) {
  const fail = (message) => {
    throw new CliError(`${file}: ${message}`);
  };
  if (!Array.isArray(doc?.targets) || doc.targets.length === 0) {
    fail('"targets" must be a non-empty array');
  }
  const names = new Set();
  return doc.targets.map((t, i) => {
    const where = `targets[${i}]`;
    if (!isPlainObject(t)) fail(`${where} must be an object`);
    if (typeof t.name !== 'string' || !NAME_83.test(t.name)) {
      fail(`${where}.name '${t.name}' must be an 8.3 upper-case DOS name such as SYNBLAST.EXE`);
    }
    if (names.has(t.name)) fail(`duplicate target name ${t.name}`);
    names.add(t.name);
    if (
      typeof t.source !== 'string' ||
      t.source === '' ||
      path.isAbsolute(t.source) ||
      t.source.split(/[\\/]/).includes('..')
    ) {
      fail(`${where}.source must be a folder inside src/`);
    }
    if (t.format !== 'exe') fail(`${where}.format must be "exe"`);
    return { name: t.name, source: t.source, format: t.format };
  });
}

function loadTargets(repo) {
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(repo.targets, 'utf8'));
  } catch (err) {
    throw new CliError(`cannot read ${repo.targets}: ${err.message}`);
  }
  return validateTargets(doc, repo.targets);
}

/** A target's `*.c` files, sorted. Throws if the source folder is missing or has none. */
function cSources(repo, target) {
  const dir = path.join(repo.src, target.source);
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    throw new CliError(`${target.name}: source folder ${dir} does not exist`);
  }
  const names = entries.filter((e) => e.isFile() && /\.c$/i.test(e.name)).map((e) => e.name).sort();
  if (names.length === 0) throw new CliError(`${target.name}: ${dir} has no .c files`);
  return names.map((name) => path.join(dir, name));
}

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

async function buildRun(ctx) {
  const repo = ctx.repo;
  fs.rmSync(path.join(repo.build, 'build.json'), { force: true });
  const targets = loadTargets(repo);
  const version = readVersion(repo);
  const sources = new Map(targets.map((t) => [t.name, cSources(repo, t)]));
  const watcom = await resolveWatcom(ctx);
  const compiler = { bin: watcom.bin, version: await watcomVersion(watcom) };
  fs.mkdirSync(repo.build, { recursive: true });

  const built = [];
  for (const target of targets) {
    const stem = target.name.slice(0, target.name.lastIndexOf('.'));
    const output = path.join(repo.build, target.name);
    ctx.log.step(`Compiling ${target.name}`);
    // No include folder but build/gen: quoted includes resolve beside the including file.
    const stderr = await compileExe(watcom, {
      version,
      sources: sources.get(target.name),
      includes: [],
      output,
      objDir: path.join(repo.build, 'obj', stem),
      mapFile: path.join(repo.build, `${stem}.MAP`),
    });
    for (const line of stderr.split(/\r?\n/).filter((l) => l.trim())) {
      ctx.log.warn(`wcl (${target.name}): ${line.trim()}`);
    }
    const size = fs.statSync(output).size;
    ctx.log.ok(`${target.name}: ${size} bytes`);
    built.push({ name: target.name, size, sha256: sha256(output) });
  }

  const summary = { builtAt: new Date().toISOString(), compiler, targets: built };
  fs.writeFileSync(path.join(repo.build, 'build.json'), `${JSON.stringify(summary, null, 2)}\n`);
  if (!ctx.opts.deploy) return summary;
  return { ...summary, deploy: deployCreated(ctx) };
}

export default {
  name: 'build',
  summary: 'Compile SYNTH-BLASTER',
  verbs: [
    {
      name: 'run',
      summary: 'Build every target in src/targets.json',
      args: [],
      options: [{ name: 'deploy', type: 'boolean', description: 'After a good build, deploy D: to every created machine' }],
      destructive: false,
      examples: ['synblast build run', 'synblast build run --deploy', 'synblast build run --json'],
      run: buildRun,
      // Progress is printed during the run, so the summary is not repeated here.
      render: () => {},
    },
    {
      name: 'clean',
      summary: 'Delete build/',
      args: [],
      options: [],
      destructive: false,
      examples: ['synblast build clean'],
      run: async (ctx) => {
        fs.rmSync(ctx.repo.build, { recursive: true, force: true });
        return { build: ctx.repo.build };
      },
      render: (data, log) => log.ok(`removed ${data.build}`),
    },
  ],
};
