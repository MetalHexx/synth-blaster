import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CliError } from './cli.mjs';
import { readVersion } from './version.mjs';
import { compileExe, resolveWatcom, watcomVersion } from './watcom.mjs';

const NAME_83 = /^[A-Z0-9_]{1,8}\.[A-Z0-9_]{1,3}$/;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Whether `v` names a folder inside `src/`: a non-empty relative path with no `..` segment. */
const isSrcFolder = (v) => typeof v === 'string' && v !== '' && !path.isAbsolute(v) && !v.split(/[\\/]/).includes('..');

/**
 * Validates `targets.json`'s `targets` and returns them as `{ name, source, shared, format }`.
 * `source` is a folder inside `src/` holding the target's C files; `shared` is an optional list of
 * other such folders compiled into the target too (default none); `format` is `exe`, the only one.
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
    if (!isSrcFolder(t.source)) fail(`${where}.source must be a folder inside src/`);
    let shared = [];
    if (t.shared !== undefined) {
      if (!Array.isArray(t.shared) || t.shared.length === 0) {
        fail(`${where}.shared must be a non-empty array of folders inside src/`);
      }
      for (const folder of t.shared) {
        if (!isSrcFolder(folder)) fail(`${where}.shared entry '${folder}' must be a folder inside src/`);
        if (folder === t.source) fail(`${where}.shared entry '${folder}' must not be the target's own source`);
      }
      if (new Set(t.shared).size !== t.shared.length) fail(`${where}.shared must not repeat a folder`);
      shared = t.shared;
    }
    if (t.format !== 'exe') fail(`${where}.format must be "exe"`);
    return { name: t.name, source: t.source, shared, format: t.format };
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

/** The sorted `*.c` files of one `src/` folder. Throws if the folder is missing or has none. */
function folderSources(repo, target, folder) {
  const dir = path.join(repo.src, folder);
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    throw new CliError(`${target.name}: source folder ${dir} does not exist`);
  }
  const names = entries.filter((e) => e.isFile() && /\.c$/i.test(e.name)).map((e) => e.name).sort();
  if (names.length === 0) throw new CliError(`${target.name}: ${dir} has no .c files`);
  return names.map((name) => ({ folder, file: path.join(dir, name), name }));
}

/**
 * A target's `*.c` files: its own folder's, sorted, then each shared folder's in the order listed.
 * Throws if a folder is missing or empty, or two files share a base name (objects land in one
 * folder and DOS names ignore case).
 */
function cSources(repo, target) {
  const found = [target.source, ...target.shared].flatMap((folder) => folderSources(repo, target, folder));
  const seen = new Map();
  for (const { folder, name } of found) {
    const key = name.toLowerCase();
    if (seen.has(key)) {
      throw new CliError(`${target.name}: ${name} is in both src/${seen.get(key)} and src/${folder}`);
    }
    seen.set(key, folder);
  }
  return found.map((f) => f.file);
}

/**
 * Writes `build/gen/bankdata.h`, the factory banks `src/synblast/bank.c` includes, from `src/banks/`. Nothing when there
 * is no `banks.json`, as in the tests' fixture repos.
 */
async function writeBankData(repo) {
  const dir = path.join(repo.src, 'banks');
  if (!fs.existsSync(path.join(dir, 'banks.json'))) return;
  // Loaded here, not at the top: loading it converts the repo's banks, which only a build should pay for or fail on.
  const { readBanks, bankHeader } = await import('./banks.mjs');
  const genDir = path.join(repo.build, 'gen');
  fs.mkdirSync(genDir, { recursive: true });
  fs.writeFileSync(path.join(genDir, 'bankdata.h'), bankHeader(readBanks(dir)));
}

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** Compiles every target in `src/targets.json` into `build/` and writes `build/build.json`. Returns that summary. */
export async function buildTargets(ctx) {
  const repo = ctx.repo;
  fs.rmSync(path.join(repo.build, 'build.json'), { force: true });
  const targets = loadTargets(repo);
  const version = readVersion(repo);
  const sources = new Map(targets.map((t) => [t.name, cSources(repo, t)]));
  const watcom = await resolveWatcom(ctx);
  const compiler = { bin: watcom.bin, version: await watcomVersion(watcom) };
  fs.mkdirSync(repo.build, { recursive: true });
  await writeBankData(repo);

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
  return summary;
}
