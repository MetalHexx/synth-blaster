import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { CliError } from '../lib/cli.mjs';
import { toolRecordPath } from '../lib/manifest.mjs';
import { layout, repoLayout } from '../lib/paths.mjs';
import { resolveBinary, runProcess, runTool, versionParts } from '../lib/run.mjs';
import { makeTempDir, removeDir } from './helpers.mjs';

let tmp;
beforeEach(() => {
  tmp = makeTempDir('synblast-run-');
});
afterEach(() => removeDir(tmp));

const ENV_VAR = 'SYNBLAST_FAKE';

const ctxFor = (manifest, env = {}) => {
  const file = path.join(tmp, 'manifest.json');
  fs.writeFileSync(file, JSON.stringify(manifest));
  return { paths: layout(path.join(tmp, 'home')), repo: repoLayout(), env: { SYNBLAST_MANIFEST: file, ...env } };
};

const downloadTool = (bin) => ({
  tools: {
    t: {
      version: '1.0',
      description: 'd',
      platforms: { any: { url: 'https://h/a.zip', sha256: 'a'.repeat(64), archive: 'zip', ...(bin ? { bin } : {}) } },
    },
  },
});

describe('resolveBinary with an env override', () => {
  const ctx = (env) => ({ env });

  test('an absolute override wins and carries no prefix by default', async () => {
    assert.deepEqual(await resolveBinary(ctx({ [ENV_VAR]: process.execPath }), 't', ENV_VAR), {
      bin: process.execPath,
      prefix: [],
    });
  });

  test('a relative override is refused', async () => {
    await assert.rejects(resolveBinary(ctx({ [ENV_VAR]: 'wcl386' }), 't', ENV_VAR), /must be an absolute path/);
  });

  test('_PREFIX_ARGS parses a JSON array of strings', async () => {
    const env = { [ENV_VAR]: process.execPath, [`${ENV_VAR}_PREFIX_ARGS`]: '["-e","1"]' };
    assert.deepEqual((await resolveBinary(ctx(env), 't', ENV_VAR)).prefix, ['-e', '1']);
  });

  test('_PREFIX_ARGS rejects bad JSON and non-string items', async () => {
    for (const raw of ['not json', '{"a":1}', '["ok", 2]']) {
      const env = { [ENV_VAR]: process.execPath, [`${ENV_VAR}_PREFIX_ARGS`]: raw };
      await assert.rejects(resolveBinary(ctx(env), 't', ENV_VAR), /must be a JSON array of strings/, raw);
    }
  });

  test('_PREFIX_ARGS without the override is refused', async () => {
    await assert.rejects(resolveBinary(ctx({ [`${ENV_VAR}_PREFIX_ARGS`]: '[]' }), 't', ENV_VAR), /needs SYNBLAST_FAKE/);
  });
});

describe('resolveBinary through resolveTool', () => {
  test('a fetched tool resolves to its binary with an empty prefix', async () => {
    const ctx = ctxFor(downloadTool('bin/x.exe'));
    const dir = ctx.paths.tool('t', '1.0');
    fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'bin', 'x.exe'), '');
    fs.writeFileSync(toolRecordPath(ctx.paths, 't', '1.0'), '{}');
    assert.deepEqual(await resolveBinary(ctx, 't', ENV_VAR), { bin: path.join(dir, 'bin', 'x.exe'), prefix: [] });
  });

  test('an unfetched tool fails with the fetch hint', async () => {
    await assert.rejects(
      resolveBinary(ctxFor(downloadTool('bin/x.exe')), 't', ENV_VAR),
      (err) => err instanceof CliError && /not fetched/.test(err.message) && err.hint === 'synblast tool fetch t',
    );
  });

  test('a tool with no bin in the manifest is an error', async () => {
    const ctx = ctxFor(downloadTool());
    fs.mkdirSync(ctx.paths.tool('t', '1.0'), { recursive: true });
    fs.writeFileSync(toolRecordPath(ctx.paths, 't', '1.0'), '{}');
    await assert.rejects(resolveBinary(ctx, 't', ENV_VAR), /has no executable in the tool manifest/);
  });
});

describe('runProcess and runTool', () => {
  test('runProcess captures stdout and the exit code', async () => {
    const result = await runProcess(process.execPath, ['-e', 'process.stdout.write("hi"); process.exit(3)']);
    assert.equal(result.code, 3);
    assert.equal(result.stdout, 'hi');
    assert.equal(result.timedOut, false);
  });

  test('runProcess flags a timeout', async () => {
    const result = await runProcess(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { timeoutMs: 200 });
    assert.equal(result.timedOut, true);
  });

  test('runProcess rejects when the program cannot start', async () => {
    await assert.rejects(runProcess(path.join(tmp, 'missing-binary'), []), /could not start/);
  });

  test('runProcess kills the process when its signal is aborted, before or after the start', async () => {
    const sleeper = ['-e', 'setTimeout(() => {}, 30000)'];
    const later = new AbortController();
    const running = runProcess(process.execPath, sleeper, { signal: later.signal });
    setTimeout(() => later.abort(), 100);
    for (const result of [await running, await runProcess(process.execPath, sleeper, { signal: AbortSignal.abort() })]) {
      assert.notEqual(result.code, 0);
      assert.equal(result.timedOut, false);
      assert.ok(result.elapsedMs < 20000, `${result.elapsedMs} ms`);
    }
  });

  test('runTool places the prefix args before the arguments, as a *_PREFIX_ARGS override does', async () => {
    const env = { [ENV_VAR]: process.execPath, [`${ENV_VAR}_PREFIX_ARGS`]: JSON.stringify(['-e', 'process.stdout.write(process.argv.slice(1).join("|"))']) };
    const tool = await resolveBinary({ env }, 't', ENV_VAR);
    const result = await runTool(tool, ['a', 'b']);
    assert.equal(result.code, 0);
    assert.equal(result.stdout, 'a|b');
  });
});

describe('versionParts', () => {
  test('reads major.minor.patch from the start, ignoring a suffix', () => {
    assert.deepEqual(versionParts('1.2.3-beta.1'), { major: '1', minor: '2', patch: '3' });
  });

  test('rejects a version without three numbers', () => {
    assert.throws(() => versionParts('1.2'), /major\.minor\.patch/);
  });
});
