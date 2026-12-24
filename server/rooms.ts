import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { type RawData, type WebSocket, WebSocketServer } from 'ws';
import { chance } from '../src/online/line';
import { UPDATE_EVERY } from '../src/online/messages';
import { Room } from '../src/online/room';
import { OUTDATED } from '../src/online/socket-line';

/** Where a page connects: the room in its link, what the room knows the page by, and the script that the page runs. */
const ADDRESS = /^\/room\/([a-z0-9]{8,32})\?player=([a-z0-9]{8,32})(?:&script=([\w.-]{1,80}))?$/;

/** Enough for any fair use, and few enough that nobody can bring the server down with them. */
const MOST_ROOMS = 500;
const MOST_IN_A_ROOM = 12;
const MOST_BYTES = 4096;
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
}

interface OpenRoom {
  room: Room;
  visitors: Map<string, Visitor>;
}

/** Runs the rooms for everyone who is connected to a web server. A room exists for as long as somebody is in it. */
export class Rooms {
  private readonly rooms = new Map<string, OpenRoom>();
  private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: MOST_BYTES });
  private readonly timers = [
    setInterval(() => this.update(), UPDATE_EVERY),
    setInterval(() => this.ping(), PING_EVERY),
  ];

  /** `isCurrent` says whether a page that runs this script gets along with the server. */
  constructor(private readonly isCurrent = (_script: string) => true) {}

  /** How many fights are on that somebody plays in. */
  get fights(): number {
    return [...this.rooms.values()].filter(({ room }) => room.busy).length;
  }

  /** Takes a connection that asks for a room. Gives false for any other. */
  accept(request: IncomingMessage, stream: Duplex, head: Buffer): boolean {
    const [, code, id, script] = ADDRESS.exec(request.url ?? '') ?? [];
    if (!code || !id) return false;
    if (script && !this.isCurrent(script)) {
      this.sockets.handleUpgrade(request, stream, head, (socket) => socket.close(OUTDATED));
      return true;
    }
    const open = this.rooms.get(code);
    const full = open ? open.visitors.size >= MOST_IN_A_ROOM : this.rooms.size >= MOST_ROOMS;
    if (full && !open?.visitors.has(id)) {
      stream.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return true;
    }
    this.sockets.handleUpgrade(request, stream, head, (socket) => this.enter(code, id, socket));
    return true;
  }

  close(): void {
    for (const timer of this.timers) clearInterval(timer);
    for (const { visitors } of this.rooms.values()) {
      for (const { socket } of visitors.values()) socket.close(1012);
    }
    this.rooms.clear();
  }

  private enter(code: string, id: string, socket: WebSocket): void {
    let open = this.rooms.get(code);
    if (!open) {
      open = { room: new Room(performance.now(), chance()), visitors: new Map() };
      this.rooms.set(code, open);
    }
    const { room, visitors } = open;
    // Whoever connects again takes the place of their old connection.
    visitors.get(id)?.socket.terminate();
    const visitor: Visitor = { id, socket, answered: true };
    visitors.set(id, visitor);

    socket.on('message', (data) => (visitor.message = { data, cameAt: performance.now() }));
    socket.on('pong', () => {
      visitor.answered = true;
      room.keep(id, performance.now());
    });
    socket.on('error', () => socket.terminate());
    socket.on('close', (reason) => {
      if (visitors.get(id) !== visitor) return;
      visitors.delete(id);
      // After a broken connection, the player keeps their place for a while.
      if (LEFT.includes(reason)) room.leave(id);
    });
  }

  private update(): void {
    const now = performance.now();
    for (const [code, { room, visitors }] of this.rooms) {
      for (const { id, message } of visitors.values()) {
        if (message) room.receive(id, parse(message.data), message.cameAt);
      }
      room.advance(now);
      const update = JSON.stringify(room.update(now));
      for (const visitor of visitors.values()) {
        visitor.message = undefined;
        if (visitor.socket.bufferedAmount < MOST_WAITING) visitor.socket.send(update);
      }
      if (visitors.size === 0 && room.empty) this.rooms.delete(code);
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

function parse(data: RawData): unknown {
  try {
    return JSON.parse(data.toString());
  } catch {
    return undefined;
  }
}
