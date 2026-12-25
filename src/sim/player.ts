import { type Stats, statsOf } from '../hero/stats';
import { STEP, steps, tuning } from '../tuning';
import type { Arena, Point } from './arena';
import type { Role } from './roles';

/** What a player asks for in one simulation step. */
export interface Actions {
  /** Movement across the ground, up to length 1. */
  move: Point;
  /** Unit direction the player looks in. */
  aim: Point;
  /** How far ahead of the player the spot on the ground is that they point at. */
  aimDistance: number;
  /** True for as long as the button is held. */
  attack: boolean;
  /** True only on the step the button goes down. `second` is the second skill. */
  skill: boolean;
  second: boolean;
  /** Which of the two special skills, on the step that its button goes down. */
  special: 0 | 1 | undefined;
  parry: boolean;
  jump: boolean;
  dash: boolean;
  /** They play with their fingers, which are less exact than a mouse, so aiming and parrying is easier for them. */
  helped?: boolean;
}

/**
 * What everyone needs to know about a player, to draw them and to attack them.
 * Timers count whole simulation steps, so they are exact and repeatable.
 */
export interface PlayerState {
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  /** Unit direction the player looks in. Attacks go this way. */
  facing: Point;
  grounded: boolean;
  dashLeft: number;
  attackCooldown: number;
  skillCooldown: number;
  secondCooldown: number;
  /** Steps that the tank's Bulwark stays up, or 0 while it is down. */
  bulwarkLeft: number;
  /** Steps that the DPS's Frenzy lasts, or 0 without one. */
  frenzyLeft: number;
  /** Steps left in which a hit is parried. */
  parryLeft: number;
  /** Steps left of being stuck after a parry that cancelled nothing. */
  stuckLeft: number;
  /** Steps until the hand that holds the player throws them off the island, or 0 while nothing holds them. */
  heldLeft: number;
  /** It has, and they cannot do anything about where they fly. */
  thrown: boolean;
  /** Steps until the player comes back after a fall, or 0 while they are in play. */
  respawnLeft: number;
  /** How full the meter for the special skills is, from 0 to 1. */
  charge: number;
  /** Steps left of casting a special skill. Until then they float on the spot, and nothing can hurt them. */
  castLeft: number;
}

/** A player as their own computer knows them. */
export interface Player extends PlayerState {
  readonly role: Role;
  /** What their level, their skill tree and their equipment make of them. */
  stats: Stats;
  /** A player at 0 is down and cannot act. */
  health: number;
  /** Damage that a Barrier still takes for them. */
  guard: number;
  /** The next hit that would take them down leaves them at 1. */
  lastStand: boolean;
  jumpPressLeft: number;
  edgeGraceLeft: number;
  dashDirection: Point;
  /** Steps until every dash is back. */
  dashCooldown: number;
  /** Steps since the last one began. */
  sinceDash: number;
  /** Steps since something last hurt the player. */
  sinceHurt: number;
  spawn: Point;
}

/** Starts a player at `spawn`, looking at the middle of the island. */
export function createPlayer(spawn: Point, role: Role, stats = statsOf(role)): Player {
  const distance = Math.hypot(spawn.x, spawn.z);
  const facing =
    distance > 0 ? { x: -spawn.x / distance, z: -spawn.z / distance } : { x: 1, z: 0 };
  return {
    role,
    stats,
    position: { x: spawn.x, y: 0, z: spawn.z },
    velocity: { x: 0, y: 0, z: 0 },
    facing,
    grounded: true,
    health: stats.health,
    guard: 0,
    lastStand: false,
    jumpPressLeft: 0,
    edgeGraceLeft: 0,
    dashLeft: 0,
    dashDirection: facing,
    dashCooldown: 0,
    sinceDash: Infinity,
    attackCooldown: 0,
    skillCooldown: 0,
    secondCooldown: 0,
    bulwarkLeft: 0,
    frenzyLeft: 0,
    parryLeft: 0,
    stuckLeft: 0,
    heldLeft: 0,
    thrown: false,
    sinceHurt: Infinity,
    respawnLeft: 0,
    charge: 0,
    castLeft: 0,
    spawn,
  };
}

/** Puts a player who fell off back on the ground. */
export function returnToIsland(player: Player, place: Point): void {
  const { spawn, role, stats, health, guard, lastStand, skillCooldown, secondCooldown, charge } = player;
  const kept = { spawn, health, guard, lastStand, skillCooldown, secondCooldown, charge };
  Object.assign(player, createPlayer(place, role, stats), kept);
}

/** Takes health away, but first whatever is left of a Barrier. */
export function drain(one: { health: number; guard: number }, damage: number): void {
  const held = Math.min(one.guard, damage);
  one.guard -= held;
  one.health = Math.max(0, one.health - (damage - held));
}

/** The same for a single hit, which somebody can stand up to once. */
export function lose(one: { health: number; guard: number; lastStand?: boolean }, damage: number): void {
  const wasUp = one.health > 0;
  drain(one, damage);
  if (one.health > 0 || !wasUp || !one.lastStand) return;
  one.health = 1;
  one.lastStand = false;
}

/** Gives somebody other stats. They keep the share of their health that they have. */
export function dress(one: { stats: Stats; health: number }, stats: Stats): void {
  if (one.stats === stats) return;
  one.health = Math.min(stats.health, (one.health * stats.health) / one.stats.health);
  one.stats = stats;
}

/** Sends a player over the edge of the island, from wherever they are. */
export function throwOff(player: Player): void {
  const { position, velocity } = player;
  const { out, up } = tuning.warden.grasp.throwSpeed;
  const distance = Math.hypot(position.x, position.z) || 1;
  velocity.x = (position.x / distance) * out;
  velocity.y = up;
  velocity.z = (position.z / distance) * out;
  player.grounded = false;
  player.thrown = true;
}

/** False for a player who is down, waiting to come back, on their way off the island, or already falling past the edge. */
export const inPlay = (player: PlayerState & { health: number }) =>
  player.health > 0 && player.respawnLeft === 0 && !player.thrown && player.position.y >= 0;

/** Whether a player can do anything. */
export const isFree = (player: PlayerState & { health: number }) =>
  inPlay(player) && player.heldLeft === 0 && player.castLeft === 0;

/** Whether anything can hurt a player. */
export const isExposed = (player: PlayerState & { health: number }) => inPlay(player) && player.castLeft === 0;

/** What a player does when they ask for nothing, or are not able to act. */
export const standStill = (aim: Point): Actions => ({
  move: { x: 0, z: 0 },
  aim,
  aimDistance: 0,
  attack: false,
  skill: false,
  second: false,
  special: undefined,
  parry: false,
  jump: false,
  dash: false,
});

export const countDown = (left: number) => Math.max(0, left - 1);

export const jumpSpeed = () => Math.sqrt(2 * tuning.jump.gravity * tuning.jump.height);

/** Moves one player by one step. `wind` pushes them along, in metres a second. */
export function movePlayer(player: Player, actions: Actions, arena: Arena, wind: Point = { x: 0, z: 0 }): void {
  const { position, velocity } = player;

  restDash(player);
  if (player.heldLeft > 0) {
    player.facing = actions.aim;
    return;
  }
  if (player.castLeft > 0) {
    Object.assign(velocity, { x: 0, y: 0, z: 0 });
    player.dashLeft = 0;
    return;
  }
  if (actions.jump) player.jumpPressLeft = steps(tuning.jump.earlyPress) + 1;

  if (!player.thrown) steer(player, actions);
  const dashing = player.dashLeft > 0;

  const heightBefore = position.y;
  position.x += (velocity.x + wind.x) * STEP;
  position.z += (velocity.z + wind.z) * STEP;
  // A dash pauses rising and falling, so it always adds its full distance.
  if (!player.grounded && !dashing) {
    position.y += velocity.y * STEP - (tuning.jump.gravity * STEP * STEP) / 2;
    velocity.y -= tuning.jump.gravity * STEP;
  }

  arena.pushOutOfCore(position, velocity, tuning.body.radius);
  if (position.y >= 0 && !player.thrown) arena.pushOutOfStones(position, velocity, tuning.body.radius);
  settle(player, arena, heightBefore);

  player.jumpPressLeft = countDown(player.jumpPressLeft);
  if (dashing) {
    player.dashLeft -= 1;
    if (player.dashLeft === 0) {
      velocity.x = player.dashDirection.x * tuning.run.speed * player.stats.run;
      velocity.z = player.dashDirection.z * tuning.run.speed * player.stats.run;
    }
  }
}

/** Lets the next dash come back. */
export function restDash(player: Player): void {
  player.dashCooldown = countDown(player.dashCooldown);
  player.sinceDash += 1;
}

/** Steps until a player can dash again. */
export const untilDash = ({ dashCooldown, stats: { dashes, dashWait } }: Player) =>
  Math.max(0, dashCooldown - (dashes - 1) * steps(dashWait));

/** Turns what a player asks for into speed. */
export function steer(player: Player, actions: Actions, pace: number = tuning.run.speed): void {
  const { velocity } = player;
  const speed = pace * player.stats.run;
  player.facing = actions.aim;

  const length = Math.hypot(actions.move.x, actions.move.z);
  const scale = length > 1 ? 1 / length : 1;
  const move = { x: actions.move.x * scale, z: actions.move.z * scale };

  if (actions.dash && player.dashLeft === 0 && untilDash(player) === 0) {
    player.dashLeft = steps(tuning.dash.duration);
    player.dashCooldown += steps(player.stats.dashWait);
    player.sinceDash = 0;
    // Without a movement key held, a dash goes where the player looks.
    player.dashDirection =
      length > 0
        ? { x: actions.move.x / length, z: actions.move.z / length }
        : { ...player.facing };
  }

  if (player.dashLeft > 0) {
    const fast = player.stats.dashLength / (steps(tuning.dash.duration) * STEP);
    velocity.x = player.dashDirection.x * fast;
    velocity.z = player.dashDirection.z * fast;
    return;
  }

  const acceleration = player.grounded
    ? tuning.run.groundAcceleration
    : tuning.run.airAcceleration;
  const changeX = move.x * speed - velocity.x;
  const changeZ = move.z * speed - velocity.z;
  const change = Math.hypot(changeX, changeZ);
  const portion = change > acceleration * STEP ? (acceleration * STEP) / change : 1;
  velocity.x += changeX * portion;
  velocity.z += changeZ * portion;

  if (player.jumpPressLeft > 0 && (player.grounded || player.edgeGraceLeft > 0)) {
    velocity.y = jumpSpeed();
    player.grounded = false;
    player.jumpPressLeft = 0;
    player.edgeGraceLeft = 0;
  }
}

/** Lands the player, lets them walk off an edge, or keeps them out of the rock. */
function settle(player: Player, arena: Arena, heightBefore: number): void {
  const { position, velocity } = player;
  const wasGrounded = player.grounded;

  if (position.y <= 0 && heightBefore >= 0 && arena.tileAt(position.x, position.z)) {
    position.y = 0;
    velocity.y = 0;
    player.grounded = true;
    player.thrown = false;
    return;
  }

  player.grounded = false;
  if (wasGrounded) player.edgeGraceLeft = steps(tuning.jump.edgeGrace);
  else player.edgeGraceLeft = countDown(player.edgeGraceLeft);

  if (position.y < 0) {
    // The body has a round bottom, so it slides clear of the edge as it sinks.
    const { radius } = tuning.body;
    const above = Math.max(0, radius + position.y);
    arena.pushOutOfTiles(position, velocity, Math.sqrt(radius * radius - above * above));
  }
}
