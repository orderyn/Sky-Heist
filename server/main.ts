import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, relative, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { answerHero } from './api';
import { Heroes } from './heroes';
import { Rooms } from './rooms';

/**
 * Serves the game and its rooms. Run `npm run build` first, then `npm start`.
 * The port comes from PORT, or is 8080. The heroes of the players are kept in the
 * folder that HEROES names.
 */

const FOLDER = join(import.meta.dirname, '..', 'dist');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

/** The game is a handful of small files, so they all stay in memory. */
const files = new Map(
  readdirSync(FOLDER, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      const address = `/${relative(FOLDER, path).split(sep).join('/')}`;
      const body = readFileSync(path);
      const type = TYPES[extname(path)] ?? 'application/octet-stream';
      return [address, { body, zipped: gzipSync(body), type }] as const;
    }),
);

/** A page that was opened before an update runs a script that is not here any more. */
const heroes = new Heroes(process.env.HEROES);
const rooms = new Rooms((script) => files.has(`/assets/${script}`), heroes);

const server = createServer((request, response) => {
  const path = (request.url ?? '/').split('?')[0]!;
  // An update waits for the fights to end.
  if (path === '/status') {
    response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    response.end(JSON.stringify({ fights: rooms.fights, heroesAreKept: heroes.areKept }));
    return;
  }
  if (answerHero(heroes, request, response)) return;
  const address = path === '/' ? '/index.html' : path;
  const file = files.get(address);
  if (!file || (request.method !== 'GET' && request.method !== 'HEAD')) {
    response.writeHead(file ? 405 : 404, { 'content-type': 'text/plain' });
    response.end(file ? 'Method not allowed' : 'Not found');
    return;
  }
  const zip = /\bgzip\b/.test(String(request.headers['accept-encoding']));
  const body = zip ? file.zipped : file.body;
  response.writeHead(200, {
    'content-type': file.type,
    'content-length': body.length,
    ...(zip && { 'content-encoding': 'gzip' }),
    vary: 'accept-encoding',
    'x-content-type-options': 'nosniff',
    // The names of the other files change with what is in them.
    'cache-control': address === '/index.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
  });
  response.end(request.method === 'HEAD' ? undefined : body);
});

server.on('upgrade', (request, stream, head) => {
  if (!rooms.accept(request, stream, head)) stream.destroy();
});

const port = Number(process.env.PORT ?? 8080);
server.listen(port, () => console.log(`Sky Warden is running at http://localhost:${port}/`));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    heroes.close();
    process.exit();
  });
}
