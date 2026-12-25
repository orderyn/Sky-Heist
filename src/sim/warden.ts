import { turnBetween } from '../math';
import { radians, STEP, steps, tuning } from '../tuning';
import {
  type Arena,
  type Cell,
  gridToWorld,
  islandOf,
  ISLANDS,
  PILLARS,
  type Point,
  ringOf,
  tilesApart,
  worldToGrid,
} from './arena';
import type { Boss } from './bosses';
import { countDown, inPlay, type PlayerState } from './player';
import { roleIn, ROLES, TEAM_SIZE } from './roles';

/** The Warden's big attacks, which hit the ground and everyone who stands there. */
export const STRIKES = ['slam', 'mark', 'pillars', 'grasp', 'skyfall', 'breath', 'meteor', 'quake', 'gale'] as const;
export type StrikeKind = (typeof STRIKES)[number];
/** The ordinary ones of a boss, and what small monsters do: a Mossling claws, and a Slinger slings rocks. */
export const ATTACKS = ['swipe', 'rock', 'claw', 'sling', ...STRIKES] as const;
export type AttackKind = (typeof ATTACKS)[number];
/** `hurt` is also for a player whom the hand has caught, and `blocked` for a hit that a Bulwark took. */
export type AttackResult = 'hurt' | 'parried' | 'blocked' | 'avoided';

/** One attack on one player. Times are steps on the fight's clock. */
export interface Attack {
  id: number;
  kind: AttackKind;
  /** The seat of the player it is aimed at. */
  target: number;
  startsAt: number;
  landsAt: number;
  /** The tile in the middle of the red ones, for an attack that hits the ground. */
  at?: Cell;
  /** How it ended. The target's own computer decides that, on the step the attack lands. */
  result?: AttackResult | undefined;
  /** The number of the small monster it comes from. */
  by?: number;
}

/**
 * A big attack on the ground. The red tiles show everyone where. A Shockmark
 * and a Grasp follow the player in one seat until they land.
 */
export interface Strike extends Cell {
  id: number;
  kind: StrikeKind;
  follows?: number;
  /** A Grasp stays where it is once its player has dashed off just before it comes. */
  lost?: boolean;
  startsAt: number;
  landsAt: number;
  /** How it ended for the player in each seat, whose own computer decides that. */
  results: (AttackResult | undefined)[];
  /** What a Skyfall took from each of those it hit, or a burning rock from everyone if nobody stood there, once all have said where they were. */
  share?: number;
}

/** One entry in the order of the big attacks: `at` is how many seconds into a round it starts. */
export interface BigAttack {
  kind: StrikeKind;
  at: number;
}

export interface Phase {
  /** The phase is over when the Warden has no more than this share of its health. */
  until: number;
  /** Every round takes this long. */
  round: number;
  bigAttacks: BigAttack[];
  /** The ground splits into three islands before this phase, or loses its outermost ring. */
  splits?: boolean;
  sheds?: boolean;
}

/**
 * The next big attack, or the next one of a kind, and how many steps it is
 * until it starts. The order is the same in every round, so it only depends on
 * how many steps the clock of the phase has counted.
 */
export function nextBigAttack(
  phase: Phase,
  clock: number,
  wanted?: StrikeKind,
): { kind: StrikeKind; wait: number } | undefined {
  const round = steps(phase.round);
  return phase.bigAttacks
    .filter(({ kind }) => !wanted || kind === wanted)
    .map(({ kind, at }) => ({ kind, wait: (steps(at) - (clock % round) + round) % round }))
    .sort((a, b) => a.wait - b.wait)[0];
}

/** Someone the Warden can attack. */
export interface Target {
  seat: number;
  position: Point;
}

/** The boss. It turns on the spot in the middle of the island. */
export interface Warden {
  readonly boss: Boss;
  health: number;
  fullHealth: number;
  /** The sub-DPS adds cracks, and the DPS's Breaker shatters them. */
  cracks: number;
  /** The direction it faces, as an angle in radians from +x toward +z. */
  heading: number;
  attacks: Attack[];
  strikes: Strike[];
  /** The last step on which it reels, once the tank has parried a Slam or blocked its breath. */
  reelsUntil?: number;
  /** Until when it looks at the tank, whoever else is near. */
  heldUntil: number;
  /** The seat of the player it has turned to and not yet swiped at. */
  watching?: number;
  /** The seat of the player that its eyes are on right now, for everyone to see. */
  eyesOn?: number;
  /** Steps until it can swipe or throw again. */
  swipeCooldown: number;
  rockCooldown: number;
  nextAttackId: number;
  random: () => number;
}

export function createWarden(health: number, facing: Point, random: () => number, boss: Boss = 'warden'): Warden {
  return {
    boss,
    health,
    fullHealth: health,
    cracks: 0,
    heading: Math.atan2(facing.z, facing.x),
    attacks: [],
    strikes: [],
    heldUntil: 0,
    swipeCooldown: steps(tuning.warden.swipe.interval),
    rockCooldown: steps(tuning.warden.rock.interval),
    nextAttackId: 1,
    random,
  };
}

export const isReeling = ({ reelsUntil = -Infinity }: { reelsUntil?: number }, time: number) =>
  time <= reelsUntil;

/** Whether an answer of the tank to a big attack makes the Warden reel. */
export const isOpening = (kind: AttackKind, result: AttackResult) =>
  (kind === 'slam' && result === 'parried') || (kind === 'breath' && result === 'blocked');

/** Distance from the edge of the Warden's body. */
export const distanceFromWarden = ({ x, z }: Point) => Math.hypot(x, z) - tuning.warden.radius;

export const swipeReaches = (position: Point) =>
  distanceFromWarden(position) <= tuning.warden.swipe.reach;

/** Whether someone stands behind a Warden that faces along `heading`. */
export const isBehind = ({ x, z }: Point, heading: number) =>
  Math.cos(Math.atan2(z, x) - heading) <= -Math.cos(radians(tuning.behind.arc));

/** How far the outer edge of the island is from the middle. */
const EDGE = (tuning.island.lastRing + 0.6) * tuning.tile.width;

/** How far from the middle a wave that arrives at the edge on step `landsAt` has got. Before it sets off, that is less than nothing. */
export const waveAt = (landsAt: number, time: number) => EDGE - (landsAt - time) * STEP * tuning.warden.quake.speed;

/** The step on which that wave sets off from the feet of the Warden. */
export const waveLeaves = (landsAt: number) =>
  landsAt - steps((EDGE - tuning.warden.radius) / tuning.warden.quake.speed);

/** Whether the wind of a Gale blows, which ends on step `landsAt`. */
export const isBlowing = (landsAt: number, time: number) =>
  time <= landsAt && time > landsAt - steps(tuning.warden.gale.blows);

/** Whether an attack has got to someone in this place. A wave takes a while to get there, and everything else hits at once. */
export const hasArrived = ({ kind, landsAt }: Pick<Attack, 'kind' | 'landsAt'>, { x, z }: Point, time: number) =>
  time >= landsAt || (kind === 'quake' && waveAt(landsAt, time) >= Math.hypot(x, z));

/** Whether a tile is one of the red ones of a big attack. A wave and the wind go everywhere, so they have none. */
export function isRed(tile: Cell, strike: Cell & { kind: StrikeKind }, arena: Arena): boolean {
  switch (strike.kind) {
    case 'slam':
    case 'mark':
    case 'meteor':
      return tilesApart(tile, strike) <= tuning.warden[strike.kind].rings;
    case 'breath': {
      const [here, ahead] = [gridToWorld(tile.q, tile.r), gridToWorld(strike.q, strike.r)];
      const off = turnBetween(Math.atan2(ahead.z, ahead.x), Math.atan2(here.z, here.x));
      return Math.abs(off) <= radians(tuning.warden.breath.arc);
    }
    case 'quake':
    case 'gale':
      return false;
    case 'pillars':
      return !arena.isCovered(tile);
    case 'grasp':
      return tilesApart(tile, strike) === 0;
    case 'skyfall':
      return islandOf(tile) === islandOf(strike);
  }
}

/** Whether an attack reaches its target if they are at `position` when it lands. A rock and a hand find them anywhere. What small monsters do depends on where they are, which the hunt knows. */
export function hits({ kind, at }: Attack, position: Point, arena: Arena): boolean {
  if (kind === 'swipe') return swipeReaches(position);
  if (kind === 'rock' || kind === 'grasp' || kind === 'claw' || kind === 'sling' || !at) return true;
  return isRed(worldToGrid(position.x, position.z), { kind, q: at.q, r: at.r }, arena);
}

/**
 * What a big attack is to each player it is meant for, which is everybody but
 * for a Grasp. The tile in its middle stays the same object, so it moves along.
 */
export function attacksOf(strike: Strike): Attack[] {
  const { id, kind, follows, startsAt, landsAt, results } = strike;
  return ROLES.flatMap((_, target) => {
    if (kind === 'grasp' && target !== follows) return [];
    const result = results[target];
    return { id, kind, target, startsAt, landsAt, at: strike, ...(result && { result }) };
  });
}

/** Moves a Shockmark or a Grasp along with the player it is for, who is at this place on step `time`. */
export function follow(strike: Strike, player: PlayerState & { health: number }, time: number): void {
  if (!inPlay(player)) return;
  const { kind, landsAt } = strike;
  const { position, dashLeft } = player;
  const dashedAt = time + 1 + dashLeft - steps(tuning.dash.duration);
  const isDodge = dashLeft > 0 && dashedAt > landsAt - steps(tuning.warden.grasp.dodge);
  if (kind === 'grasp' && isDodge) strike.lost = true;
  if (!strike.lost) Object.assign(strike, worldToGrid(position.x, position.z));
}

/** Everything that is on its way to the player in one seat, or has just hit them. */
export const attacksOn = ({ attacks, strikes }: Warden, seat: number): Attack[] =>
  [...attacks.map((attack) => ({ ...attack })), ...strikes.flatMap(attacksOf)].filter(
    ({ target }) => target === seat,
  );

/** The tile in a ring around the Warden that is closest to straight ahead along `heading`. */
export function cellAhead(heading: number, ring: number): Cell {
  const x = Math.cos(heading) * ring * tuning.tile.width;
  const z = Math.sin(heading) * ring * tuning.tile.width;
  const near = worldToGrid(x, z);
  let best = near;
  let most = -Infinity;
  for (let q = near.q - 2; q <= near.q + 2; q++) {
    for (let r = near.r - 2; r <= near.r + 2; r++) {
      if (ringOf({ q, r }) !== ring) continue;
      const at = gridToWorld(q, r);
      const straight = (at.x * x + at.z * z) / Math.hypot(at.x, at.z);
      if (straight <= most) continue;
      most = straight;
      best = { q, r };
    }
  }
  return best;
}

/** The island that the Warden faces, out of those that are left. */
export function islandAhead(heading: number, arena: Arena): number | undefined {
  const offsets = ISLANDS.map(({ q, r }, island) => {
    const { x, z } = gridToWorld(q, r);
    return { island, ahead: Math.cos(Math.atan2(z, x) - heading) };
  });
  return offsets.filter(({ island }) => arena.hasIsland(island)).sort((a, b) => b.ahead - a.ahead)[0]?.island;
}

/** Begins a big attack on the targets. The Warden settles on it a moment before anything shows. */
export function startStrike(kind: StrikeKind, warden: Warden, targets: Target[], arena: Arena, time: number): void {
  const add = ({ q, r }: Cell, follows?: number) => {
    const startsAt = time + steps(tuning.warden.notice);
    const strike: Strike = {
      id: warden.nextAttackId++,
      kind,
      q,
      r,
      ...(follows !== undefined && { follows }),
      startsAt,
      landsAt: startsAt + steps(tuning.warden[kind].warning),
      results: Array.from({ length: TEAM_SIZE }),
    };
    warden.strikes.push(strike);
    return strike;
  };
  const under = ({ position: { x, z } }: Target) => worldToGrid(x, z);

  switch (kind) {
    case 'slam': {
      // These tiles reach from the Warden to the edge of the island.
      const { firstRing, lastRing } = tuning.island;
      add(cellAhead(warden.heading, Math.floor((firstRing + lastRing) / 2)));
      return;
    }
    case 'mark':
      for (const target of targets) add(under(target), target.seat);
      return;
    case 'pillars': {
      const { startsAt: risesAt } = add({ q: 0, r: 0 });
      const { health } = tuning.warden.pillars;
      // They need all the ground, and so does whoever hides behind them.
      arena.holes = [];
      arena.stones = PILLARS.map((cell) => {
        return { id: warden.nextAttackId++, kind: 'pillar', ...cell, risesAt, health, cracks: 0 };
      });
      return;
    }
    case 'grasp': {
      const others = targets.filter((target) => !isTank(target));
      const target = others[Math.floor(warden.random() * others.length)];
      if (target) add(under(target), target.seat);
      return;
    }
    case 'skyfall': {
      const island = islandAhead(warden.heading, arena);
      if (island !== undefined) add(ISLANDS[island]!);
      return;
    }
    case 'breath':
      add(cellAhead(warden.heading, tuning.island.lastRing));
      return;
    case 'meteor':
      // One for each, all around the Warden, and none of them right in front of it.
      for (const [i] of targets.entries()) {
        const angle = (2 * Math.PI * (i + 0.5)) / targets.length;
        add(cellAhead(warden.heading + angle, tuning.warden.meteor.ring));
      }
      return;
    case 'quake': {
      const { waves, apart } = tuning.warden.quake;
      for (let i = 0; i < waves; i++) add({ q: 0, r: 0 }).landsAt += steps(i * apart);
      return;
    }
    case 'gale':
      add({ q: 0, r: 0 });
  }
}

/** Makes the Warden look at the tank for a while, in seconds. */
export function holdAttention(warden: Warden, time: number, seconds = tuning.warden.attention): void {
  warden.heldUntil = Math.max(warden.heldUntil, time + steps(seconds));
}

/**
 * Turns toward one of the targets and starts the swipes and rocks that are due.
 * They have to land by step `landBy`, when the next big attack begins.
 */
export function directWarden(warden: Warden, targets: Target[], time: number, landBy = Infinity): void {
  warden.eyesOn = undefined;
  if (isReeling(warden, time)) return;
  const watched = chooseWhomToWatch(warden, targets, time);
  warden.eyesOn = watched?.seat;
  if (!watched) return;
  const { warning, notice, spacing, turnPerSecond, swipe, rock, pillars } = tuning.warden;

  const struck = warden.strikes.filter(({ landsAt }) => time <= landsAt);
  const ahead = struck.find(({ kind }) => kind === 'slam' || kind === 'skyfall' || kind === 'breath');
  const { x, z } = ahead ? gridToWorld(ahead.q, ahead.r) : watched.position;
  const off = turnBetween(warden.heading, Math.atan2(z, x));
  const most = radians(turnPerSecond) * STEP;
  warden.heading += Math.max(-most, Math.min(most, off));

  // Everyone has enough to do during a big attack, except while they look for cover or run against the wind.
  const calmFor = ({ kind, landsAt }: Strike) => {
    if (kind === 'gale') return Infinity;
    return kind === 'pillars' ? landsAt - steps(pillars.calm) : -Infinity;
  };
  const calmFrom = Math.min(landBy, ...struck.map(calmFor));
  const start = (kind: AttackKind, target: number, windUp: number) => {
    const startsAt = time + steps(notice);
    const landsAt = startsAt + steps(windUp + warning);
    if (landsAt >= calmFrom) return false;
    const crowded = warden.attacks.some(
      (other) => other.target === target && Math.abs(other.landsAt - landsAt) < steps(spacing),
    );
    if (crowded) return false;
    warden.attacks.push({ id: warden.nextAttackId++, kind, target, startsAt, landsAt });
    return true;
  };

  const { pace } = tuning.bosses[warden.boss];
  warden.swipeCooldown = countDown(warden.swipeCooldown);
  const canSwipe = swipeReaches(watched.position) && Math.abs(off) <= radians(swipe.arc);
  if (warden.swipeCooldown === 0 && canSwipe && start('swipe', watched.seat, 0)) {
    warden.swipeCooldown = steps(swipe.interval / pace);
  }

  warden.rockCooldown = countDown(warden.rockCooldown);
  if (warden.rockCooldown > 0) return;
  // The tank has the Warden's fist to deal with, so rocks go to the others while there are any.
  const others = targets.filter((target) => !isTank(target));
  const inRange = others.length > 0 ? others : targets;
  const { seat } = inRange[Math.floor(warden.random() * inRange.length)]!;
  if (start('rock', seat, rock.windUp)) warden.rockCooldown = steps(rock.interval / pace);
}

const isTank = ({ seat }: Target) => roleIn(seat) === 'tank';

/**
 * It looks at the tank while they hold its attention. Otherwise it keeps its
 * eyes on one player until it has swiped at them, or until they get out of reach.
 */
function chooseWhomToWatch(warden: Warden, targets: Target[], time: number): Target | undefined {
  const nearest = [...targets].sort(
    (a, b) => distanceFromWarden(a.position) - distanceFromWarden(b.position),
  )[0];

  const swipe = warden.attacks.find(({ kind, landsAt }) => kind === 'swipe' && landsAt >= time);
  if (swipe) {
    warden.watching = undefined;
    return targets.find(({ seat }) => seat === swipe.target) ?? nearest;
  }

  const tank = time < warden.heldUntil ? targets.find(isTank) : undefined;
  if (tank) return tank;

  const kept = targets.find(
    ({ seat, position }) => seat === warden.watching && swipeReaches(position),
  );
  const watched = kept ?? nearest;
  warden.watching = watched?.seat;
  return watched;
}
