import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { NameError, layout, repoLayout, repoRoot, resolveHome } from '../lib/paths.mjs';

const abs = (...parts) => path.resolve(path.sep, ...parts);

test('resolveHome: --home beats SYNBLAST_HOME beats ~/.synblast', () => {
  const env = { SYNBLAST_HOME: abs('from-env') };
  assert.equal(resolveHome({ home: abs('from-flag'), env }), abs('from-flag'));
  assert.equal(resolveHome({ env }), abs('from-env'));
  assert.equal(resolveHome({ env: {} }), path.join(os.homedir(), '.synblast'));
});

test('resolveHome resolves every source against cwd and returns an absolute path', () => {
  const cwd = abs('work');
  assert.equal(resolveHome({ home: 'rel/home', env: {}, cwd }), path.join(cwd, 'rel', 'home'));
  assert.equal(resolveHome({ env: { SYNBLAST_HOME: 'rel' }, cwd }), path.join(cwd, 'rel'));
  assert.equal(resolveHome({ env: {}, cwd }), path.join(os.homedir(), '.synblast'));
  assert.ok(path.isAbsolute(resolveHome({ home: 'rel', env: {} })));
});

test('layout gives the documented home paths', () => {
  const home = abs('h');
  const l = layout(home);
  assert.deepEqual(
    { home: l.home, tools: l.tools, cache: l.cache },
    { home, tools: path.join(home, 'tools'), cache: path.join(home, 'cache') },
  );
  assert.equal(l.tool('open-watcom', '2.0'), path.join(home, 'tools', 'open-watcom', '2.0'));
});

test('layout rejects unsafe names with a NameError that says what and why', () => {
  const l = layout(abs('h'));
  const bad = [
    [() => l.tool('..', '1'), /invalid tool name "\.\."/],
    [() => l.tool('a/b', '1'), /invalid tool name "a\/b"/],
    [() => l.tool('demo', '../x'), /invalid version name/],
    [() => l.tool('', '1'), /invalid tool name/],
    [() => l.tool('trailing.', '1'), /do not end with/],
    [() => l.tool('trailing ', '1'), /invalid tool name/],
    [() => l.tool('.hidden', '1'), /invalid tool name/],
    [() => l.tool('CON', '1'), /reserved Windows device name/],
    [() => l.tool('nul.txt', '1'), /reserved Windows device name/],
    [() => l.tool('demo', 'com1'), /reserved Windows device name/],
    [() => l.tool('lpt9', '1'), /reserved Windows device name/],
  ];
  for (const [fn, message] of bad) {
    assert.throws(fn, (err) => err instanceof NameError && message.test(err.message), String(message));
  }
  assert.equal(l.tool('console', '1'), path.join(abs('h'), 'tools', 'console', '1'));
});

test('layout does not create folders', () => {
  const home = path.join(os.tmpdir(), `synblast-never-created-${process.pid}`);
  layout(home).tool('x', '1');
  assert.equal(fs.existsSync(home), false);
});

test('repoRoot contains tools/synblast.mjs', () => {
  assert.ok(fs.existsSync(path.join(repoRoot(), 'tools', 'synblast.mjs')));
});

test('repoLayout gives the documented repo paths', () => {
  const root = abs('r');
  assert.deepEqual(repoLayout(root), {
    root,
    src: path.join(root, 'src'),
    targets: path.join(root, 'src', 'targets.json'),
    build: path.join(root, 'build'),
    site: path.join(root, 'site'),
    siteBuild: path.join(root, 'build', 'site'),
    env: path.join(root, 'env'),
    manifest: path.join(root, 'env', 'manifest.json'),
    toolsTest: path.join(root, 'tools', 'test'),
  });
  assert.equal(repoLayout().root, repoRoot());
});
