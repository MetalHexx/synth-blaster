import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SCREENS, compareScreens, describeDifferences, dumpToCells, formatScr, monoCardCells, parseScr, referenceFile } from '../lib/screens.mjs';

const hexRow = (digit) => digit.repeat(80);
const META = { screen: 'test', view: 'vga', sample: 'a test state' };

/** The text of a valid .scr: `glyph` in every cell, `fg` and `bg` hex digits everywhere. */
function scrText({ glyph = ' ', fg = '7', bg = '0' } = {}) {
  return [
    '# SynthBlaster reference screen: test, vga',
    '# a test state',
    'glyphs',
    ...Array(25).fill(glyph.repeat(80)),
    'fg',
    ...Array(25).fill(hexRow(fg)),
    'bg',
    ...Array(25).fill(hexRow(bg)),
    '',
  ].join('\n');
}

/** A dump of 4000 bytes: every cell `ch` with attribute `attr`. */
function dump(ch, attr) {
  const buf = Buffer.alloc(4000);
  for (let i = 0; i < 2000; i++) {
    buf[i * 2] = ch;
    buf[i * 2 + 1] = attr;
  }
  return buf;
}

describe('SCREENS', () => {
  test('lists each screen once, with its views; a reference is <screen>.<view>.scr', () => {
    assert.equal(new Set(SCREENS.map((s) => s.name)).size, SCREENS.length);
    assert.deepEqual(SCREENS.map((s) => s.name), [
      'overview', 'overview-help', 'quit-prompt', 'channel-4op', 'channel-2op', 'channel-layer1', 'channel-layer2', 'channel-fader',
      'channel-help', 'channel-help-2', 'setup', 'setup-heard', 'sound-list', 'sound-list-channel', 'overview-drums', 'kit-list',
      'channel-drum',
    ]);
    for (const screen of SCREENS) assert.deepEqual(screen.views, ['vga', 'mono']);
    assert.equal(referenceFile('overview-help', 'mono'), 'overview-help.mono.scr');
  });
});

describe('parseScr and formatScr', () => {
  test('parse the three grids', () => {
    const screen = parseScr(scrText({ glyph: 'x', fg: 'A', bg: '2' }));
    assert.equal(screen.glyphs.length, 25);
    assert.equal(screen.glyphs[24], 'x'.repeat(80));
    assert.equal(screen.fg[3][79], 10);
    assert.equal(screen.bg[0][0], 2);
  });

  test('format writes the title, the sample and the grids, and parse reads back what was formatted', () => {
    const cells = dumpToCells(dump(0xdb, 0x1f));
    cells.fg[4][5] = 12;
    const text = formatScr(cells, { screen: 'overview', view: 'mono', sample: 'the sample' });
    const lines = text.split('\n');
    assert.equal(lines.length, 81);
    assert.equal(lines[0], '# SynthBlaster reference screen: overview, mono');
    assert.equal(lines[1], '# the sample');
    assert.equal(text.endsWith('\n'), true);
    assert.deepEqual(parseScr(text), cells);
    assert.equal(formatScr(parseScr(text), { screen: 'overview', view: 'mono', sample: 'the sample' }), text);
  });

  test('format writes the colours as upper-case hex digits', () => {
    const lines = formatScr(dumpToCells(dump(0x41, 0xbe)), META).split('\n');
    assert.equal(lines[29], hexRow('E'));
    assert.equal(lines[55], hexRow('B'));
  });

  test('refuse each format error', () => {
    const good = scrText();
    const lines = good.split('\n');
    const withLine = (n, text) => lines.map((l, i) => (i === n - 1 ? text : l)).join('\n');
    assert.throws(() => parseScr(good.replaceAll('\n', '\r\n')), /CR/);
    assert.throws(() => parseScr(good.slice(0, -1)), /line feed/);
    assert.throws(() => parseScr(`${good}extra\n`), /expected 80 lines/);
    assert.throws(() => parseScr(withLine(1, '# ReBeep reference screen: test, vga')), /line 1/);
    assert.throws(() => parseScr(withLine(2, 'no hash')), /line 2/);
    assert.throws(() => parseScr(withLine(3, 'glyph')), /"glyphs"/);
    assert.throws(() => parseScr(withLine(29, 'FG')), /"fg"/);
    assert.throws(() => parseScr(withLine(55, 'bg ')), /"bg"/);
    assert.throws(() => parseScr(withLine(10, ' '.repeat(79))), /line 10: 79 glyphs/);
    assert.throws(() => parseScr(withLine(10, 'x'.repeat(79) + '中')), /line 10: U\+4E2D is not a CP437/);
    assert.throws(() => parseScr(withLine(30, hexRow('a'))), /line 30: expected 80 upper-case hex/);
    assert.throws(() => parseScr(withLine(80, '0'.repeat(79))), /line 80/);
  });
});

describe('dumpToCells', () => {
  test('maps CP437 bytes the way the references write them, byte 0 as a space', () => {
    const buf = dump(0x20, 0x07);
    buf[0] = 0x00;
    buf[2] = 0xc9;
    buf[4] = 0x10;
    buf[6] = 0x7f;
    buf[8] = 0xfa;
    buf[10] = 0xc7;
    const row = dumpToCells(buf).glyphs[0];
    assert.equal(Array.from(row).slice(0, 6).join(''), ' ╔►⌂·╟');
  });

  test('splits each attribute into foreground (low nibble) and background (high nibble)', () => {
    const cells = dumpToCells(dump(0x41, 0x9c));
    assert.equal(cells.fg[10][10], 12);
    assert.equal(cells.bg[10][10], 9);
  });

  test('refuses a dump that is not 4000 bytes', () => {
    assert.throws(() => dumpToCells(Buffer.alloc(3999)), /4000 bytes, got 3999/);
  });
});

describe('compareScreens', () => {
  const same = () => dumpToCells(dump(0x41, 0x1e));

  test('finds nothing between a screen and itself', () => {
    assert.deepEqual(compareScreens(same(), same()), []);
  });

  test('names a differing cell by its glyph, background or foreground, in that order of priority', () => {
    const got = same();
    got.glyphs[2] = 'B' + got.glyphs[2].slice(1);
    got.bg[2][1] = 3;
    got.fg[2][2] = 3;
    const found = compareScreens(same(), got);
    assert.deepEqual(found.map((d) => [d.row, d.col, d.what]), [[2, 0, 'glyph'], [2, 1, 'bg'], [2, 2, 'fg']]);
    assert.deepEqual(found[2].want, { ch: 'A', fg: 14, bg: 1 });
    assert.deepEqual(found[2].got, { ch: 'A', fg: 3, bg: 1 });
  });

  test('ignores the foreground of a space, but not its background', () => {
    const want = dumpToCells(dump(0x20, 0x07));
    const got = dumpToCells(dump(0x20, 0x07));
    got.fg[5][5] = 12;
    assert.deepEqual(compareScreens(want, got), []);
    got.bg[5][5] = 4;
    assert.deepEqual(compareScreens(want, got).map((d) => d.what), ['bg']);
  });

  test('describeDifferences reports the first five as row,col: expected ... got ... and counts the rest', () => {
    const got = same();
    for (let col = 0; col < 7; col++) got.fg[1][col] = 2;
    const text = describeDifferences(compareScreens(same(), got));
    assert.match(text, /^7 cells differ: 1,0: expected 'A' fg E bg 1, got 'A' fg 2 bg 1; 1,1: /);
    assert.equal(text.match(/\d+,\d+: expected/g).length, 5);
    assert.match(text, /; 2 more$/);
  });
});

describe('monoCardCells', () => {
  /** What a mono card shows for one colour cell: `[character, attribute]`. */
  const shown = (ch, attr) => {
    const out = monoCardCells(Buffer.from([ch, attr]));
    return [out[0], out[1]];
  };

  test('text becomes normal, bright or inverse by its colours', () => {
    assert.deepEqual(shown(0x41, 0x07), [0x41, 0x07]);
    assert.deepEqual(shown(0x41, 0x03), [0x41, 0x07]);
    assert.deepEqual(shown(0x41, 0x0b), [0x41, 0x0f]);
    assert.deepEqual(shown(0x41, 0x0f), [0x41, 0x0f]);
    assert.deepEqual(shown(0x41, 0x80 | 0x0f), [0x41, 0x0f]);
    assert.deepEqual(shown(0x41, 0x10), [0x41, 0x70]);
    assert.deepEqual(shown(0x41, 0x7f), [0x41, 0x70]);
    assert.deepEqual(shown(0x41, 0x87), [0x41, 0x07]);
  });

  test('text in black on black shows as a blank, and no cell gets attribute 00h', () => {
    assert.deepEqual(shown(0x41, 0x00), [0x20, 0x07]);
    const cells = monoCardCells(Buffer.from(Array.from({ length: 512 }, (_, i) => (i % 2 ? (i >> 1) & 0xff : (i * 7) & 0xff))));
    for (let at = 1; at < cells.length; at += 2) assert.notEqual(cells[at], 0, `attribute at cell ${(at - 1) / 2}`);
  });

  test('a space is a blank, inverse on a coloured background, and a solid block when both colours are the same', () => {
    assert.deepEqual(shown(0x20, 0x07), [0x20, 0x07]);
    assert.deepEqual(shown(0x00, 0x1e), [0x20, 0x70]);
    assert.deepEqual(shown(0xff, 0x1e), [0x20, 0x70]);
    assert.deepEqual(shown(0x20, 0x80), [0x20, 0x07]);
    assert.deepEqual(shown(0x20, 0x33), [0xdb, 0x07]);
    assert.deepEqual(shown(0x20, 0xbb), [0xdb, 0x0f]);
  });

  test('a block is solid, bright from colour 9', () => {
    assert.deepEqual(shown(0xdb, 0x03), [0xdb, 0x07]);
    assert.deepEqual(shown(0xdb, 0x0b), [0xdb, 0x0f]);
    assert.deepEqual(shown(0xdb, 0x00), [0x20, 0x07]);
  });

  test('half blocks become the half that is not black, and a solid block when both are, bright when both are', () => {
    assert.deepEqual(shown(0xdf, 0x03), [0xdf, 0x07]);
    assert.deepEqual(shown(0xdf, 0x30), [0xdc, 0x07]);
    assert.deepEqual(shown(0xdc, 0x0b), [0xdc, 0x0f]);
    assert.deepEqual(shown(0xdc, 0xb0), [0xdf, 0x0f]);
    assert.deepEqual(shown(0xdf, 0x13), [0xdb, 0x07]);
    assert.deepEqual(shown(0xdf, 0xbb), [0xdb, 0x0f]);
    assert.deepEqual(shown(0xdf, 0x9b), [0xdb, 0x0f]);
    assert.deepEqual(shown(0xdd, 0x0b), [0xdd, 0x0f]);
    assert.deepEqual(shown(0xdd, 0xb0), [0xde, 0x0f]);
    assert.deepEqual(shown(0xde, 0x0b), [0xde, 0x0f]);
    assert.deepEqual(shown(0xdc, 0x00), [0x20, 0x07]);
  });

  test('a shade keeps its glyph on black, inverts on a coloured background, and is a solid block over two colours', () => {
    assert.deepEqual(shown(0xb0, 0x08), [0xb0, 0x07]);
    assert.deepEqual(shown(0xb1, 0x0b), [0xb1, 0x0f]);
    assert.deepEqual(shown(0xb2, 0x20), [0xb2, 0x70]);
    assert.deepEqual(shown(0xb0, 0x00), [0x20, 0x07]);
    assert.deepEqual(shown(0xb0, 0x83), [0xdb, 0x07]);
    assert.deepEqual(shown(0xb0, 0x9b), [0xdb, 0x0f]);
  });

  test('converts a whole screen cell by cell and leaves the input alone', () => {
    const back = dump(0x41, 0x0b);
    const before = Buffer.from(back);
    const card = monoCardCells(back);
    assert.equal(card.length, 4000);
    assert.deepEqual(card, dump(0x41, 0x0f));
    assert.deepEqual(back, before);
  });
});
