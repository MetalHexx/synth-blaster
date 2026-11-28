import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { makeTempDir, removeDir, runSynblast } from './helpers.mjs';

describe('test list', () => {
  test('lists the tools suite with its runner and a file count', () => {
    const result = runSynblast(['test', 'list', '--json']);
    assert.equal(result.code, 0, result.stderr);
    const { suites } = JSON.parse(result.stdout).data;
    assert.deepEqual(
      suites.map((s) => s.suite),
      ['tools'],
    );
    assert.ok(suites[0].files >= 1);
    assert.match(suites[0].runs, /node --test/);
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
  });
});

describe('test run', () => {
  test('--suite only accepts a known suite', () => {
    const result = runSynblast(['test', 'run', '--suite', 'nope']);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /one of: tools/);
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
