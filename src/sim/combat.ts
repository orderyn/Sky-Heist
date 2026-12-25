import { radians, steps, tuning } from '../tuning';
import {
  apart,
  type Arena,
  gridToWorld,
  type Hole,
  nearest,
  type Point,
  stoneRadius,
  type Tile,
  worldToGrid,
} from './arena';
import {
  type Actions,
  countDown,
  inPlay,
  isFree,
  lose,
  movePlayer,
  type Player,
  type PlayerState,
  returnToIsland,
  standStill,
  throwOff,
} from './player';
import type { Role } from './roles';
import { isHarmful, SPECIALS, type SpellKind } from './specials';
import { type Attack, type AttackKind, hasArrived, hits, isBehind, isBlowing, waveAt } from './warden';

/** What a player hits goes by a number. The Warden is this one, and a pillar or the hand has its own `id`. */
export const WARDEN = 0;

/** Something that happened to a player, or that they did. */
export type PlayerEvent =
  /** The player used the attack of their role, and hit a target if there is one. `behind` is for a DPS who stands behind the Warden. */
  | { type: 'attacked'; target?: number; behind: boolean }
  /** The same for the skill. `spot` is where a healer puts their circle. */
  | { type: 'skill'; targets: number[]; behind: boolean; spot: Point }
  /** The player used their second skill. */
  | { type: 'second'; targets: number[] }
  /** The player used up their meter for a special skill. */
  | { type: 'special'; kind: SpellKind }
  /** They tried to, but nothing can hurt the boss at the moment, so they kept it. */
  | { type: 'shielded' }
  /** There was nothing in reach for a skill to hit, so it was not used up. */
  | { type: 'outOfReach' }
  | { type: 'parried'; attack: Attack }
  /** A Bulwark took the hit. */
  | { type: 'blocked'; attack: Attack }
  /** `early` means the player did press parry, but too soon. A Grasp holds them from now on. */
  | { type: 'hurt'; attack: Attack; early: boolean }
  | { type: 'avoided'; attack: Attack }
  /** The player pressed parry just after a hit landed. */
  | { type: 'late' }
  /** A parry cancelled nothing, and no hit had just landed either. */
  | { type: 'missed' }
  /** The hand has had enough of them. */
  | { type: 'thrown' }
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
  /** False before a fight and after it, when nothing can be hurt. */
  fighting: boolean;
  /** How strong the boss is, which multiplies its damage. */
  power: number;
  /** Pillars protect the Warden, or the ground is changing. */
  shielded: boolean;
  /** The hand that held this player is gone. */
  freed: boolean;
}

/** A parry pressed this long after a hit counts as a late try at it. */
const LATE = steps(0.3);
/** Someone who comes back stays at least this far from the others, in metres. */
const ROOM = 1.5;

/** How long a parry works after the button press, in seconds. */
export const parryWindowOf = (role: Role, helped = false) =>
  tuning.roles[role].parryWindow + (helped ? tuning.touch.parryBonus : 0);

/** Straight at whatever somebody on a touchscreen nearly aims at, or nothing if that is nothing. */
export function helpedAim(from: Point, aim: Point, role: Role, arena: Arena, shielded: boolean): Point | undefined {
  const { lockOn } = tuning.touch;
  // What they can reach comes first.
  const [target] = [tuning.roles[role].reach, Infinity].flatMap((reach) => targetsAhead(from, aim, reach, arena, shielded, lockOn));
  if (target === undefined) return undefined;
  const stone = arena.stones.find(({ id }) => id === target);
  const at = stone ? gridToWorld(stone.q, stone.r) : { x: 0, z: 0 };
  const far = Math.hypot(at.x - from.x, at.z - from.z);
  return far > 0 ? { x: (at.x - from.x) / far, z: (at.z - from.z) / far } : undefined;
}

/** A healer's circle goes where they really point, which `spotOf` helps with. */
function withHelp({ role, position }: Player, asked: Actions, { arena, shielded, fighting }: Surroundings): Actions {
  if (!asked.helped || !fighting || (role === 'healer' && asked.skill)) return asked;
  return { ...asked, aim: helpedAim(position, asked.aim, role, arena, shielded) ?? asked.aim };
}

/**
 * Advances one player by one step. Their own computer runs this, so lag cannot
 * turn a well-timed parry into a hit.
 */
export function stepPlayer(player: Player, asked: Actions, around: Surroundings): PlayerEvent[] {
  const parryWindow = parryWindowOf(player.role, asked.helped);
  player.skillCooldown = countDown(player.skillCooldown);
  player.secondCooldown = countDown(player.secondCooldown);
  if (player.respawnLeft > 0) {
    player.respawnLeft -= 1;
    if (player.respawnLeft > 0) return land(player, around);
    returnToIsland(player, placeToReturn(player, around));
    return [{ type: 'returned' }, ...land(player, around)];
  }

  const events: PlayerEvent[] = [];
  if (player.heldLeft > 0) {
    player.heldLeft = around.freed || player.health === 0 ? 0 : player.heldLeft - 1;
    const isOver = player.heldLeft === 0 && !around.freed && player.health > 0;
    if (isOver) {
      throwOff(player);
      events.push({ type: 'thrown' });
    }
  }
  player.castLeft = countDown(player.castLeft);
  const able = isFree(player) && player.stuckLeft === 0;
  const actions = able ? withHelp(player, asked, around) : standStill(asked.aim);
  player.stuckLeft = countDown(player.stuckLeft);
  player.sinceHurt += 1;

  if (actions.parry && player.parryLeft === 0) {
    player.parryLeft = steps(parryWindow);
    player.bulwarkLeft = 0;
    if (player.sinceHurt <= LATE) events.push({ type: 'late' });
  }
  events.push(...strike(player, actions, around));

  movePlayer(player, actions, around.arena, windOn(player, around));
  // Someone who is down stays where they are, or whoever comes to help would push them along.
  if (player.health > 0 && player.heldLeft === 0 && !player.thrown) makeWay(player.position, around.teammates);
  if (player.position.y < -tuning.fall.depth) {
    player.respawnLeft = steps(tuning.fall.respawnDelay);
    lose(player, tuning.fall.damage);
    events.push({ type: 'fell' });
  }

  events.push(...land(player, around));
  if (!inPlay(player)) player.bulwarkLeft = player.frenzyLeft = player.castLeft = 0;
  if (around.fighting) player.charge = Math.min(1, player.charge + chargeFrom(events, player.role));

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
    !arena.isFalling(tile) &&
    !attacks.some((one) => one.at && one.kind !== 'grasp' && !one.result && hits(one, tile, arena));
  const isEmpty = (tile: Tile) =>
    teammates.every((one) => apart(one.position, tile) > ROOM) &&
    arena.standingStones.every((stone) => apart(gridToWorld(stone.q, stone.r), tile) > ROOM);
  const goal = nearest(teammates.map((one) => one.position), position) ?? spawn;
  const standing = arena.tiles.filter(({ q, r }) => arena.standing(q, r));
  const free = standing.filter(isEmpty);
  const place = nearest(free.filter(isSafe), goal) ?? nearest(free, goal) ?? nearest(standing, goal) ?? spawn;
  return { x: place.x, z: place.z };
}

/** What a Gale does to someone: it pushes them away from the Warden, unless a Bulwark stands in between. */
function windOn({ position, health, ...state }: Player, { attacks, teammates, time }: Surroundings): Point {
  const blows = attacks.some(({ kind, landsAt }) => kind === 'gale' && isBlowing(landsAt, time));
  const isSheltered = [{ ...state, position }, ...teammates].some((one) => shelters(one, position));
  if (!blows || health === 0 || isSheltered) return { x: 0, z: 0 };
  const strength = tuning.warden.gale.push / (Math.hypot(position.x, position.z) || 1);
  return { x: position.x * strength, z: position.z * strength };
}

/** Uses the attack and the skills of the player's role, if they ask for it and can. */
function strike(player: Player, actions: Actions, around: Surroundings): PlayerEvent[] {
  const { role, position } = player;
  const { interval, reach, skillWait, secondWait } = tuning.roles[role];
  const { arena, fighting, shielded } = around;
  const events: PlayerEvent[] = [];
  const behind = role === 'dps' && isBehind(position, around.heading);
  // In a Frenzy, the wait for the next attack runs down faster.
  player.attackCooldown = Math.max(0, player.attackCooldown - paceOf(player));
  player.bulwarkLeft = countDown(player.bulwarkLeft);
  player.frenzyLeft = countDown(player.frenzyLeft);
  if (player.parryLeft > 0) return events;

  if (actions.special !== undefined && player.charge >= 1 && fighting && inPlay(player)) {
    const kind = SPECIALS[role][actions.special];
    if (shielded && isHarmful(kind)) return [...events, { type: 'shielded' }];
    player.charge = player.bulwarkLeft = 0;
    player.castLeft = steps(tuning.specials.cast);
    player.facing = inward(position);
    return [...events, { type: 'special', kind }];
  }

  if (actions.skill && player.bulwarkLeft > 0) {
    player.bulwarkLeft = 0;
  } else if (actions.skill && player.skillCooldown === 0 && fighting) {
    const targets = skillTargets(role, position, actions.aim, arena, shielded);
    if (targets?.length === 0) {
      events.push({ type: 'outOfReach' });
    } else {
      player.skillCooldown = steps(skillWait);
      if (role === 'tank') player.bulwarkLeft = steps(tuning.bulwark.duration);
      events.push({
        type: 'skill',
        targets: targets ?? [],
        behind: behind && targets?.[0] === WARDEN,
        spot: spotOf(position, actions, around.teammates, arena.holes),
      });
    }
  }

  // The tank holds the Bulwark with both hands.
  if (actions.second && player.secondCooldown === 0 && player.bulwarkLeft === 0 && fighting) {
    const targets = secondTargets(role, position, actions.aim, arena, shielded);
    if (targets?.length === 0) {
      events.push({ type: 'outOfReach' });
    } else {
      player.secondCooldown = steps(secondWait);
      if (role === 'dps') player.frenzyLeft = steps(tuning.frenzy.duration);
      events.push({ type: 'second', targets: targets ?? [] });
    }
  }

  if (actions.attack && player.attackCooldown === 0 && player.bulwarkLeft === 0) {
    player.attackCooldown = steps(interval);
    const [target] = fighting ? targetsAhead(position, actions.aim, reach, arena, shielded) : [];
    events.push({
      type: 'attacked',
      ...(target !== undefined && { target }),
      behind: behind && target === WARDEN,
    });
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
  { aim, aimDistance, helped }: Actions,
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
    const isAimedAt = off <= radians(helped ? tuning.touch.lockOn : tuning.lockOn) && far <= reach;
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

/** Only what comes from the Warden's own fists has a gold ring, and can be parried. */
export const canParry = (kind: AttackKind) => kind === 'swipe' || kind === 'rock' || kind === 'slam';

/** A shield also helps against the blast and against fire, but not against what comes out of the ground or down from the sky. */
export const canBlock = (kind: AttackKind) => canParry(kind) || kind === 'pillars' || kind === 'breath';

/** Decides how the attacks that land on this step end for the player. */
function land(player: Player, { attacks, teammates, arena, time, power }: Surroundings): PlayerEvent[] {
  const landing = attacks.filter((attack) => !attack.result && attack.landsAt >= time && hasArrived(attack, player.position, time));
  return landing.map((attack): PlayerEvent => {
    const { kind } = attack;
    const isHit = kind === 'quake' ? isInWave(attack, player, time) : hits(attack, player.position, arena);
    const isThere = isFree(player) && isHit;
    if (!isThere || (kind === 'grasp' && dodges(player, arena))) {
      attack.result = 'avoided';
      return { type: 'avoided', attack };
    }
    if (canParry(kind) && player.parryLeft > 0) {
      attack.result = 'parried';
      player.parryLeft = 0;
      return { type: 'parried', attack };
    }
    if (canBlock(kind) && [player, ...teammates].some((one) => shelters(one, player.position))) {
      attack.result = 'blocked';
      return { type: 'blocked', attack };
    }
    attack.result = 'hurt';
    if (kind === 'grasp') hold(player, attack);
    lose(player, damageOf(kind, power));
    player.sinceHurt = 0;
    return { type: 'hurt', attack, early: canParry(kind) && player.stuckLeft > 0 };
  });
}

/** A wave runs along the ground, so whoever is in the air is clear of it. So is someone who comes back behind it. */
const isInWave = ({ landsAt }: Attack, { grounded, position: { x, z } }: Player, time: number) =>
  grounded && waveAt(landsAt, time) - Math.hypot(x, z) < 1;

/** The hand follows a player who runs or jumps, but not one who has just dashed off. It needs ground to come up from. */
const dodges = ({ dashCooldown, position }: Player, arena: Arena) =>
  dashCooldown > steps(tuning.dash.cooldown) - steps(tuning.warden.grasp.dodge) ||
  !arena.tileAt(position.x, position.z);

/** The hand closes around a player, in the middle of the tile under them. */
function hold(player: Player, attack: Attack): void {
  const { x, z } = player.position;
  const cell = worldToGrid(x, z);
  if (attack.at) Object.assign(attack.at, cell);
  Object.assign(player, {
    position: { ...gridToWorld(cell.q, cell.r), y: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    grounded: true,
    dashLeft: 0,
    parryLeft: 0,
    stuckLeft: 0,
    heldLeft: steps(tuning.warden.grasp.holds),
  });
}

/** How many times as fast as usual someone attacks. */
export const paceOf = ({ frenzyLeft }: PlayerState) => (frenzyLeft > 0 ? tuning.frenzy.speed : 1);

/** What a Breaker does to a target with this many cracks. */
export const breakerDamage = (cracks: number) =>
  tuning.breaker.damage + tuning.breaker.damagePerCrack * cracks;

/** Health that a hit takes from the player at once. The share of a Skyfall depends on how many there are. */
export function damageOf(kind: AttackKind, power: number): number {
  const attack = tuning.warden[kind];
  return 'damage' in attack ? attack.damage * power : 0;
}

/** How much of the meter all of this fills. */
function chargeFrom(events: PlayerEvent[], role: Role): number {
  const { hit, parry, block, skill } = tuning.charge;
  const parts = events.map((event) => {
    if (event.type === 'attacked') return event.target === undefined ? 0 : hit[role];
    if (event.type === 'skill' || event.type === 'second') return skill;
    return event.type === 'parried' ? parry : event.type === 'blocked' ? block : 0;
  });
  return parts.reduce((sum, part) => sum + part, 0);
}

/** The direction from a place to the middle of the island. */
function inward({ x, z }: Point): Point {
  const distance = Math.hypot(x, z) || 1;
  return { x: -x / distance, z: -z / distance };
}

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
export function makeWay(position: PlayerState['position'], teammates: PlayerState[]): void {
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
 * What someone hits who aims along `aim`, with the target that they aim at
 * most directly first. Targets are wide up close, so the aim only has to fall
 * within `arc` degrees of the edge of one. While the Warden is shielded, a
 * stone that they could mean instead comes first.
 */
export function targetsAhead(
  { x, z }: Point,
  aim: Point,
  reach: number,
  arena: Arena,
  shielded = false,
  arc = tuning.lockOn,
): number[] {
  const { radius } = tuning.warden;
  const stones = arena.standingStones.map(({ id, kind, q, r }) => {
    return { id, at: gridToWorld(q, r), radius: stoneRadius(kind) };
  });
  const inReach = [{ id: WARDEN, at: { x: 0, z: 0 }, radius }, ...stones].flatMap((target) => {
    const [dx, dz] = [target.at.x - x, target.at.z - z];
    const distance = Math.hypot(dx, dz);
    if (distance - target.radius > reach) return [];
    // The Warden stands in the way of whatever is behind it.
    const toMiddle = -(x * dx + z * dz) / distance;
    const isHidden = toMiddle > 0 && toMiddle < distance && Math.abs(x * dz - z * dx) / distance < radius;
    if (target.id !== WARDEN && isHidden) return [];
    const off = Math.acos(Math.max(-1, Math.min(1, (aim.x * dx + aim.z * dz) / distance)));
    const past = Math.max(0, off - Math.asin(Math.min(1, target.radius / distance)));
    const isUseless = shielded && target.id === WARDEN;
    return past <= radians(arc) ? [{ id: target.id, past, distance, isUseless }] : [];
  });
  return inReach
    .sort((a, b) => Number(a.isUseless) - Number(b.isUseless) || a.past - b.past || a.distance - b.distance)
    .map(({ id }) => id);
}

/** What a skill would hit, or nothing for one that needs no target. It would be wasted on a shielded Warden. */
export function skillTargets(
  role: Role,
  position: Point,
  aim: Point,
  arena: Arena,
  shielded: boolean,
): number[] | undefined {
  if (role !== 'dps' && role !== 'subDps') return undefined;
  const { reach } = tuning.roles[role];
  const arc = role === 'subDps' ? tuning.volley.arc : tuning.lockOn;
  const targets = targetsAhead(position, aim, reach, arena, shielded, arc);
  const useful = targets.filter((target) => target !== WARDEN || !shielded);
  // Breaker is a single blow, and Volley a lot of arrows.
  return role === 'dps' ? useful.slice(0, 1) : useful;
}

/** The same for the second skill. A shield and the arrow for a weak spot hit one target. */
export function secondTargets(
  role: Role,
  position: Point,
  aim: Point,
  arena: Arena,
  shielded: boolean,
): number[] | undefined {
  if (role !== 'tank' && role !== 'subDps') return undefined;
  const { reach } = role === 'tank' ? tuning.shieldThrow : tuning.roles.subDps;
  const targets = targetsAhead(position, aim, reach, arena, shielded);
  return targets.filter((target) => target !== WARDEN || !shielded).slice(0, 1);
}
