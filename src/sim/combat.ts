import { radians, steps, tuning } from '../tuning';
import type { Arena, Point } from './arena';
import {
  type Actions,
  countDown,
  inPlay,
  movePlayer,
  type Player,
  type PlayerState,
  returnToIsland,
  standStill,
} from './player';
import { type Attack, distanceFromWarden, swipeReaches } from './warden';

/** Something that happened to a player, or that they did. */
export type PlayerEvent =
  | { type: 'swing'; hit: boolean }
  | { type: 'parried'; attack: Attack }
  /** `early` means the player did press parry, but too soon. */
  | { type: 'hurt'; attack: Attack; early: boolean }
  | { type: 'avoided'; attack: Attack }
  /** The player pressed parry just after a hit landed. */
  | { type: 'late' }
  /** A parry cancelled nothing, and no hit had just landed either. */
  | { type: 'missed' }
  | { type: 'fell' }
  | { type: 'returned' };

/** What is around a player as they act. */
export interface Surroundings {
  /** The step on the fight's clock. */
  time: number;
  arena: Arena;
  /** The attacks on this player. */
  attacks: Attack[];
  teammates: PlayerState['position'][];
  /** False before a fight and after it, when the Warden cannot be hurt. */
  fighting: boolean;
}

/** A parry pressed this long after a hit counts as a late try at it. */
const LATE = steps(0.3);

/**
 * Advances one player by one step. Their own computer runs this, so lag cannot
 * turn a well-timed parry into a hit.
 */
export function stepPlayer(player: Player, asked: Actions, around: Surroundings): PlayerEvent[] {
  if (player.respawnLeft > 0) {
    player.respawnLeft -= 1;
    if (player.respawnLeft > 0) return land(player, around);
    returnToIsland(player);
    return [{ type: 'returned' }, ...land(player, around)];
  }

  const events: PlayerEvent[] = [];
  const able = player.health > 0 && player.stuckLeft === 0;
  const actions = able ? asked : standStill(asked.aim);
  player.stuckLeft = countDown(player.stuckLeft);
  player.sinceHurt += 1;

  if (actions.parry && player.parryLeft === 0) {
    player.parryLeft = steps(tuning.parry.window);
    if (player.sinceHurt <= LATE) events.push({ type: 'late' });
  }
  player.attackCooldown = countDown(player.attackCooldown);
  if (actions.attack && player.attackCooldown === 0 && player.parryLeft === 0) {
    player.attackCooldown = steps(tuning.attack.interval);
    const hit = around.fighting && bladeReachesWarden(player.position, actions.aim);
    events.push({ type: 'swing', hit });
  }

  movePlayer(player, actions, around.arena);
  makeWay(player.position, around.teammates);
  if (player.position.y < -tuning.fall.depth) {
    player.respawnLeft = steps(tuning.fall.respawnDelay);
    player.health = Math.max(0, player.health - tuning.fall.damage);
    events.push({ type: 'fell' });
  }

  events.push(...land(player, around));

  // A parry that runs out has cancelled nothing, and leaves the player stuck.
  if (player.parryLeft > 0) {
    player.parryLeft -= 1;
    if (player.parryLeft === 0) {
      player.stuckLeft = steps(tuning.parry.missPenalty);
      if (player.sinceHurt > LATE + steps(tuning.parry.window)) events.push({ type: 'missed' });
    }
  }
  return events;
}

/** Decides how the attacks that land on this step end for the player. */
function land(player: Player, { attacks, time }: Surroundings): PlayerEvent[] {
  const landing = attacks.filter(({ landsAt, result }) => landsAt === time && !result);
  return landing.map((attack): PlayerEvent => {
    if (!inPlay(player) || (attack.kind === 'swipe' && !swipeReaches(player.position))) {
      attack.result = 'avoided';
      return { type: 'avoided', attack };
    }
    if (player.parryLeft > 0) {
      attack.result = 'parried';
      player.parryLeft = 0;
      return { type: 'parried', attack };
    }
    attack.result = 'hurt';
    player.health = Math.max(0, player.health - tuning.warden[attack.kind].damage);
    player.sinceHurt = 0;
    return { type: 'hurt', attack, early: player.stuckLeft > 0 };
  });
}

/** Players are solid: two that overlap each give way by half. */
function makeWay(position: Player['position'], teammates: Player['position'][]): void {
  for (const other of teammates) {
    if (Math.abs(position.y - other.y) >= tuning.body.height) continue;
    const dx = position.x - other.x;
    const dz = position.z - other.z;
    const distance = Math.hypot(dx, dz);
    const overlap = 2 * tuning.body.radius - distance;
    if (overlap <= 0 || distance === 0) continue;
    position.x += (dx / distance) * (overlap / 2);
    position.z += (dz / distance) * (overlap / 2);
  }
}

/** The Warden fills a wide angle up close, so the aim only has to fall near its edge. */
export function bladeReachesWarden(position: Point, aim: Point): boolean {
  const { x, z } = position;
  if (distanceFromWarden(position) > tuning.attack.reach) return false;
  const distance = Math.hypot(x, z);
  const off = Math.acos(Math.max(-1, Math.min(1, -(aim.x * x + aim.z * z) / distance)));
  const edge = Math.asin(Math.min(1, tuning.warden.radius / distance));
  return off <= edge + radians(tuning.attack.lockOn);
}
