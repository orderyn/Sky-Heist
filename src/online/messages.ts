import type { Outcome, Report } from '../sim/fight';
import type { PlayerState } from '../sim/player';
import type { Attack } from '../sim/warden';
import { tuning } from '../tuning';
import { attempt, type Check, flag, list, number, oneOf, optional, shape, text } from './checks';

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

export interface PlayerUpdate {
  name: string;
  /** The room they last heard from, or 0. What they say about rounds and times goes for that one. */
  room: number;
  /** The round their screen is showing. */
  round: number;
  /** The last round they asked to fight in. */
  wants: number;
  /** They do not want to wait for the others. */
  hurry: boolean;
  /** In a menu. */
  away: boolean;
  /** When this was sent, in ms on their own clock. The room sends it back, which tells them the lag. */
  sentAt: number;
  /** The step at which they were in this state. */
  time: number;
  state: PlayerState;
  /** Everything the room has not yet confirmed. */
  reports: NumberedReport[];
}

export interface MemberUpdate {
  id: string;
  name: string;
  seat: number;
  wants: number;
  away: boolean;
  cutOff: boolean;
  health: number;
  /** The number of the last report that arrived. */
  heard: number;
  /** The `sentAt` of their last message, and how long ago it came, in ms. */
  echo: number;
  held: number;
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
  warden: { health: number; fullHealth: number; heading: number };
  attacks: Attack[];
  members: MemberUpdate[];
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
  parryLeft: number,
  stuckLeft: number,
  respawnLeft: number,
];
const PACKED_LENGTH: PackedState['length'] = 14;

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
  rest.parryLeft,
  rest.stuckLeft,
  rest.respawnLeft,
];

const readState: Check<PlayerState> = (value) => {
  const numbers = list(number(-1000, 1000), PACKED_LENGTH)(value);
  if (numbers.length !== PACKED_LENGTH) throw new TypeError();
  const [x, y, z, speedX, speedY, speedZ, facingX, facingZ, grounded, ...timers] =
    numbers as PackedState;
  const [dashLeft, attackCooldown, parryLeft, stuckLeft, respawnLeft] = timers;
  return {
    position: { x, y, z },
    velocity: { x: speedX, y: speedY, z: speedZ },
    facing: { x: facingX, z: facingZ },
    grounded: grounded === 1,
    dashLeft,
    attackCooldown,
    parryLeft,
    stuckLeft,
    respawnLeft,
  };
};

const attackKind = oneOf('swipe', 'rock');
const attackResult = oneOf('hurt', 'parried', 'avoided');

const readReport: Check<Report> = (value) => {
  const { type } = shape({ type: oneOf('hit', 'answer', 'fell') })(value);
  if (type !== 'answer') return { type };
  return { type, ...shape({ attack: count, kind: attackKind, result: attackResult })(value) };
};

/** More reports than this never wait at once, because a player who is cut off stops fighting. */
export const MOST_REPORTS = 20;

const playerUpdate = shape<PlayerUpdate>({
  name: text(100),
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

const seat = number(0, tuning.online.teamSize - 1);

const roomUpdate = shape<RoomUpdate>({
  room: count,
  time: count,
  round: count,
  outcome: oneOf('waiting', 'fighting', 'won', 'lost'),
  duration: count,
  warden: shape({ health: count, fullHealth: count, heading: number(-1e6, 1e6) }),
  attacks: list(
    shape<Attack>({
      id: count,
      kind: attackKind,
      target: seat,
      startsAt: count,
      landsAt: count,
      result: optional(attackResult),
    }),
    100,
  ),
  members: list(
    shape<MemberUpdate>({
      id: text(100),
      name: text(100),
      seat,
      wants: count,
      away: flag,
      cutOff: flag,
      health: number(0, 1000),
      heard: count,
      echo: count,
      held: count,
      time: count,
      state: readState,
    }),
    tuning.online.teamSize,
  ),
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
  members: update.members.map((member) => ({
    ...member,
    health: round(member.health, 2),
    held: round(member.held, 1),
    state: packState(member.state),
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
