import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { type RawData, type WebSocket, WebSocketServer } from 'ws';
import { chance } from '../src/online/line';
import { UPDATE_EVERY } from '../src/online/messages';
import { type HeroBook, Room } from '../src/online/room';
import { OUTDATED } from '../src/online/socket-line';
import type { Heroes } from './heroes';

/** Where a page connects: the room in its link, what the room knows the page by, the script that the page runs, and whether it wants to be alone. */
const ADDRESS = /^\/room\/([a-z0-9]{8,32})\?player=([a-z0-9]{8,32})(?:&script=([\w.-]{1,80}))?(&alone=1)?$/;

/** Enough for any fair use, and few enough that nobody can bring the server down with them. */
const MOST_ROOMS = 500;
const MOST_IN_A_ROOM = 12;
const MOST_BYTES = 4096;
/** The time stands still for somebody who plays alone and rests, and an update does not wait for them longer than this, in ms. */
const LONG_REST = 600_000;
/** An update is left out for someone who still has this much on the way to them. */
const MOST_WAITING = 16_384;

const PING_EVERY = 10_000;
/** How a browser closes the connection when somebody leaves or closes the page. */
const LEFT = [1000, 1001];

interface Visitor {
  id: string;
  socket: WebSocket;
  /** Their newest message. Older ones do not matter any more. */
  message?: { data: RawData; cameAt: number };
  /** False while they have not answered the last ping. */
  answered: boolean;
  /** Whether this connection has told them what they have. */
  knowsHaul: boolean;
}

interface OpenRoom {
  room: Room;
  visitors: Map<string, Visitor>;
  /** The heroes of everyone who has been here, by what the room knows them by. */
  heroes: Map<string, number>;
  /** Only for one player, who can make the time stand still. */
  isAlone: boolean;
  /** Since when it does, and how much time it has missed before, in ms. */
  restsSince: number | undefined;
  missed: number;
}

/** A page sends these on their own, next to the state of its player. */
interface Word {
  /** The key to the hero of whoever sends it. */
  hero?: unknown;
  rests?: unknown;
}

/** Runs the rooms for everyone who is connected to a web server. A room exists for as long as somebody is in it. */
export class Rooms {
  private readonly rooms = new Map<string, OpenRoom>();
  /** Who has each hero. Only the page that came last gets something for it. */
  private readonly holders = new Map<number, string>();
  private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: MOST_BYTES });
  private readonly timers = [
    setInterval(() => this.update(), UPDATE_EVERY),
    setInterval(() => this.ping(), PING_EVERY),
  ];

  /** `isCurrent` says whether a page that runs this script gets along with the server. Without `heroes`, the pages say how strong theirs are. */
  constructor(
    private readonly isCurrent = (_script: string) => true,
    private readonly heroes?: Heroes,
  ) {}

  /** How many fights are on that somebody plays in. */
  get fights(): number {
    const now = performance.now();
    return [...this.rooms.values()].filter(({ room, restsSince = now }) => room.busy && now - restsSince < LONG_REST).length;
  }

  /** Takes a connection that asks for a room. Gives false for any other. */
  accept(request: IncomingMessage, stream: Duplex, head: Buffer): boolean {
    const [, code, id, script, alone] = ADDRESS.exec(request.url ?? '') ?? [];
    if (!code || !id) return false;
    if (script && !this.isCurrent(script)) {
      this.sockets.handleUpgrade(request, stream, head, (socket) => socket.close(OUTDATED));
      return true;
    }
    const open = this.rooms.get(code);
    const full = open ? open.visitors.size >= (open.isAlone ? 1 : MOST_IN_A_ROOM) : this.rooms.size >= MOST_ROOMS;
    if (full && !open?.visitors.has(id)) {
      stream.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return true;
    }
    this.sockets.handleUpgrade(request, stream, head, (socket) => this.enter(code, id, socket, alone !== undefined));
    return true;
  }

  close(): void {
    for (const timer of this.timers) clearInterval(timer);
    for (const { visitors } of this.rooms.values()) {
      for (const { socket } of visitors.values()) socket.close(1012);
    }
    this.rooms.clear();
  }

  private enter(code: string, id: string, socket: WebSocket, isAlone: boolean): void {
    let open = this.rooms.get(code);
    if (!open) {
      const heroes = new Map<string, number>();
      const room = new Room(performance.now(), chance(), this.heroes && this.bookFor(code, heroes, this.heroes));
      open = { room, visitors: new Map(), heroes, isAlone, restsSince: undefined, missed: 0 };
      this.rooms.set(code, open);
    }
    const here = open;
    const { room, visitors } = here;
    // Whoever connects again takes the place of their old connection.
    visitors.get(id)?.socket.terminate();
    const visitor: Visitor = { id, socket, answered: true, knowsHaul: false };
    visitors.set(id, visitor);

    socket.on('message', (data) => {
      // Everything about a player comes in a list.
      if (data.toString().startsWith('{')) this.listen(code, id, here, parse(data) as Word);
      else visitor.message = { data, cameAt: timeIn(here) };
    });
    socket.on('pong', () => {
      visitor.answered = true;
      room.keep(id, timeIn(here));
    });
    socket.on('error', () => socket.terminate());
    socket.on('close', (reason) => {
      if (visitors.get(id) !== visitor) return;
      visitors.delete(id);
      // After a broken connection, the player keeps their place for a while.
      if (LEFT.includes(reason)) room.leave(id);
    });
  }

  private listen(code: string, id: string, open: OpenRoom, word: Word | undefined): void {
    const hero = typeof word?.hero === 'string' ? this.heroes?.find(word.hero) : undefined;
    if (hero) {
      open.heroes.set(id, hero);
      this.holders.set(hero, `${code} ${id}`);
    }
    if (!open.isAlone || typeof word?.rests !== 'boolean') return;
    const now = performance.now();
    if (word.rests) open.restsSince ??= now;
    else if (open.restsSince !== undefined) {
      open.missed += now - open.restsSince;
      open.restsSince = undefined;
    }
  }

  private bookFor(code: string, known: Map<string, number>, heroes: Heroes): HeroBook {
    const held = (player: string) => {
      const hero = known.get(player);
      return hero !== undefined && this.holders.get(hero) === `${code} ${player}` ? hero : undefined;
    };
    return {
      buildOf: (player, role) => {
        const hero = held(player);
        return hero === undefined ? undefined : heroes.buildOf(hero, role);
      },
      learned: (player, experience, boss) => {
        const hero = held(player);
        if (hero) heroes.learned(hero, experience, boss);
      },
      change: (player, change) => {
        const hero = held(player);
        return hero === undefined ? undefined : heroes.change(hero, change);
      },
    };
  }

  private update(): void {
    for (const [code, open] of this.rooms) {
      const { room, visitors } = open;
      const now = timeIn(open);
      for (const { id, message } of visitors.values()) {
        if (message) room.receive(id, parse(message.data), message.cameAt);
      }
      room.advance(now);
      const update = JSON.stringify(room.update(now));
      for (const visitor of visitors.values()) {
        visitor.message = undefined;
        if (visitor.socket.bufferedAmount >= MOST_WAITING) continue;
        visitor.socket.send(update);
        // What somebody finds is only their business. A new connection hears all of it.
        const haul = room.haulFor(visitor.id, !visitor.knowsHaul);
        if (!haul) continue;
        visitor.knowsHaul = true;
        visitor.socket.send(JSON.stringify({ haul }));
      }
      // Nobody waits for somebody who played alone, and whose time does not go on.
      if (visitors.size > 0 || !(room.empty || open.restsSince !== undefined)) continue;
      this.rooms.delete(code);
      for (const [player, hero] of open.heroes) if (this.holders.get(hero) === `${code} ${player}`) this.holders.delete(hero);
    }
  }

  /** Finds out whose connection is dead. A page in the background still answers. */
  private ping(): void {
    for (const { visitors } of this.rooms.values()) {
      for (const visitor of visitors.values()) {
        if (!visitor.answered) visitor.socket.terminate();
        visitor.answered = false;
        visitor.socket.ping();
      }
    }
  }
}

/** The clock of a room, in ms. */
const timeIn = ({ restsSince, missed }: OpenRoom) => (restsSince ?? performance.now()) - missed;

function parse(data: RawData): unknown {
  try {
    return JSON.parse(data.toString());
  } catch {
    return undefined;
  }
}
