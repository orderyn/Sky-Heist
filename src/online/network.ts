import type { Hero } from '../hero/hero';
import { scatter } from '../random';
import { type Actions, standStill } from '../sim/player';
import { type Role, ROLES } from '../sim/roles';
import { canParry } from '../sim/combat';
import type { Attack } from '../sim/warden';
import { steps, tuning } from '../tuning';
import type { Line } from './line';
import { UPDATE_EVERY } from './messages';
import { Room } from './room';
import { Session, type SessionEvent } from './session';

/** How a player's messages travel. */
export interface Connection {
  /** Time there and back, in ms. */
  lag?: number;
  /** Every message can take up to this much longer, in ms. */
  jitter?: number;
  /** The share of messages that never arrive. */
  loss?: number;
}

export interface Joining extends Connection {
  /** The role they ask for. */
  role?: Role;
  /** What they have learned before. */
  hero?: Hero;
  /** Without this, monsters drop nothing. */
  luck?: () => number;
}

export type Act = (visitor: Visitor) => Partial<Actions>;

/** For tests: one player, with a computer and a connection of their own. */
export class Visitor {
  readonly events: SessionEvent[] = [];
  readonly session: Session;
  /** What the player does on their next step. */
  act: Act = () => ({});
  /** Nothing gets through while this is set. */
  unplugged = false;
  /** While this is set, everything waits, and then it all comes at once. */
  stalled = false;
  /** A frozen page draws nothing and answers nothing. */
  frozen = false;

  constructor(
    readonly id: string,
    line: Line,
    /** Clocks on two computers never show the same time. */
    readonly clockAhead: number,
    hero?: Hero,
    luck = () => 0.99,
  ) {
    this.session = new Session(id, line, hero, luck);
    this.session.name = id;
  }

  /** What happened to one player, or what they did, as seen from here. */
  sees<Type extends SessionEvent['type']>(type: Type, seat?: number) {
    return this.events.filter(
      (event): event is Extract<SessionEvent, { type: Type }> =>
        event.type === type && (seat === undefined || ('seat' in event && event.seat === seat)),
    );
  }
}

/** For tests: comes into the world and asks for a fight, or joins the one that is on. */
export function goToFight(session: Session): void {
  session.enter();
  session.challenge();
}

const FRAME = 1000 / 60;

/** For tests: a room on a server and the players who are connected to it, in simulated time. */
export class Network {
  /** Real time, in ms. */
  now = 0;
  room: Room;
  readonly visitors: Visitor[] = [];
  private readonly lines: { deliver(message: object): void }[] = [];
  private readonly random = scatter(11);
  private onTheWay: { due: number; arrive: () => void }[] = [];
  private nextUpdate = 0;
  private nextFrame = 0;

  constructor(private readonly seed = 7) {
    this.room = new Room(0, scatter(seed));
  }

  /** Connects someone new. They go straight to the next fight unless told to wait. */
  join(id: string, { lag = 0, jitter = 0, loss = 0, role, hero, luck }: Joining = {}, enter = true): Visitor {
    let visitor: Visitor;
    // Messages on one connection never overtake each other.
    const latest = { up: 0, down: 0 };
    const travel = (way: 'up' | 'down', arrive: () => void) => {
      if (visitor.unplugged || this.random() < loss) return;
      const due = Math.max(latest[way], this.now + lag / 2 + this.random() * jitter);
      latest[way] = due;
      const tryToArrive = () => {
        if (visitor.unplugged) return;
        if (visitor.stalled) this.onTheWay.push({ due: this.now + 1, arrive: tryToArrive });
        else arrive();
      };
      this.onTheWay.push({ due, arrive: tryToArrive });
    };
    const line: Line & { deliver(message: object): void } = {
      onMessage: () => {},
      send: (message) => {
        const sent = JSON.stringify(message);
        travel('up', () => this.room.receive(id, JSON.parse(sent), this.now));
      },
      deliver: (message) => {
        const sent = JSON.stringify(message);
        travel('down', () => line.onMessage(JSON.parse(sent), this.now + visitor.clockAhead));
      },
      tick: () => {},
      rest: () => {},
      close: () => {},
    };
    visitor = new Visitor(id, line, 5000 + this.random() * 1e6, hero, luck);
    this.visitors.push(visitor);
    this.lines.push(line);
    if (role) visitor.session.pickRole(ROLES.indexOf(role));
    if (enter) goToFight(visitor.session);
    return visitor;
  }

  /** Someone for every role, so that there are no stand-ins. */
  joinAll(...connections: Connection[]): [Visitor, Visitor, Visitor, Visitor] {
    const names = ['An', 'Binh', 'Chi', 'Dung'];
    const all = ROLES.map((role, i) => this.join(names[i]!, { ...connections[i], role }));
    return all as [Visitor, Visitor, Visitor, Visitor];
  }

  /** Lets time pass, frame by frame. `eachFrame` runs after every frame. */
  run(seconds: number, eachFrame = () => {}): this {
    const until = this.now + seconds * 1000;
    for (;;) {
      this.onTheWay.sort((a, b) => a.due - b.due);
      const next = Math.min(this.nextUpdate, this.nextFrame, this.onTheWay[0]?.due ?? Infinity);
      if (next > until) break;
      this.now = next;
      if (next === this.onTheWay[0]?.due) this.onTheWay.shift()!.arrive();
      else if (next === this.nextUpdate) this.broadcast();
      else {
        this.nextFrame += FRAME;
        for (const visitor of this.visitors) if (!visitor.frozen) this.draw(visitor);
        eachFrame();
      }
    }
    this.now = until;
    return this;
  }

  /** The server stops and starts again with nothing in it. */
  restart(): void {
    this.room = new Room(this.now, scatter(this.seed + 1));
  }

  private broadcast(): void {
    this.nextUpdate += UPDATE_EVERY;
    this.room.advance(this.now);
    const update = this.room.update(this.now);
    for (const line of this.lines) line.deliver(update);
  }

  private draw(visitor: Visitor): void {
    const { session, clockAhead, events } = visitor;
    // Whatever was pressed since the last frame counts on the first step of this one.
    let asked: Partial<Actions> | undefined = visitor.act(visitor);
    const act = () => {
      const actions = { ...standStill(session.player.facing), ...asked };
      asked = { ...asked, parry: false, jump: false, dash: false };
      return actions;
    };
    events.push(...session.advance(this.now + clockAhead, act));
  }
}

/** How far off people are when they press a button on a signal, in seconds. */
const HUMAN_ERROR = 0.06;
const DONE = -1;
/** Nobody can answer something they have seen for less than this. */
const REACTION = steps(0.25);

/** Presses parry when the gold ring reaches the player, as well as a person can. */
export function parryLikeAPerson(seed = 3): Act {
  const random = scatter(seed);
  const presses = new Map<Attack, number>();
  return ({ session }) => {
    const { me, attacks } = session;
    for (const attack of attacks) {
      if (attack.target !== me.seat || !canParry(attack.kind) || presses.has(attack)) continue;
      const error = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
      const onCue = attack.landsAt - steps(tuning.parry.cue) + steps(1) * HUMAN_ERROR * error;
      presses.set(attack, Math.max(onCue, me.time + REACTION));
    }
    let parry = false;
    for (const [attack, at] of presses) {
      if (me.time < at) continue;
      parry ||= at !== DONE;
      presses.set(attack, DONE);
    }
    return { parry };
  };
}
