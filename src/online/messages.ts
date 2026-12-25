import type { Build } from '../hero/hero';
import { PACKED_GEAR } from '../hero/gear';
import { LETTERS } from '../hero/letters';
import { PACKED_TREE } from '../hero/tree';
import { type Cell, type Fire, type Hole, ISLANDS, type Loss, type Point, type Stone } from '../sim/arena';
import { type Boss, BOSSES, mostPhases } from '../sim/bosses';
import type { Break, Circle, Outcome, PlayedBy, WeakSpot } from '../sim/fight';
import { type Monster, monsterIn, targetOf, type WildSpell } from '../sim/hunt';
import type { PlayerState } from '../sim/player';
import { MOST_TARGETS } from '../sim/combat';
import type { Hit, Report } from '../sim/report';
import { TEAM_SIZE } from '../sim/roles';
import { type Spell, SPELLS } from '../sim/specials';
import { type Attack, ATTACKS, type Strike, STRIKES } from '../sim/warden';
import { CAMPS, POSTS } from '../sim/world';
import { tuning } from '../tuning';
import {
  attempt,
  bit,
  type Check,
  type Codec,
  coded,
  flag,
  list,
  many,
  maybe,
  number,
  oneOf,
  optional,
  rounded,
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
  /** Out in the world. */
  roams: boolean;
  /** How strong their hero is in the role they have. A server knows that by itself. */
  build: Build;
  /** They came to the boss from the menu, so a fight there is for practice, without their level, their tree and their equipment. */
  practice: boolean;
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
  /** How they are out in the world, where a Barrier can also take damage for them. */
  health: number;
  guard: number;
  /** All the experience that they have gained in this room. */
  earned: number;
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
  /** The next hit that would take them down leaves them at 1. */
  lastStand: boolean;
  /** How strong they are. */
  build: Build;
  playedBy: PlayedBy;
  /** The step at which they were in this state. */
  time: number;
  state: PlayerState;
}

/** What a small monster is doing to someone. */
export interface MonsterBlow extends Pick<Attack, 'id' | 'target' | 'result'> {
  /** Steps from the time of the update until it lands. */
  landsIn: number;
}

/** A small monster that is awake. Its place counts from the village. */
export interface MonsterUpdate extends Point, Pick<Monster, 'heading' | 'health' | 'cracks'> {
  /** Its number in the list of all posts, which also says what kind it is. */
  id: number;
  /** The seat of the player it is after, unless it is on its way back. */
  target?: number | undefined;
  isStunned: boolean;
  blow?: MonsterBlow | undefined;
}

/** What goes on in the camps. Every monster that is not in here is at its post, in good health. */
export interface HuntUpdate {
  /** Which monsters of each camp are gone, with one bit for each. */
  gone: number[];
  monsters: MonsterUpdate[];
  /** What the players have done there. Places count from the village. */
  circles: Circle[];
  spells: WildSpell[];
  weakSpot?: WeakSpot | undefined;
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
  /** The damage that players have just done, and the number of the last of these hits. Each one is in here for a moment, in case an update gets lost. */
  hits: { last: number; dealt: Hit[] };
  /** All four, in the order of their seats. */
  fighters: FighterUpdate[];
  hunt: HuntUpdate;
}

const count = number(0, Number.MAX_SAFE_INTEGER);
const round = (value: number, digits: number) => Number(value.toFixed(digits));

/** Everything about a player that counts down, in whole steps. */
const TIMERS = [
  ...(['dashLeft', 'attackCooldown', 'skillCooldown', 'secondCooldown', 'bulwarkLeft', 'frenzyLeft'] as const),
  ...(['parryLeft', 'stuckLeft', 'heldLeft', 'respawnLeft', 'castLeft'] as const),
];
/** Each timer is sent as two letters, which is enough for more than a minute. */
const LONGEST_TIMER = LETTERS.length ** 2 - 1;

/** A player's state goes out 20 times a second, so it is sent as a short list of numbers. */
type PackedState = [
  x: number,
  y: number,
  z: number,
  speedX: number,
  speedY: number,
  speedZ: number,
  /** The way they look, as an angle from +x toward +z. */
  facing: number,
  /** 1 on the ground, and 2 more for somebody who has been thrown. */
  flags: number,
  charge: number,
];
const PACKED_LENGTH: PackedState['length'] = 9;

/** Just under it, so that it stays the same angle however often it is packed. */
const HALF_TURN = 3.1415;
const facingAngle = ({ x, z }: Point) => Math.max(-HALF_TURN, Math.min(HALF_TURN, round(Math.atan2(z, x), 4)));

const packTimer = (left: number) => {
  const steps = Math.max(0, Math.min(LONGEST_TIMER, Math.ceil(left)));
  return LETTERS[Math.floor(steps / LETTERS.length)]! + LETTERS[steps % LETTERS.length]!;
};

/** The numbers come first, and then all timers as one word. */
const packState = ({ position, velocity, facing, grounded, thrown, charge, ...timers }: PlayerState): [...PackedState, string] => [
  round(position.x, 2),
  round(position.y, 2),
  round(position.z, 2),
  round(velocity.x, 1),
  round(velocity.y, 1),
  round(velocity.z, 1),
  facingAngle(facing),
  Number(grounded) + 2 * Number(thrown),
  round(charge, 2),
  TIMERS.map((timer) => packTimer(timers[timer])).join(''),
];

const readTimers: Check<Record<(typeof TIMERS)[number], number>> = (value) => {
  const word = text(2 * TIMERS.length)(value);
  const digits = Array.from(word, (letter) => LETTERS.indexOf(letter));
  if (digits.length !== 2 * TIMERS.length || digits.includes(-1)) throw new TypeError();
  return Object.fromEntries(
    TIMERS.map((timer, i) => [timer, digits[2 * i]! * LETTERS.length + digits[2 * i + 1]!]),
  ) as Record<(typeof TIMERS)[number], number>;
};

const readState: Check<PlayerState> = (value) => {
  if (!Array.isArray(value) || value.length !== PACKED_LENGTH + 1) throw new TypeError();
  const numbers = list(number(-10_000, 10_000), PACKED_LENGTH)(value.slice(0, PACKED_LENGTH));
  const [x, y, z, speedX, speedY, speedZ, facing, flags, charge] = numbers as PackedState;
  return {
    position: { x, y, z },
    velocity: { x: speedX, y: speedY, z: speedZ },
    facing: { x: Math.cos(facing), z: Math.sin(facing) },
    grounded: flags % 2 === 1,
    thrown: flags >= 2,
    charge,
    ...readTimers(value[PACKED_LENGTH]),
  };
};

const attackKind = oneOf(...ATTACKS);
const spellKind = oneOf(...SPELLS);
const attackResult = oneOf('hurt', 'parried', 'blocked', 'avoided');
const seat = whole(0, TEAM_SIZE - 1);
const place = number(-1000, 1000);
/** The place of a tile in the grid, which can be a little past the edge of the island. */
const cell = { q: whole(-20, 20), r: whole(-20, 20) };

/** Three pillars and a hand, and one to spare. */
const MOST_STONES = 5;

const readReport: Check<Report> = (value) => {
  const { type } = shape({ type: oneOf('hit', 'skill', 'second', 'special', 'answer', 'fell', 'woke') })(value);
  switch (type) {
    case 'fell':
    case 'woke':
      return { type };
    case 'hit':
      return { type, ...shape({ target: count, behind: flag })(value) };
    case 'skill': {
      const spot = shape({ x: place, z: place });
      return { type, ...shape({ targets: list(count, MOST_TARGETS), behind: flag, spot })(value) };
    }
    case 'second':
      return { type, ...shape({ targets: list(count, 1) })(value) };
    case 'special':
      return { type, ...shape({ kind: spellKind, spot: optional(shape({ x: place, z: place })) })(value) };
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
  x: rounded(place, 1),
  z: rounded(place, 1),
  target: optional(count),
  about: optional(seat),
});

/** More reports than this never wait at once, because a player who is cut off stops fighting. */
export const MOST_REPORTS = 20;

/** The places in a report are exact to the centimetre. */
const packReport = (report: Report): unknown => {
  if (!('spot' in report) || !report.spot) return report;
  return { ...report, spot: { x: round(report.spot.x, 2), z: round(report.spot.z, 2) } };
};

/* On Claude, no message can be longer than 4 KiB, and whoever runs the room sends both of these. So they have numbers instead of words. */

const bossCode = coded(...BOSSES);
const buildRow = row<Build>({ level: whole(1, tuning.levels.most), tree: text(PACKED_TREE), gear: text(PACKED_GEAR) });
/** What the keystones make of it. */
const cracks = whole(0, tuning.keystones.deepCracks.most);

const playerRow = row<PlayerUpdate>({
  name: { pack: cleanName, read: text(100) },
  pick: row<RolePick>({ number: count, seat }),
  bossPick: row<BossPick>({ number: count, boss: bossCode }),
  room: count,
  round: count,
  wants: count,
  hurry: bit,
  away: bit,
  roams: bit,
  build: buildRow,
  practice: bit,
  sentAt: rounded(count, 0),
  time: count,
  state: { pack: packState, read: readState },
  reports: many(row<NumberedReport>({ number: count, report: { pack: packReport, read: readReport } }), MOST_REPORTS),
  ping: maybe(pingRow),
});

/**
 * The step at which the room update was sent that is being packed or read right
 * now. Everything else that happens around then counts from there, because a
 * long game has long numbers.
 */
let present = 0;
const presentStep: Codec<number> = {
  pack(time) {
    const sent = round(time, 2);
    present = Math.floor(sent);
    return sent;
  },
  read(value) {
    const time = count(value);
    present = Math.floor(time);
    return time;
  },
};
const moment: Codec<number> = {
  pack: (step) => step - present,
  read: (value) => count(number(-Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)(value) + present),
};

const attackCode = coded(...ATTACKS);
const strikeCode = coded(...STRIKES);
const resultCode = coded('hurt', 'parried', 'blocked', 'avoided');
const spellCode = coded(...SPELLS);

const attackRow = row<Omit<Attack, 'at' | 'by'>>({
  id: count,
  kind: attackCode,
  target: seat,
  startsAt: moment,
  landsAt: moment,
  result: maybe(resultCode),
});
const strikeRow = row<Omit<Strike, 'lost'>>({
  id: count,
  kind: strikeCode,
  ...cell,
  follows: optional(seat),
  startsAt: moment,
  landsAt: moment,
  results: many(maybe(resultCode), TEAM_SIZE),
  share: maybe(rounded(number(0, 1000), 1)),
});
const holeRow = row<Hole>({ id: count, ...cell, fallsAt: moment, growsAt: moment });
const fireRow = row<Fire>({ id: count, ...cell, startsAt: moment, endsAt: moment });
const lossRow = row<Loss>({ ring: optional(whole(0, tuning.island.lastRing)), island: optional(whole(0, ISLANDS.length - 1)), fallsAt: moment });
const stoneRow = row<Stone>({
  id: count,
  kind: coded('pillar', 'hand'),
  ...cell,
  risesAt: moment,
  health: rounded(count, 1),
  cracks,
  goneAt: optional(count),
  holds: optional(seat),
});
const circleRow = row<Circle>({ id: count, by: seat, follows: bit, x: rounded(place, 2), z: rounded(place, 2), endsAt: moment });
const spellFields = { id: count, kind: spellCode, seat, startsAt: moment, dealt: rounded(count, 0) };
const spellRow = row<Spell>(spellFields);
const health = number(0, 1000);
const memberRow = row<MemberUpdate>({
  id: text(100),
  name: text(100),
  seat,
  picked: count,
  bossPicked: count,
  wants: count,
  away: bit,
  roams: bit,
  cutOff: bit,
  health: rounded(health, 1),
  guard: rounded(health, 1),
  earned: count,
  heard: count,
  echo: count,
  held: rounded(count, 0),
  ping: maybe(pingRow),
});
const fighterRow = row<FighterUpdate>({
  health: rounded(health, 2),
  guard: rounded(health, 1),
  guardUntil: count,
  revival: rounded(number(0, 1), 2),
  lastStand: bit,
  build: buildRow,
  playedBy: coded('person', 'standIn', 'nobody'),
  time: moment,
  state: { pack: packState, read: readState },
});

const fighters: Codec<FighterUpdate[]> = {
  ...many(fighterRow, TEAM_SIZE),
  read: (value) => {
    const four = list(fighterRow.read, TEAM_SIZE)(value);
    if (four.length !== TEAM_SIZE) throw new TypeError();
    return four;
  },
};

/** Tenths of a metre, or of a radian. */
const tenths = (check: Check<number>): Codec<number> => ({
  pack: (value) => Math.round(value * 10),
  read: (value) => check(number(-1e6, 1e6)(value) / 10),
});
/** Something that has turned round and round still looks one way. */
const way = tenths(number(-4, 4));
/** How long until it lands, or since it did, in steps. That is shorter than when. */
const blowRow = row<MonsterBlow>({ id: count, target: seat, landsIn: whole(-1000, 1000), result: maybe(resultCode) });
const monsterRow = row<MonsterUpdate>({
  id: whole(0, POSTS.length - 1),
  x: tenths(place),
  z: tenths(place),
  heading: { ...way, pack: (value) => way.pack(Math.atan2(Math.sin(value), Math.cos(value))) },
  health: rounded(health, 0),
  cracks,
  target: optional(seat),
  isStunned: bit,
  blow: maybe(blowRow),
});
const huntRow = row<HuntUpdate>({
  gone: list(whole(0, 2 ** 10 - 1), CAMPS.length),
  monsters: many(monsterRow, POSTS.length),
  circles: many(circleRow, 10),
  spells: many(row<WildSpell>({ ...spellFields, x: rounded(place, 1), z: rounded(place, 1) }), 2 * TEAM_SIZE),
  weakSpot: maybe(row<WeakSpot>({ target: count, until: count })),
});

/** No more than this many hits are told of at once. */
export const MOST_HITS = 24;
/** Monsters have large numbers as targets, so they go out as small ones below zero. */
const targetCode: Codec<number> = {
  pack: (target) => {
    const monster = monsterIn(target);
    return monster === undefined ? target : -1 - monster;
  },
  read: (value) => {
    const code = whole(-POSTS.length, Number.MAX_SAFE_INTEGER)(value);
    return code < 0 ? targetOf(-1 - code) : code;
  },
};
const hitRow = row<Hit>({ seat, target: targetCode, damage: rounded(count, 0) });

const roomRow = row<RoomUpdate>({
  room: count,
  // This comes before everything that counts from it.
  time: presentStep,
  boss: bossCode,
  nextBoss: bossCode,
  round: count,
  outcome: coded('waiting', 'fighting', 'won', 'lost'),
  duration: count,
  phase: whole(0, mostPhases() - 1),
  clock: count,
  changesUntil: optional(count),
  warden: row<RoomUpdate['warden']>({
    health: rounded(count, 1),
    fullHealth: count,
    cracks,
    heading: rounded(number(-1e6, 1e6), 4),
    eyesOn: optional(seat),
    reelsUntil: optional(count),
  }),
  attacks: many(attackRow, 100),
  strikes: many(strikeRow, 20),
  holes: many(holeRow, 50),
  losses: many(lossRow, ISLANDS.length + 1),
  fires: many(fireRow, 50),
  stones: many(stoneRow, MOST_STONES),
  openings: row<RoomUpdate['openings']>({ won: count, total: count }),
  circles: many(circleRow, 10),
  lastBreak: maybe(row<Break>({ id: count, seat, target: count, damage: rounded(count, 1) })),
  weakSpot: maybe(row<WeakSpot>({ target: count, until: count })),
  spells: many(spellRow, 2 * TEAM_SIZE),
  members: many(memberRow, TEAM_SIZE),
  hits: row<RoomUpdate['hits']>({ last: count, dealt: many(hitRow, MOST_HITS) }),
  fighters,
  hunt: huntRow,
});

export const packPlayerUpdate = (update: PlayerUpdate) => playerRow.pack(update) as object;
export const packRoomUpdate = (update: RoomUpdate) => roomRow.pack(update) as object;

const LONGEST_NAME = 16;

/** Names come from other people, so anything that could upset a page's layout goes. */
export function cleanName(name: string): string {
  const visible = name.replace(/[\p{C}\p{Z}]+/gu, ' ').trim();
  return [...visible].slice(0, LONGEST_NAME).join('').trim();
}

/** These give nothing for a message that makes no sense. */
export const readPlayerUpdate = (message: unknown) => attempt(playerRow.read, message);
export const readRoomUpdate = (message: unknown) => attempt(roomRow.read, message);

/** Says when it is time for the next of a steady stream of updates. */
export class Pace {
  private next = -Infinity;

  due(now: number): boolean {
    if (now < this.next) return false;
    this.next = now - this.next < UPDATE_EVERY ? this.next + UPDATE_EVERY : now + UPDATE_EVERY;
    return true;
  }
}
