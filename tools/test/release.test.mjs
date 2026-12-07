import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { BOOT_CODE_OFFSET, floppyBootSector } from '../lib/bootsector.mjs';
import { checkImage, readImage, toCrlf } from '../lib/fat.mjs';
import { changesText, checkPackageText, releaseNotes } from '../lib/release.mjs';
import { readZip } from '../lib/zip.mjs';
import { makeTempDir, removeDir, runSynblast } from './helpers.mjs';

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

const CHANGELOG = `# Changelog

## [Unreleased]

### Added

- Something not released yet.

## [1.1.0] - 2026-03-02

### Added

- A [linked](https://example.test/page) thing with \`code\` in it, and a long tail that has to wrap because it runs well past the seventy-eight column limit.
  This line continues the same bullet.

### Fixed

- A fix with \u2018curly\u2019 quotes \u2013 and a dash.

## [1.0.0] - 2026-01-05

### Added

- The first release.

[Unreleased]: https://example.test/compare/1.1.0...HEAD
[1.0.0]: https://example.test/releases/1.0.0
`;

describe('changesText', () => {
  test('lists each dated version up to the requested one, newest first', () => {
    const text = changesText(CHANGELOG, { version: '1.1.0' });
    const lines = text.split('\n');
    assert.equal(lines[0], 'SynthBlaster - Changes');
    const v11 = lines.indexOf('Version 1.1.0 (2026-03-02)');
    const v10 = lines.indexOf('Version 1.0.0 (2026-01-05)');
    assert.ok(v11 > 0 && v10 > v11);
    assert.equal(lines[v11 + 1], '-'.repeat('Version 1.1.0 (2026-03-02)'.length));
    assert.ok(!text.includes('Something not released'));
    assert.ok(!text.includes('example.test'));
  });

  test('leaves out versions newer than the requested one', () => {
    const text = changesText(CHANGELOG, { version: '1.0.3' });
    assert.ok(text.includes('Version 1.0.0'));
    assert.ok(!text.includes('Version 1.1.0'));
  });

  test('turns sections into headings and wraps bullets at 78 columns with a hanging indent', () => {
    const lines = changesText(CHANGELOG, { version: '1.1.0' }).split('\n');
    assert.ok(lines.includes('Added:'));
    assert.ok(lines.includes('Fixed:'));
    const start = lines.findIndex((l) => l.startsWith('  * A linked thing with code in it'));
    assert.ok(start >= 0, 'links and backticks are stripped');
    assert.ok(lines.every((l) => l.length <= 78));
    assert.ok(lines[start + 1].startsWith('    ') && !lines[start + 1].startsWith('     '));
    assert.ok(lines.slice(start, start + 4).join(' ').replace(/\s+/g, ' ').includes('continues the same bullet.'));
  });

  test('converts curly quotes and dashes to ASCII', () => {
    const text = changesText(CHANGELOG, { version: '1.1.0' });
    assert.ok(text.includes("A fix with 'curly' quotes - and a dash."));
    assert.ok(!/[^\x00-\x7f]/.test(text));
  });

  test('leaves pictures out of the text, and keeps the bullets around them', () => {
    const picture = '<p align="center"><img src="https://example.test/shot.png" alt="A shot" width="400"></p>';
    const md = CHANGELOG.replace(
      '### Added\n\n- A [linked]',
      `${picture}\n![The overview](https://example.test/overview.png)\n\n### Added\n\n${picture}\n- A [linked]`,
    );
    const text = changesText(md, { version: '1.1.0' });
    assert.ok(!text.includes('<') && !text.includes('!['), 'no markup is left');
    assert.ok(!text.includes('example.test'));
    assert.equal(text, changesText(CHANGELOG, { version: '1.1.0' }), 'the text is what it was without the pictures');
  });

  test('rejects any other non-ASCII character', () => {
    const md = CHANGELOG.replace('The first release.', 'The first release\u2026');
    assert.throws(() => changesText(md, { version: '1.1.0' }), /not ASCII \(U\+2026\)/);
  });
});

describe('releaseNotes', () => {
  test('takes the dated entry for the version', () => {
    const { heading, body } = releaseNotes(CHANGELOG, { version: '1.0.0' });
    assert.equal(heading, 'SynthBlaster 1.0.0');
    assert.ok(body.includes('The first release.'));
    assert.ok(!body.includes('example.test/releases'));
  });

  test('falls back to the unreleased entry', () => {
    const { heading, body } = releaseNotes(CHANGELOG, { version: '2.0.0' });
    assert.equal(heading, 'SynthBlaster 2.0.0 - Unreleased preview');
    assert.ok(body.includes('Something not released yet.'));
  });
});

describe('checkPackageText', () => {
  const crlf = (text) => Buffer.from(text.replaceAll('\n', '\r\n'));

  test('accepts a clean file', () => {
    assert.deepEqual(checkPackageText('README.TXT', crlf('hello\nworld\n')), []);
  });

  test('reports a non-ASCII byte', () => {
    const problems = checkPackageText('A.TXT', Buffer.from([0x61, 0xe9, 0x0d, 0x0a]));
    assert.equal(problems.length, 1);
    assert.match(problems[0], /non-ASCII byte 0xE9 on line 1/);
  });

  test('reports a line that does not end in CRLF', () => {
    assert.match(checkPackageText('A.TXT', Buffer.from('one\r\ntwo\n')).join('\n'), /line 2 does not end in CRLF/);
    assert.match(checkPackageText('A.TXT', Buffer.from('one\r\ntwo')).join('\n'), /last line does not end in CRLF/);
  });

  test('reports a line over 80 columns, and accepts exactly 80', () => {
    assert.deepEqual(checkPackageText('A.TXT', crlf(`${'x'.repeat(80)}\n`)), []);
    assert.match(checkPackageText('A.TXT', crlf(`${'x'.repeat(81)}\n`)).join('\n'), /line 1 is 81 columns/);
  });

  test('reports a name segment that is not 8.3', () => {
    assert.match(checkPackageText('DOCS/LONGERNAME.TXT', crlf('x\n')).join('\n'), /LONGERNAME\.TXT/);
    assert.match(checkPackageText('readme.txt', crlf('x\n')).join('\n'), /not upper case/);
  });

  test('checks only the name of a program', () => {
    for (const name of ['SYNBLAST.EXE', 'OLD.COM']) {
      assert.deepEqual(checkPackageText(name, Buffer.from([0xff, 0x0a, 0x00])), [], name);
    }
  });
});


describe('floppyBootSector', () => {
  test('is the pinned 512-byte sector with the code at 0x3E', () => {
    const sector = floppyBootSector();
    assert.equal(sector.length, 512);
    assert.equal(sha256(sector), 'a992918da3ba409c89d02d1a2086f727a1034e4fc0c83a03b1fbde3732c79046');
    assert.deepEqual([...sector.subarray(0, 3)], [0xeb, 0x3c, 0x90]);
    assert.ok(sector.subarray(3, BOOT_CODE_OFFSET).every((b) => b === 0));
    assert.equal(sector.readUInt16LE(510), 0xaa55);
  });

  test('returns a fresh buffer each call', () => {
    const first = floppyBootSector();
    first[0x3e] = 0;
    assert.equal(floppyBootSector()[0x3e], 0xfa);
  });
});

describe('release create', () => {
  let root;
  const programFor = (version) => Buffer.from(`MZ fake program, SYNTH-BLASTER ${version}`);
  const EXE = programFor('0.0.1');

  const put = (rel, bytes) => {
    const file = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
  };
  const text = (value) => toCrlf(Buffer.from(value));

  beforeEach(() => {
    root = makeTempDir('synblast-release-');
    put('package.json', JSON.stringify({ name: 'synth-blaster', version: '0.0.1' }));
    put('CHANGELOG.md', CHANGELOG);
    put('release/README.TXT', text('SYNTH-BLASTER @VERSION@\nA readme.\n'));
    put('release/AGENTS.md', 'not packaged\n');
    put('build/SYNBLAST.EXE', EXE);
    put('build/build.json', JSON.stringify({ targets: [{ name: 'SYNBLAST.EXE', size: EXE.length, sha256: sha256(EXE) }] }));
  });
  afterEach(() => removeDir(root));

  const putProgram = (bytes) => {
    put('build/SYNBLAST.EXE', bytes);
    const built = JSON.parse(fs.readFileSync(path.join(root, 'build', 'build.json'), 'utf8'));
    built.targets.find((t) => t.name === 'SYNBLAST.EXE').sha256 = sha256(bytes);
    put('build/build.json', JSON.stringify(built));
  };

  const create = () => runSynblast(['release', 'create', '--skip-build', '--json'], { env: { SYNBLAST_REPO_ROOT: root } });
  const out = (name) => fs.readFileSync(path.join(root, 'build', 'release', name));
  const failure = (result) => {
    assert.equal(result.code, 1);
    const { error } = JSON.parse(result.stdout);
    return typeof error === 'string' ? error : error.message;
  };

  test('writes the zip, the floppy, the checksums, release.json and the notes', () => {
    const result = create();
    assert.equal(result.code, 0, result.stderr);
    const { data } = JSON.parse(result.stdout);
    assert.equal(data.version, '0.0.1');
    assert.deepEqual(
      data.outputs.map((o) => o.file),
      ['synth-blaster-0.0.1.zip', 'synth-blaster-0.0.1-floppy.img', 'SHA256SUMS.txt', 'release.json', 'NOTES.md'],
    );
    assert.deepEqual(data.files.map((f) => f.path), ['CHANGES.TXT', 'README.TXT', 'SYNBLAST.EXE']);

    const zip = readZip(out('synth-blaster-0.0.1.zip'));
    const floppy = out('synth-blaster-0.0.1-floppy.img');
    assert.equal(floppy.length, 1474560);
    assert.deepEqual(checkImage(floppy), { ok: true, errors: [] });
    assert.equal(floppy.toString('latin1', 0x2b, 0x36), 'SYNBLAST   ');
    const disk = readImage(floppy);
    assert.deepEqual(disk.list().filter((e) => !e.isDir).map((e) => e.path).sort(), ['CHANGES.TXT', 'README.TXT', 'SYNBLAST.EXE']);
    for (const entry of zip.entries) {
      assert.deepEqual(disk.readFile(entry.name), entry.read(), entry.name);
    }
    assert.deepEqual(disk.readFile('SYNBLAST.EXE'), EXE);
    assert.match(zip.entries.find((e) => e.name === 'README.TXT').read().toString(), /^SYNTH-BLASTER 0\.0\.1\r\n/);
    assert.ok(!zip.entries.some((e) => e.name.includes('AGENTS')));

    const boot = floppyBootSector();
    assert.deepEqual(floppy.subarray(BOOT_CODE_OFFSET, 510), boot.subarray(BOOT_CODE_OFFSET, 510));
    assert.equal(floppy.readUInt16LE(510), 0xaa55);

    const sums = out('SHA256SUMS.txt').toString().trim().split('\n');
    assert.deepEqual(sums, [
      `${sha256(out('synth-blaster-0.0.1.zip'))}  synth-blaster-0.0.1.zip`,
      `${sha256(floppy)}  synth-blaster-0.0.1-floppy.img`,
    ]);

    assert.deepEqual(JSON.parse(out('release.json')), {
      version: '0.0.1',
      targets: [{ name: 'SYNBLAST.EXE', sha256: sha256(EXE) }],
    });

    const notes = out('NOTES.md').toString();
    assert.match(notes, /^# SynthBlaster 0\.0\.1 - Unreleased preview\n/);
    assert.ok(notes.includes('## SHA-256') && notes.includes(sha256(floppy)));
  });

  test('packs only SYNBLAST.EXE when other targets are built', () => {
    const lab = Buffer.from('MZ fake lab tool');
    put('build/MIDITEST.EXE', lab);
    const built = JSON.parse(fs.readFileSync(path.join(root, 'build', 'build.json'), 'utf8'));
    built.targets.push({ name: 'MIDITEST.EXE', size: lab.length, sha256: sha256(lab) });
    put('build/build.json', JSON.stringify(built));

    const result = create();
    assert.equal(result.code, 0, result.stderr);
    const { data } = JSON.parse(result.stdout);
    assert.deepEqual(data.files.map((f) => f.path), ['CHANGES.TXT', 'README.TXT', 'SYNBLAST.EXE']);
    assert.deepEqual(readZip(out('synth-blaster-0.0.1.zip')).entries.map((e) => e.name).sort(), ['CHANGES.TXT', 'README.TXT', 'SYNBLAST.EXE']);
    assert.deepEqual(JSON.parse(out('release.json')).targets.map((t) => t.name), ['SYNBLAST.EXE']);
  });

  test('is reproducible and replaces what was in build/release', () => {
    put('build/release/STALE.TXT', 'old');
    assert.equal(create().code, 0);
    const sums = out('SHA256SUMS.txt').toString();
    assert.ok(!fs.existsSync(path.join(root, 'build', 'release', 'STALE.TXT')));
    assert.equal(create().code, 0);
    assert.equal(out('SHA256SUMS.txt').toString(), sums);
  });

  test('heads the notes with the dated entry when the version has one', () => {
    put('package.json', JSON.stringify({ name: 'synth-blaster', version: '1.1.0' }));
    putProgram(programFor('1.1.0'));
    assert.equal(create().code, 0);
    assert.match(out('NOTES.md').toString(), /^# SynthBlaster 1\.1\.0\n/);
  });

  test('fails listing every problem in the package texts', () => {
    put('release/README.TXT', Buffer.from('SYNTH-BLASTER @VERSION@\nLF only\n'));
    put('release/EXTRA.TXT', text(`${'x'.repeat(81)}\n`));
    put('release/OTHER.BAT', text('@echo off\necho SYNTH-BLASTER @VERSION@\n'));
    const message = failure(create());
    assert.match(message, /README\.TXT: line 1 does not end in CRLF/);
    assert.match(message, /README\.TXT: line 2 does not end in CRLF/);
    assert.match(message, /EXTRA\.TXT: line 1 is 81 columns/);
    assert.match(message, /OTHER\.BAT: @VERSION@ is filled in only in README\.TXT/);
    assert.ok(!fs.existsSync(path.join(root, 'build', 'release')));
  });

  test('refuses a changelog heading that version check would refuse', () => {
    put('CHANGELOG.md', CHANGELOG.replace('## [1.1.0] - 2026-03-02', '## [1.1.0-rc1] - 2026-03-02'));
    assert.match(failure(create()), /CHANGELOG\.md: heading "## \[1\.1\.0-rc1\] - 2026-03-02" is not/);
    assert.ok(!fs.existsSync(path.join(root, 'build', 'release')));
  });

  test('fails on a stale SYNBLAST.EXE banner', () => {
    put('package.json', JSON.stringify({ name: 'synth-blaster', version: '0.0.2' }));
    assert.match(failure(create()), /SYNBLAST\.EXE: does not say "SYNTH-BLASTER 0\.0\.2"; rebuild it with synblast build run/);
  });

  test('fails when the program no longer matches build.json', () => {
    put('build/SYNBLAST.EXE', 'changed');
    assert.match(failure(create()), /SYNBLAST\.EXE does not match build\/build\.json/);
  });

  test('fails when README.TXT is missing', () => {
    fs.rmSync(path.join(root, 'release', 'README.TXT'));
    assert.match(failure(create()), /README\.TXT is missing/);
  });
});
