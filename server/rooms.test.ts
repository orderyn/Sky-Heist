import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { WebSocket as Socket } from 'ws';
import { Session } from '../src/online/session';
import { SocketLine } from '../src/online/socket-line';
import { Rooms } from './rooms';

const rooms = new Rooms((script) => script === 'new.js');
const server = createServer();
let address = '';
const sessions: Session[] = [];
const loop = setInterval(() => {
  for (const session of sessions) session.advance(performance.now());
}, 16);

beforeAll(async () => {
  server.on('upgrade', (request, stream, head) => {
    if (!rooms.accept(request, stream, head)) stream.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  address = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(() => {
  for (const session of sessions.splice(0)) session.leave();
});

afterAll(() => {
  clearInterval(loop);
  rooms.close();
  server.close();
});

function join(code: string, name: string): Session {
  const id = `${name.toLowerCase()}0000000`;
  const session = new Session(id, new SocketLine(`${address}/room/${code}?player=${id}`));
  session.name = name;
  session.enter();
  session.challenge();
  sessions.push(session);
  return session;
}

/** The names of the other people. The stand-ins for the free roles have none. */
const team = (session: Session) => session.team.map(({ name }) => name).filter(Boolean);
const eventually = (check: () => void) => vi.waitFor(check, { timeout: 3000, interval: 20 });

it('brings the people with the same link together, and nobody else', async () => {
  const [an, binh, stranger] = [join('sameroom', 'An'), join('sameroom', 'Binh'), join('another1', 'Chi')];
  await eventually(() => {
    expect(team(an)).toEqual(['Binh']);
    expect(team(binh)).toEqual(['An']);
    for (const session of [an, binh, stranger]) expect(session.fighting).toBe(true);
  });
  expect(team(stranger)).toEqual([]);
  // The clocks come to agree, although the messages go over a real connection.
  await eventually(() => {
    expect(an.lag).toBeLessThan(40);
    expect(Math.abs(an.me.time - binh.me.time)).toBeLessThan(3);
  });
});

it('lets go of someone who leaves at once', async () => {
  const [an, binh] = [join('leaving1', 'An'), join('leaving1', 'Binh')];
  await eventually(() => expect(team(an)).toEqual(['Binh']));
  sessions.splice(sessions.indexOf(binh), 1);
  binh.leave();
  await eventually(() => expect(an.room!.members).toHaveLength(1));
});

it('keeps the place of someone whose connection breaks', async () => {
  const [an, binh] = [join('breaking', 'An'), join('breaking', 'Binh')];
  await eventually(() => {
    expect(team(an)).toEqual(['Binh']);
    expect(team(binh)).toEqual(['An']);
  });
  const seatOf = (name: string) => an.room!.members.find((member) => member.name === name)?.seat;
  const seat = seatOf('Binh');
  // Another connection for the same player ends the first one, as a new one after a break does.
  const second = new Socket(`${address}/room/breaking?player=binh0000000`);
  await new Promise((resolve) => second.on('open', resolve));
  second.terminate();
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(an.room!.members.map(({ name }) => name)).toEqual(['An', 'Binh']);
  await eventually(() => expect(binh.standing).toBe('in'));
  expect(seatOf('Binh')).toBe(seat);
  expect(binh.me.seat).toBe(seat);
  expect(binh.room!.round).toBe(1);
  expect(binh.fighting).toBe(true);
});

it('counts the fights that somebody is in', async () => {
  await eventually(() => expect(rooms.fights).toBe(0));
  const [an, binh] = [join('counting', 'An'), join('counting', 'Binh')];
  await eventually(() => {
    for (const session of [an, binh]) expect(session.fighting).toBe(true);
  });
  expect(rooms.fights).toBe(1);
  for (const session of sessions.splice(0)) session.leave();
  await eventually(() => expect(rooms.fights).toBe(0));
});

it('tells a page from before an update that it is outdated, and no other', async () => {
  const outdated: string[] = [];
  const open = (script: string) => {
    const line = new SocketLine(`${address}/room/versions?player=${script}00000&script=${script}.js`, () =>
      outdated.push(script),
    );
    const heard = vi.fn();
    line.onMessage = heard;
    line.tick(performance.now());
    return { line, heard };
  };
  const [old, current] = [open('old'), open('new')];
  await eventually(() => {
    expect(outdated).toEqual(['old']);
    expect(current.heard).toHaveBeenCalled();
  });
  expect(old.heard).not.toHaveBeenCalled();
  for (const { line } of [old, current]) line.close();
});

it('puts up with garbage, and hangs up on anyone who sends too much', async () => {
  const an = join('garbage1', 'An');
  await eventually(() => expect(an.fighting).toBe(true));
  const socket = new Socket(`${address}/room/garbage1?player=stranger1`);
  await new Promise((resolve) => socket.on('open', resolve));
  for (const message of ['', '{', '[]', 'null', '{"name":1}', '\u0000']) socket.send(message);
  socket.send(Buffer.from([1, 2, 3]));
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(socket.readyState).toBe(Socket.OPEN);
  const closed = new Promise((resolve) => socket.on('close', resolve));
  socket.send('x'.repeat(5000));
  expect(await closed).toBe(1009);
  expect(an.room!.members).toHaveLength(1);
  expect(an.standing).toBe('in');
});

it.each(['/', '/room/', '/room/short?player=player12', '/room/longenough', '/room/longenough?player=../../..'])(
  'refuses a connection to %s',
  async (path) => {
    const socket = new Socket(address + path);
    const error = await new Promise((resolve) => socket.on('error', resolve));
    expect(error).toBeInstanceOf(Error);
  },
);

it('has room for a few more than a team, and no crowd', async () => {
  const open = (i: number) => new Socket(`${address}/room/crowded1?player=visitor${i}`);
  const crowd = Array.from({ length: 12 }, (_, i) => open(i));
  await Promise.all(crowd.map((socket) => new Promise((resolve) => socket.on('open', resolve))));
  const late = open(12);
  const error = await new Promise<Error>((resolve) => late.on('error', resolve));
  expect(error.message).toContain('503');
  for (const socket of crowd) socket.close(1000);
});
