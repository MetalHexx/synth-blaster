import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { sha256Buffer } from '../lib/download.mjs';
import { layout } from '../lib/paths.mjs';
import { makeTempDir, removeDir, runSynblast } from './helpers.mjs';
import { runSynblastAsync, serve, testManifest } from './serve.mjs';
import { makeZip } from './zipfixture.mjs';

const mainZip = makeZip([
  { name: 'pkg', dir: true },
  { name: 'pkg/tool.cmd', data: 'echo tool', method: 8 },
  { name: 'pkg/data/one.txt', data: 'one' },
  { name: 'pkg/data/two.txt', data: 'two', method: 8 },
]);
const extraZip = makeZip([{ name: 'x.txt', data: 'extra' }]);

const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

/** True when the host tar can write a .tar.xz, which the tar.xz fixtures need. */
function tarCanWriteXz() {
  const dir = makeTempDir('synblast-tarprobe-');
  try {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
    execFileSync(TAR, ['-cJf', path.join(dir, 'a.tar.xz'), '-C', dir, 'a.txt'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  } finally {
    removeDir(dir);
  }
}

let server;
let tmp;
let home;
let env;

before(async () => {
  server = await serve({ '/demo.zip': mainZip, '/extra.zip': extraZip });
});
after(() => server.close());
beforeEach(() => {
  server.hits.length = 0;
  tmp = makeTempDir('synblast-tool-');
  home = path.join(tmp, 'home');
  useManifest(testManifest({ base: server.base, zip: mainZip, extraZip }));
});
afterEach(() => removeDir(tmp));

function useManifest(manifest) {
  const file = path.join(tmp, 'manifest.json');
  fs.writeFileSync(file, JSON.stringify(manifest));
  env = { SYNBLAST_HOME: home, SYNBLAST_MANIFEST: file };
}

const synblast = (...args) => runSynblastAsync(args, { env });
const toolDir = (name, version) => layout(home).tool(name, version);
const envelope = (result) => JSON.parse(result.stdout.trim());

describe('kept downloads', () => {
  const keepManifest = (url) => {
    const manifest = testManifest({ base: server.base, zip: mainZip, extraZip });
    manifest.tools.demo.keep = true;
    if (url) Object.assign(manifest.tools.demo.platforms.any, { url, file: 'demo.zip' });
    useManifest(manifest);
  };
  const demoRow = (result) => envelope(result).data.tools.find((t) => t.name === 'demo');

  test('fetch fills kept/, list shows it, and --force installs from it when the download is gone', async () => {
    keepManifest();
    assert.equal(demoRow(await synblast('tool', 'list', '--json')).kept, 'no');
    assert.equal((await synblast('tool', 'fetch', 'demo')).code, 0);
    assert.deepEqual(fs.readdirSync(layout(home).kept), ['demo.zip']);
    assert.equal(demoRow(await synblast('tool', 'list', '--json')).kept, 'kept');

    fs.rmSync(layout(home).cache, { recursive: true });
    keepManifest(`${server.base}/gone.zip`);
    const forced = await synblast('tool', 'fetch', 'demo', '--force', '--json');
    assert.equal(forced.code, 0, forced.stdout + forced.stderr);
    assert.match(demoRow(forced).message, /kept copy/);
    assert.match(forced.stderr, /warning:.*HTTP 404/);
    assert.equal((await synblast('tool', 'verify', 'demo')).code, 0);
  });

  test('fetching an already fetched tool puts a missing kept copy back', async () => {
    keepManifest();
    assert.equal((await synblast('tool', 'fetch', 'demo')).code, 0);
    fs.rmSync(layout(home).kept, { recursive: true });
    const again = await synblast('tool', 'fetch', 'demo', '--json');
    assert.equal(demoRow(again).status, 'already fetched');
    assert.deepEqual(fs.readdirSync(layout(home).kept), ['demo.zip']);
  });

  test('a kept copy with the wrong hash is refused and the failure points at kept/', async () => {
    keepManifest(`${server.base}/gone.zip`);
    fs.mkdirSync(layout(home).kept, { recursive: true });
    fs.writeFileSync(path.join(layout(home).kept, 'demo.zip'), 'tampered');
    const result = await synblast('tool', 'fetch', 'demo', '--json');
    assert.equal(result.code, 1);
    const body = envelope(result);
    assert.match(body.error.message, /HTTP 404/);
    assert.ok(body.error.message.includes(layout(home).kept), body.error.message);
    assert.equal(fs.existsSync(toolDir('demo', '1.0')), false);
    assert.equal(fs.readFileSync(path.join(layout(home).kept, 'demo.zip'), 'utf8'), 'tampered');
  });
});

describe('tool fetch / list / verify', () => {
  test('fetch, list and verify work end to end', async () => {
    let list = envelope(await synblast('tool', 'list', '--json'));
    const byName = (data) => Object.fromEntries(data.tools.map((t) => [t.name, t]));
    assert.equal(byName(list.data)['demo'].state, 'not fetched');
    assert.match(byName(list.data).sys.state, /^found v\d/);
    assert.equal(byName(list.data).extra.onDemand, true);

    const fetched = await synblast('tool', 'fetch');
    assert.equal(fetched.code, 0, fetched.stderr);
    assert.match(fetched.stdout, /demo\s+1\.0\s+fetched/);
    assert.deepEqual(server.hits, ['/demo.zip'], 'on-demand tools are not fetched by default');

    const dir = toolDir('demo', '1.0');
    assert.equal(fs.readFileSync(path.join(dir, 'tool.cmd'), 'utf8'), 'echo tool');
    assert.equal(fs.readFileSync(path.join(dir, 'data', 'two.txt'), 'utf8'), 'two');
    const record = JSON.parse(fs.readFileSync(path.join(dir, '.synblast-tool.json'), 'utf8'));
    assert.equal(record.name, 'demo');
    assert.equal(record.url, `${server.base}/demo.zip`);
    assert.deepEqual(Object.keys(record.files).sort(), ['data/one.txt', 'data/two.txt', 'tool.cmd']);
    assert.ok(record.fetchedAt);

    list = envelope(await synblast('tool', 'list', '--json'));
    assert.equal(byName(list.data)['demo'].state, 'fetched');
    assert.equal(byName(list.data).extra.state, 'not fetched');

    const verified = await synblast('tool', 'verify');
    assert.equal(verified.code, 0, verified.stderr);
    assert.match(verified.stdout, /verified/);
    assert.match(verified.stdout, /not fetched/);
  });

  test('a second fetch is skipped; --force re-downloads and restores modified files', async () => {
    await synblast('tool', 'fetch');
    const again = await synblast('tool', 'fetch', '--json');
    assert.equal(envelope(again).data.tools.find((t) => t.name === 'demo').status, 'already fetched');

    fs.writeFileSync(path.join(toolDir('demo', '1.0'), 'tool.cmd'), 'changed');
    const forced = await synblast('tool', 'fetch', 'demo', '--force');
    assert.equal(forced.code, 0, forced.stdout + forced.stderr);
    assert.equal(server.hits.length, 2, '--force re-downloads');
    assert.equal(fs.readFileSync(path.join(toolDir('demo', '1.0'), 'tool.cmd'), 'utf8'), 'echo tool');
  });

  test('a cached download is reused when the tool folder is wiped', async () => {
    await synblast('tool', 'fetch', 'demo');
    fs.rmSync(toolDir('demo', '1.0'), { recursive: true });
    const again = await synblast('tool', 'fetch', 'demo');
    assert.equal(again.code, 0, again.stderr);
    assert.equal(server.hits.length, 1);
    assert.equal(fs.existsSync(path.join(toolDir('demo', '1.0'), 'tool.cmd')), true);
  });

  test('an on-demand tool can be fetched by name', async () => {
    const result = await synblast('tool', 'fetch', 'extra');
    assert.equal(result.code, 0, result.stderr);
    assert.equal(fs.readFileSync(path.join(toolDir('extra', '2.0'), 'x.txt'), 'utf8'), 'extra');
  });

  test('verify fails on a modified, a missing and an extra file', async () => {
    await synblast('tool', 'fetch', 'demo');
    const dir = toolDir('demo', '1.0');
    fs.writeFileSync(path.join(dir, 'tool.cmd'), 'tampered');
    fs.rmSync(path.join(dir, 'data', 'one.txt'));
    fs.writeFileSync(path.join(dir, 'data', 'new.txt'), 'new');

    const result = await synblast('tool', 'verify', 'demo');
    assert.equal(result.code, 1);
    assert.match(result.stderr, /modified: tool\.cmd/);
    assert.match(result.stderr, /missing: data\/one\.txt/);
    assert.match(result.stderr, /extra: data\/new\.txt/);

    const json = envelope(await synblast('tool', 'verify', 'demo', '--json'));
    assert.equal(json.ok, false);
    assert.equal(json.data.tools[0].problems.length, 3);

    assert.equal((await synblast('tool', 'fetch', 'demo', '--force')).code, 0);
    assert.equal((await synblast('tool', 'verify')).code, 0);
  });

  test('verify fails when the cached download no longer matches the manifest', async () => {
    await synblast('tool', 'fetch', 'demo');
    fs.writeFileSync(path.join(layout(home).cache, 'demo.zip'), 'rotten');
    const result = await synblast('tool', 'verify', 'demo');
    assert.equal(result.code, 1);
    assert.match(result.stderr, /cached download demo\.zip/);
  });

  test('--json prints exactly one envelope on stdout', async () => {
    const result = await synblast('tool', 'fetch', '--json');
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout.trim().split('\n').length, 1);
    const body = envelope(result);
    assert.equal(body.ok, true);
    assert.deepEqual(body.data.tools.map((t) => t.status), ['fetched', 'found']);
  });

  test('a wrong pinned hash fails, names the URL and installs nothing', async () => {
    useManifest(testManifest({ base: server.base, zip: mainZip, extraZip, zipSha256: 'b'.repeat(64) }));
    const result = await synblast('tool', 'fetch', 'demo', '--json');
    assert.equal(result.code, 1);
    const body = envelope(result);
    assert.equal(body.ok, false);
    assert.match(body.error.message, /SHA-256 mismatch/);
    assert.ok(body.error.message.includes(`${server.base}/demo.zip`));
    assert.equal(fs.existsSync(toolDir('demo', '1.0')), false);
    assert.deepEqual(fs.readdirSync(layout(home).cache), []);
  });

  test('a missing or old system tool is a warning, not a failure', async () => {
    useManifest(testManifest({ base: server.base, zip: mainZip, extraZip, sysMinVersion: '999.0' }));
    const result = await synblast('tool', 'fetch', 'sys', '--json');
    assert.equal(result.code, 0, result.stderr);
    const body = envelope(result);
    assert.equal(body.data.tools[0].status, 'warning');
    assert.match(body.data.tools[0].message, /install node/);
    assert.equal(body.data.warnings, 1);
  });

  test('a tool with no build for this host is skipped with a warning', async () => {
    const manifest = testManifest({ base: server.base, zip: mainZip, extraZip });
    manifest.tools['demo'].platforms = { 'nowhere-x1': manifest.tools['demo'].platforms.any };
    useManifest(manifest);
    const fetched = envelope(await synblast('tool', 'fetch', 'demo', '--json'));
    assert.equal(fetched.data.tools[0].status, 'unsupported');
    const list = envelope(await synblast('tool', 'list', '--json'));
    assert.equal(list.data.tools.find((t) => t.name === 'demo').strategy, 'unsupported');
  });

  test('an unknown tool name is a usage error', () => {
    const result = runSynblast(['tool', 'fetch', 'nope'], { env });
    assert.equal(result.code, 2);
    assert.match(result.stderr, /unknown tool 'nope'/);
  });

  test('a failed --force re-fetch keeps the old install and does not skip the other tools', async () => {
    assert.equal((await synblast('tool', 'fetch', 'demo')).code, 0);
    const dir = toolDir('demo', '1.0');
    const hostile = makeZip([{ name: 'pkg/tool.cmd', data: 'new' }, { name: 'pkg/../../evil.txt', data: 'evil' }]);
    const evil = await serve({ '/demo.zip': hostile, '/extra.zip': extraZip });
    try {
      useManifest(testManifest({ base: evil.base, zip: hostile, extraZip }));
      const result = await synblast('tool', 'fetch', '--force', '--json');
      assert.equal(result.code, 1);
      const body = envelope(result);
      assert.deepEqual(body.data.tools.map((t) => t.status), ['failed', 'found']);
      assert.equal(fs.readFileSync(path.join(dir, 'tool.cmd'), 'utf8'), 'echo tool');
      assert.equal(fs.existsSync(path.join(dir, '.synblast-tool.json')), true);
      assert.deepEqual(fs.readdirSync(path.dirname(dir)), ['1.0'], 'no staging folder is left behind');
    } finally {
      await evil.close();
    }
  });

  describe('AppImage tools', { skip: process.platform !== 'linux' }, () => {
    const appImage = (body) => Buffer.from(`#!/bin/sh\n${body}\n`);
    const good = appImage(`if [ "$1" = "--appimage-extract" ]; then
  mkdir -p squashfs-root/usr/bin
  printf '#!/bin/sh\\necho hi\\n' > squashfs-root/usr/bin/app
  chmod 755 squashfs-root/usr/bin/app
  ln -s usr/bin/app squashfs-root/AppRun
  exit 0
fi
exit 3`);
    const broken = appImage('echo "squashfs is damaged" >&2\nexit 3');

    const manifestFor = (base, bytes) => ({
      schema: 1,
      tools: {
        box: {
          version: '1.0',
          description: 'appimage tool',
          platforms: {
            any: { url: `${base}/Box.AppImage`, sha256: sha256Buffer(bytes), archive: 'appimage', bin: 'squashfs-root/AppRun' },
          },
        },
      },
    });

    test('is copied, extracted in place, hashed, and verifies; a failing extractor reports stderr and keeps it', async () => {
      const ok = await serve({ '/Box.AppImage': good });
      const bad = await serve({ '/Box.AppImage': broken });
      try {
        useManifest(manifestFor(ok.base, good));
        const fetched = await synblast('tool', 'fetch', 'box');
        assert.equal(fetched.code, 0, fetched.stderr);
        const dir = toolDir('box', '1.0');
        assert.deepEqual(fs.readdirSync(dir).sort(), ['.synblast-tool.json', 'squashfs-root']);
        assert.equal(fs.lstatSync(path.join(dir, 'squashfs-root', 'AppRun')).isSymbolicLink(), true);
        const record = JSON.parse(fs.readFileSync(path.join(dir, '.synblast-tool.json'), 'utf8'));
        assert.deepEqual(Object.keys(record.files).sort(), ['squashfs-root/AppRun', 'squashfs-root/usr/bin/app']);
        assert.equal((await synblast('tool', 'verify')).code, 0);

        useManifest(manifestFor(bad.base, broken));
        const failed = await synblast('tool', 'fetch', 'box', '--force');
        assert.equal(failed.code, 1);
        assert.match(failed.stderr, /squashfs is damaged/);
        assert.equal(fs.existsSync(path.join(dir, 'squashfs-root', 'usr', 'bin', 'app')), true);
      } finally {
        await ok.close();
        await bad.close();
      }
    });
  });

  test('a hostile archive is refused and leaves no extracted files outside the tool folder', async () => {
    const hostile = makeZip([{ name: 'pkg/ok.txt', data: 'ok' }, { name: 'pkg/../../../evil.txt', data: 'evil' }]);
    const evil = await serve({ '/demo.zip': hostile, '/extra.zip': extraZip });
    try {
      useManifest(testManifest({ base: evil.base, zip: hostile, extraZip }));
      const result = await synblast('tool', 'fetch', 'demo');
      assert.equal(result.code, 1);
      assert.match(result.stderr, /unsafe zip entry/);
      assert.equal(fs.existsSync(path.join(home, 'evil.txt')), false);
      assert.equal(fs.existsSync(path.join(toolDir('demo', '1.0'), '.synblast-tool.json')), false);
    } finally {
      await evil.close();
    }
  });
});

describe('tar.xz tools', { skip: !tarCanWriteXz() && 'the host tar cannot write xz archives' }, () => {
  const makeTree = (files, name) => {
    const dir = path.join(tmp, name);
    for (const [rel, data] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), data);
    }
    return dir;
  };
  const archive = (args) => {
    const out = path.join(tmp, 'fixture.tar.xz');
    execFileSync(TAR, ['-cJf', out, ...args]);
    return fs.readFileSync(out);
  };
  const manifestFor = (base, bytes, extract) => ({
    schema: 1,
    tools: {
      ow: {
        version: '1.0',
        description: 'tar.xz tool',
        platforms: { any: { url: `${base}/ow.tar.xz`, sha256: sha256Buffer(bytes), archive: 'tar.xz', extract, bin: 'bin/wcl' } },
      },
    },
  });
  /** Serves `bytes` as the one tool's archive and fetches it. */
  const fetchOw = async (bytes, extract = ['bin', 'h', 'lib286']) => {
    const host = await serve({ '/ow.tar.xz': bytes });
    try {
      useManifest(manifestFor(host.base, bytes, extract));
      return await synblast('tool', 'fetch', 'ow');
    } finally {
      await host.close();
    }
  };

  test('unpacks only the folders the manifest names, records them, and verifies', async () => {
    const tree = makeTree(
      { 'bin/wcl': 'compiler', 'h/stdio.h': 'header', 'lib286/clibm.lib': 'library', 'docs/manual.txt': 'not needed' },
      'good',
    );
    const result = await fetchOw(archive(['-C', tree, '.']));
    assert.equal(result.code, 0, result.stderr);

    const dir = toolDir('ow', '1.0');
    assert.equal(fs.readFileSync(path.join(dir, 'bin', 'wcl'), 'utf8'), 'compiler');
    assert.equal(fs.existsSync(path.join(dir, 'docs')), false);
    const record = JSON.parse(fs.readFileSync(path.join(dir, '.synblast-tool.json'), 'utf8'));
    assert.deepEqual(Object.keys(record.files).sort(), ['bin/wcl', 'h/stdio.h', 'lib286/clibm.lib']);
    assert.equal((await synblast('tool', 'verify', 'ow')).code, 0);
  });

  test('an entry that would escape the tool folder is refused and nothing is installed', async () => {
    makeTree({ 'evil.txt': 'evil' }, 'hostile');
    makeTree({ 'bin/wcl': 'compiler' }, 'hostile/inner');
    const result = await fetchOw(archive(['-P', '-C', path.join(tmp, 'hostile', 'inner'), 'bin', '../evil.txt']));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /unsafe zip entry name "\.\.\/evil\.txt"/);
    assert.equal(fs.existsSync(path.join(toolDir('ow', '1.0'), '.synblast-tool.json')), false);
    assert.equal(fs.existsSync(path.join(path.dirname(toolDir('ow', '1.0')), 'evil.txt')), false);
  });

  test('a folder the archive lacks is an error', async () => {
    const result = await fetchOw(archive(['-C', makeTree({ 'bin/wcl': 'compiler' }, 'thin'), '.']), ['bin', 'lib286']);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /has no 'lib286' folder/);
  });

  test('an archive the tar cannot read stops the fetch and names the tar that ran', async () => {
    const result = await fetchOw(Buffer.from('this is not an xz archive'));
    assert.equal(result.code, 1);
    assert.match(result.stderr, /tar.* cannot read ow\.tar\.xz/);
    assert.equal(fs.existsSync(toolDir('ow', '1.0')), false);
  });
});
