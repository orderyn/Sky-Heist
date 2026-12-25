import { chance, type Line, nobody } from './line';
import { Pace, readRoomUpdate } from './messages';
import { Room } from './room';

/** One open copy of the page, and what it last told the others. */
export interface Peer {
  peer: string;
  /** True for the copy that asks. */
  sameTab: boolean;
  /** The same object for as long as nothing in it changes. */
  presence: Readonly<Record<string, unknown>>;
}

/** The part of a Claude page's live room that the game uses. */
export interface PageRoom {
  peers(): readonly Peer[];
  /** Changes some of what this copy tells the others. `null` takes a field away. */
  presence(patch: Record<string, unknown>): Promise<void>;
  /** Whether this copy and the others can hear each other right now. */
  connected(): boolean;
}

/** Someone who is playing, and their place in the queue to run the room. */
interface Other {
  peer: string;
  ticket: number;
  presence: Peer['presence'];
  /** Whether they said something new since the last look. */
  fresh: boolean;
}

/** It takes this long until a page that has just connected sees everyone who is there, in ms. */
const SETTLE_TIME = 2000;
/** The others go on without a page that says nothing for this long, in ms. */
const SILENCE = 2500;
/** A page cannot tell the others more than this at once. */
const MOST_BYTES = 4096;
const encoder = new TextEncoder();
const bytesIn = (message: object) => encoder.encode(JSON.stringify(message)).length;

/**
 * Leads to a room among the people who have the same Claude page open. There
 * is no server for it, so the page of whoever has been there longest runs the
 * room for everybody. When that page closes, stops or loses its connection,
 * the next one carries on from the last update.
 */
export class PageLine implements Line {
  onMessage: Line['onMessage'] = nobody;
  private readonly pace = new Pace();
  /** When this page joined the queue, on the wall clock. The earliest runs the room. */
  private ticket: number | undefined;
  /** Set only while this page runs the room. */
  private room: Room | undefined;
  private lastUpdate: { message: unknown; cameAt: number } | undefined;
  /** What this page last told of its own player, which goes out together with the room. */
  private player: object | undefined;
  private readonly heard = new Map<string, { presence: Peer['presence']; at: number }>();
  /** When this page was last drawn, and when it was last connected. */
  private drawnAt = -Infinity;
  private connectedAt = -Infinity;
  /** Since when this page has been looking around for others. */
  private lookingSince = 0;

  constructor(
    private readonly page: PageRoom,
    /** What the others know this page by. */
    private readonly me: string,
  ) {}

  send(message: object, now: number): void {
    this.player = message;
    this.tell({ player: message });
    this.room?.receive(shortName(this.me), message, now);
  }

  tick(now: number): void {
    if (this.page.connected()) this.connectedAt = now;
    const inTouch = now - this.connectedAt < SILENCE;
    const stalled = now - this.drawnAt > SILENCE;
    this.drawnAt = now;
    if (!inTouch || stalled) {
      // The others go on without this page, so it goes to the end of the queue.
      if (this.ticket !== undefined) this.rest();
      this.lookingSince = now;
    }
    if (!inTouch) return;

    const others = this.listen(now);
    if (this.ticket === undefined) {
      if (others.length === 0 && now - this.lookingSince < SETTLE_TIME) return;
      this.ticket = this.queueUp(others);
    }
    const mine = { peer: this.me, ticket: this.ticket };
    const first = others.reduce<Other | undefined>(
      (before, other) => (goesBefore(other, before ?? mine) ? other : before),
      undefined,
    );
    if (first) this.follow(first, now);
    else this.run(others, now);
  }

  /** Lets the next in the queue run the room. */
  rest(): void {
    this.ticket = undefined;
    this.room = undefined;
    this.tell({ ticket: null, room: null });
  }

  close(): void {
    this.rest();
    this.tell({ player: null });
  }

  private tell(patch: Record<string, unknown>): void {
    // The session notices by itself when nothing gets through.
    this.page.presence(patch).catch(nobody);
  }

  /** Finds everyone else who is playing, less those whose page has stopped. */
  private listen(now: number): Other[] {
    return this.page.peers().flatMap(({ peer, sameTab, presence }): Other[] => {
      const { ticket } = presence;
      if (sameTab || typeof ticket !== 'number') return [];
      const before = this.heard.get(peer);
      const fresh = before?.presence !== presence;
      if (fresh) this.heard.set(peer, { presence, at: now });
      else if (now - before.at > SILENCE) return [];
      return [{ peer, ticket, presence, fresh }];
    });
  }

  private queueUp(others: Other[]): number {
    // Clocks differ a little, so this page also makes sure to come after everyone it knows of.
    const ticket = Math.max(Date.now(), ...others.map((other) => other.ticket + 1));
    this.tell({ ticket });
    return ticket;
  }

  private follow({ presence }: Other, now: number): void {
    if (this.room) {
      this.room = undefined;
      this.tell({ room: null });
    }
    const message = presence.room;
    if (!message || message === this.lastUpdate?.message) return;
    this.lastUpdate = { message, cameAt: now };
    this.onMessage(message, now);
  }

  private run(others: Other[], now: number): void {
    const room = (this.room ??= this.openRoom(now));
    for (const { peer, presence, fresh } of others) {
      if (fresh) room.receive(shortName(peer), presence.player, now);
    }
    const connected = new Set(this.page.peers().map(({ peer }) => shortName(peer)));
    for (const id of connected) room.keep(id, now);
    room.advance(now);
    room.keepOnly(connected);
    if (!this.pace.due(now)) return;
    const { ticket, player } = this;
    const full = room.update(now);
    const message = bytesIn({ ticket, player, room: full }) <= MOST_BYTES ? full : room.update(now, false);
    this.lastUpdate = { message, cameAt: now };
    this.tell({ room: message });
    this.onMessage(message, now);
  }

  private openRoom(now: number): Room {
    const update = readRoomUpdate(this.lastUpdate?.message);
    if (!update) return new Room(now, chance());
    return Room.resume(update, now - this.lastUpdate!.cameAt, now, chance());
  }
}

/**
 * A page is known by a long number, which would take up room in every message.
 * This makes a short name out of it, the same on every page.
 */
export function shortName(peer: string): string {
  let [high, low] = [0xdeadbeef, 0x41c6ce57];
  for (const letter of peer) {
    const code = letter.codePointAt(0)!;
    high = Math.imul(high ^ code, 2654435761);
    low = Math.imul(low ^ code, 1597334677);
  }
  high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909);
  low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909);
  return (4294967296 * (2097151 & low) + (high >>> 0)).toString(36);
}

type Place = Pick<Other, 'peer' | 'ticket'>;

const goesBefore = (a: Place, b: Place) =>
  a.ticket < b.ticket || (a.ticket === b.ticket && a.peer < b.peer);
