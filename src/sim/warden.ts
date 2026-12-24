import { radians, STEP, steps, tuning } from '../tuning';
import type { Point } from './arena';
import { countDown } from './player';
import { roleIn } from './roles';

export type AttackKind = 'swipe' | 'rock';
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
  /** How it ended. The target's own computer decides that, on the step the attack lands. */
  result?: AttackResult;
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
    heldUntil: 0,
    swipeCooldown: steps(tuning.warden.swipe.interval),
    rockCooldown: steps(tuning.warden.rock.interval),
    nextAttackId: 1,
    random,
  };
}

/** Distance from the edge of the Warden's body. */
export const distanceFromWarden = ({ x, z }: Point) => Math.hypot(x, z) - tuning.warden.radius;

export const swipeReaches = (position: Point) =>
  distanceFromWarden(position) <= tuning.warden.swipe.reach;

/** Whether someone stands behind a Warden that faces along `heading`. */
export const isBehind = ({ x, z }: Point, heading: number) =>
  Math.cos(Math.atan2(z, x) - heading) <= -Math.cos(radians(tuning.behind.arc));

/** Makes the Warden look at the tank for a while. */
export function holdAttention(warden: Warden, time: number): void {
  warden.heldUntil = time + steps(tuning.warden.attention);
}

/** Turns toward one of the targets and starts the attacks that are due. */
export function directWarden(warden: Warden, targets: Target[], time: number): void {
  const watched = chooseWhomToWatch(warden, targets, time);
  if (!watched) return;
  const { warning, notice, spacing, turnPerSecond, swipe, rock } = tuning.warden;

  const bearing = Math.atan2(watched.position.z, watched.position.x);
  const off = Math.atan2(Math.sin(bearing - warden.heading), Math.cos(bearing - warden.heading));
  const most = radians(turnPerSecond) * STEP;
  warden.heading += Math.max(-most, Math.min(most, off));

  const start = (kind: AttackKind, target: number, windUp: number) => {
    const startsAt = time + steps(notice);
    const landsAt = startsAt + steps(windUp + warning);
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
