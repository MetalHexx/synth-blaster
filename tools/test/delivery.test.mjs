import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { CliError } from '../lib/cli.mjs';
import { buildDeliveryImage, composeDelivery, deployDisk } from '../lib/delivery.mjs';
import { buildImage, readImage } from '../lib/fat.mjs';
import { toolRecordPath } from '../lib/manifest.mjs';
import { layout, repoLayout } from '../lib/paths.mjs';
import { loadProfile } from '../lib/profiles.mjs';
import { launchDetached } from '../lib/proc.mjs';
import { makeTempDir } from './helpers.mjs';
import { FAKE_86BOX, alive, removeWhenFree, waitFor } from './vmenv.mjs';
import { makeZip } from './zipfixture.mjs';

let tmp;
let ctx;
const started = [];

beforeEach(() => {
  tmp = makeTempDir('synblast-delivery-');
  ctx = { repo: { ...repoLayout(), build: path.join(tmp, 'build') }, paths: layout(path.join(tmp, 'home')), env: {} };
});
afterEach(async () => {
  for (const pid of started.splice(0)) {
    try {
      process.kill(pid);
    } catch {
      // already gone
    }
    await waitFor(() => !alive(pid), { what: 'the fake to exit' }).catch(() => {});
  }
  await removeWhenFree(tmp);
});

const profile = (name) => loadProfile(ctx.repo, name);
const paths = (composition) => composition.files.map((f) => f.path).sort();
const fileOf = (composition, p) => composition.files.find((f) => f.path === p);
/** A composition's warnings but the mouse driver's: its tests are `the mouse driver`'s. */
const otherWarnings = (composition) => composition.warnings.filter((w) => !/mouse driver/.test(w));
const mouseWarnings = (composition) => composition.warnings.filter((w) => /mouse driver/.test(w));

function fakeBuild(targets) {
  fs.mkdirSync(ctx.repo.build, { recursive: true });
  for (const name of targets) fs.writeFileSync(path.join(ctx.repo.build, name), `built ${name}`);
  fs.writeFileSync(
    path.join(ctx.repo.build, 'build.json'),
    JSON.stringify({ builtAt: 'now', compiler: 'x', targets: targets.map((name) => ({ name, size: 1, sha256: 'x' })) }),
  );
}

describe('composeDelivery', () => {
  test('with no build: README.TXT and ENV/BOOT.BAT, the three folders, and a warning that says how to build', () => {
    const composition = composeDelivery(ctx, profile('mirror-msdos'));
    assert.deepEqual(paths(composition), ['ENV/BOOT.BAT', 'README.TXT']);
    assert.deepEqual(composition.dirs, ['ENV', 'SYNBLAST', 'LAB']);
    assert.equal(otherWarnings(composition).length, 1);
    assert.match(otherWarnings(composition)[0], /run synblast build run/);
  });

  test('the build lands under SYNBLAST/ (the program) and LAB/ (every other target)', () => {
    fakeBuild(['SYNBLAST.EXE', 'MIDITEST.EXE']);
    const composition = composeDelivery(ctx, profile('mirror-msdos'));
    assert.deepEqual(paths(composition), ['ENV/BOOT.BAT', 'LAB/MIDITEST.EXE', 'README.TXT', 'SYNBLAST/SYNBLAST.EXE']);
    assert.deepEqual(otherWarnings(composition), []);
    assert.equal(fileOf(composition, 'SYNBLAST/SYNBLAST.EXE').read().toString(), 'built SYNBLAST.EXE');
  });

  test('a target that is listed but missing, or not 8.3, is skipped with a warning', () => {
    fakeBuild(['SYNBLAST.EXE']);
    const manifest = path.join(ctx.repo.build, 'build.json');
    const data = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    data.targets.push({ name: 'GONE.EXE' }, { name: 'WAYTOOLONGNAME.EXE' });
    fs.writeFileSync(manifest, JSON.stringify(data));
    const composition = composeDelivery(ctx, profile('mirror-msdos'));
    assert.deepEqual(paths(composition), ['ENV/BOOT.BAT', 'README.TXT', 'SYNBLAST/SYNBLAST.EXE']);
    assert.equal(otherWarnings(composition).length, 2);
    assert.deepEqual(composition.skipped, ['LAB/WAYTOOLONGNAME.EXE']);
  });

  test('BOOT.BAT is CRLF and carries the machine`s own BLASTER; two machines get different disks', () => {
    const text = (name) => fileOf(composeDelivery(ctx, profile(name)), 'ENV/BOOT.BAT').bytes.toString('latin1');
    const vibra = text('mirror-msdos');
    const sb15 = text('sb15-msdos');
    assert.match(vibra, /^SET BLASTER=A220 I5 D1 H5 P330 T6\r\n/m);
    assert.match(sb15, /^SET BLASTER=A220 I5 D1 T1\r\n/m);
    for (const text of [vibra, sb15]) {
      assert.doesNotMatch(text, /(^|[^\r])\n/, 'every line ends in CRLF');
      assert.doesNotMatch(text, /\{\{/);
      assert.match(text, /D:\\SYNBLAST;D:\\LAB/);
      assert.match(text, /IF EXIST D:\\ENV\\RUN\.BAT CALL D:\\ENV\\RUN\.BAT/);
    }
    assert.notEqual(vibra, sb15);
  });

  test('BOOT.BAT ends by starting SYNBLAST on a hand run, so a check, which calls RUN.BAT, never reaches it', () => {
    const boot = fileOf(composeDelivery(ctx, profile('mirror-msdos')), 'ENV/BOOT.BAT').bytes.toString('latin1');
    const start = 'IF NOT EXIST D:\\ENV\\RUN.BAT IF EXIST D:\\SYNBLAST\\SYNBLAST.EXE D:\\SYNBLAST\\SYNBLAST.EXE\r\n';
    assert.ok(boot.endsWith(start), 'the last line starts SYNBLAST, unless RUN.BAT is there');
    assert.ok(boot.indexOf('IF EXIST D:\\ENV\\RUN.BAT CALL') < boot.indexOf(start));
    assert.ok(boot.indexOf('LH D:\\ENV\\CTMOUSE.EXE') < boot.indexOf(start), 'after the mouse driver, so SYNBLAST finds it');
  });

  test('README.TXT is converted to CRLF', () => {
    const readme = fileOf(composeDelivery(ctx, profile('mirror-msdos')), 'README.TXT').bytes.toString('latin1');
    assert.doesNotMatch(readme, /(^|[^\r])\n/);
  });
});

/** The fetched `freedos` tool: its record, and `FD14LITE.img` when `image` is given. */
function seedFreedos(image) {
  const dir = ctx.paths.tool('freedos', '1.4');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(toolRecordPath(ctx.paths, 'freedos', '1.4'), '{}');
  if (image) fs.writeFileSync(path.join(dir, 'FD14LITE.img'), image);
}

/** A small stand-in for `FD14LITE.img`, holding one BASE package. */
function liveImage(pkg, entries) {
  return buildImage({
    geometry: { cylinders: 20, heads: 16, sectorsPerTrack: 63 },
    clusterSize: 2048,
    files: [{ path: `PACKAGES/BASE/${pkg}`, bytes: makeZip(entries) }],
  }).image;
}

describe('the mouse driver', () => {
  test('comes from the FreeDOS image to ENV/CTMOUSE.EXE, and BOOT.BAT loads it only when no check runs', () => {
    seedFreedos(liveImage('CTMOUSE.ZIP', [{ name: 'BIN/CTMOUSE.EXE', data: 'MZ ctmouse' }]));
    const p = profile('mirror-msdos');
    const composition = composeDelivery(ctx, p);
    assert.deepEqual(mouseWarnings(composition), []);

    const disk = readImage(buildDeliveryImage(p, composition));
    assert.equal(disk.readFile('ENV/CTMOUSE.EXE').toString(), 'MZ ctmouse');
    const boot = disk.readFile('ENV/BOOT.BAT').toString('latin1');
    const load = boot.indexOf('IF NOT EXIST D:\\ENV\\RUN.BAT IF EXIST D:\\ENV\\CTMOUSE.EXE LH D:\\ENV\\CTMOUSE.EXE\r\n');
    assert.ok(load > 0, 'BOOT.BAT loads the driver, unless RUN.BAT is there');
    assert.ok(load < boot.indexOf('IF EXIST D:\\ENV\\RUN.BAT CALL'), 'before the check runs, so a check never reaches it');
  });

  test('is left out with a warning that says why, and the deploy still works', () => {
    const left = (pattern) => {
      const composition = composeDelivery(ctx, profile('mirror-msdos'));
      const [warning, ...more] = mouseWarnings(composition);
      assert.match(warning, pattern);
      assert.deepEqual(more, []);
      assert.equal(fileOf(composition, 'ENV/CTMOUSE.EXE'), undefined);
    };
    left(/freedos 1\.4 is not fetched.*synblast tool fetch freedos/);
    seedFreedos();
    left(/FD14LITE\.img was not found.*synblast tool fetch freedos --force/);
    seedFreedos(liveImage('MEM.ZIP', [{ name: 'BIN/MEM.EXE', data: 'mem' }]));
    left(/cannot read PACKAGES\/BASE\/CTMOUSE\.ZIP/);
    seedFreedos(liveImage('CTMOUSE.ZIP', [{ name: 'BIN/OTHER.EXE', data: 'x' }]));
    left(/has no BIN\/CTMOUSE\.EXE/);
    assert.doesNotThrow(() => deployDisk(ctx, 'mirror-msdos'));
  });
});

describe('buildDeliveryImage', () => {
  test('builds a D: image of the profile geometry whose files read back, and does not touch the machine`s d.img', () => {
    fakeBuild(['SYNBLAST.EXE']);
    const p = profile('sbpro2-msdos');
    const image = buildDeliveryImage(p, composeDelivery(ctx, p));
    assert.equal(image.length, 130 * 16 * 63 * 512);
    const disk = readImage(image);
    const names = disk.list().map((e) => e.path.replace(/^[\\/]+/, ''));
    assert.ok(names.includes('ENV/BOOT.BAT'));
    assert.ok(names.includes('SYNBLAST/SYNBLAST.EXE'));
    assert.match(disk.readFile('ENV/BOOT.BAT').toString('latin1'), /SET BLASTER=A220 I5 D1 T4\r\n/);
    assert.equal(fs.existsSync(ctx.paths.vm('sbpro2-msdos').dImg), false);
  });

  test('a composition that does not fit is a CliError', () => {
    const p = profile('mirror-msdos');
    const composition = composeDelivery(ctx, p);
    composition.files.push({ path: 'BIG.BIN', size: 70 * 1024 * 1024, read: () => Buffer.alloc(70 * 1024 * 1024) });
    assert.throws(() => buildDeliveryImage(p, composition), CliError);
  });
});

describe('deployDisk', () => {
  test('writes the machine`s d.img, composed for that machine alone', () => {
    for (const [name, blaster] of [['mirror-msdos', 'P330 T6'], ['sb20-msdos', 'T3']]) {
      const result = deployDisk(ctx, name);
      assert.equal(result.vm, name);
      assert.equal(result.path, ctx.paths.vm(name).dImg);
      assert.ok(result.files >= 2);
      assert.ok(result.bytesUsed > 0);
      const disk = readImage(fs.readFileSync(result.path));
      assert.ok(disk.readFile('ENV/BOOT.BAT').toString('latin1').includes(blaster), name);
    }
    assert.deepEqual(fs.readdirSync(ctx.paths.vm('mirror-msdos').dir), ['d.img']);
  });

  test('refuses while the machine runs, and leaves d.img as it was', async () => {
    const vm = ctx.paths.vm('mirror-msdos');
    fs.mkdirSync(vm.dir, { recursive: true });
    fs.writeFileSync(vm.dImg, 'old');
    const { pid } = await launchDetached(process.execPath, [FAKE_86BOX], { cwd: tmp, pidFile: vm.pid });
    started.push(pid);
    assert.throws(() => deployDisk(ctx, 'mirror-msdos'), /mirror-msdos is running\. Quit 86Box first\./);
    assert.equal(fs.readFileSync(vm.dImg, 'utf8'), 'old');
  });
});
