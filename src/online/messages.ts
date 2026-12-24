import type { Cell, Hole } from '../sim/arena';
import type { Break, Circle, Outcome, PlayedBy, Report } from '../sim/fight';
import type { PlayerState } from '../sim/player';
import { TEAM_SIZE } from '../sim/roles';
import type { Attack, Strike } from '../sim/warden';
import { tuning } from '../tuning';
import {
  attempt,
  type Check,
  flag,
  list,
  number,
  oneOf,
  optional,
  shape,
  text,
  whole,
} from './checks';

/**
 * What goes back and forth between the players and their room. Every message
 * holds everything that still matters, so a lost one does no harm.
 */

/** Time between two updates, in ms. */
export const UPDATE_EVERY = 1000 / tuning.online.updatesPerSecond;

/** Converts ms to steps on the shared clock, and back. */
export const toSteps = (ms: number) => (ms * tuning.stepsPerSecond) / 1000;
export const toMs = (steps: number) => (steps * 1000) / tuning.stepsPerSecond;

export interface NumberedReport {
  number: number;
  report: Report;
}

/** The role a player wants. Picks are numbered, so that each one counts once. */
export interface RolePick {
  number: number;
  seat: number;
}

export interface PlayerUpdate {
  name: string;
  pick: RolePick;
  /** The room they last heard from, or 0. What they say about rounds and times goes for that one. */
  room: number;
  /** The round their screen is showing. */
  round: number;
  /** The last round they asked to fight in. */
  wants: number;
  /** They do not want to wait for the others. */
  hurry: boolean;
  /** In a menu, or out of touch with the room. */
  away: boolean;
  /** When this was sent, in ms on their own clock. The room sends it back, which tells them the lag. */
  sentAt: number;
  /** The step at which they were in this state. */
  time: number;
  state: PlayerState;
  /** Everything the room has not yet confirmed. */
  reports: NumberedReport[];
}

/** One person in the room. */
export interface MemberUpdate {
  id: string;
  name: string;
  /** The seat of the role they have, and the number of the last pick that arrived. */
  seat: number;
  picked: number;
  wants: number;
  away: boolean;
  cutOff: boolean;
  /** The number of the last report that arrived. */
  heard: number;
  /** The `sentAt` of their last message, and how long ago it came, in ms. */
  echo: number;
  held: number;
}

/** One of the four on the team, whoever plays them. */
export interface FighterUpdate {
  health: number;
  revival: number;
  playedBy: PlayedBy;
  /** The step at which they were in this state. */
  time: number;
  state: PlayerState;
}

export interface RoomUpdate {
  /** Tells this room from one that was there before it, such as before the server restarted. */
  room: number;
  /** Where the shared clock was when this was sent, in steps. */
  time: number;
  /** The round being fought, or the last one that was. */
  round: number;
  outcome: Outcome;
  duration: number;
  warden: {
    health: number;
    fullHealth: number;
    cracks: number;
    heading: number;
    reelsUntil?: number;
  };
  attacks: Attack[];
  strikes: Strike[];
  /** The ground that has fallen or is about to. */
  holes: Hole[];
  /** How many Slams have landed, and how many of them the tank parried. */
  slams: { parried: number; total: number };
  circles: Circle[];
  lastBreak?: Break;
  members: MemberUpdate[];
  /** All four, in the order of their seats. */
  fighters: FighterUpdate[];
}

const count = number(0, Number.MAX_SAFE_INTEGER);
const round = (value: number, digits: number) => Number(value.toFixed(digits));

/** A player's state goes out 20 times a second, so it is sent as a short list of numbers. */
type PackedState = [
  x: number,
  y: number,
  z: number,
  speedX: number,
  speedY: number,
  speedZ: number,
  facingX: number,
  facingZ: number,
  grounded: number,
  dashLeft: number,
  attackCooldown: number,
  skillCooldown: number,
  bulwarkLeft: number,
  parryLeft: number,
  stuckLeft: number,
  respawnLeft: number,
];
const PACKED_LENGTH: PackedState['length'] = 16;

const packState = ({ position, velocity, facing, ...rest }: PlayerState): PackedState => [
  round(position.x, 3),
  round(position.y, 3),
  round(position.z, 3),
  round(velocity.x, 2),
  round(velocity.y, 2),
  round(velocity.z, 2),
  round(facing.x, 4),
  round(facing.z, 4),
  Number(rest.grounded),
  rest.dashLeft,
  rest.attackCooldown,
  rest.skillCooldown,
  rest.bulwarkLeft,
  rest.parryLeft,
  rest.stuckLeft,
  rest.respawnLeft,
];

const readState: Check<PlayerState> = (value) => {
  const numbers = list(number(-1000, 1000), PACKED_LENGTH)(value);
  if (numbers.length !== PACKED_LENGTH) throw new TypeError();
  const [x, y, z, speedX, speedY, speedZ, facingX, facingZ, grounded, ...timers] =
    numbers as PackedState;
  const [dashLeft, attackCooldown, skillCooldown, bulwarkLeft, parryLeft, stuckLeft, respawnLeft] =
    timers;
  return {
    position: { x, y, z },
    velocity: { x: speedX, y: speedY, z: speedZ },
    facing: { x: facingX, z: facingZ },
    grounded: grounded === 1,
    dashLeft,
    attackCooldown,
    skillCooldown,
    bulwarkLeft,
    parryLeft,
    stuckLeft,
    respawnLeft,
  };
};

const strikeKind = oneOf('slam', 'mark');
const attackKind = oneOf('swipe', 'rock', 'slam', 'mark');
const attackResult = oneOf('hurt', 'parried', 'blocked', 'avoided');
const seat = number(0, TEAM_SIZE - 1);
const place = number(-1000, 1000);
/** The place of a tile in the grid, which can be a little past the edge of the island. */
const cell = { q: whole(-20, 20), r: whole(-20, 20) };

const readReport: Check<Report> = (value) => {
  const { type } = shape({ type: oneOf('hit', 'skill', 'answer', 'fell') })(value);
  switch (type) {
    case 'fell':
      return { type };
    case 'hit':
      return { type, ...shape({ behind: flag })(value) };
    case 'skill':
      return { type, ...shape({ behind: flag, spot: shape({ x: place, z: place }) })(value) };
    case 'answer':
      return {
        type,
        ...shape<Omit<Extract<Report, { type: 'answer' }>, 'type'>>({
          attack: count,
          kind: attackKind,
          result: attackResult,
          at: optional(shape<Cell>(cell)),
        })(value),
      };
  }
};

/** More reports than this never wait at once, because a player who is cut off stops fighting. */
export const MOST_REPORTS = 20;

const playerUpdate = shape<PlayerUpdate>({
  name: text(100),
  pick: shape<RolePick>({ number: count, seat }),
  room: count,
  round: count,
  wants: count,
  hurry: flag,
  away: flag,
  sentAt: count,
  time: count,
  state: readState,
  reports: list(shape<NumberedReport>({ number: count, report: readReport }), MOST_REPORTS),
});

const readFighters: Check<FighterUpdate[]> = (value) => {
  const fighter = shape<FighterUpdate>({
    health: number(0, 1000),
    revival: number(0, 1),
    playedBy: oneOf('person', 'standIn', 'nobody'),
    time: count,
    state: readState,
  });
  const fighters = list(fighter, TEAM_SIZE)(value);
  if (fighters.length !== TEAM_SIZE) throw new TypeError();
  return fighters;
};

const roomUpdate = shape<RoomUpdate>({
  room: count,
  time: count,
  round: count,
  outcome: oneOf('waiting', 'fighting', 'won', 'lost'),
  duration: count,
  warden: shape({
    health: count,
    fullHealth: count,
    cracks: number(0, tuning.mostCracks),
    heading: number(-1e6, 1e6),
    reelsUntil: optional(count),
  }),
  attacks: list(
    shape<Omit<Attack, 'at'>>({
      id: count,
      kind: attackKind,
      target: seat,
      startsAt: count,
      landsAt: count,
      result: optional(attackResult),
    }),
    100,
  ),
  strikes: list(
    shape<Strike>({
      id: count,
      kind: strikeKind,
      ...cell,
      follows: optional(seat),
      startsAt: count,
      landsAt: count,
      results: list(optional(attackResult), TEAM_SIZE),
    }),
    20,
  ),
  holes: list(shape<Hole>({ id: count, ...cell, fallsAt: count, growsAt: count }), 50),
  slams: shape({ parried: count, total: count }),
  circles: list(shape<Circle>({ id: count, x: place, z: place, endsAt: count }), 10),
  lastBreak: optional(shape<Break>({ id: count, seat, damage: count })),
  members: list(
    shape<MemberUpdate>({
      id: text(100),
      name: text(100),
      seat,
      picked: count,
      wants: count,
      away: flag,
      cutOff: flag,
      heard: count,
      echo: count,
      held: count,
    }),
    TEAM_SIZE,
  ),
  fighters: readFighters,
});

export const packPlayerUpdate = (update: PlayerUpdate): object => ({
  ...update,
  name: cleanName(update.name),
  sentAt: round(update.sentAt, 1),
  state: packState(update.state),
  reports: [...update.reports],
});

export const packRoomUpdate = (update: RoomUpdate): object => ({
  ...update,
  time: round(update.time, 2),
  warden: { ...update.warden, heading: round(update.warden.heading, 4) },
  attacks: update.attacks.map((attack) => ({ ...attack })),
  strikes: update.strikes.map((strike) => ({
    ...strike,
    // An empty place in a list would not get through.
    results: strike.results.map((result) => result ?? null),
  })),
  holes: update.holes.map((hole) => ({ ...hole })),
  circles: update.circles.map(({ id, x, z, endsAt }) => ({ id, x: round(x, 2), z: round(z, 2), endsAt })),
  members: update.members.map((member) => ({ ...member, held: round(member.held, 1) })),
  fighters: update.fighters.map((fighter) => ({
    ...fighter,
    health: round(fighter.health, 2),
    revival: round(fighter.revival, 3),
    state: packState(fighter.state),
  })),
});

const LONGEST_NAME = 16;

/** Names come from other people, so anything that could upset a page's layout goes. */
export function cleanName(name: string): string {
  const visible = name.replace(/[\p{C}\p{Z}]+/gu, ' ').trim();
  return [...visible].slice(0, LONGEST_NAME).join('').trim();
}

/** These give nothing for a message that makes no sense. */
export const readPlayerUpdate = (message: unknown) => attempt(playerUpdate, message);
export const readRoomUpdate = (message: unknown) => attempt(roomUpdate, message);

/** Says when it is time for the next of a steady stream of updates. */
export class Pace {
  private next = -Infinity;

  due(now: number): boolean {
    if (now < this.next) return false;
    this.next = now - this.next < UPDATE_EVERY ? this.next + UPDATE_EVERY : now + UPDATE_EVERY;
    return true;
  }
}
