// Serves the MIDI player and your song files to a browser on this PC. The page sends the notes itself, so this
// never touches a MIDI device. Node built-ins only.
//
//   node .claude/skills/midi-player/scripts/player.mjs [--port 8099] [--songs <folder>]
//
// --songs  the song folder, by default songs/ in the synblast home (~/.synblast). One folder a game, holding
//          .mid, .midi, .mus or .wad files. It is read again each time the page loads.
import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { repoRoot, resolveHome } from '../../../../tools/lib/paths.mjs';

const { values } = parseArgs({ options: { port: { type: 'string', default: '8099' }, songs: { type: 'string' } } });
const port = Number(values.port);
const folder = values.songs ? path.resolve(values.songs) : path.join(resolveHome(), 'songs');

const page = new URL('player.html', import.meta.url);
const banks = path.join(repoRoot(), 'src', 'banks', 'banks.json');
const SONG = /\.(mid|midi|mus|wad)$/i;
const byName = new Intl.Collator('en', { numeric: true }).compare;

const entries = (dir) => readdir(dir, { withFileTypes: true }).catch(() => []);

// The songs on disk now, as `file` -> what the page shows. A file outside the game folders is under "Other".
async function scan() {
  const songs = new Map();
  const add = (group, dir, names, prefix) => {
    for (const name of names.filter((e) => e.isFile() && SONG.test(e.name)).map((e) => e.name).sort(byName)) {
      songs.set(prefix + name, { group, label: name.replace(SONG, ''), path: path.join(dir, name) });
    }
  };
  const top = await entries(folder);
  for (const game of top.filter((e) => e.isDirectory()).map((e) => e.name).sort(byName)) {
    add(game, path.join(folder, game), await entries(path.join(folder, game)), `${game}/`);
  }
  add('Other', folder, top, '');
  return songs;
}

let songs = new Map();

const decode = (text) => {
  try { return decodeURIComponent(text); } catch { return ''; }
};

async function answer(url) {
  if (url === '/') return ['text/html; charset=utf-8', await readFile(page)];
  if (url === '/banks.json') {
    const { banks: list, names } = JSON.parse(await readFile(banks, 'utf8'));
    return ['application/json', JSON.stringify({ banks: list.map((bank) => bank.name), names })];
  }
  if (url === '/songs.json') {
    songs = await scan();
    const list = [...songs].map(([file, { group, label }]) => ({ group, label, file }));
    return ['application/json', JSON.stringify({ folder, songs: list })];
  }
  // Only what the last list named is served, looked up by its exact name, so no address can reach outside it.
  const song = url.startsWith('/songs/') ? songs.get(decode(url.slice('/songs/'.length))) : undefined;
  return song ? ['audio/midi', await readFile(song.path)] : null;
}

createServer(async (request, response) => {
  try {
    const found = request.method === 'GET' ? await answer(request.url.split('?')[0]) : null;
    if (!found) return response.writeHead(404).end();
    response.writeHead(200, { 'content-type': found[0], 'cache-control': 'no-store' }).end(found[1]);
  } catch (error) {
    console.error(`${request.url}: ${error.message}`);
    response.writeHead(500).end();
  }
}).listen(port, '127.0.0.1', async () => {
  songs = await scan();
  console.log(`player on http://127.0.0.1:${port}/ with ${songs.size} song files from ${folder}`);
});
