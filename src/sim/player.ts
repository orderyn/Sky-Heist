import { STEP, steps, tuning } from '../tuning';
import type { Arena, Point } from './arena';

/** What a player asks for in one simulation step. */
export interface Actions {
  /** Movement, up to length 1. +x is right on screen, +z is toward the camera. */
  move: Point;
  /** True only on the step the button goes down. */
  jump: boolean;
  dash: boolean;
  shove: boolean;
}

export const NO_ACTIONS: Actions = { move: { x: 0, z: 0 }, jump: false, dash: false, shove: false };

/** Timers count whole simulation steps, so they are exact and repeatable. */
export interface Player {
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  /** Unit direction the player looks in. Dashes and shoves go this way. */
  facing: Point;
  wearsCrown: boolean;
  grounded: boolean;

  jumpPressLeft: number;
  edgeGraceLeft: number;

  dashLeft: number;
  dashDirection: Point;
  dashCooldown: number;

  shoveCooldown: number;
  pushLeft: number;
  pushDirection: Point;

  /** Steps until the player comes back, or 0 while they are in play. */
  respawnLeft: number;
  spawn: Point;
}

export function createPlayer(spawn: Point): Player {
  return {
    position: { x: spawn.x, y: 0, z: spawn.z },
    velocity: { x: 0, y: 0, z: 0 },
    facing: { x: 1, z: 0 },
    wearsCrown: false,
    grounded: true,
    jumpPressLeft: 0,
    edgeGraceLeft: 0,
    dashLeft: 0,
    dashDirection: { x: 1, z: 0 },
    dashCooldown: 0,
    shoveCooldown: 0,
    pushLeft: 0,
    pushDirection: { x: 1, z: 0 },
    respawnLeft: 0,
    spawn,
  };
}

const countDown = (left: number) => Math.max(0, left - 1);

const jumpSpeed = () => Math.sqrt(2 * tuning.jump.gravity * tuning.jump.height);

export const topSpeed = (player: Player) =>
  player.wearsCrown ? tuning.run.crownSpeed : tuning.run.speed;

/** Moves one player by one step. */
export function movePlayer(player: Player, actions: Actions, arena: Arena): void {
  const { position, velocity } = player;

  player.dashCooldown = countDown(player.dashCooldown);
  if (actions.jump) player.jumpPressLeft = steps(tuning.jump.earlyPress) + 1;

  const pushed = player.pushLeft > 0;
  if (pushed) applyPush(player);
  else steer(player, actions);
  const dashing = player.dashLeft > 0;

  const heightBefore = position.y;
  position.x += velocity.x * STEP;
  position.z += velocity.z * STEP;
  // A dash pauses rising and falling, so it always adds its full distance.
  if (!player.grounded && !dashing) {
    position.y += velocity.y * STEP - (tuning.jump.gravity * STEP * STEP) / 2;
    velocity.y -= tuning.jump.gravity * STEP;
  }

  settle(player, arena, heightBefore);

  player.jumpPressLeft = countDown(player.jumpPressLeft);
  player.pushLeft = countDown(player.pushLeft);
  if (dashing) {
    player.dashLeft -= 1;
    if (player.dashLeft === 0) {
      velocity.x = player.dashDirection.x * topSpeed(player);
      velocity.z = player.dashDirection.z * topSpeed(player);
    }
  }
}

/** Running, dashing and jumping, for a player who is in control. */
function steer(player: Player, actions: Actions): void {
  const { velocity } = player;

  const length = Math.hypot(actions.move.x, actions.move.z);
  const scale = length > 1 ? 1 / length : 1;
  const move = { x: actions.move.x * scale, z: actions.move.z * scale };

  if (length > 0 && player.dashLeft === 0) {
    player.facing = { x: actions.move.x / length, z: actions.move.z / length };
  }

  if (actions.dash && player.dashCooldown === 0) {
    player.dashLeft = steps(tuning.dash.duration);
    player.dashCooldown = steps(tuning.dash.cooldown);
    player.dashDirection = player.facing;
  }

  if (player.dashLeft > 0) {
    const speed = tuning.dash.distance / (steps(tuning.dash.duration) * STEP);
    velocity.x = player.dashDirection.x * speed;
    velocity.z = player.dashDirection.z * speed;
    return;
  }

  const acceleration = player.grounded
    ? tuning.run.groundAcceleration
    : tuning.run.airAcceleration;
  const changeX = move.x * topSpeed(player) - velocity.x;
  const changeZ = move.z * topSpeed(player) - velocity.z;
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

/** Slides a shoved player, fast at first, so that the push covers its full distance. */
function applyPush(player: Player): void {
  const total = steps(tuning.shove.stun);
  const speed = (tuning.shove.push * 2 * (player.pushLeft - 0.5)) / (total * total * STEP);
  player.velocity.x = player.pushDirection.x * speed;
  player.velocity.z = player.pushDirection.z * speed;
}

/** Lands the player, lets them walk off an edge, or keeps them out of the rock. */
function settle(player: Player, arena: Arena, heightBefore: number): void {
  const { position, velocity } = player;
  const wasGrounded = player.grounded;

  if (position.y <= 0 && heightBefore >= 0 && arena.tileAt(position.x, position.z)) {
    position.y = 0;
    velocity.y = 0;
    player.grounded = true;
    return;
  }

  player.grounded = false;
  if (wasGrounded) player.edgeGraceLeft = steps(tuning.jump.edgeGrace);
  else player.edgeGraceLeft = countDown(player.edgeGraceLeft);

  if (position.y < 0) {
    // The body has a round bottom, so it slides clear of the edge as it sinks.
    const { radius } = tuning.body;
    const above = Math.max(0, radius + position.y);
    arena.pushOut(position, velocity, Math.sqrt(radius * radius - above * above));
  }
}

/** Starts pushing a player who has been shoved. */
export function startPush(player: Player, direction: Point): void {
  player.pushLeft = steps(tuning.shove.stun);
  player.pushDirection = direction;
  player.dashLeft = 0;
}
