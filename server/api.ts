import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { attempt, oneOf, shape, text } from '../src/online/checks';
import { readChange } from '../src/hero/gear';
import { readNodes } from '../src/hero/hero';
import { ROLES } from '../src/sim/roles';
import type { Heroes } from './heroes';

/** Enough for a hero with a full bag. */
const MOST_BYTES = 32_768;
const KEY = /^Bearer ([\w-]{43})$/;
/** Addresses of a computer or a network of one's own, where a web server passes on what comes from outside. */
const OWN = /^(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|^::1$|^f[cd]/;

const readTree = shape({ role: oneOf(...ROLES), nodes: readNodes });
const readCode = shape({ words: text(200) });

/**
 * Answers what a page asks about its hero:
 *
 * - `POST /hero` begins one, `GET /hero` gives it back.
 * - `POST /hero/tree` changes the skill tree of one role.
 * - `POST /hero/gear` does something with an item, also at the forge.
 * - `POST /hero/open` opens a hero with the four words, and `POST /hero/words` makes new ones.
 *
 * Gives false for any other address.
 */
export function answerHero(heroes: Heroes, request: IncomingMessage, response: ServerResponse): boolean {
  const path = (request.url ?? '').split('?')[0]!;
  if (path !== '/hero' && !path.startsWith('/hero/')) return false;
  const say = (status: number, body: object = {}) => {
    if (response.headersSent) return;
    response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    response.end(JSON.stringify(body));
  };
  answer(heroes, `${request.method} ${path}`, request, say).catch((error) => {
    console.error(error);
    say(500);
  });
  return true;
}

async function answer(
  heroes: Heroes,
  asked: string,
  request: IncomingMessage,
  say: (status: number, body?: object) => void,
): Promise<void> {
  const body = request.method === 'POST' ? await bodyOf(request) : undefined;
  if (body === 'tooLong') return say(413);
  switch (asked) {
    case 'POST /hero': {
      const welcome = await heroes.begin(addressOf(request), (body as { hero?: unknown } | undefined)?.hero);
      return welcome ? say(200, welcome) : say(429);
    }
    case 'POST /hero/open': {
      const code = attempt(readCode, body);
      if (!code) return say(400);
      const opened = await heroes.openWith(code.words, addressOf(request));
      return typeof opened === 'object' ? say(200, opened) : say(opened === 'wait' ? 429 : 404);
    }
  }
  const key = KEY.exec(request.headers.authorization ?? '')?.[1];
  const id = key && heroes.find(key);
  if (!id) return say(401);
  switch (asked) {
    case 'GET /hero':
      return say(200, { hero: heroes.heroOf(id) });
    case 'POST /hero/tree': {
      const change = attempt(readTree, body);
      if (!change) return say(400);
      const isDone = heroes.changeTree(id, change.role, change.nodes);
      return say(isDone ? 200 : 409, { hero: heroes.heroOf(id) });
    }
    case 'POST /hero/gear': {
      const change = readChange(body);
      const result = change && heroes.changeGear(id, change);
      return result ? say(result.isDone ? 200 : 409, { gear: result.gear }) : say(400);
    }
    case 'POST /hero/words':
      return say(200, { words: await heroes.changeWords(id, key) });
    default:
      return say(404);
  }
}

async function bodyOf(request: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  let length = 0;
  for await (const part of request) {
    length += (part as Buffer).length;
    if (length > MOST_BYTES) return 'tooLong';
    parts.push(part as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString());
  } catch {
    return undefined;
  }
}

/** Where a request comes from, also if a web server on the same network has passed it on. */
export function addressOf({ socket, headers }: Pick<IncomingMessage, 'socket' | 'headers'>): string {
  const address = socket.remoteAddress ?? '';
  const last = String(headers['x-forwarded-for'] ?? '').split(',').at(-1)!.trim();
  return OWN.test(address) && isIP(last) ? last : address;
}
