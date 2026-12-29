// Draws the page's "How it works" animation: keys send MIDI to the card's MIDI input, the engine gives each note a voice, and the
// OPL3 plays. The voices are not hand-drawn: a short phrase runs through the engine's reference model
// (tools/lib/enginemodel.mjs), and the lamps, pairs, steals and counter follow what the model reports.
// Node built-ins only.
//
//   node .claude/skills/update-site/scripts/engineflow.mjs
//
// It writes the two SVGs between <!-- flow:start --> and <!-- flow:end --> in site/index.html (a wide one and a phone
// one) and their timing into site/css/flow.css. Change the phrase, the layout or the words here, never in the output.
import fs from 'node:fs';
import path from 'node:path';
import { createModel, firstCandidate, KIND, PAIRS, VOICES } from '../../../../tools/lib/enginemodel.mjs';
import { SHAPE_FOUR } from '../../../../tools/lib/sounds.mjs';

const repo = path.resolve(import.meta.dirname, '..', '..', '..', '..');

const LOOP = 16; // seconds
const FADE = 2.4; // how long a released note keeps its voice
const TRAVEL = 0.5; // a MIDI packet's trip from the keys to the engine
const STILL = 6.2; // the moment drawn without JavaScript and under reduced motion: every voice playing

// ---------- the phrase: [seconds, 'on' | 'off', MIDI channel (1-16), note] ----------
const PHRASE = [];
const note = (on, off, channel, key) => PHRASE.push([on, 'on', channel, key], [off, 'off', channel, key]);
note(0.8, 10.4, 2, 36); // bass
note(1.5, 10.8, 3, 60); // strings: four-operator
note(1.75, 11.0, 3, 64);
note(2.0, 11.2, 3, 67);
note(2.7, 7.5, 5, 72); // organ
note(3.2, 11.6, 7, 55); // pad
note(3.4, 11.7, 7, 59);
note(3.6, 11.8, 7, 62);
note(4.2, 7.0, 4, 65); // electric piano: four-operator
note(4.55, 11.4, 4, 69);
note(5.0, 6.6, 1, 76); // piano, filling the last three voices
note(5.35, 10.0, 1, 79);
note(5.7, 10.2, 1, 84);
note(8.1, 12.0, 6, 74); // lead: no free voice, so the oldest released note makes room
note(8.7, 12.2, 6, 77);
note(9.4, 12.4, 6, 81);

const CAPTIONS = [
  [0, 'WAITING FOR A NOTE'],
  [0.8, 'A NOTE TAKES A VOICE'],
  [1.5, 'A 4-OP PROGRAM TAKES A PAIR'],
  [2.7, 'ALL CHANNELS SHARE THE POOL'],
  [5.7, 'ALL 18 VOICES BUSY'],
  [8.1, 'OLDEST RELEASED NOTE MAKES ROOM'],
  [10.0, 'RELEASED NOTES FADE OUT'],
  [14.6, 'WAITING FOR A NOTE'],
];

// The phrase's own one-layer programs, so that the built-in ones can change without moving the picture: channels 3 and 4
// are four-operator, the rest two-operator.
const SHAPES = Array.from({ length: 16 }, (_, i) => (i === 2 || i === 3 ? SHAPE_FOUR : 0));

// ---------- run it through the engine ----------
function run() {
  const model = createModel({ shapes: SHAPES });
  const queue = PHRASE.map(([t, kind, channel, key], i) => ({ t, kind, channel, key, i }));
  const log = [];
  const owner = new Array(VOICES).fill(null);
  const next = () => queue.sort((a, b) => a.t - b.t || (a.i ?? 0) - (b.i ?? 0)).shift();
  while (queue.length) {
    const item = next();
    if (item.kind === 'free') {
      if (owner[item.voice] !== item.note) continue; // stolen before its fade ended
      const why = model.free(item.voice);
      if (why) throw new Error(`free at ${item.t}: ${why}`);
      for (const v of item.note.voices) {
        owner[v] = null;
      }
      log.push({ t: item.t, type: 'free', note: item.note });
      continue;
    }
    const status = (item.kind === 'on' ? 0x90 : 0x80) | (item.channel - 1);
    const events = model.message({ kind: 'channel', status, d0: item.key, d1: item.kind === 'on' ? 100 : 0 }, firstCandidate);
    for (const e of events) {
      const four = e.shape === SHAPE_FOUR;
      const pair = four ? PAIRS.find(([a]) => a === e.voice) : [e.voice];
      if (e.kind === KIND.ON) {
        const n = { channel: e.part + 1, key: e.note, four, voices: pair };
        for (const v of pair) owner[v] = n;
        log.push({ t: item.t, type: 'on', note: n });
      } else if (e.kind === KIND.OFF) {
        const n = owner[e.voice];
        log.push({ t: item.t, type: 'off', note: n });
        queue.push({ t: item.t + FADE, kind: 'free', voice: e.voice, note: n });
      } else if (e.kind === KIND.CUT) {
        const n = owner[e.voice];
        for (const v of n.voices) owner[v] = null;
        log.push({ t: item.t, type: 'cut', note: n });
      }
    }
  }
  const sounding = model.voices().filter((v) => v.state !== 'free').length;
  if (sounding) throw new Error(`${sounding} voices still sound when the loop ends`);
  if (log.some((e) => e.t >= LOOP - 0.5)) throw new Error('the phrase runs into the end of the loop');
  return log;
}

const log = run();

// ---------- timelines: [seconds, value] points, straight lines between them ----------
const valueAt = (points, t) => {
  let before = points[0];
  for (const point of points) {
    if (point[0] > t) {
      const span = point[0] - before[0];
      return span > 0 ? before[1] + ((point[1] - before[1]) * (t - before[0])) / span : before[1];
    }
    before = point;
  }
  return before[1];
};

/** Cuts a timeline at `t`, then appends the given points. */
const from = (points, t, ...more) => {
  const level = valueAt(points, t);
  while (points.length && points[points.length - 1][0] >= t) points.pop();
  points.push([t, level], ...more);
};

/** A timeline that is `on` during each [start, end] span, with short ramps, and 0 otherwise. */
function spans(list, ramp = 0.06) {
  const sorted = [...list].sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [a, b, level = 1] of sorted) {
    const last = merged[merged.length - 1];
    if (last && a <= last[1] + ramp * 2 && last[2] === level) last[1] = Math.max(last[1], b);
    else merged.push([a, b, level]);
  }
  const points = [[0, 0]];
  for (const [a, b, level] of merged) {
    if (a <= 0) points[0] = [0, level];
    else points.push([a, 0], [a + ramp, level]);
    if (b < LOOP) points.push([b, level], [b + ramp, 0]);
    else points.push([LOOP, level]);
  }
  return points;
}

const lamps = Array.from({ length: VOICES }, () => [[0, 0]]);
const digits = new Map(); // "voice:channel" -> spans
const pairSpans = PAIRS.map(() => []);
const steals = Array.from({ length: VOICES }, () => []);
const open = new Map(); // note -> { start }
const counts = [[0, 0]];
let busy = 0;

for (const event of log) {
  const { t, type, note: n } = event;
  if (type === 'on') {
    open.set(n, t);
    busy += n.voices.length;
    for (const v of n.voices) from(lamps[v], t, [t + 0.08, 1]);
  } else if (type === 'off') {
    for (const v of n.voices) from(lamps[v], t, [t + 0.15, 0.7], [t + FADE - 0.05, 0.2], [t + FADE, 0]);
  } else {
    const end = t;
    busy -= n.voices.length;
    for (const v of n.voices) {
      from(lamps[v], t, [t + 0.05, 0]);
      if (!digits.has(`${v}:${n.channel}`)) digits.set(`${v}:${n.channel}`, []);
      digits.get(`${v}:${n.channel}`).push([open.get(n), end]);
      if (type === 'cut') steals[v].push(t);
    }
    if (n.four) pairSpans[PAIRS.findIndex(([a]) => a === n.voices[0])].push([open.get(n), end]);
  }
  counts.push([t, busy]);
}
/** The busy-voice count after the last event at or before `t`. */
const countAt = (t) => counts.reduce((level, [at, value]) => (at <= t ? value : level), 0);
const countTimes = [...new Set(counts.map(([t]) => t))];

const keySpans = Array.from({ length: 24 }, () => []);
for (const [t, kind, channel, key] of PHRASE) {
  if (kind !== 'on') continue;
  const off = PHRASE.find(([u, k, c, n]) => k === 'off' && c === channel && n === key && u > t)[0];
  // the key goes down as the packet leaves, and a held key is drawn briefly, as fingers would play it
  keySpans[key % 24].push([Math.max(0, t - TRAVEL), Math.min(off, t + 0.7)]);
}
const onTimes = [...new Set(log.filter((e) => e.type === 'on').map((e) => e.t))];

// ---------- CSS ----------
const pct = (t) => `${Math.round((Math.min(LOOP, Math.max(0, t)) / LOOP) * 10000) / 100}%`;
const num = (v) => String(Math.round(v * 1000) / 1000);
const css = [];
const named = new Map(); // keyframe body -> name, so identical timelines share one

function keyframes(stops) {
  const body = stops.map(([t, rule]) => `${pct(t)}{${rule}}`).filter((s, i, all) => s !== all[i - 1]).join('');
  if (!named.has(body)) {
    const name = `fl${named.size}`;
    named.set(body, name);
    css.push(`@keyframes ${name}{${body}}`);
    css.push(`.flow.is-live .${name}{animation-name:${name}}`);
  }
  return named.get(body);
}

/** An element whose opacity follows a timeline: its class, and the opacity it shows when nothing moves. */
function fade(points) {
  const stops = points.map(([t, v]) => [t, `opacity:${num(v)}`]);
  if (points[points.length - 1][0] < LOOP) stops.push([LOOP, `opacity:${num(points[points.length - 1][1])}`]);
  return `class="fa ${keyframes(stops)}" opacity="${num(valueAt(points, STILL))}"`;
}

// ---------- SVG ----------
const rect = (x, y, w, h, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}"${extra ? ` ${extra}` : ''}/>`;
const text = (x, y, body, cls, extra = '') => `<text class="${cls}" x="${x}" y="${y}"${extra ? ` ${extra}` : ''}>${body}</text>`;
const mid = 'text-anchor="middle"';

const WHITE = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23];
const BLACK = [[1, 0], [3, 1], [6, 3], [8, 4], [10, 5], [13, 7], [15, 8], [18, 10], [20, 11], [22, 12]];

function keyboard(x, y, w, h) {
  const out = [];
  const kw = w / 14;
  out.push(rect(x - 10, y - 22, w + 20, h + 32, 'rx="10" class="kbd__case"'));
  out.push(rect(x - 2, y - 14, 36, 4, 'class="kbd__trim"'), rect(x + w - 34, y - 14, 36, 4, 'class="kbd__trim"'));
  WHITE.forEach((semi, i) => {
    out.push(rect(num(x + i * kw + 1), y, num(kw - 2), h, 'class="kbd__white"'));
    if (keySpans[semi].length) {
      out.push(`<g ${fade(spans(keySpans[semi]))}>${rect(num(x + i * kw + 1), y, num(kw - 2), h, 'class="kbd__hit"')}</g>`);
    }
  });
  for (const [semi, after] of BLACK) {
    const bx = num(x + (after + 1) * kw - kw * 0.32);
    const bw = num(kw * 0.64);
    out.push(rect(bx, y, bw, num(h * 0.6), 'class="kbd__black"'));
    if (keySpans[semi].length) {
      out.push(`<g ${fade(spans(keySpans[semi]))}>${rect(bx, y, bw, num(h * 0.6), 'class="kbd__hit"')}</g>`);
    }
  }
  return out.join('');
}

/** MIDI packets: each leaves the keys and reaches the engine as its note takes a voice. */
function packets(x, y, dx, dy) {
  return onTimes.map((t) => {
    const leave = Math.max(0.01, t - TRAVEL);
    const move = (s) => `translate(${num(dx * s)}px,${num(dy * s)}px)`;
    const name = keyframes([
      [0, `opacity:0;transform:${move(0)}`],
      [leave - 0.01, `opacity:0;transform:${move(0)}`],
      [leave, `opacity:1;transform:${move(0)}`],
      [t, `opacity:1;transform:${move(1)}`],
      [t + 0.02, `opacity:0;transform:${move(1)}`],
      [LOOP, `opacity:0;transform:${move(1)}`],
    ]);
    return `<g class="fa ${name}" opacity="0">${rect(x - 9, y - 9, 18, 18, 'rx="4" class="midi__halo"')}${rect(x - 4, y - 4, 8, 8, 'class="midi__bit"')}</g>`;
  }).join('');
}

/** A timeline that follows voice `v`'s lamp, brightened by `gain`, during each [start, end] span. */
function follow(v, list, gain) {
  const bright = (level) => Math.min(1, level * gain);
  const stops = [[0, 0]];
  for (const [a, b] of [...list].sort((p, q) => p[0] - q[0])) {
    stops.push([a, 0], [a + 0.08, 1]);
    stops.push(...lamps[v].filter(([t]) => t > a + 0.08 && t < b).map(([t, level]) => [t, bright(level)]));
    stops.push([b, bright(valueAt(lamps[v], b - 0.001))], [b + 0.01, 0]);
  }
  return stops;
}

/** The 18 voices: columns are channels of the chip's two banks; the top two rows join into the six pairs. */
function voices(x, y, size, gap, bankGap) {
  const out = [];
  const spot = (v) => {
    const bank = v < 9 ? 0 : 1;
    const i = v % 9;
    const column = bank * 3 + (i % 3);
    const row = Math.floor(i / 3);
    return {
      x: x + column * (size + gap) + bank * (bankGap - gap),
      y: y + row * (size + gap) + (row === 2 ? 20 : 0),
    };
  };
  PAIRS.forEach(([a, b], i) => {
    const top = spot(a);
    const h = spot(b).y + size - top.y;
    const frame = (cls) => rect(top.x - 4, top.y - 4, size + 8, h + 8, `rx="10" class="${cls}"`);
    out.push(frame('pair'));
    // the frame is as bright as the pair's lamps, while a four-operator note has them
    if (pairSpans[i].length) out.push(`<g ${fade(follow(a, pairSpans[i], 1.3))}>${frame('pair--lit')}</g>`);
  });
  const rule = spot(6).y - 12;
  const right = spot(17).x + size;
  out.push(`<path class="voices__rule" d="M${x - 4} ${rule}H${right + 4}"/>`);
  for (let v = 0; v < VOICES; v++) {
    const { x: vx, y: vy } = spot(v);
    out.push(rect(vx, vy, size, size, 'rx="7" class="lamp"'));
    if (lamps[v].length > 1) {
      out.push(`<g ${fade(lamps[v])}>${rect(vx - 3, vy - 3, size + 6, size + 6, 'rx="9" class="lamp__halo"')}${rect(vx, vy, size, size, 'rx="7" class="lamp__lit"')}</g>`);
    }
    for (const [id, list] of digits) {
      const [voice, channel] = id.split(':').map(Number);
      if (voice !== v) continue;
      // the number is as bright as its lamp, while this channel has the voice
      out.push(`<g ${fade(follow(v, list, 1.6))}>${text(vx + size / 2, vy + size / 2 + 6, channel, 'lamp__ch', mid)}</g>`);
    }
    for (const t of steals[v]) {
      const name = keyframes([
        [0, 'opacity:0;transform:scale(1)'],
        [t - 0.01, 'opacity:0;transform:scale(1)'],
        [t, 'opacity:1;transform:scale(1)'],
        [t + 0.7, 'opacity:0;transform:scale(1.7)'],
        [LOOP, 'opacity:0;transform:scale(1.7)'],
      ]);
      out.push(`<g class="fa fa--centre ${name}" opacity="0">${rect(vx - 2, vy - 2, size + 4, size + 4, 'rx="9" class="lamp__steal"')}</g>`);
    }
  }
  return out.join('');
}

function counter(x, y) {
  const out = [text(x - 18, y, 'VOICES', 'flow__label', 'text-anchor="end"'), text(x + 24, y, '/18', 'flow__label')];
  for (const value of [...new Set(counts.map(([, v]) => v))].sort((a, b) => a - b)) {
    const stops = [];
    for (const t of [0, ...countTimes]) stops.push([t, countAt(t) === value ? 1 : 0]);
    const stepped = [];
    let last = stops[0][1];
    for (const [t, v] of stops) {
      if (v !== last) stepped.push([t - 0.01, last], [t, v]);
      else if (!stepped.length) stepped.push([t, v]);
      last = v;
    }
    out.push(`<g ${fade(stepped)}>${text(x + 22, y, value, 'flow__count', 'text-anchor="end"')}</g>`);
  }
  return out.join('');
}

function captions(x, y) {
  // one caption per wording: "WAITING" comes round twice
  const byText = new Map();
  CAPTIONS.forEach(([t, words], i) => {
    if (!byText.has(words)) byText.set(words, []);
    byText.get(words).push([t, CAPTIONS[i + 1]?.[0] ?? LOOP]);
  });
  return [...byText].map(([words, list]) => `<g ${fade(spans(list.map(([a, b]) => [a, b - 0.12]), 0.1))}>${text(x, y, words, 'flow__caption', mid)}</g>`).join('');
}

/** A timeline that follows how many voices are busy, from `low` when idle to `high` with all of them. */
function activity(low, high) {
  const points = [[0, low]];
  for (const t of countTimes.filter((u) => u > 0)) {
    from(points, t, [t + 0.3, low + ((high - low) * countAt(t)) / VOICES]);
  }
  return points;
}

/** The OPL3's output: an FM wave that scrolls all the time and grows with the voices. */
function wave(id, x, y, w, amplitude) {
  const period = 56;
  const points = [];
  for (let px = 0; px <= w + period; px += 2) {
    const a = (2 * Math.PI * px) / period;
    points.push(`${px ? 'L' : 'M'}${px} ${num(Math.round(-amplitude * Math.sin(a + 2.1 * Math.sin(2 * a)) * 10) / 10)}`);
  }
  const grow = activity(0.06, 1);
  const name = keyframes([...grow, [LOOP, grow[grow.length - 1][1]]].map(([t, v]) => [t, `transform:scaleY(${num(v)})`]));
  return `<clipPath id="${id}">${rect(x, y - amplitude - 8, w, 2 * amplitude + 16)}</clipPath>
<g clip-path="url(#${id})"><g transform="translate(${x} ${y})"><g class="fa ${name}" transform="scale(1 ${num(valueAt(grow, STILL))})"><path class="fm__wave" d="${points.join('')}"/></g></g></g>`;
}

const GLYPH = 'M4 0h2v11H4zM6 1h3v1h1v1h1v3h-1V4H9V3H6zM1 9h4v1h1v3H5v1H1v-1H0v-3h1z';
const notes = (spots) => `<g ${fade(activity(0, 1))}>${spots.map(([x, y], i) => `<g transform="translate(${x} ${y}) scale(1.6)"><path class="pix-note pix-note--${i + 1}" d="${GLYPH}"/></g>`).join('')}</g>`;

function chip(x, y, w, h, pins) {
  const out = [`<g ${fade(activity(0, 1))}>${rect(x - 8, y - 8, w + 16, h + 16, 'rx="20" class="chip__bloom"')}</g>`];
  for (let px = x + 18; px <= x + w - 24; px += pins) out.push(rect(px, y - 7, 6, 7, 'class="chip__pin"'), rect(px, y + h, 6, 7, 'class="chip__pin"'));
  out.push(rect(x, y, w, h, 'rx="12" class="chip__body"'), `<circle class="chip__dot" cx="${x + 16}" cy="${y + 16}" r="4"/>`);
  out.push(text(x + w / 2, y + h / 2 + 2, 'OPL3', 'flow__big flow__big--fm', mid));
  out.push(text(x + w / 2, y + h / 2 + 26, 'FM chip', 'flow__sub', mid));
  return out.join('');
}

function mpu(x, y, w, h) {
  const led = spans(onTimes.map((t) => [t - TRAVEL / 2 - 0.06, t - TRAVEL / 2 + 0.14]), 0.03);
  return `${rect(x, y, w, h, 'rx="12" class="mpu__body"')}${text(x + w / 2, y + h / 2 - 2, 'MIDI IN', 'flow__big flow__big--midi', mid)}${text(x + w / 2, y + h / 2 + 22, "the card's MIDI port", 'flow__sub', mid)}<circle class="mpu__led-off" cx="${x + w - 12}" cy="${y + 12}" r="4"/><g ${fade(led)}><circle class="mpu__led" cx="${x + w - 12}" cy="${y + 12}" r="4"/></g>`;
}

const DESC = 'Keys played on a keyboard or DAW send MIDI to the card\'s MIDI input. The engine gives each note its voices from the chip\'s 18: one for a simple program, more for a four-operator or two-layer one. When all 18 are busy, the oldest released note gives up its voices. The OPL3 chip plays them.';

const svg = (kind, viewBox, body) => `<svg class="flow__svg flow__svg--${kind}" viewBox="${viewBox}" role="img" aria-labelledby="flow-${kind}-title flow-${kind}-desc">
<title id="flow-${kind}-title">How SynthBlaster plays a note</title>
<desc id="flow-${kind}-desc">${DESC}</desc>
${body.join('\n')}
</svg>`;

// Wide: left to right.
const wide = svg('h', '0 0 1200 430', [
  `<path class="wire wire--midi" d="M262 215H540"/>`,
  `<path class="wire wire--fm" d="M870 215H920"/>`,
  `<g ${fade(activity(0, 1))}><path class="wire wire--fm-lit" d="M870 215H920"/></g>`,
  packets(274, 215, 272, 0),
  text(142, 140, 'KEYBOARD / DAW', 'flow__label flow__label--midi', mid),
  keyboard(30, 188, 224, 74),
  mpu(318, 170, 180, 90),
  rect(540, 44, 330, 340, 'rx="18" class="engine"'),
  text(705, 76, 'SynthBlaster engine', 'flow__label', mid),
  voices(558, 100, 40, 8, 22),
  counter(726, 306),
  captions(705, 352),
  chip(920, 165, 160, 100, 22),
  wave('flow-h-wave', 1092, 215, 108, 34),
  notes([[950, 108], [994, 96], [1036, 112]]),
  text(1146, 292, 'SOUND OUT', 'flow__label flow__label--fm', mid),
]);

// Phone: top to bottom.
const tall = svg('v', '0 0 360 786', [
  `<path class="wire wire--midi" d="M180 112V250"/>`,
  `<path class="wire wire--fm" d="M180 556V595"/>`,
  `<g ${fade(activity(0, 1))}><path class="wire wire--fm-lit" d="M180 556V595"/></g>`,
  packets(180, 118, 0, 128),
  text(180, 18, 'KEYBOARD / DAW', 'flow__label flow__label--midi', mid),
  keyboard(40, 56, 280, 56),
  mpu(80, 144, 200, 74),
  rect(14, 244, 332, 312, 'rx="18" class="engine"'),
  text(180, 276, 'SynthBlaster engine', 'flow__label', mid),
  voices(33, 298, 40, 9, 19),
  counter(201, 503),
  captions(180, 537),
  chip(100, 602, 160, 90, 22),
  wave('flow-v-wave', 70, 732, 220, 24),
  notes([[284, 622], [306, 600], [58, 614]]),
  text(180, 782, 'SOUND OUT', 'flow__label flow__label--fm', mid),
]);

// ---------- write ----------
const page = path.join(repo, 'site', 'index.html');
const html = fs.readFileSync(page, 'utf8');
const marks = /(<!-- flow:start -->)[\s\S]*?(\r?\n[ \t]*<!-- flow:end -->)/;
if (!marks.test(html)) throw new Error('site/index.html has no flow:start and flow:end markers');
const generated = `\n<!-- Made by .claude/skills/update-site/scripts/engineflow.mjs: change it there. -->\n${wide}\n${tall}`;
fs.writeFileSync(page, html.replace(marks, (_all, start, end) => `${start}${generated}${end}`));

const sheet = `/* Made by .claude/skills/update-site/scripts/engineflow.mjs: change it there.
   The engine diagram's clock: one ${LOOP} s loop that every part shares, so they stay in step. It runs only once site.js
   marks the diagram live, and holds with it. */
.flow.is-live .fa{animation:${LOOP}s linear infinite}
.flow.is-held .fa,.is-paused .flow .fa{animation-play-state:paused}
${css.join('\n')}
`;
fs.writeFileSync(path.join(repo, 'site', 'css', 'flow.css'), sheet);

const cut = log.filter((e) => e.type === 'cut').length;
const peak = Math.max(...counts.map(([, v]) => v));
console.log(`site/css/flow.css  ${(Buffer.byteLength(sheet) / 1024).toFixed(1)} KB, ${named.size} timelines`);
console.log(`site/index.html    diagram ${(Buffer.byteLength(generated) / 1024).toFixed(1)} KB`);
console.log(`phrase: ${onTimes.length} notes in ${LOOP} s, peak ${peak}/18 voices, ${cut} stolen, ${countAt(STILL)}/18 in the still picture`);
for (const e of log.filter((x) => x.type !== 'off')) {
  console.log(`  ${e.t.toFixed(2).padStart(5)}  ${e.type.padEnd(4)} ch${String(e.note.channel).padStart(2)}  voice${e.note.four ? 's' : ' '} ${e.note.voices.join('+')}`);
}
