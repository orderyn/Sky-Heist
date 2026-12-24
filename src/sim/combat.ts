import { radians, steps, tuning } from '../tuning';
import {
  apart,
  type Arena,
  gridToWorld,
  type Hole,
  isInHole,
  nearest,
  type Point,
  type Tile,
} from './arena';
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
import { type Attack, distanceFromWarden, hits, isBehind } from './warden';

/** Something that happened to a player, or that they did. */
export type PlayerEvent =
  /** The player used the attack of their role. `behind` is for a DPS who stands behind the target. */
  | { type: 'attacked'; hit: boolean; behind: boolean }
  /** The same for the skill. `spot` is where a healer puts their circle. */
  | { type: 'skill'; behind: boolean; spot: Point }
  /** There was nothing in reach for the skill to hit, so it was not used up. */
  | { type: 'outOfReach' }
  | { type: 'parried'; attack: Attack }
  /** A Bulwark took the hit. */
  | { type: 'blocked'; attack: Attack }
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
  /** The direction the Warden faces. */
  heading: number;
  /** The attacks on this player. */
  attacks: Attack[];
  /** Everyone else who is standing. */
  teammates: PlayerState[];
  /** False before a fight and after it, when the Warden cannot be hurt. */
  fighting: boolean;
}

/** A parry pressed this long after a hit counts as a late try at it. */
const LATE = steps(0.3);
/** Someone who comes back stays at least this far from the others, in metres. */
const ROOM = 1.5;

/**
 * Advances one player by one step. Their own computer runs this, so lag cannot
 * turn a well-timed parry into a hit.
 */
export function stepPlayer(player: Player, asked: Actions, around: Surroundings): PlayerEvent[] {
  const { parryWindow } = tuning.roles[player.role];
  player.skillCooldown = countDown(player.skillCooldown);
  if (player.respawnLeft > 0) {
    player.respawnLeft -= 1;
    if (player.respawnLeft > 0) return land(player, around);
    returnToIsland(player, placeToReturn(player, around));
    return [{ type: 'returned' }, ...land(player, around)];
  }

  const events: PlayerEvent[] = [];
  const able = player.health > 0 && player.stuckLeft === 0;
  const actions = able ? asked : standStill(asked.aim);
  player.stuckLeft = countDown(player.stuckLeft);
  player.sinceHurt += 1;

  if (actions.parry && player.parryLeft === 0) {
    player.parryLeft = steps(parryWindow);
    player.bulwarkLeft = 0;
    if (player.sinceHurt <= LATE) events.push({ type: 'late' });
  }
  events.push(...strike(player, actions, around));

  movePlayer(player, actions, around.arena);
  // Someone who is down stays where they are, or whoever comes to help would push them along.
  if (player.health > 0) makeWay(player.position, around.teammates);
  if (player.position.y < -tuning.fall.depth) {
    player.respawnLeft = steps(tuning.fall.respawnDelay);
    player.health = Math.max(0, player.health - tuning.fall.damage);
    events.push({ type: 'fell' });
  }

  events.push(...land(player, around));
  if (!inPlay(player)) player.bulwarkLeft = 0;

  // A parry that runs out has cancelled nothing, and leaves the player stuck.
  if (player.parryLeft > 0) {
    player.parryLeft -= 1;
    if (player.parryLeft === 0) {
      player.stuckLeft = steps(tuning.parry.missPenalty);
      if (player.sinceHurt > LATE + steps(parryWindow)) events.push({ type: 'missed' });
    }
  }
  return events;
}

/**
 * Where someone comes back after a fall: next to a teammate, on ground that is
 * not about to break or be hit. The teammate is the one closest to where they
 * went over the edge. Without any, they go back to their start.
 */
function placeToReturn({ position, spawn }: Player, { arena, attacks, teammates }: Surroundings): Point {
  const isSafe = (tile: Tile) =>
    arena.standing(tile.q, tile.r) &&
    !arena.holes.some((hole) => isInHole(tile, hole)) &&
    !attacks.some((attack) => attack.at && !attack.result && hits(attack, tile));
  const isFree = (tile: Tile) => teammates.every((one) => apart(one.position, tile) > ROOM);
  const goal = nearest(teammates.map((one) => one.position), position) ?? spawn;
  const place = nearest(arena.tiles.filter((tile) => isSafe(tile) && isFree(tile)), goal) ?? spawn;
  return { x: place.x, z: place.z };
}

/** Uses the attack and the skill of the player's role, if they ask for it and can. */
function strike(player: Player, actions: Actions, around: Surroundings): PlayerEvent[] {
  const { role, position } = player;
  const { interval, reach, skillWait } = tuning.roles[role];
  const events: PlayerEvent[] = [];
  const behind = role === 'dps' && isBehind(position, around.heading);
  player.attackCooldown = countDown(player.attackCooldown);
  player.bulwarkLeft = countDown(player.bulwarkLeft);
  if (player.parryLeft > 0) return events;

  if (actions.skill && player.bulwarkLeft > 0) {
    player.bulwarkLeft = 0;
  } else if (actions.skill && player.skillCooldown === 0 && around.fighting) {
    const needsTarget = role === 'dps' || role === 'subDps';
    const arc = role === 'subDps' ? tuning.volley.arc : tuning.lockOn;
    if (needsTarget && !reaches(position, actions.aim, reach, arc)) {
      events.push({ type: 'outOfReach' });
    } else {
      player.skillCooldown = steps(skillWait);
      if (role === 'tank') player.bulwarkLeft = steps(tuning.bulwark.duration);
      events.push({ type: 'skill', behind, spot: spotOf(position, actions, around.teammates, around.arena.holes) });
    }
  }

  // The tank holds the Bulwark with both hands.
  if (actions.attack && player.attackCooldown === 0 && player.bulwarkLeft === 0) {
    player.attackCooldown = steps(interval);
    const hit = around.fighting && reaches(position, actions.aim, reach);
    events.push({ type: 'attacked', hit, behind });
  }
  return events;
}

/**
 * Where a healer's circle goes: on the spot they point at, or as far that way
 * as they can reach, but never on the Warden. It locks on to a teammate or a
 * hole near that spot, or anywhere in reach when the healer points past them.
 * The Warden does not get in the way of that.
 */
export function spotOf(
  from: Point,
  { aim, aimDistance }: Actions,
  teammates: { position: Point }[],
  holes: Hole[] = [],
): Point {
  const { distance: reach, radius } = tuning.mend;
  const ahead = (distance: number) => ({ x: from.x + aim.x * distance, z: from.z + aim.z * distance });
  const wanted = Math.min(aimDistance, reach);
  const pointedAt = ahead(wanted);

  const targets = [
    ...teammates.map(({ position }) => position),
    ...holes.map(({ q, r }) => gridToWorld(q, r)),
  ];
  const offsets = targets.flatMap((position) => {
    const away = { x: position.x - from.x, z: position.z - from.z };
    const far = Math.hypot(away.x, away.z);
    const off = Math.acos(Math.min(1, (away.x * aim.x + away.z * aim.z) / far));
    const isAimedAt = off <= radians(tuning.lockOn) && far <= reach;
    const isNear = apart(position, pointedAt) <= radius || aimDistance >= reach;
    return isAimedAt && isNear ? [{ position, off }] : [];
  });
  const [closest] = offsets.sort((a, b) => a.off - b.off);
  if (closest) return { x: closest.position.x, z: closest.position.z };
  return ahead(Math.min(wanted, distanceToRock(from, aim)));
}

/** How far it is along `aim` until a circle would be mostly under the Warden. */
function distanceToRock({ x, z }: Point, aim: Point): number {
  const edge = tuning.warden.radius + tuning.body.radius;
  const toClosest = -(x * aim.x + z * aim.z);
  const aside = Math.abs(x * aim.z - z * aim.x);
  if (toClosest < 0 || aside >= edge) return Infinity;
  return Math.max(0, toClosest - Math.sqrt(edge * edge - aside * aside));
}

/** A Shockmark comes up from the ground, so neither a parry nor a shield stops it. */
export const canBeStopped = ({ kind }: Attack) => kind !== 'mark';

/** Decides how the attacks that land on this step end for the player. */
function land(player: Player, { attacks, teammates, time }: Surroundings): PlayerEvent[] {
  const landing = attacks.filter(({ landsAt, result }) => landsAt === time && !result);
  return landing.map((attack): PlayerEvent => {
    if (!inPlay(player) || !hits(attack, player.position)) {
      attack.result = 'avoided';
      return { type: 'avoided', attack };
    }
    const canStop = canBeStopped(attack);
    if (canStop && player.parryLeft > 0) {
      attack.result = 'parried';
      player.parryLeft = 0;
      return { type: 'parried', attack };
    }
    if (canStop && [player, ...teammates].some((one) => shelters(one, player.position))) {
      attack.result = 'blocked';
      return { type: 'blocked', attack };
    }
    attack.result = 'hurt';
    player.health = Math.max(0, player.health - damageOf(attack.kind));
    player.sinceHurt = 0;
    return { type: 'hurt', attack, early: canStop && player.stuckLeft > 0 };
  });
}

export const damageOf = (kind: Attack['kind']) => tuning.warden[kind].damage;

/** Whether the Bulwark of `tank` stands between the Warden and someone at `position`. */
export function shelters({ position: at, facing, bulwarkLeft }: PlayerState, position: Point): boolean {
  if (bulwarkLeft === 0) return false;
  const { ahead, width } = tuning.bulwark;
  const shield = { x: at.x + facing.x * ahead, z: at.z + facing.z * ahead };
  // How far it is through the shield from the Warden, in the middle, and from there on to the person.
  const toShield = shield.x * facing.x + shield.z * facing.z;
  const toPerson = position.x * facing.x + position.z * facing.z;
  if (toShield >= 0 || toPerson > toShield) return false;
  const portion = toShield / toPerson;
  const aside =
    (position.z * portion - shield.z) * facing.x - (position.x * portion - shield.x) * facing.z;
  return Math.abs(aside) <= width / 2;
}

/** Players are solid: two that overlap each give way by half. */
function makeWay(position: PlayerState['position'], teammates: PlayerState[]): void {
  for (const { position: other } of teammates) {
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

/**
 * Whether someone who aims along `aim` hits the Warden. It fills a wide angle
 * up close, so the aim only has to fall within `arc` degrees of its edge.
 */
export function reaches(position: Point, aim: Point, reach: number, arc = tuning.lockOn): boolean {
  const { x, z } = position;
  if (distanceFromWarden(position) > reach) return false;
  const distance = Math.hypot(x, z);
  const off = Math.acos(Math.max(-1, Math.min(1, -(aim.x * x + aim.z * z) / distance)));
  const edge = Math.asin(Math.min(1, tuning.warden.radius / distance));
  return off <= edge + radians(arc);
}
