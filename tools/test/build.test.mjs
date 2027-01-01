import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readImage } from '../lib/fat.mjs';
import { layout, repoLayout } from '../lib/paths.mjs';
import { makeTempDir, removeDir, runSynblast } from './helpers.mjs';

const TARGET = { name: 'SYNBLAST.EXE', source: 'synblast', format: 'exe' };

/** A fake wcl: logs its arguments and environment, prints a banner with no arguments, can warn or fail, and writes `-fe=` as the output. */
const FAKE_WCL = `import fs from 'node:fs';
const args = process.argv.slice(2);
if (args.length === 0) {
  console.log('Open Watcom C/C++ x86 16-bit Compile and Link Utility\\nVersion 2.0 beta Nov  1 2026 07:09:50 (64-bit)');
  process.exit(1);
}
if (process.env.FAKE_WCL_LOG) {
  const env = { WATCOM: process.env.WATCOM, INCLUDE: process.env.INCLUDE, PATH: process.env.PATH };
  fs.appendFileSync(process.env.FAKE_WCL_LOG, JSON.stringify({ args, env, cwd: process.cwd() }) + '\\n');
}
if (process.env.FAKE_WCL_FAIL) {
  console.error(process.env.FAKE_WCL_FAIL);
  process.exit(1);
}
if (process.env.FAKE_WCL_WARN) console.error(process.env.FAKE_WCL_WARN);
fs.writeFileSync(args.find((a) => a.startsWith('-fe=')).slice(4), 'MZ fake exe');
`;

/** A repo with one C target over `src/synblast`, which holds two sources, a header and a text file. */
function makeRepo({ target = TARGET, version = '0.0.1', targets } = {}) {
  const root = makeTempDir('synblast-build-');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'synblast', version }));
  fs.mkdirSync(path.join(root, 'src', 'synblast'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'targets.json'), JSON.stringify(targets ?? { targets: [target] }, null, 2));
  for (const file of ['video.c', 'main.c', 'dos.h', 'notes.txt']) {
    fs.writeFileSync(path.join(root, 'src', 'synblast', file), '/* source */\n');
  }
  return root;
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

describe('build run and build clean', () => {
  let fakeDir;
  let wclScript;
  let logCount = 0;

  before(() => {
    fakeDir = makeTempDir('synblast-fake-wcl-');
    wclScript = path.join(fakeDir, 'fake-wcl.mjs');
    fs.writeFileSync(wclScript, FAKE_WCL);
  });

  after(() => removeDir(fakeDir));

  const newLog = () => path.join(fakeDir, `calls-${++logCount}.log`);

  /** What the fake wcl was run with, one entry per compile (the banner probe logs nothing). */
  const readCalls = (log) =>
    fs.existsSync(log)
      ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
      : [];

  const run = (root, args = ['build', 'run'], { log = newLog(), env = {} } = {}) => ({
    log,
    result: runSynblast(args, {
      env: {
        SYNBLAST_REPO_ROOT: root,
        SYNBLAST_WATCOM: process.execPath,
        SYNBLAST_WATCOM_PREFIX_ARGS: JSON.stringify([wclScript]),
        FAKE_WCL_LOG: log,
        ...env,
      },
    }),
  });

  test('compiles with the 386 real-mode DOS flags, sorted sources, and only build/gen on the include path', () => {
    const root = makeRepo({ version: '12.3.45-beta.1' });
    const { log, result } = run(root);
    assert.equal(result.code, 0, result.stderr);

    const calls = readCalls(log);
    assert.equal(calls.length, 1);
    const [call] = calls;
    for (const flag of ['-bt=dos', '-l=dos', '-mm', '-3', '-os', '-w4']) assert.ok(call.args.includes(flag), flag);
    assert.equal(call.args.includes('-0'), false);
    assert.deepEqual(
      call.args.filter((a) => a.startsWith('-i=')),
      ['-i=gen'],
      'the version header folder only: a source folder on the path could shadow a system header',
    );
    assert.deepEqual(call.args.slice(-2), [path.join('..', 'src', 'synblast', 'main.c'), path.join('..', 'src', 'synblast', 'video.c')]);
    assert.ok(call.args.includes('-fe=SYNBLAST.EXE'));
    assert.ok(call.args.includes('-fm=SYNBLAST.MAP'));
    assert.equal(path.basename(call.cwd), 'build');
    assert.ok(!call.args.some((a) => a.includes(root)), 'no absolute repo path reaches wcl, so a space in it cannot break the command line');
    removeDir(root);
  });

  test('generates version.h with the four defines, ignoring a pre-release suffix in the numbers', () => {
    const root = makeRepo({ version: '12.3.45-beta.1' });
    assert.equal(run(root).result.code, 0);
    const header = fs.readFileSync(path.join(root, 'build', 'gen', 'version.h'), 'utf8');
    assert.match(header, /^#define SYNBLAST_VERSION "12\.3\.45-beta\.1"$/m);
    assert.match(header, /^#define SYNBLAST_VER_MAJOR 12$/m);
    assert.match(header, /^#define SYNBLAST_VER_MINOR 3$/m);
    assert.match(header, /^#define SYNBLAST_VER_PATCH 45$/m);
    removeDir(root);
  });

  test("writes build/gen/bankdata.h from the repo's banks, and none when it has no banks.json", () => {
    const root = makeRepo({ version: '1.2.3' });
    const header = path.join(root, 'build', 'gen', 'bankdata.h');
    assert.equal(run(root).result.code, 0);
    assert.equal(fs.existsSync(header), false);
    fs.cpSync(fileURLToPath(new URL('../../src/banks', import.meta.url)), path.join(root, 'src', 'banks'), { recursive: true });
    const { result } = run(root);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(fs.existsSync(header), true);
    removeDir(root);
  });

  test('a bank that cannot be converted fails the build before the compiler runs, naming its file', () => {
    const root = makeRepo({ version: '1.2.3' });
    const banks = path.join(root, 'src', 'banks');
    fs.cpSync(fileURLToPath(new URL('../../src/banks', import.meta.url)), banks, { recursive: true });
    fs.truncateSync(path.join(banks, 'GENMIDI.op2'), 100);
    const { log, result } = run(root);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /GENMIDI\.op2: 100 bytes/);
    assert.equal(readCalls(log).length, 0);
    removeDir(root);
  });

  test('a version that is not major.minor.patch fails before the compiler runs', () => {
    const root = makeRepo({ version: 'next' });
    const { log, result } = run(root);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /major.minor.patch/);
    assert.deepEqual(readCalls(log), []);
    removeDir(root);
  });

  test('the compiler runs with WATCOM, INCLUDE and its bin folder first on PATH', () => {
    const root = makeRepo();
    const { log, result } = run(root);
    assert.equal(result.code, 0, result.stderr);
    const { env } = readCalls(log)[0];
    const watcomRoot = path.dirname(path.dirname(process.execPath));
    assert.equal(env.WATCOM, watcomRoot);
    assert.equal(env.INCLUDE, path.join(watcomRoot, 'h'));
    assert.equal(env.PATH.split(path.delimiter)[0], path.dirname(process.execPath));
    removeDir(root);
  });

  test('build.json records the compiler and the target with its size and hash; --json returns it', () => {
    const root = makeRepo();
    const { result } = run(root, ['build', 'run', '--json']);
    assert.equal(result.code, 0, result.stderr);

    const output = fs.readFileSync(path.join(root, 'build', 'SYNBLAST.EXE'));
    const built = JSON.parse(fs.readFileSync(path.join(root, 'build', 'build.json'), 'utf8'));
    assert.ok(!Number.isNaN(Date.parse(built.builtAt)));
    assert.deepEqual(built.compiler, { bin: process.execPath, version: '2.0 beta Nov  1 2026 07:09:50 (64-bit)' });
    assert.deepEqual(built.targets, [{ name: 'SYNBLAST.EXE', size: output.length, sha256: sha256(output) }]);
    assert.deepEqual(JSON.parse(result.stdout).data, built);
    removeDir(root);
  });

  test('a bad target fails with exit code 1 before the compiler runs', () => {
    const cases = [
      [{ ...TARGET, name: 'synblast.exe' }, /synblast\.exe.*8\.3 upper-case/],
      [{ ...TARGET, name: 'LONGNAMES.EXE' }, /LONGNAMES\.EXE/],
      [{ ...TARGET, source: '../elsewhere' }, /source must be a folder inside src/],
      [{ ...TARGET, source: path.resolve('synblast') }, /source must be a folder inside src/],
      [{ ...TARGET, source: '' }, /source must be a folder inside src/],
      [{ ...TARGET, source: 'nowhere' }, /source folder .*nowhere.* does not exist/],
      [{ ...TARGET, format: 'bin' }, /format must be "exe"/],
      [{ ...TARGET, format: 'elf' }, /format must be "exe"/],
    ];
    for (const [target, message] of cases) {
      const root = makeRepo({ target });
      const { log, result } = run(root);
      assert.equal(result.code, 1, JSON.stringify(target));
      assert.match(result.stderr, message, JSON.stringify(target));
      assert.deepEqual(readCalls(log), [], JSON.stringify(target));
      removeDir(root);
    }
  });

  test('a malformed targets.json, an empty list, a duplicate name and a source folder with no .c files fail clearly', () => {
    const malformed = makeRepo();
    fs.writeFileSync(path.join(malformed, 'src', 'targets.json'), '{ not json');
    const bad = run(malformed);
    assert.equal(bad.result.code, 1);
    assert.match(bad.result.stderr, /cannot read .*targets\.json/);
    removeDir(malformed);

    const empty = makeRepo({ targets: { targets: [] } });
    assert.match(run(empty).result.stderr, /"targets" must be a non-empty array/);
    removeDir(empty);

    const dup = makeRepo({ targets: { targets: [TARGET, TARGET] } });
    assert.match(run(dup).result.stderr, /duplicate target name SYNBLAST\.EXE/);
    removeDir(dup);

    const noC = makeRepo();
    for (const file of ['main.c', 'video.c']) fs.rmSync(path.join(noC, 'src', 'synblast', file));
    const { log, result } = run(noC);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /has no \.c files/);
    assert.deepEqual(readCalls(log), []);
    removeDir(noC);
  });

  /** Adds `src/<folder>` holding `files` to a makeRepo repo. */
  const addFolder = (root, folder, files) => {
    fs.mkdirSync(path.join(root, 'src', folder), { recursive: true });
    for (const file of files) fs.writeFileSync(path.join(root, 'src', folder, file), '/* source */\n');
  };

  test('shared folders add their sorted sources after the target\'s own, in the order listed', () => {
    const root = makeRepo({ target: { ...TARGET, shared: ['zeta', 'common'] } });
    addFolder(root, 'common', ['show.c', 'card.c', 'card.h']);
    addFolder(root, 'zeta', ['zz.c']);
    const { log, result } = run(root);
    assert.equal(result.code, 0, result.stderr);
    const [call] = readCalls(log);
    const sources = call.args.filter((a) => a.endsWith('.c')).map((a) => a.split(path.sep).slice(-2).join('/'));
    assert.deepEqual(sources, ['synblast/main.c', 'synblast/video.c', 'zeta/zz.c', 'common/card.c', 'common/show.c']);
    assert.deepEqual(
      call.args.filter((a) => a.startsWith('-i=')),
      ['-i=gen'],
      'a shared folder is never added to the include path',
    );
    removeDir(root);
  });

  test('a bad shared list, a missing or empty shared folder and a clashing base name fail before the compiler runs', () => {
    const cases = [
      [{ shared: [] }, /shared must be a non-empty array/],
      [{ shared: 'common' }, /shared must be a non-empty array/],
      [{ shared: ['common', 'common'] }, /shared must not repeat a folder/],
      [{ shared: ['../common'] }, /shared entry '\.\.\/common' must be a folder inside src/],
      [{ shared: [path.resolve('common')] }, /shared entry .* must be a folder inside src/],
      [{ shared: [''] }, /shared entry '' must be a folder inside src/],
      [{ shared: ['synblast'] }, /shared entry 'synblast' must not be the target's own source/],
      [{ shared: ['nowhere'] }, /SYNBLAST\.EXE: source folder .*nowhere.* does not exist/],
      [{ shared: ['common'], files: [] }, /SYNBLAST\.EXE: .*common.* has no \.c files/],
      [{ shared: ['common'], files: ['MAIN.C'] }, /SYNBLAST\.EXE: MAIN\.C is in both src\/synblast and src\/common/],
    ];
    for (const [{ shared, files = ['card.c'] }, message] of cases) {
      const root = makeRepo({ target: { ...TARGET, shared } });
      addFolder(root, 'common', files);
      const { log, result } = run(root);
      assert.equal(result.code, 1, JSON.stringify(shared));
      assert.match(result.stderr, message, JSON.stringify(shared));
      assert.deepEqual(readCalls(log), [], JSON.stringify(shared));
      removeDir(root);
    }
  });

  test("a wcl failure carries wcl's message and removes build.json; its stderr on success is logged as warnings", () => {
    const root = makeRepo();
    const warned = run(root, ['build', 'run'], { env: { FAKE_WCL_WARN: 'main.c(3): Warning! W202: unused' } });
    assert.equal(warned.result.code, 0, warned.result.stderr);
    assert.match(warned.result.stderr, /warning: wcl \(SYNBLAST\.EXE\): main\.c\(3\): Warning! W202: unused/);
    assert.ok(fs.existsSync(path.join(root, 'build', 'build.json')));

    const { result } = run(root, ['build', 'run'], { env: { FAKE_WCL_FAIL: 'main.c(7): Error! E1009: Expecting a semicolon' } });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /wcl failed building SYNBLAST\.EXE/);
    assert.match(result.stderr, /E1009: Expecting a semicolon/);
    assert.equal(fs.existsSync(path.join(root, 'build', 'build.json')), false);
    removeDir(root);
  });

  test('without a fetched compiler the error says to fetch it; SYNBLAST_WATCOM must be absolute', () => {
    const root = makeRepo();
    const home = makeTempDir('synblast-home-');
    try {
      const unfetched = run(root, ['build', 'run'], {
        env: { SYNBLAST_WATCOM: '', SYNBLAST_WATCOM_PREFIX_ARGS: '', SYNBLAST_HOME: home, SYNBLAST_MANIFEST: repoLayout().manifest },
      });
      assert.equal(unfetched.result.code, 1);
      assert.match(unfetched.result.stderr, /open-watcom .* is not fetched/);
      assert.match(unfetched.result.stderr, /synblast tool fetch open-watcom/);

      const relative = run(root, ['build', 'run'], { env: { SYNBLAST_WATCOM: 'wcl' } });
      assert.equal(relative.result.code, 1);
      assert.match(relative.result.stderr, /SYNBLAST_WATCOM must be an absolute path/);
    } finally {
      removeDir(home);
      removeDir(root);
    }
  });

  test('build run --deploy gives each created machine its own D: with its own BLASTER', () => {
    const root = makeRepo();
    fs.cpSync(repoLayout().env, path.join(root, 'env'), { recursive: true });
    const home = makeTempDir('synblast-home-');
    try {
      for (const name of ['sb15-msdos', 'sb20-msdos']) {
        fs.mkdirSync(layout(home).vm(name).dir, { recursive: true });
        fs.writeFileSync(layout(home).vm(name).cImg, 'placeholder');
      }
      const { result } = run(root, ['build', 'run', '--deploy'], { env: { SYNBLAST_HOME: home } });
      assert.equal(result.code, 0, result.stderr);

      const blaster = (name) => {
        const disk = readImage(fs.readFileSync(layout(home).vm(name).dImg));
        assert.ok(disk.list().some((e) => e.path === 'SYNBLAST/SYNBLAST.EXE'), `${name} holds the build`);
        return /^SET BLASTER=(.*)\r$/m.exec(disk.readFile('ENV/BOOT.BAT').toString('latin1'))[1];
      };
      assert.equal(blaster('sb15-msdos'), 'A220 I5 D1 T1');
      assert.equal(blaster('sb20-msdos'), 'A220 I5 D1 T3');
    } finally {
      removeDir(home);
      removeDir(root);
    }
  });

  test('build clean removes build/ and succeeds when it is already gone', () => {
    const root = makeRepo();
    run(root);
    assert.ok(fs.existsSync(path.join(root, 'build')));
    const first = run(root, ['build', 'clean']).result;
    assert.equal(first.code, 0, first.stderr);
    assert.equal(fs.existsSync(path.join(root, 'build')), false);
    assert.equal(run(root, ['build', 'clean']).result.code, 0);
    removeDir(root);
  });

  test('compiles the real src/synblast with the fetched Open Watcom into a DOS EXE holding the version', {
    skip: realWatcomHome() ? false : 'no fetched Open Watcom (set SYNBLAST_TEST_REAL_HOME to a home that has it)',
  }, () => {
    const root = makeRepo();
    fs.rmSync(path.join(root, 'src'), { recursive: true });
    fs.cpSync(repoLayout().src, path.join(root, 'src'), { recursive: true });
    const { result } = run(root, ['build', 'run'], {
      env: { SYNBLAST_WATCOM: '', SYNBLAST_WATCOM_PREFIX_ARGS: '', SYNBLAST_HOME: realWatcomHome(), SYNBLAST_MANIFEST: repoLayout().manifest },
    });
    assert.equal(result.code, 0, result.stderr);
    assert.doesNotMatch(result.stderr, /warning: wcl/);
    const exe = fs.readFileSync(path.join(root, 'build', 'SYNBLAST.EXE'));
    assert.equal(exe.subarray(0, 2).toString('latin1'), 'MZ');
    assert.ok(exe.includes('SYNTH-BLASTER 0.0.1'));
    removeDir(root);
  });
});

/** `SYNBLAST_TEST_REAL_HOME` when Open Watcom is fetched in it, else null. Used only for the optional real-compiler check. */
function realWatcomHome() {
  const home = process.env.SYNBLAST_TEST_REAL_HOME;
  if (!home) return null;
  const { version } = JSON.parse(fs.readFileSync(repoLayout().manifest, 'utf8')).tools['open-watcom'];
  return fs.existsSync(layout(home).tool('open-watcom', version)) ? home : null;
}
