import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { layout } from '../lib/paths.mjs';
import { makeTempDir, removeDir } from './helpers.mjs';
import { fakeMidiEnv } from './vmenv.mjs';
import { runSynblastAsync, serve, testManifest } from './serve.mjs';
import { makeZip } from './zipfixture.mjs';

const mainZip = makeZip([{ name: 'pkg/tool.cmd', data: 'x' }]);
const extraZip = makeZip([{ name: 'x.txt', data: 'extra' }]);

let server;
let tmp;
let home;
let env;

// Never the real PowerShell helper: a fake that reports no SYNBLAST port unless a test says otherwise.
const midiEnv = (extra) => fakeMidiEnv(extra);

before(async () => {
  server = await serve({ '/demo.zip': mainZip, '/extra.zip': extraZip });
});
after(() => server.close());
beforeEach(() => {
  tmp = makeTempDir('synblast-envcheck-');
  home = path.join(tmp, 'fresh', 'home');
  env = { SYNBLAST_HOME: home, ...midiEnv() };
});
afterEach(() => removeDir(tmp));

function useManifest(manifest) {
  const file = path.join(tmp, 'manifest.json');
  fs.writeFileSync(file, JSON.stringify(manifest));
  env = { SYNBLAST_HOME: home, SYNBLAST_MANIFEST: file, ...midiEnv() };
}

const check = (...args) => runSynblastAsync(['env', 'check', ...args], { env });
const byName = (result) => Object.fromEntries(JSON.parse(result.stdout).data.checks.map((c) => [c.name, c]));

describe('env check', () => {
  test('a fresh home with the real manifest exits 0 and creates the home', async () => {
    env = { SYNBLAST_HOME: home, SYNBLAST_MANIFEST: undefined, ...midiEnv() };
    const result = await check();
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /STATUS\s+CHECK\s+DETAIL/);
    assert.equal(fs.existsSync(home), true);
    assert.deepEqual(fs.readdirSync(home), [], 'the write probe is cleaned up');

    const checks = byName(await check('--json'));
    assert.equal(checks.node.status, 'ok');
    assert.equal(checks.manifest.status, 'ok');
    assert.equal(checks['home writable'].status, 'ok');
    assert.ok(['ok', 'warn'].includes(checks['free space'].status));
    assert.equal(checks['tool open-watcom'].status, 'info');
    assert.equal(checks['tool open-watcom'].detail, 'not fetched');
  });

  test('--json is one envelope with data.checks', async () => {
    useManifest(testManifest({ base: server.base, zip: mainZip, extraZip }));
    const result = await check('--json');
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout.trim().split('\n').length, 1);
    const body = JSON.parse(result.stdout);
    assert.equal(body.ok, true);
    assert.ok(body.data.checks.every((c) => ['ok', 'warn', 'fail', 'info'].includes(c.status)));
    const checks = byName(result);
    assert.match(checks['tool sys'].detail, /found/);
    assert.equal(checks['tool sys'].status, 'ok');
  });

  test('a fetched tool is re-hashed against the manifest', async () => {
    useManifest(testManifest({ base: server.base, zip: mainZip, extraZip }));
    assert.equal((await runSynblastAsync(['tool', 'fetch', 'demo'], { env })).code, 0);
    assert.equal(byName(await check('--json'))['tool demo'].status, 'ok');

    const cache = path.join(layout(home).cache, 'demo.zip');
    fs.writeFileSync(cache, 'corrupt');
    const bad = await check('--json');
    assert.equal(bad.code, 1);
    const body = JSON.parse(bad.stdout);
    assert.equal(body.ok, false);
    assert.equal(byName(bad)['tool demo'].status, 'fail');
    const human = await check();
    assert.equal(human.code, 1);
    assert.match(human.stdout, /fail\s+tool demo/, 'the table is still printed on failure');

    fs.rmSync(cache);
    const cleared = await check('--json');
    assert.equal(cleared.code, 0, cleared.stderr);
    assert.match(byName(cleared)['tool demo'].detail, /cache cleared/);
    assert.equal(byName(cleared)['tool demo'].status, 'info');
  });

  test('a keep tool gets a kept line: info, then ok, then warn when the copy no longer matches', async () => {
    const manifest = testManifest({ base: server.base, zip: mainZip, extraZip });
    manifest.tools.demo.keep = true;
    useManifest(manifest);
    const before = byName(await check('--json'));
    assert.equal(before['kept sys'], undefined, 'tools without keep get no line');
    assert.deepEqual([before['kept demo'].status, before['kept demo'].detail], ['info', 'no kept copy yet']);

    assert.equal((await runSynblastAsync(['tool', 'fetch', 'demo'], { env })).code, 0);
    const ok = byName(await check('--json'))['kept demo'];
    assert.deepEqual([ok.status, ok.detail], ['ok', 'kept copy matches the pin']);

    fs.writeFileSync(path.join(layout(home).kept, 'demo.zip'), 'corrupt');
    const result = await check('--json');
    assert.equal(result.code, 0, 'a bad kept copy warns but does not fail');
    const warn = byName(result)['kept demo'];
    assert.equal(warn.status, 'warn');
    assert.match(warn.detail, /does not match the pin/);
  });

  test('an old system tool is a warning, not a failure', async () => {
    useManifest(testManifest({ base: server.base, zip: mainZip, extraZip, sysMinVersion: '999.0' }));
    const result = await check('--json');
    assert.equal(result.code, 0, result.stderr);
    assert.equal(byName(result)['tool sys'].status, 'warn');
  });

  test('an unreadable manifest fails', async () => {
    env = { SYNBLAST_HOME: home, SYNBLAST_MANIFEST: path.join(tmp, 'missing.json'), ...midiEnv() };
    const result = await check('--json');
    assert.equal(result.code, 1);
    const checks = byName(result);
    assert.equal(checks.manifest.status, 'fail');
    assert.equal(checks.node.status, 'ok');
    assert.equal(Object.keys(checks).some((name) => name.startsWith('tool ')), false);
  });

  test('an unwritable home fails', async () => {
    const blocker = path.join(tmp, 'file');
    fs.writeFileSync(blocker, 'x');
    env = { SYNBLAST_HOME: path.join(blocker, 'home'), SYNBLAST_MANIFEST: undefined, ...midiEnv() };
    const result = await check('--json');
    assert.equal(result.code, 1);
    assert.equal(byName(result)['home writable'].status, 'fail');
  });

  test('the midi helper and cable: warn with the fix when the lab port is missing, ok when both sides have it', async () => {
    const warned = await check('--json');
    assert.equal(warned.code, 0, warned.stderr);
    let checks = byName(warned);
    assert.equal(checks['midi helper'].status, 'ok');
    assert.equal(checks['midi cable'].status, 'warn');
    assert.match(checks['midi cable'].detail, /Install loopMIDI .* add a port named SYNBLAST\./);

    const both = JSON.stringify(['ARTURIA MIDI In', 'SYNBLAST']);
    env = { ...env, ...midiEnv({ FAKEMIDI_INPUTS: both, FAKEMIDI_OUTPUTS: both }) };
    checks = byName(await check('--json'));
    assert.equal(checks['midi cable'].status, 'ok');

    env = { ...env, ...midiEnv({ FAKEMIDI_INPUTS: both, FAKEMIDI_OUTPUTS: '["ARTURIA MIDI Out"]' }) };
    assert.equal(byName(await check('--json'))['midi cable'].status, 'warn', 'an input alone is not a cable');
  });

  test('a helper that cannot run is a warning, not a failure', async () => {
    env = { ...env, SYNBLAST_MIDI_HELPER: path.join(tmp, 'no-such-helper') };
    const result = await check('--json');
    assert.equal(result.code, 0, result.stderr);
    const checks = byName(result);
    assert.equal(checks['midi helper'].status, 'warn');
    assert.equal(checks['midi cable'].status, 'warn');
  });
});
