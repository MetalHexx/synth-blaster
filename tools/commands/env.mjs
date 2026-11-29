import fs from 'node:fs';
import path from 'node:path';
import { CliError } from '../lib/cli.mjs';
import { assetFile, isCached, keptCopy, sha256File } from '../lib/download.mjs';
import { manifestFor, pickAsset, platformKey, probeSystemTool, readRecord, strategyOf } from '../lib/manifest.mjs';
import { listProfiles } from '../lib/profiles.mjs';

const MIN_NODE_MAJOR = 22;
const MIN_FREE_BYTES = 1024 ** 3;

const check = (name, status, detail) => ({ name, status, detail });

function homeWritable(home) {
  try {
    fs.mkdirSync(home, { recursive: true });
    const probe = path.join(home, `.synblast-write-test-${process.pid}`);
    fs.writeFileSync(probe, 'ok');
    fs.rmSync(probe, { force: true });
    return check('home writable', 'ok', home);
  } catch (err) {
    return check('home writable', 'fail', `${home}: ${err.message}`);
  }
}

function freeSpace(home) {
  try {
    const stat = fs.statfsSync(home);
    const free = Number(stat.bavail) * Number(stat.bsize);
    const gb = (free / 1024 ** 3).toFixed(1);
    return free < MIN_FREE_BYTES
      ? check('free space', 'warn', `${gb} GB free; 1 GB or more is recommended`)
      : check('free space', 'ok', `${gb} GB free`);
  } catch (err) {
    return check('free space', 'info', `could not read free space: ${err.message}`);
  }
}

async function toolCheck(ctx, tool) {
  const label = `tool ${tool.name}`;
  const asset = pickAsset(tool);
  const strategy = strategyOf(asset);
  if (strategy === 'unsupported') return check(label, 'info', `no build for ${platformKey()}`);
  if (strategy === 'system') {
    const probe = probeSystemTool(asset.system, ctx.env);
    if (probe.ok) return check(label, 'ok', `system, found ${probe.version}`);
    const what = probe.found
      ? `version ${probe.version ?? 'unknown'} is older than ${asset.system.minVersion}`
      : 'not found on PATH';
    return check(label, 'warn', `${what}. ${asset.system.hint}`);
  }
  if (!readRecord(ctx.paths, tool.name, tool.version)) return check(label, 'info', 'not fetched');
  if (!fs.existsSync(path.join(ctx.paths.cache, assetFile(asset)))) {
    return check(label, 'info', 'cache cleared (use `tool verify` to check the extracted files)');
  }
  return (await isCached(ctx.paths, asset))
    ? check(label, 'ok', `fetched ${tool.version}, cached download matches the pin`)
    : check(label, 'fail', `cached download ${assetFile(asset)} does not match the pinned SHA-256`);
}

async function keptCheck(ctx, tool) {
  const label = `kept ${tool.name}`;
  const asset = pickAsset(tool);
  if (strategyOf(asset) !== 'download') return null;
  const file = keptCopy(ctx.paths, asset);
  if (!fs.existsSync(file)) return check(label, 'info', 'no kept copy yet');
  return (await sha256File(file)) === asset.sha256.toLowerCase()
    ? check(label, 'ok', 'kept copy matches the pin')
    : check(label, 'warn', `kept copy ${file} does not match the pin; the next download replaces it`);
}

/** How many of the profiles' machines exist, counted from the profiles so a new profile is counted. */
function machinesCheck(ctx) {
  const names = listProfiles(ctx.repo);
  const created = names.filter((n) => fs.existsSync(ctx.paths.vm(n).cImg)).length;
  return check('machines', 'info', `${created} of ${names.length} created`);
}

function renderChecks(data, log) {
  log.table(data.checks, [
    { key: 'status', label: 'STATUS' },
    { key: 'name', label: 'CHECK' },
    { key: 'detail', label: 'DETAIL' },
  ]);
}

async function runCheck(ctx) {
  const checks = [];
  const major = Number(process.versions.node.split('.')[0]);
  checks.push(
    major >= MIN_NODE_MAJOR
      ? check('node', 'ok', process.versions.node)
      : check('node', 'fail', `${process.versions.node}; Node ${MIN_NODE_MAJOR} or newer is required`),
  );

  let manifest;
  try {
    manifest = manifestFor(ctx);
    checks.push(check('manifest', 'ok', ctx.env?.SYNBLAST_MANIFEST ?? ctx.repo.manifest));
  } catch (err) {
    checks.push(check('manifest', 'fail', err.message));
  }
  checks.push(homeWritable(ctx.paths.home), freeSpace(ctx.paths.home));
  if (manifest) {
    for (const [name, tool] of Object.entries(manifest.tools)) {
      checks.push(await toolCheck(ctx, { name, ...tool }));
      if (tool.keep) {
        const kept = await keptCheck(ctx, { name, ...tool });
        if (kept) checks.push(kept);
      }
    }
  }

  checks.push(machinesCheck(ctx));

  const failed = checks.filter((c) => c.status === 'fail');
  if (failed.length) {
    if (!ctx.json) renderChecks({ checks }, ctx.log);
    throw new CliError(`${failed.length} check${failed.length === 1 ? '' : 's'} failed`, { data: { checks } });
  }
  return { checks };
}

export default {
  name: 'env',
  summary: 'Check the dev environment',
  verbs: [
    {
      name: 'check',
      summary: "Check host prerequisites and fetched tools' checksums",
      args: [],
      options: [],
      destructive: false,
      examples: ['synblast env check'],
      run: runCheck,
      render: renderChecks,
    },
  ],
};
