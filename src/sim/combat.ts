import type { Stats } from '../hero/stats';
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
  /** The player used up their meter for a special skill. Out in the world, it goes off at `spot`. */
  | { type: 'special'; kind: SpellKind; spot?: Point | undefined }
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
  | { type: 'returned' }
  /** They were down out in the world, and got up in the village. */
  | { type: 'woke' };

/** What a player can hit from where they are, be it on the island of a boss or out in the world. */
export interface Field {
  /** What someone hits who aims along `aim`, with the best target first. The aim can fall within `arc` degrees of the edge of one. */
  ahead(from: Point, aim: Point, reach: number, arc?: number): number[];
  /** Where a target is. */
  placeOf(target: number): Point;
  /** Nothing can hurt it right now. */
  isUseless(target: number): boolean;
  /** Whether someone stands behind it. */
  isBehind(from: Point, target: number): boolean;
  /** Which way someone looks who casts a special skill, and where it goes off if that is not at the boss, or why they cannot. */
  castFrom(from: Point, aim: Point, kind: SpellKind): { facing: Point; spot?: Point } | 'shielded' | 'outOfReach';
}

/** Somebody else on the team, as far as they matter to a player. */
export type Mate = PlayerState & { stats: Stats };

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
  teammates: Mate[];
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
export const parryWindowOf = ({ parryWindow }: Stats, helped = false) =>
  parryWindow + (helped ? tuning.touch.parryBonus : 0);

/** The island of a boss, which faces along `heading`. */
export const arenaField = (arena: Arena, shielded: boolean, heading = 0): Field => ({
  ahead: (from, aim, reach, arc) => targetsAhead(from, aim, reach, arena, shielded, arc),
  placeOf(target) {
    const stone = arena.stones.find(({ id }) => id === target);
    return stone ? gridToWorld(stone.q, stone.r) : { x: 0, z: 0 };
  },
  isUseless: (target) => shielded && target === WARDEN,
  isBehind: (from, target) => target === WARDEN && isBehind(from, heading),
  castFrom: (from, _, kind) => (shielded && isHarmful(kind) ? 'shielded' : { facing: inward(from) }),
});

/** Straight at whatever somebody on a touchscreen nearly aims at, or nothing if that is nothing. */
export function helpedAim(from: Point, aim: Point, stats: Stats, field: Field): Point | undefined {
  const { lockOn } = tuning.touch;
  // What they can reach comes first.
  const [target] = [stats.reach, Infinity].flatMap((reach) => field.ahead(from, aim, reach, lockOn));
  if (target === undefined) return undefined;
  const at = field.placeOf(target);
  const far = Math.hypot(at.x - from.x, at.z - from.z);
  return far > 0 ? { x: (at.x - from.x) / far, z: (at.z - from.z) / far } : undefined;
}

/** A healer's circle goes where they really point, which `spotOf` helps with. */
export function withHelp({ role, position, stats }: Player, asked: Actions, field: Field): Actions {
  if (!asked.helped || (role === 'healer' && asked.skill)) return asked;
  return { ...asked, aim: helpedAim(position, asked.aim, stats, field) ?? asked.aim };
}

/** A player presses parry, if they ask for it and can. */
export function raiseParry(player: Player, { parry, helped }: Actions): PlayerEvent[] {
  if (!parry || player.parryLeft > 0) return [];
  player.parryLeft = steps(parryWindowOf(player.stats, helped));
  player.bulwarkLeft = 0;
  return player.sinceHurt <= LATE ? [{ type: 'late' }] : [];
}

/** Call at the end of a step. A parry that runs out has cancelled nothing, and leaves the player stuck. */
export function lowerParry(player: Player, helped?: boolean): PlayerEvent[] {
  if (player.parryLeft === 0) return [];
  player.parryLeft -= 1;
  if (player.parryLeft > 0) return [];
  player.stuckLeft = steps(player.stats.missPenalty);
  return player.sinceHurt > LATE + steps(parryWindowOf(player.stats, helped)) ? [{ type: 'missed' }] : [];
}

/**
 * Advances one player by one step. Their own computer runs this, so lag cannot
 * turn a well-timed parry into a hit.
 */
export function stepPlayer(player: Player, asked: Actions, around: Surroundings): PlayerEvent[] {
  const field = arenaField(around.arena, around.shielded, around.heading);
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
      // Whoever cannot be thrown just stays there.
      if (!player.stats.steady) {
        throwOff(player);
        events.push({ type: 'thrown' });
      }
    }
  }
  player.castLeft = countDown(player.castLeft);
  const able = isFree(player) && player.stuckLeft === 0;
  const actions = !able ? standStill(asked.aim) : around.fighting ? withHelp(player, asked, field) : asked;
  player.stuckLeft = countDown(player.stuckLeft);
  player.sinceHurt += 1;

  events.push(...raiseParry(player, { ...actions, helped: asked.helped ?? false }));
  events.push(...strike(player, actions, { ...around, field, holes: around.arena.holes }));

  movePlayer(player, actions, around.arena, windOn(player, around));
  // Someone who is down stays where they are, or whoever comes to help would push them along.
  if (player.health > 0 && player.heldLeft === 0 && !player.thrown) makeWay(player.position, around.teammates);
  if (player.position.y < -tuning.fall.depth) {
    player.respawnLeft = steps(tuning.fall.respawnDelay);
    lose(player, tuning.fall.damage * player.stats.falls);
    events.push({ type: 'fell' });
  }

  events.push(...land(player, around));
  if (!inPlay(player)) player.bulwarkLeft = player.frenzyLeft = player.castLeft = 0;
  if (around.fighting) player.charge = Math.min(1, player.charge + chargeFrom(events, player.stats));
  return [...events, ...lowerParry(player, asked.helped)];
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
function windOn({ position, health, stats, ...state }: Player, { attacks, teammates, time }: Surroundings): Point {
  const blows = attacks.some(({ kind, landsAt }) => kind === 'gale' && isBlowing(landsAt, time));
  const isSheltered = stats.steady || [{ ...state, stats, position }, ...teammates].some((one) => shelters(one, position));
  if (!blows || health === 0 || isSheltered) return { x: 0, z: 0 };
  const strength = tuning.warden.gale.push / (Math.hypot(position.x, position.z) || 1);
  return { x: position.x * strength, z: position.z * strength };
}

/** What a player needs to know to use what they have. */
interface Chances {
  field: Field;
  /** Everyone else who is standing, and the ground that is broken. */
  teammates: Mate[];
  holes: Hole[];
  /** Whether there is anything to hurt. */
  fighting: boolean;
}

/** Uses the attack and the skills of the player's role, if they ask for it and can. */
export function strike(player: Player, actions: Actions, { field, teammates, holes, fighting }: Chances): PlayerEvent[] {
  const { role, position, stats } = player;
  const { interval, reach, skillWait, secondWait } = stats;
  const events: PlayerEvent[] = [];
  const isAtBack = (target: number | undefined) => stats.behind > 0 && target !== undefined && field.isBehind(position, target);
  // In a Frenzy, the wait for the next attack runs down faster.
  player.attackCooldown = Math.max(0, player.attackCooldown - paceOf(player));
  player.bulwarkLeft = countDown(player.bulwarkLeft);
  player.frenzyLeft = countDown(player.frenzyLeft);
  if (player.parryLeft > 0) return events;

  if (actions.special !== undefined && player.charge >= 1 && fighting && inPlay(player)) {
    const kind = SPECIALS[role][actions.special];
    const cast = field.castFrom(position, actions.aim, kind);
    if (typeof cast === 'string') return [...events, { type: cast }];
    player.charge = player.bulwarkLeft = 0;
    player.castLeft = steps(tuning.specials.cast);
    player.facing = cast.facing;
    return [...events, { type: 'special', kind, ...(cast.spot && { spot: cast.spot }) }];
  }

  if (actions.skill && player.bulwarkLeft > 0) {
    player.bulwarkLeft = 0;
  } else if (actions.skill && player.skillCooldown === 0 && fighting) {
    const targets = skillTargets(player, position, actions.aim, field);
    if (targets?.length === 0) {
      events.push({ type: 'outOfReach' });
    } else {
      player.skillCooldown = steps(skillWait);
      if (role === 'tank') player.bulwarkLeft = steps(tuning.bulwark.duration);
      events.push({
        type: 'skill',
        targets: targets ?? [],
        behind: isAtBack(targets?.[0]),
        spot: spotOf(position, actions, teammates, holes),
      });
    }
  }

  // The tank holds the Bulwark with both hands.
  if (actions.second && player.secondCooldown === 0 && player.bulwarkLeft === 0 && fighting) {
    const targets = secondTargets(player, position, actions.aim, field);
    if (targets?.length === 0) {
      events.push({ type: 'outOfReach' });
    } else {
      player.secondCooldown = steps(secondWait);
      if (role === 'dps') player.frenzyLeft = steps(stats.frenzy);
      events.push({ type: 'second', targets: targets ?? [] });
    }
  }

  if (actions.attack && player.attackCooldown === 0 && player.bulwarkLeft === 0) {
    player.attackCooldown = steps(interval);
    const [target] = fighting ? field.ahead(position, actions.aim, reach) : [];
    events.push({
      type: 'attacked',
      ...(target !== undefined && { target }),
      behind: isAtBack(target),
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

/** Only what comes from the Warden's own fists or from a small monster has a gold ring, and can be parried. */
export const canParry = (kind: AttackKind) =>
  kind === 'swipe' || kind === 'rock' || kind === 'slam' || kind === 'claw' || kind === 'sling';

/** A shield also helps against the blast and against fire, but not against what comes out of the ground or down from the sky. */
export const canBlock = (kind: AttackKind) => canParry(kind) || kind === 'pillars' || kind === 'breath';

/** Decides how the attacks that land on this step end for the player. */
function land(player: Player, { attacks, teammates, arena, time, power }: Surroundings): PlayerEvent[] {
  const landing = attacks.filter((attack) => !attack.result && attack.landsAt >= time && hasArrived(attack, player.position, time));
  const isHit = (attack: Attack) =>
    attack.kind === 'quake' ? isInWave(attack, player, time) : hits(attack, player.position, arena);
  return settleBlows(player, landing, { arena, teammates, power: () => power, isHit });
}

/** Everything about a blow that depends on where it comes from. */
interface Blows {
  teammates: Mate[];
  /** How strong whoever strikes is. */
  power(attack: Attack): number;
  /** Whether it gets the player where they are. */
  isHit(attack: Attack): boolean;
  /** For a hand, which comes up from the ground. */
  arena?: Arena;
  /** Where it comes from, if that is not the boss. */
  from?(attack: Attack): Point;
}

/** Decides how attacks end for the player that land right now. */
export function settleBlows(player: Player, landing: Attack[], { teammates, power, isHit, arena, from }: Blows): PlayerEvent[] {
  return landing.map((attack): PlayerEvent => {
    const { kind } = attack;
    const isThere = isFree(player) && isHit(attack);
    if (!isThere || (kind === 'grasp' && arena && dodges(player, arena))) {
      attack.result = 'avoided';
      return { type: 'avoided', attack };
    }
    if (canParry(kind) && player.parryLeft > 0) {
      attack.result = 'parried';
      player.parryLeft = 0;
      return { type: 'parried', attack };
    }
    if (canBlock(kind) && [player, ...teammates].some((one) => shelters(one, player.position, from?.(attack)))) {
      attack.result = 'blocked';
      return { type: 'blocked', attack };
    }
    attack.result = 'hurt';
    if (kind === 'grasp') hold(player, attack);
    lose(player, damageOf(kind, power(attack)) * takenFrom(kind, player.stats));
    player.sinceHurt = 0;
    return { type: 'hurt', attack, early: canParry(kind) && player.stuckLeft > 0 };
  });
}

/** A wave runs along the ground, so whoever is in the air is clear of it. So is someone who comes back behind it. */
const isInWave = ({ landsAt }: Attack, { grounded, position: { x, z } }: Player, time: number) =>
  grounded && waveAt(landsAt, time) - Math.hypot(x, z) < 1;

/** The hand follows a player who runs or jumps, but not one who has just dashed off. It needs ground to come up from. */
const dodges = ({ sinceDash, position }: Player, arena: Arena) =>
  sinceDash < steps(tuning.warden.grasp.dodge) ||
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
  if (kind === 'claw') return tuning.hunt.mossling.damage * power;
  if (kind === 'sling') return tuning.hunt.slinger.damage * power;
  const attack = tuning.warden[kind];
  return 'damage' in attack ? attack.damage * power : 0;
}

/** How much of the damage of an attack gets through to somebody. */
export const takenFrom = (kind: AttackKind, { taken, rocks }: Stats) =>
  taken * (kind === 'rock' || kind === 'sling' || kind === 'meteor' ? rocks : 1);

/** How much of the meter all of this fills. */
export function chargeFrom(events: PlayerEvent[], stats: Stats): number {
  const { hit, parry, block, skill } = stats.charge;
  const parts = events.map((event) => {
    if (event.type === 'attacked') return event.target === undefined ? 0 : hit;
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

/** Whether the Bulwark of `tank` stands between the Warden and someone at `position`, or between that person and a blow `from` another place. */
export function shelters(tank: Mate, person: Point, from: Point = { x: 0, z: 0 }): boolean {
  const { facing, bulwarkLeft } = tank;
  if (bulwarkLeft === 0) return false;
  const at = { x: tank.position.x - from.x, z: tank.position.z - from.z };
  const position = { x: person.x - from.x, z: person.z - from.z };
  const { ahead } = tuning.bulwark;
  const shield = { x: at.x + facing.x * ahead, z: at.z + facing.z * ahead };
  // How far it is through the shield from the Warden, in the middle, and from there on to the person.
  const toShield = shield.x * facing.x + shield.z * facing.z;
  const toPerson = position.x * facing.x + position.z * facing.z;
  if (toShield >= 0 || toPerson > toShield) return false;
  const portion = toShield / toPerson;
  const aside =
    (position.z * portion - shield.z) * facing.x - (position.x * portion - shield.x) * facing.z;
  return Math.abs(aside) <= tank.stats.bulwarkWidth / 2;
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

/** Something round that can be hit. */
export interface Mark {
  id: number;
  at: Point;
  radius: number;
}

/** The marks that are in reach and that the aim falls close enough to, and by how much it is `past` the edge of each. */
export function marksAhead({ x, z }: Point, aim: Point, reach: number, arc: number, marks: Mark[]) {
  return marks.flatMap(({ id, at, radius }) => {
    const [dx, dz] = [at.x - x, at.z - z];
    const distance = Math.hypot(dx, dz) || 0.001;
    if (distance - radius > reach) return [];
    const off = Math.acos(Math.max(-1, Math.min(1, (aim.x * dx + aim.z * dz) / distance)));
    const past = Math.max(0, off - Math.asin(Math.min(1, radius / distance)));
    return past <= radians(arc) ? [{ id, past, distance, dx, dz }] : [];
  });
}

/**
 * What someone hits who aims along `aim`, with the target that they aim at
 * most directly first. Targets are wide up close, so the aim only has to fall
 * within `arc` degrees of the edge of one. While the Warden is shielded, a
 * stone that they could mean instead comes first.
 */
export function targetsAhead(
  from: Point,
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
  const { x, z } = from;
  const marks: Mark[] = [{ id: WARDEN, at: { x: 0, z: 0 }, radius }, ...stones];
  const inReach = marksAhead(from, aim, reach, arc, marks).flatMap(({ id, past, distance, dx, dz }) => {
    // The Warden stands in the way of whatever is behind it.
    const toMiddle = -(x * dx + z * dz) / distance;
    const isHidden = toMiddle > 0 && toMiddle < distance && Math.abs(x * dz - z * dx) / distance < radius;
    return id !== WARDEN && isHidden ? [] : [{ id, past, distance, isUseless: shielded && id === WARDEN }];
  });
  return inReach
    .sort((a, b) => Number(a.isUseless) - Number(b.isUseless) || a.past - b.past || a.distance - b.distance)
    .map(({ id }) => id);
}

/** A skill can hit all pillars, the hand and the Warden, or a whole camp and some of the next. */
export const MOST_TARGETS = 14;

/** Whoever uses a skill. */
interface Hitter {
  role: Role;
  stats: Stats;
}

/** What a skill would hit, or nothing for one that needs no target. It would be wasted on a shielded Warden. */
export function skillTargets({ role, stats: { reach } }: Hitter, position: Point, aim: Point, field: Field): number[] | undefined {
  if (role !== 'dps' && role !== 'subDps') return undefined;
  const arc = role === 'subDps' ? tuning.volley.arc : undefined;
  const useful = field.ahead(position, aim, reach, arc).filter((target) => !field.isUseless(target));
  // Breaker is a single blow, and Volley a lot of arrows.
  return useful.slice(0, role === 'dps' ? 1 : MOST_TARGETS);
}

/** The same for the second skill. A shield and the arrow for a weak spot hit one target. */
export function secondTargets({ role, stats }: Hitter, position: Point, aim: Point, field: Field): number[] | undefined {
  if (role !== 'tank' && role !== 'subDps') return undefined;
  const { reach } = role === 'tank' ? tuning.shieldThrow : stats;
  return field.ahead(position, aim, reach).filter((target) => !field.isUseless(target)).slice(0, 1);
}
