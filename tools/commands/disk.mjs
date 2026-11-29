import fs from 'node:fs';
import path from 'node:path';
import { CliError } from '../lib/cli.mjs';
import { deployDisk } from '../lib/delivery.mjs';
import { checkImage, editImage, readImage, to83 } from '../lib/fat.mjs';
import { formatBytes, writeAtomic } from '../lib/fsx.mjs';
import { listProfiles, loadProfile } from '../lib/profiles.mjs';
import { assertNotRunning } from '../lib/proc.mjs';

const vmArg = { name: 'vm', required: false, description: 'Machine name (default: every created machine)' };

const created = (ctx, name) => fs.existsSync(ctx.paths.vm(name).cImg);

function requireCreated(ctx, name) {
  if (!created(ctx, name)) throw new CliError(`${name} is not created`, { hint: `synblast vm create ${name}` });
}

/** True when the machine runs. Reads only: nothing is renamed or removed. */
function runningNow(ctx, name) {
  try {
    assertNotRunning(ctx.paths.vm(name), name, { readonly: true });
    return false;
  } catch (err) {
    if (err instanceof CliError) return true;
    throw err;
  }
}

/**
 * Deploys D: to every created machine, or to `name` (which must be created). A named machine that
 * runs is refused; in the list a running machine is skipped with a warning. Shared warnings are
 * logged once. Returns `{ deployed, skipped, warnings }`.
 */
export function deployCreated(ctx, name) {
  if (name !== undefined) {
    loadProfile(ctx.repo, name);
    requireCreated(ctx, name);
  }
  const names = name !== undefined ? [name] : listProfiles(ctx.repo).filter((n) => created(ctx, n));
  if (!names.length) ctx.log.info('no machines are created yet; nothing to deploy');

  const deployed = [];
  const skipped = [];
  const warnings = new Set();
  for (const vmName of names) {
    if (name === undefined && runningNow(ctx, vmName)) {
      skipped.push(vmName);
      ctx.log.warn(`${vmName} is running, so its D: was not deployed. Quit 86Box, then run synblast disk deploy ${vmName}`);
      continue;
    }
    const result = deployDisk(ctx, vmName);
    for (const warning of result.warnings) warnings.add(warning);
    deployed.push({ vm: vmName, files: result.files, bytesUsed: result.bytesUsed });
    ctx.log.ok(`deployed D: for ${vmName} (${result.files} files, ${formatBytes(result.bytesUsed)})`);
  }
  for (const warning of warnings) ctx.log.warn(warning);
  return { deployed, skipped, warnings: [...warnings] };
}

/** A D: path as given (`D:\ENV\RUN.BAT`, `env/run.bat`) as `ENV/RUN.BAT`; `''` is the root. */
function dPath(given) {
  const trimmed = String(given ?? '').trim().replace(/^[dD]:/, '');
  const parts = trimmed.split(/[\\/]+/).filter(Boolean);
  if (parts.some((p) => p === '.' || p === '..')) throw new CliError(`${given}: . and .. are not allowed on D:`);
  return parts.map((p) => p.toUpperCase()).join('/');
}

/** The machine's D: image and its vm paths. Refuses while the machine runs; `readonly` skips the rename lock check. */
function openD(ctx, name, { readonly = false } = {}) {
  loadProfile(ctx.repo, name);
  const vm = ctx.paths.vm(name);
  if (!fs.existsSync(vm.dImg)) throw new CliError(`${name} has no D: yet`, { hint: `synblast disk deploy ${name}` });
  assertNotRunning(vm, name, { readonly });
  return { vm, buf: fs.readFileSync(vm.dImg) };
}

const under = (entry, at) => !at || entry.path.toUpperCase() === at || entry.path.toUpperCase().startsWith(`${at}/`);

/** What D: holds now at or under `at` (a dPath), DOS's own writes included. */
function showDisk(ctx, name, at = '') {
  const { buf } = openD(ctx, name, { readonly: true });
  const entries = readImage(buf)
    .list()
    .filter((e) => under(e, at))
    .map((e) => ({ path: e.path, isDir: e.isDir, size: e.isDir ? 0 : e.size }))
    .sort((a, b) => a.path.localeCompare(b.path));
  if (at && !entries.length) throw new CliError(`${at} is not on ${name}'s D:`, { hint: `synblast disk show ${name}` });
  return { vm: name, entries };
}

/**
 * Where the D: file `diskPath` goes below `root`, or `null` when one of its names would not stay
 * there. DOS refuses such names, but any program in the machine can write them to the disk.
 */
function hostPath(root, diskPath) {
  const parts = diskPath.split('/');
  return parts.some((p) => /^\.*$|[\\:\x00-\x1f]/.test(p)) ? null : path.join(root, ...parts);
}

/**
 * Copies a file, or every file under a folder, off the machine's D: into `out`, keeping the D: path
 * below it. A file whose name cannot be written safely on the host is skipped with a warning.
 */
function fetchFromDisk(ctx, name, given, out) {
  const from = dPath(given);
  if (!from) throw new CliError('name a file or folder on D:, not the whole disk', { hint: `synblast disk show ${name}` });
  const { buf } = openD(ctx, name, { readonly: true });
  const image = readImage(buf);
  const files = image.list().filter((e) => !e.isDir && under(e, from));
  if (!files.length) throw new CliError(`${from} is not on ${name}'s D:`, { hint: `synblast disk show ${name}` });
  const root = path.resolve(out ?? path.join(ctx.repo.build, 'disk', name));
  const copied = [];
  for (const e of files) {
    const to = hostPath(root, e.path);
    if (!to) {
      ctx.log.warn(`skipped ${JSON.stringify(e.path)}: not a file name that can be written on this PC`);
      continue;
    }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    writeAtomic(to, (tmp) => fs.writeFileSync(tmp, image.readFile(e.path)));
    copied.push({ path: e.path, size: e.size, to });
  }
  return { vm: name, out: root, files: copied };
}

/**
 * Writes `bytes` to `target` in the D: image `buf`, making the folders in `folders` that are
 * missing. Throws if it cannot; `buf` is not written back by the caller in that case.
 */
function putFile(buf, folders, target, bytes) {
  const disk = editImage(buf);
  let at = '';
  for (const part of folders) {
    at = at ? `${at}/${part}` : part;
    if (!disk.exists(at)) disk.mkdir(at);
  }
  disk.writeFile(target, bytes);
}

/**
 * Copies a host file onto the machine's D: into the folder `to` (default the root), keeping every
 * file already there, DOS's own writes included, and replacing a file of the same name. The D:
 * image is edited in place and only replaced once the edit and its check pass. The next deploy
 * rebuilds D: without the file.
 */
function addToDisk(ctx, name, source, to) {
  const file = path.resolve(source);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new CliError(`${source} is not a file`);
  let folders;
  let fileName;
  try {
    folders = dPath(to).split('/').filter(Boolean).map((p) => to83(p));
    fileName = to83(path.basename(file));
  } catch (err) {
    if (err instanceof CliError) throw err;
    throw new CliError(`${err.message}. D: takes 8.3 names only`);
  }
  const target = [...folders, fileName].join('/');
  const { vm, buf } = openD(ctx, name);
  const entries = readImage(buf).list();
  if (entries.some((e) => e.isDir && e.path.toUpperCase() === target)) throw new CliError(`${target} is a folder on D:`);
  const replaced = entries.some((e) => !e.isDir && e.path.toUpperCase() === target);
  const bytes = fs.readFileSync(file);

  try {
    putFile(buf, folders, target, bytes);
  } catch (err) {
    throw new CliError(`cannot add ${target} to ${name}'s D: (${err.message})`);
  }
  const check = checkImage(buf);
  if (!check.ok) throw new Error(`internal error: the D: image for ${name} failed its check:\n${check.errors.join('\n')}`);
  writeAtomic(vm.dImg, (tmp) => fs.writeFileSync(tmp, buf));
  return { vm: name, path: target, size: bytes.length, replaced };
}

const diskVmArg = { name: 'vm', required: true, description: 'Machine name' };

export default {
  name: 'disk',
  summary: "Deploy each machine's D: disk, and copy files on and off it",
  verbs: [
    {
      name: 'deploy',
      summary: 'Rebuild D: for every created machine, or one',
      description:
        'D: is rebuilt from the build output, so files DOS wrote to it and files added with disk add are dropped. A running machine is refused when named and skipped with a warning otherwise.',
      args: [vmArg],
      options: [],
      destructive: false,
      examples: ['synblast disk deploy', 'synblast disk deploy sb15-msdos'],
      run: async (ctx) => deployCreated(ctx, ctx.args.vm),
      render: () => {},
    },
    {
      name: 'show',
      summary: "Show what a machine's D: holds now, including files DOS wrote",
      args: [diskVmArg, { name: 'path', required: false, description: 'A folder or file on D: (default: all of it)' }],
      options: [],
      destructive: false,
      examples: ['synblast disk show sb15-msdos', 'synblast disk show sb15-msdos ENV'],
      run: async (ctx) => showDisk(ctx, ctx.args.vm, dPath(ctx.args.path)),
      render: (data, log) => {
        log.table(
          data.entries.map((e) => ({ path: e.isDir ? `${e.path}/` : e.path, size: e.isDir ? '' : formatBytes(e.size) })),
          [
            { key: 'path', label: 'PATH' },
            { key: 'size', label: 'SIZE' },
          ],
        );
      },
    },
    {
      name: 'fetch',
      summary: "Copy a file or folder off a machine's D: to the host",
      description:
        'Reads D: while 86Box is stopped. A deploy rebuilds D:, so fetch what DOS wrote before the next one.',
      args: [diskVmArg, { name: 'path', required: true, description: 'A file or folder on D:, such as RESULT.TXT or ENV' }],
      options: [{ name: 'out', type: 'string', valueName: 'DIR', description: 'Host folder to copy into (default: build/disk/<vm>)' }],
      destructive: false,
      examples: ['synblast disk fetch sb15-msdos RESULT.TXT', 'synblast disk fetch sb15-msdos ENV --out ./from-d'],
      run: async (ctx) => fetchFromDisk(ctx, ctx.args.vm, ctx.args.path, ctx.opts.out),
      render: (data, log) => {
        log.table(
          data.files.map((f) => ({ path: f.path, size: formatBytes(f.size), to: f.to })),
          [
            { key: 'path', label: 'PATH' },
            { key: 'size', label: 'SIZE' },
            { key: 'to', label: 'COPIED TO' },
          ],
        );
      },
    },
    {
      name: 'add',
      summary: "Copy a host file onto a machine's D:",
      description:
        'Keeps everything already on D:, including what DOS wrote, and replaces a file of the same name. Names must be 8.3. A full D: is refused and left unchanged. The next deploy rebuilds D: without the file.',
      args: [diskVmArg, { name: 'file', required: true, description: 'The host file to copy' }],
      options: [{ name: 'to', type: 'string', valueName: 'DIR', description: 'Folder on D: to put it in, created when missing (default: the root)' }],
      destructive: false,
      examples: ['synblast disk add sb15-msdos ./RUN.BAT --to ENV', 'synblast disk add sb15-msdos ./TRACE.CFG'],
      run: async (ctx) => addToDisk(ctx, ctx.args.vm, ctx.args.file, ctx.opts.to),
      render: (data, log) => {
        log.ok(`${data.replaced ? 'replaced' : 'added'} D:\\${data.path.replaceAll('/', '\\')} on ${data.vm} (${formatBytes(data.size)})`);
      },
    },
  ],
};
