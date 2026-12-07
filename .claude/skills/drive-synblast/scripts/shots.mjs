// Turns raw 86Box screenshots of SYNBLAST (Tools > Take raw screenshot) into the published pictures: 4:3 PNGs and a
// looping GIF in docs/images/interface/. Needs ffmpeg on PATH.
//
//   node shots.mjs --map <shots.json> [--repo <repo root>]
//
// shots.json (paths relative to it):
//   { "stills": { "overview": "raw/overview.png", "channel-2op": "raw/two-14.png" },
//     "rolls":  ["raw/two-21.png", "raw/four-13.png", ...] }
// Writes <still>.png for each still, and random.gif from the rolls, one frame each in the order given.
//
// A text screen's pixels are taller than wide: a CRT shows it at 4:3. Every output is 960x720: each pixel is enlarged
// 4x by nearest neighbour, then box-filtered down, so the text stays sharp and only edges blend.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const W = 960;
const H = 720;
const FRAME_SECONDS = 1.4;
const SCALE = `scale=iw*4:ih*4:flags=neighbor,scale=${W}:${H}:flags=area`;
/** What a card's text mode puts out, pixel for pixel: VGA, EGA, Hercules. */
const RAW_SIZES = ['720x400', '640x350', '720x348'];

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

function ffmpeg(args) {
  const run = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { encoding: 'utf8' });
  if (run.error) throw new Error(`ffmpeg not found: ${run.error.message}`);
  if (run.status !== 0) throw new Error(`ffmpeg failed: ${run.stderr.trim()}`);
}

/** A raw shot is the card's own pixels: a PNG of a text mode's size, not the host's scaled window. */
function checkRaw(file) {
  const head = readFileSync(file).subarray(0, 24);
  if (head.toString('latin1', 1, 4) !== 'PNG') throw new Error(`${file} is not a PNG`);
  const size = `${head.readUInt32BE(16)}x${head.readUInt32BE(20)}`;
  if (!RAW_SIZES.includes(size)) throw new Error(`${file} is ${size}, not ${RAW_SIZES.join(', ')}: take it with "Take raw screenshot"`);
}

const mapFile = path.resolve(arg('--map', ''));
const repo = path.resolve(arg('--repo', process.cwd()));
const map = JSON.parse(readFileSync(mapFile, 'utf8'));
const from = (p) => path.resolve(path.dirname(mapFile), p);
const out = path.join(repo, 'docs', 'images', 'interface');
mkdirSync(out, { recursive: true });

const written = [];
for (const [name, raw] of Object.entries(map.stills ?? {})) {
  checkRaw(from(raw));
  const file = path.join(out, `${name}.png`);
  ffmpeg(['-i', from(raw), '-vf', SCALE, '-compression_level', '9', '-pred', 'mixed', file]);
  written.push(file);
}

const frames = (map.rolls ?? []).map(from);
if (frames.length > 0) {
  frames.forEach(checkRaw);
  const inputs = frames.flatMap((f) => ['-i', f]);
  const scaled = frames.map((_, i) => `[${i}:v]${SCALE}[f${i}]`).join(';');
  const labels = frames.map((_, i) => `[f${i}]`).join('');
  // One palette for all frames, no dithering, each frame held FRAME_SECONDS, looping. A frame lasts until the next one
  // starts, so the last has no length of its own: -final_delay gives it one.
  const gif = path.join(out, 'random.gif');
  ffmpeg([...inputs, '-filter_complex',
    `${scaled};${labels}concat=n=${frames.length}:v=1:a=0,settb=1/1000,setpts=N*${FRAME_SECONDS * 1000},split[a][b];` +
      '[a]palettegen=stats_mode=full:reserve_transparent=0[p];[b][p]paletteuse=dither=none',
    '-loop', '0', '-final_delay', String(Math.round(FRAME_SECONDS * 100)), '-fps_mode', 'passthrough', gif]);
  written.push(gif);
}

for (const file of written) {
  console.log(`${path.relative(repo, file).replaceAll('\\', '/')}  ${(statSync(file).size / 1024).toFixed(1)} KB`);
}
