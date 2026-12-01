// Cuts a demo video: the screen recording fades in and out, then the art fades in, holds and fades out to
// black. Also fits the art into a YouTube thumbnail. Needs ffmpeg and ffprobe on PATH; Node built-ins only.
//
//   node render.mjs --video <recording> --art <image> --out <video.mp4>
//                   [--fade-in 0.4] [--fade-out 1] [--hold 2.4] [--gain=<dB>] [--thumbnail <thumb.png>] [--force]
//   node render.mjs --art <image> --thumbnail <thumb.png> [--force]
//
// --art    an image on a black background; it is fitted to the frame, never cropped
// --gain   raises (or lowers) the recording's volume; without it the sound is left as recorded
// --force  overwrite outputs that already exist
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const FPS = 60;
const RATE = 48000;
const ART_HEIGHT = 1000; // of 1080: a small black margin above and below
const QUIET_PEAK_DB = -12;

const fail = (message) => {
  console.error(`render: ${message}`);
  process.exit(1);
};

let opt;
try {
  ({ values: opt } = parseArgs({
    options: {
      video: { type: 'string' },
      art: { type: 'string' },
      out: { type: 'string' },
      thumbnail: { type: 'string' },
      'fade-in': { type: 'string', default: '0.4' },
      'fade-out': { type: 'string', default: '1' },
      hold: { type: 'string', default: '2.4' },
      gain: { type: 'string' },
      force: { type: 'boolean', default: false },
    },
  }));
} catch (err) {
  fail(err.message);
}

if (!opt.art) fail('--art <image> is required');
if (!opt.video && !opt.thumbnail) fail('give --video and --out, --thumbnail, or both');
if (Boolean(opt.video) !== Boolean(opt.out)) fail('--video and --out go together');
for (const file of [opt.art, opt.video].filter(Boolean)) if (!existsSync(file)) fail(`no such file: ${file}`);
for (const file of [opt.out, opt.thumbnail].filter(Boolean)) {
  if (!opt.force && existsSync(file)) fail(`${file} exists: pass --force to replace it`);
  if ([opt.art, opt.video].some((input) => input && path.resolve(input) === path.resolve(file))) {
    fail(`${file} is also an input`);
  }
}

const number = (name, min) => {
  const value = Number(opt[name]);
  if (!Number.isFinite(value) || value < min) fail(`--${name} must be a number of at least ${min}`);
  return value;
};

function run(tool, args) {
  const result = spawnSync(tool, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  if (result.error) fail(result.error.code === 'ENOENT' ? `${tool} is not on PATH` : result.error.message);
  if (result.status !== 0) fail(`${tool} failed:\n${result.stderr.trim()}`);
  return result;
}

const ffmpeg = (args) => run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);

function probe(file) {
  const entries = 'stream=codec_type,width,height,r_frame_rate,nb_frames:format=duration';
  return JSON.parse(run('ffprobe', ['-v', 'error', '-show_entries', entries, '-of', 'json', file]).stdout);
}

/** The loudest sample of a file's audio, in dB below full scale, or null when ffmpeg reports none. */
function peakDb(file) {
  const { stderr } = run('ffmpeg', ['-hide_banner', '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-']);
  const match = /max_volume: (-?[\d.]+) dB/.exec(stderr);
  return match ? Number(match[1]) : null;
}

const fit = (w, h) => `scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos`;
const centre = (w, h) => `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black`;

if (opt.thumbnail) {
  ffmpeg(['-i', opt.art, '-vf', `${fit(1280, 720)},${centre(1280, 720)}`, '-frames:v', '1', '-update', '1', opt.thumbnail]);
  console.log(`thumbnail: ${opt.thumbnail} (1280x720)`);
}

if (opt.video) {
  // ffmpeg reads a fade of 0 s as its 25-frame default, so a fade has to last at least a few frames.
  const fadeIn = number('fade-in', 0.05);
  const fadeOut = number('fade-out', 0.05);
  const hold = number('hold', 0);
  const gain = opt.gain === undefined ? 0 : number('gain', -60);

  const source = probe(opt.video);
  const hasAudio = source.streams.some((s) => s.codec_type === 'audio');
  const demoFrames = Math.round(Number(source.format.duration) * FPS);
  const demo = demoFrames / FPS;
  const cardFrames = Math.round((fadeIn + hold + fadeOut) * FPS);
  const card = cardFrames / FPS;
  if (fadeIn + fadeOut > demo) fail(`the fades are longer than the ${demo.toFixed(1)} s recording`);
  if (cardFrames < 1) fail('the art needs some time on screen');

  const fades = (kind, length) =>
    `${kind}=t=in:st=0:d=${fadeIn},${kind}=t=out:st=${(length - fadeOut).toFixed(4)}:d=${fadeOut}`;
  const silence = (length) => `anullsrc=channel_layout=stereo:sample_rate=${RATE},atrim=duration=${length}`;
  const sound = hasAudio
    ? `[0:a]aresample=${RATE},aformat=channel_layouts=stereo,volume=${gain}dB,apad,atrim=duration=${demo},` +
      'asetpts=PTS-STARTPTS'
    : silence(demo);

  const graph = [
    `[0:v]fps=${FPS}:start_time=0,${fit(1920, 1080)},${centre(1920, 1080)},tpad=stop_mode=clone:stop_duration=0.2,` +
      `trim=end_frame=${demoFrames},setpts=PTS-STARTPTS,setsar=1,format=yuv420p,${fades('fade', demo)}[v0]`,
    `${sound},${fades('afade', demo)}[a0]`,
    `[1:v]${fit(1920, ART_HEIGHT)},${centre(1920, 1080)},scale=in_range=pc:out_range=tv:out_color_matrix=bt709,` +
      `format=yuv420p,setsar=1,trim=end_frame=${cardFrames},setpts=PTS-STARTPTS,${fades('fade', card)}[v1]`,
    `${silence(card)}[a1]`,
    '[v0][a0][v1][a1]concat=n=2:v=1:a=1[joined][a]',
    // Without this last fps filter the joined video comes out at 25 fps and drops frames.
    `[joined]fps=${FPS}[v]`,
  ].join(';');

  ffmpeg([
    '-i', opt.video,
    '-loop', '1', '-framerate', String(FPS), '-t', String(card + 0.2), '-i', opt.art,
    '-filter_complex', graph, '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p',
    '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', opt.out,
  ]);

  const video = probe(opt.out).streams.find((s) => s.codec_type === 'video');
  const expected = demoFrames + cardFrames;
  if (Number(video.nb_frames) !== expected || video.r_frame_rate !== `${FPS}/1`) {
    fail(`${opt.out} has ${video.nb_frames} frames at ${video.r_frame_rate} fps, expected ${expected} at ${FPS}/1`);
  }
  console.log(`video: ${opt.out} (${video.width}x${video.height}, ${FPS} fps, ${(expected / FPS).toFixed(2)} s)`);
  console.log(`  recording 0 to ${demo.toFixed(2)} s, then the art to ${(demo + card).toFixed(2)} s`);

  const peak = hasAudio ? peakDb(opt.video) : null;
  if (!hasAudio) console.log('  the recording has no sound');
  else if (peak !== null && peak + gain < QUIET_PEAK_DB) {
    console.log(`  quiet: the sound peaks at ${(peak + gain).toFixed(1)} dB. --gain=${(-1 - peak).toFixed(1)} puts it at -1 dB`);
  } else if (peak !== null && peak + gain > 0) {
    console.log(`  too loud: --gain=${gain} clips. Use ${(-1 - peak).toFixed(1)} or less`);
  }
}
