// Remakes the page's composed images: the favicon, the touch icon, the social card and the README logo.
// Each is a temporary HTML page set in the page's own pixel font and screenshotted by a headless Chrome or Edge. The
// card and the logo show the mascot (site/img/mascot.webp: run mascot.mjs first), and ffmpeg then cuts the card to 256
// colours. Windows, macOS or Linux; Node built-ins only.
//
//   node .claude/skills/update-site/scripts/wordmark.mjs [--browser <path>]
//
// The font is embedded in each page as a data: URL, so a file:// restriction can never swap in a fallback font. A
// first headless run reads back whether the font loaded and fails loudly if it did not.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const argv = process.argv.slice(2);
const at = argv.indexOf('--browser');

const BROWSERS = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];
const browser = at >= 0 && argv[at + 1] ? argv[at + 1] : BROWSERS.find((p) => fs.existsSync(p));
if (!browser) throw new Error('no Chrome or Edge found: pass --browser <path>');

const MIB = 1024 * 1024;
const FONT = 'Web437 IBM VGA 8x16';
const dataUrl = (type, file) => `data:${type};base64,${fs.readFileSync(path.join(repo, file)).toString('base64')}`;
const fontUrl = dataUrl('font/woff', 'site/fonts/Web437_IBM_VGA_8x16.woff');
const mascotUrl = dataUrl('image/webp', 'site/img/mascot.webp');

// The page's palette (site/css/site.css :root).
const CYAN = '24, 208, 240';
const CYAN_2 = '92, 224, 246';
const MAGENTA = '250, 28, 253';
const MAGENTA_2 = '255, 124, 255';
const WHITE = '240, 240, 240';

const glow = (blur, strength = 0.6) =>
  `text-shadow: 0 0 ${blur}px rgba(${CYAN}, ${strength}), 0 0 2px rgba(${CYAN_2}, 0.85);`;

// The font's letters sit a pixel high in the cell and leave its last column blank: nudge by whole screen pixels to centre them.
const centre = (size) => `transform: translate(${Math.round(size / 32)}px, ${size / 16}px);`;

// The mascot with the same light as the page's hero: a cyan outline, a halo, and magenta on the floor under it.
const mascot = (width) => ({
  css: `
    .art { position: relative; width: ${width}px; }
    .art img { position: relative; z-index: 1; display: block; width: 100%; filter:
      drop-shadow(0 0 1px rgba(${CYAN_2}, 0.9)) drop-shadow(0 0 10px rgba(${CYAN}, 0.5))
      drop-shadow(0 0 34px rgba(16, 96, 208, 0.65)); }
    .halo { position: absolute; inset: -4% -6% 0; border-radius: 50%; filter: blur(18px);
      background: radial-gradient(circle at 50% 38%, rgba(${CYAN}, 0.3), transparent 68%); }
    .floor { position: absolute; left: 2%; right: 8%; bottom: -6%; height: 15%; border-radius: 50%; filter: blur(8px);
      background: radial-gradient(ellipse at center, rgba(${MAGENTA}, 0.6), rgba(${MAGENTA}, 0.14) 45%, transparent 72%); }`,
  body: `<div class="art"><div class="halo"></div><div class="floor"></div><img src="${mascotUrl}" alt=""></div>`,
});

const page = ({ width, height, css, body }) => `<!doctype html>
<html><head><meta charset="utf-8"><style>
@font-face { font-family: "${FONT}"; src: url(${fontUrl}) format("woff"); }
html, body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; background: #101010; }
body { position: relative; display: grid; place-items: center; font-family: "${FONT}"; font-weight: 400; font-synthesis: none; }
p { margin: 0; white-space: nowrap; }
${css}
</style></head><body>${body}
<script>
document.fonts.load('16px "${FONT}"').then(
  function (faces) { document.documentElement.dataset.font = faces.length ? 'ok' : 'missing'; },
  function () { document.documentElement.dataset.font = 'failed'; });
</script></body></html>`;

// Letters at 16, 32, 48 ... px: the font's 8x16 pixel grid, scaled by a whole number, stays crisp.
const dots = `radial-gradient(rgba(${WHITE}, 0.09) 1px, transparent 1.6px) 0 0 / 14px 14px`;

const card = mascot(470);
const logo = mascot(640);

const IMAGES = [
  {
    out: 'site/img/favicon-32.png',
    width: 32,
    height: 32,
    css: `.sb { font-size: 32px; line-height: 32px; color: rgb(${CYAN}); ${glow(6, 0.5)} ${centre(32)} }`,
    body: '<p class="sb">SB</p>',
  },
  {
    out: 'site/img/apple-touch-icon.png',
    width: 180,
    height: 180,
    css: `
      body { background: radial-gradient(circle at 50% 50%, rgba(${CYAN}, 0.16), transparent 70%), #101010; }
      .sb { font-size: 112px; line-height: 1; color: rgb(${CYAN}); ${glow(24)} ${centre(112)} }`,
    body: '<p class="sb">SB</p>',
  },
  {
    out: 'site/img/og-card.png',
    width: 1200,
    height: 630,
    colours: 256,
    css: `
      .bg { position: absolute; inset: 0; background: ${dots};
        -webkit-mask-image: radial-gradient(ellipse 75% 85% at 50% 42%, #000 0%, rgba(0, 0, 0, 0.5) 50%, transparent 88%); }
      .power { position: absolute; top: 0; left: 0; right: 0; height: 4px;
        background: linear-gradient(90deg, transparent, rgba(16, 96, 208, 0.8) 25%, rgb(${CYAN}) 50%, rgba(16, 96, 208, 0.8) 75%, transparent); }
      main { position: relative; display: grid; justify-items: center; gap: 54px; }
      .tag { font-size: 32px; line-height: 1; color: rgb(${WHITE}); }
      .tag i { font-style: normal; color: rgb(${CYAN}); ${glow(14)} }
      .tag b { font-weight: 400; color: rgb(${MAGENTA_2}); text-shadow: 0 0 14px rgba(${MAGENTA}, 0.8); }
      ${card.css}`,
    body: `<div class="bg"></div><div class="power"></div>
      <main>${card.body}<p class="tag">Play an <i>OPL3 Sound Blaster</i> from any <b>MIDI</b> keyboard or DAW.</p></main>`,
  },
  {
    out: 'docs/images/synth-blaster-logo.png',
    width: 800,
    height: 700,
    css: logo.css,
    body: logo.body,
  },
];

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'synblast-wordmark-'));
const profile = path.join(work, 'profile');

function headless(args) {
  const run = spawnSync(
    browser,
    ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--virtual-time-budget=3000',
      `--user-data-dir=${profile}`, '--no-first-run', ...args],
    { encoding: 'utf8', timeout: 60000, maxBuffer: 16 * MIB },
  );
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`${path.basename(browser)} exited ${run.status}: ${run.stderr.slice(-400)}`);
  return run.stdout;
}

/** Rewrites a screenshot with a palette of at most `colours` colours. */
function cutColours(file, colours) {
  const small = `${file}.small.png`;
  const run = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf',
    `split[a][b];[a]palettegen=max_colors=${colours}:stats_mode=single[p];[b][p]paletteuse=dither=bayer:bayer_scale=3`,
    '-frames:v', '1', '-update', '1', small], { encoding: 'utf8' });
  if (run.error || run.status !== 0) throw new Error(`ffmpeg could not cut ${path.basename(file)}: ${run.error?.message ?? run.stderr}`);
  fs.renameSync(small, file);
}

function pngSize(file) {
  const b = fs.readFileSync(file);
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47) throw new Error(`${file} is not a PNG`);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), bytes: b.length };
}

try {
  for (const image of IMAGES) {
    const name = path.basename(image.out, '.png');
    const html = path.join(work, `${name}.html`);
    fs.writeFileSync(html, page(image));
    const url = pathToFileURL(html).href;
    const size = `--window-size=${image.width},${image.height}`;

    if (!headless([size, '--dump-dom', url]).includes('data-font="ok"')) {
      throw new Error(`${name}: the Web437 pixel font did not load, so the image would use a fallback font`);
    }
    const shot = path.join(work, `${name}.png`);
    headless([size, `--screenshot=${shot}`, url]);
    if (image.colours) cutColours(shot, image.colours);

    const got = pngSize(shot);
    if (got.width !== image.width || got.height !== image.height) {
      throw new Error(`${name}: expected ${image.width}x${image.height}, got ${got.width}x${got.height}`);
    }
    if (got.bytes >= MIB) throw new Error(`${name}: ${got.bytes} bytes is over the 1 MiB file limit`);
    const dest = path.join(repo, image.out);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(shot, dest);
    console.log(`${image.out}  ${got.width}x${got.height}  ${(got.bytes / 1024).toFixed(1)} KB`);
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
