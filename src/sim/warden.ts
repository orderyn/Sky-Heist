import { radians, STEP, steps, tuning } from '../tuning';
import { type Cell, gridToWorld, type Point, ringOf, tilesApart, worldToGrid } from './arena';
import { countDown } from './player';
import { roleIn, TEAM_SIZE } from './roles';

/** A slam and a mark hit the ground, and everyone who stands there. */
export type StrikeKind = 'slam' | 'mark';
export type AttackKind = 'swipe' | 'rock' | StrikeKind;
/** `blocked` is for a hit that a Bulwark took. */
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
  result?: AttackResult;
}

/**
 * A big attack on a patch of ground. The red tiles show everyone where. A
 * Shockmark follows the player in one seat until it lands.
 */
export interface Strike extends Cell {
  id: number;
  kind: StrikeKind;
  follows?: number;
  startsAt: number;
  landsAt: number;
  /** How it ended for the player in each seat, whose own computer decides that. */
  results: (AttackResult | undefined)[];
}

/** One entry in the order of the big attacks: `at` is how many seconds into a round its tiles turn red. */
export interface BigAttack {
  kind: StrikeKind;
  at: number;
}

/**
 * The next big attack, and how many steps it is until its tiles turn red. The
 * order is the same in every round, so it only depends on how many steps the
 * fight has lasted.
 */
export function nextBigAttack(
  order: BigAttack[],
  duration: number,
): { kind: StrikeKind; wait: number } | undefined {
  const round = steps(tuning.phase.round);
  return order
    .map(({ kind, at }) => ({ kind, wait: (steps(at) - (duration % round) + round) % round }))
    .sort((a, b) => a.wait - b.wait)[0];
}

/** Someone the Warden can attack. */
export interface Target {
  seat: number;
  position: Point;
}

/** The boss. It turns on the spot in the middle of the island. */
export interface Warden {
  health: number;
  fullHealth: number;
  /** The sub-DPS adds cracks, and the DPS's Breaker shatters them. */
  cracks: number;
  /** The direction it faces, as an angle in radians from +x toward +z. */
  heading: number;
  attacks: Attack[];
  strikes: Strike[];
  /** The last step on which it reels, once the tank has parried a Slam. */
  reelsUntil?: number;
  /** Until when it looks at the tank, whoever else is near. */
  heldUntil: number;
  /** The seat of the player it has turned to and not yet swiped at. */
  watching?: number;
  /** Steps until it can swipe or throw again. */
  swipeCooldown: number;
  rockCooldown: number;
  nextAttackId: number;
  random: () => number;
}

export function createWarden(health: number, facing: Point, random: () => number): Warden {
  return {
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

/** Distance from the edge of the Warden's body. */
export const distanceFromWarden = ({ x, z }: Point) => Math.hypot(x, z) - tuning.warden.radius;

export const swipeReaches = (position: Point) =>
  distanceFromWarden(position) <= tuning.warden.swipe.reach;

/** Whether someone stands behind a Warden that faces along `heading`. */
export const isBehind = ({ x, z }: Point, heading: number) =>
  Math.cos(Math.atan2(z, x) - heading) <= -Math.cos(radians(tuning.behind.arc));

/** Whether a tile is one of the red ones around `middle`. */
export const isRed = (tile: Cell, kind: StrikeKind, middle: Cell) =>
  tilesApart(tile, middle) <= tuning.warden[kind].rings;

/** Whether an attack hits its target if they are at `position` when it lands. */
export function hits({ kind, at }: Attack, position: Point): boolean {
  if (kind === 'swipe') return swipeReaches(position);
  if (kind === 'rock' || !at) return true;
  return isRed(worldToGrid(position.x, position.z), kind, at);
}

/** What a big attack is to the player in one seat. The tile in its middle stays the same object, so it moves along. */
export function strikeOn(strike: Strike, seat: number): Attack {
  const { id, kind, startsAt, landsAt, results } = strike;
  const result = results[seat];
  return { id, kind, target: seat, startsAt, landsAt, at: strike, ...(result && { result }) };
}

/** Everything that is on its way to the player in one seat, or has just hit them. */
export const attacksOn = ({ attacks, strikes }: Warden, seat: number): Attack[] => [
  ...attacks.filter(({ target }) => target === seat).map((attack) => ({ ...attack })),
  ...strikes.map((strike) => strikeOn(strike, seat)),
];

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

/** Raises the fist over the tiles straight ahead. They reach from the Warden to the edge of the island. */
export function startSlam(warden: Warden, time: number): void {
  const { firstRing, lastRing } = tuning.island;
  addStrike(warden, 'slam', cellAhead(warden.heading, (firstRing + lastRing) / 2), time);
}

/** Puts a red patch under every target. */
export function startMarks(warden: Warden, targets: Target[], time: number): void {
  for (const { seat, position } of targets) {
    addStrike(warden, 'mark', worldToGrid(position.x, position.z), time, seat);
  }
}

function addStrike(warden: Warden, kind: StrikeKind, { q, r }: Cell, time: number, follows?: number): void {
  const startsAt = time + steps(tuning.warden.notice);
  warden.strikes.push({
    id: warden.nextAttackId++,
    kind,
    q,
    r,
    ...(follows !== undefined && { follows }),
    startsAt,
    landsAt: startsAt + steps(tuning.warden[kind].warning),
    results: Array.from({ length: TEAM_SIZE }),
  });
}

/** Makes the Warden look at the tank for a while. */
export function holdAttention(warden: Warden, time: number): void {
  warden.heldUntil = time + steps(tuning.warden.attention);
}

/**
 * Turns toward one of the targets and starts the swipes and rocks that are due.
 * They have to land by step `landBy`, when the next big attack begins.
 */
export function directWarden(warden: Warden, targets: Target[], time: number, landBy = Infinity): void {
  if (isReeling(warden, time)) return;
  const watched = chooseWhomToWatch(warden, targets, time);
  if (!watched) return;
  const { warning, notice, spacing, turnPerSecond, swipe, rock } = tuning.warden;

  const struck = warden.strikes.filter(({ landsAt }) => time <= landsAt);
  const slam = struck.find(({ kind }) => kind === 'slam');
  const { x, z } = slam ? gridToWorld(slam.q, slam.r) : watched.position;
  const bearing = Math.atan2(z, x);
  const off = Math.atan2(Math.sin(bearing - warden.heading), Math.cos(bearing - warden.heading));
  const most = radians(turnPerSecond) * STEP;
  warden.heading += Math.max(-most, Math.min(most, off));

  const start = (kind: AttackKind, target: number, windUp: number) => {
    const startsAt = time + steps(notice);
    const landsAt = startsAt + steps(windUp + warning);
    if (struck.length > 0 || landsAt >= landBy) return false;
    const crowded = warden.attacks.some(
      (other) => other.target === target && Math.abs(other.landsAt - landsAt) < steps(spacing),
    );
    if (crowded) return false;
    warden.attacks.push({ id: warden.nextAttackId++, kind, target, startsAt, landsAt });
    return true;
  };

  warden.swipeCooldown = countDown(warden.swipeCooldown);
  const canSwipe = swipeReaches(watched.position) && Math.abs(off) <= radians(swipe.arc);
  if (warden.swipeCooldown === 0 && canSwipe && start('swipe', watched.seat, 0)) {
    warden.swipeCooldown = steps(swipe.interval);
  }

  warden.rockCooldown = countDown(warden.rockCooldown);
  if (warden.rockCooldown > 0) return;
  // The tank has the Warden's fist to deal with, so rocks go to the others while there are any.
  const others = targets.filter((target) => !isTank(target));
  const inRange = others.length > 0 ? others : targets;
  const { seat } = inRange[Math.floor(warden.random() * inRange.length)]!;
  if (start('rock', seat, rock.windUp)) warden.rockCooldown = steps(rock.interval);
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
