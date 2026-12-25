import { type Cell, type Fire, type Hole, ISLANDS, type Loss, type Stone } from '../sim/arena';
import { type Boss, BOSSES, mostPhases } from '../sim/bosses';
import type { Break, Circle, Outcome, PlayedBy, WeakSpot } from '../sim/fight';
import type { PlayerState } from '../sim/player';
import type { Report } from '../sim/report';
import { TEAM_SIZE } from '../sim/roles';
import { type Spell, SPELLS } from '../sim/specials';
import { type Attack, type Strike, STRIKES } from '../sim/warden';
import { tuning } from '../tuning';
import {
  attempt,
  type Check,
  flag,
  list,
  number,
  oneOf,
  optional,
  row,
  shape,
  text,
  whole,
} from './checks';
import type { Ping } from './pings';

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

/** The boss a player wants to fight next. It counts for the whole team, and the latest one wins. */
export interface BossPick {
  number: number;
  boss: Boss;
}

export interface PlayerUpdate {
  name: string;
  pick: RolePick;
  bossPick: BossPick;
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
  /** Out in the world, where nobody gets hurt. */
  roams: boolean;
  /** When this was sent, in ms on their own clock. The room sends it back, which tells them the lag. */
  sentAt: number;
  /** The step at which they were in this state. Places count from the village. */
  time: number;
  state: PlayerState;
  /** Everything the room has not yet confirmed. */
  reports: NumberedReport[];
  /** The last thing they pointed out. */
  ping?: Ping;
}

/** One person in the room. */
export interface MemberUpdate {
  id: string;
  name: string;
  /** The seat of the role they have, and the number of the last pick that arrived. */
  seat: number;
  picked: number;
  /** The number of the last boss they picked. */
  bossPicked: number;
  wants: number;
  away: boolean;
  roams: boolean;
  cutOff: boolean;
  /** The number of the last report that arrived. */
  heard: number;
  /** The `sentAt` of their last message, and how long ago it came, in ms. */
  echo: number;
  held: number;
  /** What they are pointing out right now. */
  ping?: Ping;
}

/** One of the four on the team, whoever plays them. */
export interface FighterUpdate {
  health: number;
  /** Damage that a Barrier still takes for them, and the step on which it is gone. */
  guard: number;
  guardUntil: number;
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
  /** Who the team fights or has just fought, and who comes next. */
  boss: Boss;
  nextBoss: Boss;
  /** The round being fought, or the last one that was. */
  round: number;
  outcome: Outcome;
  duration: number;
  /** Which phase it is, and how many steps its clock has counted. */
  phase: number;
  clock: number;
  /** The step at which the ground was or will be done changing for this phase. The first one starts without that. */
  changesUntil?: number;
  warden: {
    health: number;
    fullHealth: number;
    cracks: number;
    heading: number;
    /** The seat of the player it is watching. */
    eyesOn?: number;
    reelsUntil?: number;
  };
  attacks: Attack[];
  strikes: Strike[];
  /** The ground that has fallen or is about to, for a while and for good. */
  holes: Hole[];
  losses: Loss[];
  /** The ground that burns or is about to. */
  fires: Fire[];
  /** The pillars and the hand. */
  stones: Stone[];
  /** How many Slams and breaths there have been, and how many of them the tank stood up to. */
  openings: { won: number; total: number };
  circles: Circle[];
  lastBreak?: Break;
  weakSpot?: WeakSpot;
  /** The special skills that are under way. */
  spells: Spell[];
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
  secondCooldown: number,
  bulwarkLeft: number,
  frenzyLeft: number,
  parryLeft: number,
  stuckLeft: number,
  heldLeft: number,
  thrown: number,
  respawnLeft: number,
  charge: number,
  castLeft: number,
];
const PACKED_LENGTH: PackedState['length'] = 22;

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
  rest.secondCooldown,
  rest.bulwarkLeft,
  rest.frenzyLeft,
  rest.parryLeft,
  rest.stuckLeft,
  rest.heldLeft,
  Number(rest.thrown),
  rest.respawnLeft,
  round(rest.charge, 2),
  rest.castLeft,
];

const readState: Check<PlayerState> = (value) => {
  const numbers = list(number(-10_000, 10_000), PACKED_LENGTH)(value);
  if (numbers.length !== PACKED_LENGTH) throw new TypeError();
  const [x, y, z, speedX, speedY, speedZ, facingX, facingZ, grounded, ...timers] =
    numbers as PackedState;
  const [dashLeft, attackCooldown, skillCooldown, secondCooldown, bulwarkLeft, ...more] = timers;
  const [frenzyLeft, parryLeft, stuckLeft, heldLeft, thrown, respawnLeft, charge, castLeft] = more;
  return {
    position: { x, y, z },
    velocity: { x: speedX, y: speedY, z: speedZ },
    facing: { x: facingX, z: facingZ },
    grounded: grounded === 1,
    dashLeft,
    attackCooldown,
    skillCooldown,
    secondCooldown,
    bulwarkLeft,
    frenzyLeft,
    parryLeft,
    stuckLeft,
    heldLeft,
    thrown: thrown === 1,
    respawnLeft,
    charge,
    castLeft,
  };
};

const strikeKind = oneOf(...STRIKES);
const attackKind = oneOf('swipe', 'rock', ...STRIKES);
const boss = oneOf(...BOSSES);
const spellKind = oneOf(...SPELLS);
const attackResult = oneOf('hurt', 'parried', 'blocked', 'avoided');
const seat = whole(0, TEAM_SIZE - 1);
const place = number(-1000, 1000);
/** The place of a tile in the grid, which can be a little past the edge of the island. */
const cell = { q: whole(-20, 20), r: whole(-20, 20) };

/** Three pillars and a hand, and one to spare. */
const MOST_STONES = 5;

const readReport: Check<Report> = (value) => {
  const { type } = shape({ type: oneOf('hit', 'skill', 'second', 'special', 'answer', 'fell') })(value);
  switch (type) {
    case 'fell':
      return { type };
    case 'hit':
      return { type, ...shape({ target: count, behind: flag })(value) };
    case 'skill': {
      const spot = shape({ x: place, z: place });
      return { type, ...shape({ targets: list(count, MOST_STONES + 1), behind: flag, spot })(value) };
    }
    case 'second':
      return { type, ...shape({ targets: list(count, 1) })(value) };
    case 'special':
      return { type, ...shape({ kind: spellKind })(value) };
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

const pingRow = row<Ping>({
  time: count,
  x: place,
  z: place,
  target: optional(count),
  about: optional(seat),
});
const packPing = (ping: Ping) => pingRow.pack({ ...ping, x: round(ping.x, 1), z: round(ping.z, 1) });

/** More reports than this never wait at once, because a player who is cut off stops fighting. */
export const MOST_REPORTS = 20;

const playerUpdate = shape<PlayerUpdate>({
  name: text(100),
  pick: shape<RolePick>({ number: count, seat }),
  bossPick: shape<BossPick>({ number: count, boss }),
  room: count,
  round: count,
  wants: count,
  hurry: flag,
  away: flag,
  roams: flag,
  sentAt: count,
  time: count,
  state: readState,
  reports: list(shape<NumberedReport>({ number: count, report: readReport }), MOST_REPORTS),
  ping: optional(pingRow.read),
});

const attackRow = row<Omit<Attack, 'at'>>({
  id: count,
  kind: attackKind,
  target: seat,
  startsAt: count,
  landsAt: count,
  result: optional(attackResult),
});
const strikeRow = row<Omit<Strike, 'lost'>>({
  id: count,
  kind: strikeKind,
  ...cell,
  follows: optional(seat),
  startsAt: count,
  landsAt: count,
  results: list(optional(attackResult), TEAM_SIZE),
  share: optional(number(0, 1000)),
});
const holeRow = row<Hole>({ id: count, ...cell, fallsAt: count, growsAt: count });
const fireRow = row<Fire>({ id: count, ...cell, startsAt: count, endsAt: count });
const lossRow = row<Loss>({ ring: optional(whole(0, tuning.island.lastRing)), island: optional(whole(0, ISLANDS.length - 1)), fallsAt: count });
const stoneRow = row<Stone>({
  id: count,
  kind: oneOf('pillar', 'hand'),
  ...cell,
  risesAt: count,
  health: count,
  cracks: number(0, tuning.mostCracks),
  goneAt: optional(count),
  holds: optional(seat),
});
const circleRow = row<Circle>({ id: count, x: place, z: place, endsAt: count });
/** A special skill goes by its number, because a message on Claude cannot be long. */
const spellRow = row<Omit<Spell, 'kind'> & { kind: number }>({
  id: count,
  kind: whole(0, SPELLS.length - 1),
  seat,
  startsAt: count,
  dealt: count,
});
const readSpell: Check<Spell> = (value) => {
  const { kind, ...spell } = spellRow.read(value);
  return { ...spell, kind: SPELLS[kind]! };
};
const memberRow = row<MemberUpdate>({
  id: text(100),
  name: text(100),
  seat,
  picked: count,
  bossPicked: count,
  wants: count,
  away: flag,
  roams: flag,
  cutOff: flag,
  heard: count,
  echo: count,
  held: count,
  ping: optional(pingRow.read),
});
const fighterRow = row<FighterUpdate>({
  health: number(0, 1000),
  guard: number(0, 1000),
  guardUntil: count,
  revival: number(0, 1),
  playedBy: oneOf('person', 'standIn', 'nobody'),
  time: count,
  state: readState,
});

const readFighters: Check<FighterUpdate[]> = (value) => {
  const fighters = list(fighterRow.read, TEAM_SIZE)(value);
  if (fighters.length !== TEAM_SIZE) throw new TypeError();
  return fighters;
};

const roomUpdate = shape<RoomUpdate>({
  room: count,
  time: count,
  boss,
  nextBoss: boss,
  round: count,
  outcome: oneOf('waiting', 'fighting', 'won', 'lost'),
  duration: count,
  phase: whole(0, mostPhases() - 1),
  clock: count,
  changesUntil: optional(count),
  warden: shape({
    health: count,
    fullHealth: count,
    cracks: number(0, tuning.mostCracks),
    heading: number(-1e6, 1e6),
    eyesOn: optional(seat),
    reelsUntil: optional(count),
  }),
  attacks: list(attackRow.read, 100),
  strikes: list(strikeRow.read, 20),
  holes: list(holeRow.read, 50),
  losses: list(lossRow.read, ISLANDS.length + 1),
  fires: list(fireRow.read, 50),
  stones: list(stoneRow.read, MOST_STONES),
  openings: shape({ won: count, total: count }),
  circles: list(circleRow.read, 10),
  lastBreak: optional(shape<Break>({ id: count, seat, target: count, damage: count })),
  weakSpot: optional(shape<WeakSpot>({ target: count, until: count })),
  spells: list(readSpell, 2 * TEAM_SIZE),
  members: list(memberRow.read, TEAM_SIZE),
  fighters: readFighters,
});

export const packPlayerUpdate = (update: PlayerUpdate): object => ({
  ...update,
  name: cleanName(update.name),
  sentAt: round(update.sentAt, 1),
  state: packState(update.state),
  reports: [...update.reports],
  ...(update.ping && { ping: packPing(update.ping) }),
});

export const packRoomUpdate = (update: RoomUpdate): object => ({
  ...update,
  time: round(update.time, 2),
  warden: { ...update.warden, heading: round(update.warden.heading, 4) },
  attacks: update.attacks.map(attackRow.pack),
  strikes: update.strikes.map((strike) =>
    strikeRow.pack({ ...strike, results: strike.results.map((result) => result ?? null) }),
  ),
  holes: update.holes.map(holeRow.pack),
  losses: update.losses.map(lossRow.pack),
  fires: update.fires.map(fireRow.pack),
  stones: update.stones.map((stone) => stoneRow.pack({ ...stone, health: round(stone.health, 1) })),
  circles: update.circles.map((circle) =>
    circleRow.pack({ ...circle, x: round(circle.x, 2), z: round(circle.z, 2) }),
  ),
  spells: update.spells.map((spell) =>
    spellRow.pack({ ...spell, kind: SPELLS.indexOf(spell.kind), dealt: round(spell.dealt, 0) }),
  ),
  members: update.members.map(({ ping, held, ...member }) =>
    memberRow.pack({ ...member, held: round(held, 1), ping: ping && packPing(ping) }),
  ),
  fighters: update.fighters.map((fighter) =>
    fighterRow.pack({
      ...fighter,
      health: round(fighter.health, 2),
      guard: round(fighter.guard, 1),
      revival: round(fighter.revival, 3),
      state: packState(fighter.state),
    }),
  ),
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
