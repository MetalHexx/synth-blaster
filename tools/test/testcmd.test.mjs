import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { repoLayout } from '../lib/paths.mjs';
import { makeTempDir, removeDir, runSynblast } from './helpers.mjs';

const FAKE_DOSBOX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fakedosbox.mjs');

/** A repo root of its own: the real `package.json` and, unless `built` is false, a stand-in program. */
function withRepo(fn, { built = true } = {}) {
  const root = makeTempDir('synblast-testrun-');
  try {
    fs.copyFileSync(path.join(repoLayout().root, 'package.json'), path.join(root, 'package.json'));
    if (built) {
      fs.mkdirSync(path.join(root, 'build'));
      fs.writeFileSync(path.join(root, 'build', 'SYNBLAST.EXE'), 'program');
    }
    return fn(root);
  } finally {
    removeDir(root);
  }
}

/** `test run --suite dos` on the repo `root`, with the fake in DOSBox-X's place. */
const runDos = (root, env = {}, extra = []) =>
  runSynblast(['test', 'run', '--suite', 'dos', ...extra], {
    env: {
      SYNBLAST_REPO_ROOT: root,
      SYNBLAST_DOSBOX: process.execPath,
      SYNBLAST_DOSBOX_PREFIX_ARGS: JSON.stringify([FAKE_DOSBOX]),
      FAKEDOSBOX_SCRIPT: 'pass',
      FAKEDOSBOX_OUT: undefined,
      ...env,
    },
  });

describe('test list', () => {
  test('lists the tools suite with its runner and a file count, then the dos suite', () => {
    const result = runSynblast(['test', 'list', '--json']);
    assert.equal(result.code, 0, result.stderr);
    const { suites } = JSON.parse(result.stdout).data;
    assert.deepEqual(
      suites.map((s) => s.suite),
      ['tools', 'dos'],
    );
    assert.ok(suites[0].files >= 1);
    assert.match(suites[0].runs, /node --test/);
    assert.equal(suites[1].files, null);
    assert.match(suites[1].runs, /DOSBox-X, 4 cases \(Windows only\)/);
  });

  test('counts the test files under the repo root it is given', () => {
    const root = makeTempDir('synblast-list-');
    try {
      const empty = runSynblast(['test', 'list', '--json'], { env: { SYNBLAST_REPO_ROOT: root } });
      assert.equal(JSON.parse(empty.stdout).data.suites[0].files, 0);
    } finally {
      removeDir(root);
    }
  });

  test('prints a table in human output', () => {
    const result = runSynblast(['test', 'list']);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /^suite\s+files\s+runs/m);
    assert.match(result.stdout, /^tools\s/m);
    assert.match(result.stdout, /^dos\s+-\s+SYNBLAST\.EXE/m);
  });
});

describe('test run', () => {
  test('--suite only accepts a known suite', () => {
    const result = runSynblast(['test', 'run', '--suite', 'nope']);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /one of: tools, dos/);
  });

  test('help names both suites, and that dos is Windows only', () => {
    const result = runSynblast(['test', 'run', '--help']);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /synblast test run --suite dos/);
    assert.match(result.stdout, /Windows only/);
  });

  test('the tools suite is refused inside a node test (recursion guard)', () => {
    const root = makeTempDir('synblast-guard-tests-');
    try {
      const result = runSynblast(['test', 'run', '--suite', 'tools'], {
        env: { NODE_TEST_CONTEXT: 'child-v8', SYNBLAST_REPO_ROOT: root },
      });
      assert.equal(result.code, 1);
      assert.match(result.stderr, /recursion guard/);
    } finally {
      removeDir(root);
    }
  });
});

describe('test run --suite dos, with a fake DOSBox-X', () => {
  test('passes, naming each case', () => {
    withRepo((root) => {
      const result = runDos(root);
      assert.equal(result.code, 0, result.stderr);
      for (const name of ['help', 'engine', 'refuse-opl2', 'refuse-mpu']) assert.match(result.stdout, new RegExp(`ok: ${name}: `));
      assert.match(result.stdout, /ok: dos tests passed/);
    });
  });

  test('--json gives the suite and its cases in one envelope', () => {
    withRepo((root) => {
      const result = runDos(root, {}, ['--json']);
      assert.equal(result.code, 0, result.stderr);
      const [suite] = JSON.parse(result.stdout).data.suites;
      assert.deepEqual([suite.suite, suite.ok, suite.tests, suite.pass, suite.fail], ['dos', true, 4, 4, 0]);
      assert.equal(suite.cases.length, 4);
    });
  });

  test('a failed case exits 1 and is named', () => {
    withRepo((root) => {
      const result = runDos(root, { FAKEDOSBOX_SCRIPT: 'stuck@engine' });
      assert.equal(result.code, 1);
      assert.match(result.stderr, /dos tests failed: engine/);
      assert.match(result.stderr, /test suite failed: dos/);
      assert.match(result.stdout, /ok: refuse-mpu: /);
    });
  });

  test('without a built program it says to build first', () => {
    withRepo(
      (root) => {
        const result = runDos(root);
        assert.equal(result.code, 1);
        assert.match(result.stderr, /build\/SYNBLAST\.EXE is missing/);
        assert.match(result.stderr, /synblast build run/);
      },
      { built: false },
    );
  });

  test('without the override and with nothing fetched it says how to fetch', { skip: process.platform !== 'win32' }, () => {
    withRepo((root) => {
      const env = { SYNBLAST_DOSBOX: undefined, SYNBLAST_DOSBOX_PREFIX_ARGS: undefined, SYNBLAST_MANIFEST: repoLayout().manifest };
      const result = runDos(root, env);
      assert.equal(result.code, 1);
      assert.match(result.stderr, /dosbox-x .* is not fetched/);
      assert.match(result.stderr, /synblast tool fetch dosbox-x/);
    });
  });

  test('off Windows it is refused without the override', { skip: process.platform === 'win32' }, () => {
    withRepo((root) => {
      const result = runDos(root, { SYNBLAST_DOSBOX: undefined, SYNBLAST_DOSBOX_PREFIX_ARGS: undefined });
      assert.equal(result.code, 1);
      assert.match(result.stderr, /Windows only/);
    });
  });
});
