import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { keep, makeItem } from '../src/hero/gear';
import { levelOf } from '../src/hero/hero';
import { experienceFor } from '../src/hero/levels';
import { STARTS } from '../src/hero/tree';
import { Keeper } from '../src/online/keeper';
import { Session } from '../src/online/session';
import { SocketLine } from '../src/online/socket-line';
import { answerHero } from './api';
import { Heroes } from './heroes';
import { Rooms } from './rooms';

/** Browsers with their heroes, and a real server that keeps them. */
let heroes = new Heroes();
const rooms = new Rooms(() => true, {
  buildOf: (...asked) => heroes.buildOf(...asked),
  learned: (...asked) => heroes.learned(...asked),
  change: (id, change) => heroes.change(id, change),
  find: (key: string) => heroes.find(key),
} as Heroes);
const server = createServer((request, response) => {
  if (!answerHero(heroes, request, response)) response.writeHead(404).end();
});
let address = '';
const open: { session: Session; clock: () => number }[] = [];
const loop = setInterval(() => {
  for (const { session, clock } of open) session.advance(clock());
}, 16);

beforeAll(async () => {
  server.on('upgrade', (request, stream, head) => {
    if (!rooms.accept(request, stream, head)) stream.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  address = `127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => {
  for (const { session } of open.splice(0)) session.leave();
});
afterAll(() => {
  clearInterval(loop);
  rooms.close();
  heroes.close();
  server.close();
});

/** All the experience that it takes to get to a level. */
const upTo = (level: number) => Array.from({ length: level - 1 }, (_, index) => experienceFor(index + 1)).reduce((a, b) => a + b, 0);
const eventually = (check: () => void) => vi.waitFor(check, { timeout: 4000, interval: 20 });

/** One browser, which remembers things. */
function browser() {
  const notes = new Map<string, string>();
  const memory = { recall: (name: string) => notes.get(name), store: (name: string, value: string) => void notes.set(name, value) };
  return (to: string | undefined) => new Keeper(memory, to);
}

async function visit(one = browser()) {
  const keeper = one(`http://${address}/hero`);
  await keeper.start();
  return keeper;
}

function play(keeper: Keeper, code: string, id: string, options: { alone?: boolean; clock?: () => number } = {}) {
  const { alone = false, clock = () => performance.now() } = options;
  const line = new SocketLine(`ws://${address}/room/${code}?player=${id}${alone ? '&alone=1' : ''}`, { hero: keeper.key, clock });
  const session = new Session(id, line, keeper.hero);
  session.enter();
  open.push({ session, clock });
  return { session, line };
}

const [FIRST] = STARTS.dps;

it('gives a browser the same hero again, and another one by the four words', async () => {
  const laptop = browser();
  const keeper = await visit(laptop);
  expect(keeper).toMatchObject({ hasServer: true, isLost: false });
  heroes.learned(heroes.find(keeper.key!)!, upTo(4));
  await keeper.refresh();
  expect(levelOf(keeper.hero)).toBe(4);
  expect(await keeper.changeTree('dps', [FIRST!])).toBe(true);

  const again = await visit(laptop);
  expect(again.key).toBe(keeper.key);
  expect(again.hero.trees.dps).toEqual([FIRST]);

  const phone = await visit();
  const { hero } = phone;
  expect(await phone.open('able able able able')).toBe('wrong');
  expect(levelOf(phone.hero)).toBe(1);
  expect(await phone.open(keeper.words!.toUpperCase())).toBe('opened');
  expect(phone.hero).toBe(hero);
  expect(phone.hero).toEqual(keeper.hero);

  // A new code locks the other devices out.
  const old = keeper.words!;
  expect(await phone.changeWords()).toBe(true);
  expect(phone.words).not.toBe(old);
  expect(await keeper.open(old)).toBe('wrong');
});

it('takes a change back that the server does not allow', async () => {
  const keeper = await visit();
  // Somebody changed the hero in this browser.
  keeper.hero.experience = upTo(9);
  expect(await keeper.changeTree('dps', [FIRST!])).toBe(false);
  expect(keeper.hero.trees.dps).toEqual([]);
  expect(levelOf(keeper.hero)).toBe(1);
});

it('goes on without a server, and says that nothing is saved', async () => {
  const one = browser();
  await visit(one);
  const lost = one('http://127.0.0.1:1/hero');
  await lost.start();
  expect(lost).toMatchObject({ hasServer: false, isLost: true });
  // A page without any server just keeps the hero itself.
  const alone = one(undefined);
  await alone.start();
  expect(alone.isLost).toBe(false);
});

it('brings a hero along to a new server', async () => {
  const one = browser();
  const keeper = await visit(one);
  heroes.learned(heroes.find(keeper.key!)!, upTo(6));
  await keeper.refresh();
  heroes.close();
  heroes = new Heroes();
  const again = await visit(one);
  expect(again.hasServer).toBe(true);
  expect(again.key).not.toBe(keeper.key);
  expect(levelOf(again.hero)).toBe(6);
});

it('lets the room know the level of whoever comes with a key', async () => {
  const [strong, weak] = [await visit(), await visit()];
  heroes.learned(heroes.find(strong.key!)!, upTo(12));
  await strong.refresh();
  const an = play(strong, 'withheroes', 'an0000000').session;
  const binh = play(weak, 'withheroes', 'binh00000').session;
  await eventually(() => {
    expect(binh.team.find(({ seat }) => seat === an.seat)?.stats.level).toBe(12);
    expect(an.team.find(({ seat }) => seat === binh.seat)?.stats.level).toBe(1);
  });
  // Somebody without a key plays along, and learns nothing.
  const stranger = play({ ...weak, key: undefined } as Keeper, 'withheroes', 'chi000000').session;
  await eventually(() => expect(an.team.find(({ seat }) => seat === stranger.seat)?.stats.level).toBe(1));
});

it('lets the time stand still for somebody who plays alone and rests', async () => {
  let rested = 0;
  let since: number | undefined;
  const clock = () => (since ?? performance.now()) - rested;
  const { session, line } = play(await visit(), 'alonehere', 'an0000000', { alone: true, clock });
  await eventually(() => expect(session.standing).toBe('in'));
  session.challenge('warden');
  await eventually(() => expect(session.fighting).toBe(true));
  expect(rooms.fights).toBe(1);

  since = performance.now();
  line.pause(true);
  const { time } = session.me;
  await new Promise((resolve) => setTimeout(resolve, 900));
  // Nearly a second went by, and the clocks still agree on a few steps.
  expect(session.me.time - time).toBeLessThan(10);
  expect(session.standing).toBe('in');
  rested += performance.now() - since;
  since = undefined;
  line.pause(false);
  await eventually(() => expect(session.me.time - time).toBeGreaterThan(30));
  expect(session.me.time - time).toBeLessThan(120);
  // The clocks of both sides still agree.
  await eventually(() => expect(session.lag).toBeLessThan(60));
});

it('lets only the server say what somebody finds, and tells only them', async () => {
  const [keeper, other] = [await visit(), await visit()];
  const id = heroes.find(keeper.key!)!;
  heroes.change(id, ({ gear }) => {
    gear.shards = 6;
    keep(gear, makeItem(gear, { role: 'dps', level: 1, rarity: 'rare', slot: 'ring' }, Math.random), true);
  });
  const an = play(keeper, 'forfinders', 'an0000000').session;
  const binh = play(other, 'forfinders', 'binh00000').session;
  // Whoever comes in hears what they have.
  await eventually(() => expect(an.hero.gear.worn).toHaveLength(1));
  await eventually(() => expect(binh.team.find(({ seat }) => seat === an.seat)?.stats.damage).toBeGreaterThan(1));
  expect(binh.hero.gear.worn).toEqual([]);
  const [ring] = an.hero.gear.worn;
  expect(await keeper.changeGear({ act: 'swap', item: ring!.id, extra: 0 })).toBe(true);
  expect(keeper.hero.gear.shards).toBe(0);
  expect(await keeper.changeGear({ act: 'swap', item: ring!.id, extra: 0 })).toBe(false);
  expect(await keeper.changeGear({ act: 'takeOff', item: ring!.id })).toBe(true);
  await eventually(() => expect(binh.team.find(({ seat }) => seat === an.seat)?.stats.damage).toBe(1));
  expect(heroes.heroOf(id).gear).toEqual(an.hero.gear);
});
