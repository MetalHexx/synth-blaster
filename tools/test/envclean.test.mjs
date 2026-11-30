import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { repoRoot } from '../lib/paths.mjs';
import { alive, seedEnv, snapshotTree, waitFor, writeFile } from './vmenv.mjs';

let s;
beforeEach(() => {
  s = seedEnv('synblast-envclean-');
  for (const dir of ['cache', 'runs', '86box', 'kept', 'baselines', 'media']) writeFile(path.join(s.home, dir, 'marker.txt'), dir);
  writeFile(path.join(s.home, 'notes.txt'), 'not ours');
});
afterEach(() => s.cleanup());

const present = () => fs.readdirSync(s.home).sort();

describe('env clean', () => {
  test('the verb describes itself and its options', () => {
    const help = s.synblast('env', 'clean', '--help');
    assert.equal(help.code, 0, help.stderr);
    assert.match(help.stdout, /Usage: synblast env clean/);
    for (const flag of ['--all', '--preview', '--yes']) assert.match(help.stdout, new RegExp(flag));
  });

  test('deletes the known entries and keeps kept/, seed/, baselines/ and media/, and leaves unknown entries alone', () => {
    const result = s.synblast('env', 'clean', '--yes');
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(present(), ['baselines', 'kept', 'media', 'notes.txt', 'seed']);
    assert.equal(fs.readFileSync(path.join(s.home, 'media', 'marker.txt'), 'utf8'), 'media');
    assert.equal(fs.readFileSync(path.join(s.home, 'kept', 'marker.txt'), 'utf8'), 'kept');
    assert.equal(fs.readFileSync(path.join(s.home, 'baselines', 'marker.txt'), 'utf8'), 'baselines');
    assert.ok(fs.existsSync(s.paths.seed.cImg));
  });

  test('--all also deletes seed/, baselines/ and media/, but never kept/', () => {
    const result = s.synblast('env', 'clean', '--all', '--yes');
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(present(), ['kept', 'notes.txt']);
    assert.equal(fs.readFileSync(path.join(s.home, 'kept', 'marker.txt'), 'utf8'), 'kept');
  });

  test('--preview changes nothing, with or without --all', () => {
    const before = snapshotTree(s.home);
    const plain = s.synblast('env', 'clean', '--preview');
    assert.equal(plain.code, 0, plain.stderr);
    assert.match(plain.stdout, /would delete/);
    assert.deepEqual(snapshotTree(s.home), before);

    assert.match(plain.stdout, /media\s.*kept \(use --all\)/);
    const all = s.synblast('env', 'clean', '--all', '--preview');
    assert.equal(all.code, 0);
    assert.match(all.stdout, /media\s.*delete/);
    assert.deepEqual(snapshotTree(s.home), before);
  });

  test('refuses while a machine runs, deleting nothing, and cleans once it is stopped', async () => {
    assert.equal(s.synblast('vm', 'create', 'sb15-msdos').code, 0);
    assert.equal(s.synblast('vm', 'run', 'sb15-msdos').code, 0);
    await s.fakeRecord();
    const before = snapshotTree(s.home);

    for (const args of [['--yes'], ['--preview']]) {
      const result = s.synblast('env', 'clean', ...args);
      assert.equal(result.code, 1, args.join(' '));
      assert.match(result.stderr, /sb15-msdos is running\. Quit 86Box first\./, args.join(' '));
    }
    assert.deepEqual(snapshotTree(s.home), before);

    const { pid } = JSON.parse(fs.readFileSync(s.paths.vm('sb15-msdos').pid, 'utf8'));
    process.kill(pid);
    await waitFor(() => !alive(pid), { what: 'the fake to exit' });
    assert.equal(s.synblast('env', 'clean', '--yes').code, 0);
    assert.equal(fs.existsSync(path.join(s.home, 'vms')), false);
  });

  test('refuses a home folder that holds the repo, even with --preview', () => {
    const result = s.synblast('env', 'clean', '--preview', '--home', path.dirname(repoRoot()));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /refusing to clean/);
  });
});
