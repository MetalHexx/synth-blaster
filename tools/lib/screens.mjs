// The reference-screen check, from ReBeep's: parses the `.scr` files in tests/screens, reads a 4000-byte text-screen dump
// (what `SYNBLAST /DUMP=<screen> /OUT=<file>` writes) into the same shape, and compares them cell by cell.
//
// A `.scr` file (UTF-8, LF): line 1 `# SynthBlaster reference screen: <screen>, <view>`, line 2 `# <sample state>`,
// line 3 `glyphs`, 25 rows of 80 characters, `fg`, 25 rows of 80 upper-case hex digits, `bg`, 25 more.
// Two cells match when they have the same glyph and background, and the same foreground unless the glyph is a space.

export const COLS = 80;
export const ROWS = 25;

/**
 * The displays a machine's video card can give SYNBLAST, the one list (a profile's `display` is one of its keys), and what
 * each must report in VIDEO: the soft-font block lines (VGA's 16-line font, EGA's 14, none on a mono card), and whether
 * the card is a mono one.
 */
export const DISPLAYS = {
  vga: { card: 0, blocks: 16 },
  ega: { card: 0, blocks: 14 },
  mono: { card: 1, mono: 1, blocks: 0 },
};

const OVERVIEW_CHANNELS =
  'the overview with sample data: version X.Y.Z, Sound Blaster MIDI at 220h, Dropped 0, Errors 0; 16 channels, their programs ' +
  'from banks F1 to F3 with numbers from 1 to 128, channel 3 edited (*), some sounding with ' +
  'lit activity and voices (a full block for two, a half block for one), channels 4 and 9 four-op, channel 1 layered with a four-op layer and channel 11 layered with two ' +
  'two-op layers, channels 1 and 11 with a muted layer (M at the end of the row), channel 10 on drums (DRUM, F1\'s kit), volumes from 0 to 127 with partial tip cells, all three positions';

const OVERVIEW_BASE =
  `${OVERVIEW_CHANNELS}; channel 3 selected with focus on Program and its sound at octave 0; 13 of 18 voices in use; ` +
  "the piano's C4 and G4 held (names C4 G4)";

const OVERVIEW_SAMPLE = `${OVERVIEW_BASE}; the passed-over notice on row 21 (the saved MPU-401 does not answer: playing from Sound Blaster MIDI)`;

const OVERVIEW_DRUMS_SAMPLE =
  `${OVERVIEW_CHANNELS}; channel 10 selected with focus on Program; 13 of 18 voices in use; the piano's keys 36 and 38 ` +
  'held on it (names Bass Drum 1, Snare 1); the passed-over notice on row 21';

const KIT_LIST_SAMPLE =
  `${OVERVIEW_DRUMS_SAMPLE}; the kit list open over it on channel 10: bank F1 DMXOPL3, slots 1 to 48, its one kit in ` +
  'slot 1 selected and the other slots empty';

const UNSAVED_SAMPLE = `${OVERVIEW_BASE}; the unsaved notice on row 21 (could not save the input in SYNBLAST.CFG: SYNBLAST asks again next time)`;

const SETUP_SAMPLE =
  'the setup screen with sample data: version X.Y.Z; the MPU-401 at 330h and Sound Blaster MIDI at 220h both available, ' +
  'the MPU-401 focused, nothing heard; no mouse, not /CHECK';

const SETUP_HEARD_SAMPLE =
  'the setup screen with sample data: version X.Y.Z; the MPU-401 with no P field (not available), Sound Blaster MIDI at 220h ' +
  'focused and heard (a note chose it); no mouse, not /CHECK';

const CHANNEL_4OP_SAMPLE =
  'the channel view of channel 3 with sample data: the one-layer four-op program Warm Strings from F3 49, edited (FM-AM, feedback 3, ' +
  "octave 3), focus on operator 2's Attack Rate; the piano's C4 and G4 held (names C3 G3 at octave 3)";

const CHANNEL_2OP_SAMPLE =
  'the channel view of channel 12 with sample data: the one-layer two-op program Bell from F2 15, edited (AM, feedback 5, octave 5), ' +
  "focus on Connection; the piano's C, E and G held (names C4 E4 G4 at octave 5)";

const LAYERED_BASE = 'the channel view of channel 9 with sample data: the two-layer program Glass Choir from F1 92, octave 4, no piano key held';

const CHANNEL_LAYER1_SAMPLE =
  `${LAYERED_BASE}; layer 1 selected (four-op, AM-FM, feedback 5), Waveform focused (operator 1's Even-sine); layer 2 muted, ` +
  'the crossfader at 1, one step short of the layer 1 end';

const CHANNEL_LAYER2_SAMPLE =
  `${LAYERED_BASE}; layer 2 selected (two-op, FM, feedback 4, operator 2 selected, on Derived-square), Detune focused at -12, ` +
  'Interval +7; the crossfader at its centre, nothing muted';

const CHANNEL_FADER_SAMPLE = `${LAYERED_BASE}; layer 1 selected and muted, the crossfader focused at 65, one step past the centre`;

const LIST_SAMPLE =
  `${OVERVIEW_SAMPLE}; the sound list open over it on channel 3: bank F1 DMXOPL3, programs 17 to 64, program 57 ` +
  "selected; the piano's C4 and G4 held at octave 4";

const LIST_CHANNEL_SAMPLE =
  'the sound list open over the channel view of channel-4op: bank F3 Fat Man 4-OP, programs 81 to 128, program 128 selected; ' +
  "the piano's C4 and G4 held at octave 4";

const CHANNEL_DRUM_SAMPLE =
  "the channel view of channel 10 on drums with sample data: F1 DMXOPL3's kit 1, the drum on key 38, Snare 1, of two " +
  "layers and edited, focus on its Pitch, D2; the piano's keys 36 and 38 held (names Bass Drum 1, Snare 1)";

/**
 * The reference screens, the one list: `name` is what `SYNBLAST /DUMP=` draws, `views` the views checked ('vga' is the
 * colour roles, 'mono' the role table's mono column through `/MONO`), `sample` the state in words for the file's line 2.
 */
export const SCREENS = [
  { name: 'overview', views: ['vga', 'mono'], sample: OVERVIEW_SAMPLE },
  { name: 'overview-help', views: ['vga', 'mono'], sample: `${OVERVIEW_SAMPLE}; the help window open over it` },
  { name: 'quit-prompt', views: ['vga', 'mono'], sample: `${UNSAVED_SAMPLE}; the quit prompt open over it, with Stay focused` },
  { name: 'channel-4op', views: ['vga', 'mono'], sample: CHANNEL_4OP_SAMPLE },
  { name: 'channel-2op', views: ['vga', 'mono'], sample: CHANNEL_2OP_SAMPLE },
  { name: 'channel-layer1', views: ['vga', 'mono'], sample: CHANNEL_LAYER1_SAMPLE },
  { name: 'channel-layer2', views: ['vga', 'mono'], sample: CHANNEL_LAYER2_SAMPLE },
  { name: 'channel-fader', views: ['vga', 'mono'], sample: CHANNEL_FADER_SAMPLE },
  { name: 'channel-help', views: ['vga', 'mono'], sample: `${CHANNEL_4OP_SAMPLE}; the help window open over it, on its first page` },
  { name: 'channel-help-2', views: ['vga', 'mono'], sample: `${CHANNEL_4OP_SAMPLE}; the help window open over it, on its second page` },
  { name: 'setup', views: ['vga', 'mono'], sample: SETUP_SAMPLE },
  { name: 'setup-heard', views: ['vga', 'mono'], sample: SETUP_HEARD_SAMPLE },
  { name: 'sound-list', views: ['vga', 'mono'], sample: LIST_SAMPLE },
  { name: 'sound-list-channel', views: ['vga', 'mono'], sample: LIST_CHANNEL_SAMPLE },
  { name: 'overview-drums', views: ['vga', 'mono'], sample: OVERVIEW_DRUMS_SAMPLE },
  { name: 'kit-list', views: ['vga', 'mono'], sample: KIT_LIST_SAMPLE },
  { name: 'channel-drum', views: ['vga', 'mono'], sample: CHANNEL_DRUM_SAMPLE },
];

/** The reference file's name for a screen in a view. */
export const referenceFile = (screen, view) => `${screen}.${view}.scr`;

// One CP437 byte to the character the IBM VGA font draws for it: bytes 0-31 are the smiley-and-arrows set, 127 is
// the house, byte 0 is a space (the reference files write it as one).
const CP437 = Array.from(
  ' ☺☻♥♦♣♠•◘○◙♂♀♪♫☼' +
    '►◄↕‼¶§▬↨↑↓→←∟↔▲▼' +
    ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~⌂' +
    'ÇüéâäàåçêëèïîìÄÅ' +
    'ÉæÆôöòûùÿÖÜ¢£¥₧ƒ' +
    'áíóúñÑªº¿⌐¬½¼¡«»' +
    '░▒▓│┤╡╢╖╕╣║╗╝╜╛┐' +
    '└┴┬├─┼╞╟╚╔╩╦╠═╬╧' +
    '╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀' +
    'αßΓπΣσµτΦΘΩδ∞φε∩' +
    '≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ',
);
const CP437_SET = new Set(CP437);

const TITLE = '# SynthBlaster reference screen: ';
const GLYPHS_AT = 3;
const FG_AT = 29;
const BG_AT = 55;
const LINE_COUNT = 80;

/** Parses the text of a `.scr` file into `{ glyphs: string[25], fg: number[25][80], bg: number[25][80] }`. Throws on a bad format. */
export function parseScr(text) {
  if (text.includes('\r')) throw new Error('a .scr file uses LF line ends, found CR');
  if (!text.endsWith('\n')) throw new Error('the last line must end with a line feed');
  const lines = text.slice(0, -1).split('\n');
  if (lines.length !== LINE_COUNT) throw new Error(`expected ${LINE_COUNT} lines, found ${lines.length}`);
  if (!lines[0].startsWith(TITLE)) throw new Error(`line 1 must start "${TITLE}"`);
  if (!lines[1].startsWith('# ')) throw new Error('line 2 must start "# "');
  for (const [at, name] of [[GLYPHS_AT - 1, 'glyphs'], [FG_AT - 1, 'fg'], [BG_AT - 1, 'bg']]) {
    if (lines[at] !== name) throw new Error(`line ${at + 1} must be "${name}"`);
  }

  const glyphs = [];
  const fg = [];
  const bg = [];
  for (let row = 0; row < ROWS; row++) {
    const glyphLine = lines[GLYPHS_AT + row];
    const cells = Array.from(glyphLine);
    if (cells.length !== COLS) throw new Error(`line ${GLYPHS_AT + row + 1}: ${cells.length} glyphs, expected ${COLS}`);
    const bad = cells.find((c) => !CP437_SET.has(c));
    if (bad !== undefined) throw new Error(`line ${GLYPHS_AT + row + 1}: U+${bad.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')} is not a CP437 glyph`);
    glyphs.push(glyphLine);
    fg.push(parseHexRow(lines[FG_AT + row], FG_AT + row + 1));
    bg.push(parseHexRow(lines[BG_AT + row], BG_AT + row + 1));
  }
  return { glyphs, fg, bg };
}

function parseHexRow(line, lineNo) {
  if (!/^[0-9A-F]{80}$/.test(line)) throw new Error(`line ${lineNo}: expected 80 upper-case hex digits`);
  return Array.from(line, (c) => parseInt(c, 16));
}

/** The text of a `.scr` file for `cells` (the shape `parseScr` returns): the inverse of `parseScr`. */
export function formatScr({ glyphs, fg, bg }, { screen, view, sample }) {
  const hexRows = (rows) => rows.map((row) => row.map((v) => v.toString(16).toUpperCase()).join(''));
  return [
    `${TITLE}${screen}, ${view}`,
    `# ${sample}`,
    'glyphs',
    ...glyphs,
    'fg',
    ...hexRows(fg),
    'bg',
    ...hexRows(bg),
    '',
  ].join('\n');
}

/** Reads a 4000-byte text-screen dump (character, attribute for each cell, row by row; blink off) into the `.scr` shape. */
export function dumpToCells(buf) {
  if (buf.length !== COLS * ROWS * 2) throw new Error(`a screen dump is ${COLS * ROWS * 2} bytes, got ${buf.length}`);
  const glyphs = [];
  const fg = [];
  const bg = [];
  for (let row = 0; row < ROWS; row++) {
    let glyphRow = '';
    const fgRow = [];
    const bgRow = [];
    for (let col = 0; col < COLS; col++) {
      const at = (row * COLS + col) * 2;
      const attr = buf[at + 1];
      glyphRow += CP437[buf[at]];
      fgRow.push(attr & 0x0f);
      bgRow.push(attr >> 4);
    }
    glyphs.push(glyphRow);
    fg.push(fgRow);
    bg.push(bgRow);
  }
  return { glyphs, fg, bg };
}

/**
 * The cells where `got` differs from `want` by the compare rule, in row order, one entry per cell:
 * `{ row, col, want: { ch, fg, bg }, got: { ch, fg, bg }, what }` with `what` the first of 'glyph', 'bg', 'fg' that differs.
 */
export function compareScreens(want, got) {
  const cell = (screen, row, col) => ({
    ch: Array.from(screen.glyphs[row])[col],
    fg: screen.fg[row][col],
    bg: screen.bg[row][col],
  });
  const differences = [];
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const w = cell(want, row, col);
      const g = cell(got, row, col);
      let what = null;
      if (w.ch !== g.ch) what = 'glyph';
      else if (w.bg !== g.bg) what = 'bg';
      else if (w.ch !== ' ' && w.fg !== g.fg) what = 'fg';
      if (what) differences.push({ row, col, want: w, got: g, what });
    }
  }
  return differences;
}

const describeCell = (cell) => `'${cell.ch}' fg ${cell.fg.toString(16).toUpperCase()} bg ${cell.bg.toString(16).toUpperCase()}`;

/** The first `limit` differences as `row,col: expected … got …`, with how many more there are. */
export function describeDifferences(differences, limit = 5) {
  const shown = differences.slice(0, limit).map((d) => `${d.row},${d.col}: expected ${describeCell(d.want)}, got ${describeCell(d.got)}`);
  const more = differences.length > shown.length ? `; ${differences.length - shown.length} more` : '';
  return `${differences.length} cells differ: ${shown.join('; ')}${more}`;
}

const A_NORMAL = 0x07;
const A_BRIGHT = 0x0f;
const A_INVERSE = 0x70;
const BLANK = [0x20, A_NORMAL];
const SOLID = 0xdb;

/** What a mono card shows of a colour text attribute: inverse on a background other than 0 and 8, else bright, normal or nothing (0). */
function monoText(attr) {
  const fg = attr & 15;
  const bg = attr >> 4;
  if (bg !== 0 && bg !== 8) return A_INVERSE;
  if (fg >= 9) return A_BRIGHT;
  return fg !== 0 || bg === 8 ? A_NORMAL : 0;
}

const lit = (colour, ch) => [ch, colour >= 9 ? A_BRIGHT : A_NORMAL];

/** A cell in two halves of colours `first` (upper or left) and `second`, the glyphs covering one half each. */
function halves(first, second, firstHalf, secondHalf) {
  if (first !== 0 && second !== 0) return lit(Math.min(first, second), SOLID);
  if (first !== 0) return lit(first, firstHalf);
  if (second !== 0) return lit(second, secondHalf);
  return BLANK;
}

/** The [character, attribute] a mono card shows for a colour cell: SYNBLAST's `mono_cell`. */
function monoCell(ch, attr) {
  const fg = attr & 15;
  const bg = attr >> 4;
  switch (ch) {
    case 0x00:
    case 0x20:
    case 0xff:
      if (bg !== 0 && fg === bg) return lit(fg, SOLID);
      return monoText(attr) === A_INVERSE ? [0x20, A_INVERSE] : BLANK;
    case 0xdb:
      return halves(fg, fg, 0xdb, 0xdb);
    case 0xdf:
      return halves(fg, bg, 0xdf, 0xdc);
    case 0xdc:
      return halves(bg, fg, 0xdf, 0xdc);
    case 0xdd:
      return halves(fg, bg, 0xdd, 0xde);
    case 0xde:
      return halves(bg, fg, 0xdd, 0xde);
    case 0xb0:
    case 0xb1:
    case 0xb2:
      if (fg !== 0 && bg !== 0) return lit(Math.min(fg, bg), SOLID);
      if (fg !== 0) return lit(fg, ch);
      return bg !== 0 ? [ch, A_INVERSE] : BLANK;
    default:
      return monoText(attr) !== 0 ? [ch, monoText(attr)] : BLANK;
  }
}

/**
 * What a mono card (mode 7) must hold for a colour back buffer of 4000 bytes (character, attribute): each cell as
 * normal, bright or inverse; a space, block, half block or shade becomes the blocks that cover its parts that are not
 * black. No cell gets attribute 00h.
 */
export function monoCardCells(back) {
  const out = Buffer.alloc(back.length);
  for (let at = 0; at < back.length; at += 2) {
    const [ch, attr] = monoCell(back[at], back[at + 1]);
    out[at] = ch;
    out[at + 1] = attr;
  }
  return out;
}
