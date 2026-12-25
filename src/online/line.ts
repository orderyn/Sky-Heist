import { scatter } from '../random';
import { Pace } from './messages';
import { Room } from './room';

/** The way to a room, wherever it runs. Messages may come late, or not at all. Times are in ms on this computer's clock. */
export interface Line {
  /** Set this to hear from the room. */
  onMessage: (message: unknown, now: number) => void;
  /** Only where a server keeps the hero, which then also decides what they find. Set this to hear of it. */
  onHaul?: (news: unknown) => void;
  send(message: object, now: number): void;
  /** Call once a frame. */
  tick(now: number): void;
  /** Call when the page goes to the background, where it cannot do anything on time. */
  rest(): void;
  close(): void;
}

export const nobody = () => {};

/** Makes the random choices of one room. */
export const chance = () => scatter(1 + Math.floor(Math.random() * 2147483645));

/** Leads to a room inside this page, for playing alone. */
export class LocalLine implements Line {
  onMessage: Line['onMessage'] = nobody;
  private room: Room | undefined;
  private readonly pace = new Pace();

  send(message: object, now: number): void {
    this.room ??= new Room(now, chance());
    this.room.receive('me', message, now);
  }

  tick(now: number): void {
    this.room?.advance(now);
    if (this.room && this.pace.due(now)) this.onMessage(this.room.update(now), now);
  }

  rest(): void {}

  close(): void {}
}

/** Holds every message back, to try out the game on a slow connection. `lag` is for the way there and back, in ms. */
export class SlowLine implements Line {
  onMessage: Line['onMessage'] = nobody;
  onHaul?: NonNullable<Line['onHaul']>;
  private readonly onTheWay: { due: number; arrive: (now: number) => void }[] = [];

  constructor(
    private readonly line: Line,
    private readonly lag: number,
  ) {
    line.onMessage = (message, now) => this.hold(now, (due) => this.onMessage(message, due));
    if (!line.onHaul) return;
    this.onHaul = nobody;
    line.onHaul = (news) => this.hold(performance.now(), () => this.onHaul!(news));
  }

  send(message: object, now: number): void {
    this.hold(now, (due) => this.line.send(message, due));
  }

  tick(now: number): void {
    this.line.tick(now);
    while (this.onTheWay[0] && this.onTheWay[0].due <= now) this.onTheWay.shift()!.arrive(now);
  }

  rest(): void {
    this.line.rest();
  }

  close(): void {
    this.line.close();
  }

  private hold(now: number, arrive: (now: number) => void): void {
    this.onTheWay.push({ due: now + this.lag / 2, arrive });
  }
}
