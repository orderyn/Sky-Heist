import { radians, STEP, steps, tuning } from '../tuning';
import type { Point } from './arena';
import { countDown, type Player } from './player';

export type AttackKind = 'swipe' | 'rock';

/** One attack on one player. Times are steps on the fight's clock. */
export interface Attack {
  kind: AttackKind;
  target: Player;
  startsAt: number;
  landsAt: number;
  /** How it ended, from the step it lands. */
  result?: 'hurt' | 'parried' | 'missed';
}

/** The boss. It turns on the spot in the middle of the island. */
export interface Warden {
  health: number;
  /** The direction it faces, as an angle in radians from +x toward +z. */
  heading: number;
  attacks: Attack[];
  /** Steps until it can swipe or throw again. */
  swipeCooldown: number;
  rockCooldown: number;
}

export function createWarden(health: number, facing: Point): Warden {
  return {
    health,
    heading: Math.atan2(facing.z, facing.x),
    attacks: [],
    swipeCooldown: steps(tuning.warden.swipe.interval),
    rockCooldown: steps(tuning.warden.rock.interval),
  };
}

/** Distance from the edge of the Warden's body. */
export const distanceFromWarden = ({ x, z }: Point) => Math.hypot(x, z) - tuning.warden.radius;

export const swipeReaches = (player: Player) =>
  distanceFromWarden(player.position) <= tuning.warden.swipe.reach;

/** Turns toward the target and starts the attacks that are due. */
export function directWarden(warden: Warden, target: Player, time: number): void {
  const { warning, turnPerSecond, swipe, rock } = tuning.warden;

  const bearing = Math.atan2(target.position.z, target.position.x);
  const off = Math.atan2(Math.sin(bearing - warden.heading), Math.cos(bearing - warden.heading));
  const most = radians(turnPerSecond) * STEP;
  warden.heading += Math.max(-most, Math.min(most, off));

  const start = (kind: AttackKind, lead: number) => {
    const landsAt = time + steps(lead);
    const crowded = warden.attacks.some(
      (other) =>
        other.target === target &&
        Math.abs(other.landsAt - landsAt) < steps(tuning.warden.spacing),
    );
    if (crowded) return false;
    warden.attacks.push({ kind, target, startsAt: time, landsAt });
    return true;
  };

  warden.swipeCooldown = countDown(warden.swipeCooldown);
  const canSwipe = swipeReaches(target) && Math.abs(off) <= radians(swipe.arc);
  if (warden.swipeCooldown === 0 && canSwipe && start('swipe', warning)) {
    warden.swipeCooldown = steps(swipe.interval);
  }

  warden.rockCooldown = countDown(warden.rockCooldown);
  if (warden.rockCooldown === 0 && start('rock', rock.windUp + warning)) {
    warden.rockCooldown = steps(rock.interval);
  }
}
