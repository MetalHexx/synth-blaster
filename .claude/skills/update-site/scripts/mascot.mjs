// Remakes the page's mascot, site/img/mascot.webp, from the art on black (docs/images/synthblaster-art.webp):
// the black around the art becomes transparent, so the page's glow follows its outline.
// Node built-ins only, with ffmpeg and ffprobe on PATH.
//
//   node .claude/skills/update-site/scripts/mascot.mjs
//
// Only near-black that connects to the image's edge is cleared, so the art's own dark parts stay. The flood starts
// where the black is at least 3 px wide, so it cannot leak through a thin dark outline into the art.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const repo = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const SOURCE = path.join(repo, 'docs', 'images', 'synthblaster-art.webp');
const OUT = path.join(repo, 'site', 'img', 'mascot.webp');
const WIDTH = 640;
const QUALITY = 90;
const BLACK = 26; // a pixel is near-black when no channel is above this
const GROW = 2; // px the cleared area then grows into near-black, back up to the outline

function run(tool, args, input) {
  const result = spawnSync(tool, args, { input, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (result.error) throw new Error(result.error.code === 'ENOENT' ? `${tool} is not on PATH` : result.error.message);
  if (result.status !== 0) throw new Error(`${tool} failed:\n${result.stderr.toString().trim()}`);
  return result.stdout;
}

const probed = JSON.parse(run('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'json', SOURCE]));
const { width, height } = probed.streams[0];
const pixels = run('ffmpeg', ['-v', 'error', '-i', SOURCE, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
if (pixels.length !== width * height * 4) throw new Error(`decoded ${pixels.length} bytes for ${width}x${height}`);

const count = width * height;
const dark = new Uint8Array(count);
for (let i = 0; i < count; i++) {
  dark[i] = Math.max(pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2]) <= BLACK ? 1 : 0;
}

/** True when the 3x3 block around the pixel is all near-black (outside the image counts as black). */
function wide(x, y) {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < width && ny < height && !dark[ny * width + nx]) return false;
    }
  }
  return true;
}

const clear = new Uint8Array(count);
const queue = [];
const visit = (x, y) => {
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  const i = y * width + x;
  if (clear[i] || !dark[i] || !wide(x, y)) return;
  clear[i] = 1;
  queue.push(i);
};
for (let x = 0; x < width; x++) {
  visit(x, 0);
  visit(x, height - 1);
}
for (let y = 0; y < height; y++) {
  visit(0, y);
  visit(width - 1, y);
}
while (queue.length) {
  const i = queue.pop();
  const x = i % width;
  const y = (i - x) / width;
  visit(x + 1, y);
  visit(x - 1, y);
  visit(x, y + 1);
  visit(x, y - 1);
}

for (let pass = 0; pass < GROW; pass++) {
  const grown = [];
  for (let i = 0; i < count; i++) {
    if (clear[i] || !dark[i]) continue;
    const x = i % width;
    if ((x > 0 && clear[i - 1]) || (x < width - 1 && clear[i + 1]) || clear[i - width] || clear[i + width]) grown.push(i);
  }
  for (const i of grown) clear[i] = 1;
}

let cleared = 0;
for (let i = 0; i < count; i++) {
  if (!clear[i]) continue;
  pixels.fill(0, i * 4, i * 4 + 4);
  cleared++;
}
if (cleared < count / 10) throw new Error('almost nothing was cleared: is the art on a black background?');

fs.mkdirSync(path.dirname(OUT), { recursive: true });
run('ffmpeg', [
  '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-i', '-',
  '-vf', `scale=${WIDTH}:-2:flags=lanczos`, '-c:v', 'libwebp', '-quality', String(QUALITY), '-compression_level', '6',
  '-frames:v', '1', OUT,
], pixels);

const made = JSON.parse(run('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'json', OUT])).streams[0];
console.log(`site/img/mascot.webp  ${made.width}x${made.height}  ${(fs.statSync(OUT).size / 1024).toFixed(1)} KB`);
console.log(`  cleared ${Math.round((cleared / count) * 100)}% of the source. Look at the outline before committing.`);
