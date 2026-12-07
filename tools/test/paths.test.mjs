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

test('layout gives the lab paths and keeps them under the home', () => {
  const home = abs('h');
  const l = layout(home);
  const at = (...parts) => path.join(home, ...parts);
  assert.equal(l.kept, at('kept'));
  assert.deepEqual(l.media, { dir: at('media'), msdos622: at('media', 'msdos622') });
  assert.equal(l.box86, at('86box'));
  assert.equal(l.globalCfg, at('86box', '86box_global.cfg'));
  assert.deepEqual(
    { dir: l.seed.dir, cImg: l.seed.cImg, meta: l.seed.meta, nvr: l.seed.nvr('bios.nvr') },
    { dir: at('seed'), cImg: at('seed', 'c.img'), meta: at('seed', 'meta.json'), nvr: at('seed', 'nvr', 'bios.nvr') },
  );
  assert.equal(l.vms, at('vms'));
  assert.deepEqual(l.vm('lab'), {
    dir: at('vms', 'lab'),
    cfg: at('vms', 'lab', '86box.cfg'),
    cImg: at('vms', 'lab', 'c.img'),
    dImg: at('vms', 'lab', 'd.img'),
    nvr: at('vms', 'lab', 'nvr'),
    floppy: at('vms', 'lab', 'floppy'),
    pid: at('vms', 'lab', 'synblast.pid'),
  });
  assert.equal(l.baselines, at('baselines'));
  assert.deepEqual(l.baseline('clean'), {
    dir: at('baselines', 'clean'),
    cImg: at('baselines', 'clean', 'c.img'),
    nvr: at('baselines', 'clean', 'nvr'),
    meta: at('baselines', 'clean', 'meta.json'),
  });
  assert.equal(l.runs, at('runs'));
  assert.equal(l.run('r1'), at('runs', 'r1'));
});

test('layout checks the names of seeds, machines, baselines and runs', () => {
  const l = layout(abs('h'));
  const bad = [
    [() => l.seed.nvr('../x'), /invalid nvr source name/],
    [() => l.vm('a/b'), /invalid vm name/],
    [() => l.vm('..'), /invalid vm name/],
    [() => l.baseline('nul'), /reserved Windows device name/],
    [() => l.baseline(''), /invalid baseline name/],
    [() => l.run('x\\y'), /invalid run name/],
    [() => l.run('run.'), /invalid run name/],
  ];
  for (const [fn, message] of bad) {
    assert.throws(fn, (err) => err instanceof NameError && message.test(err.message), String(message));
  }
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
    profiles: path.join(root, 'env', 'profiles'),
    dos: path.join(root, 'env', 'dos'),
    manifest: path.join(root, 'env', 'manifest.json'),
    toolsTest: path.join(root, 'tools', 'test'),
    screens: path.join(root, 'tests', 'screens'),
  });
  assert.equal(repoLayout().root, repoRoot());
});
