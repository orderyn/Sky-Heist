import { STEP, steps, tuning } from '../tuning';
import type { Point } from './arena';
import type { Boss } from './bosses';
import { BOSSES } from './bosses';
import { makeWay, type PlayerEvent } from './combat';
import { type Actions, countDown, createPlayer, jumpSpeed, type Player, type PlayerState, steer } from './player';
import { groundAt, SITES, thingsNear, wayOutOf } from './world';

/** Where a traveler goes back to after a fall, in the world's coordinates. */
export interface Trail {
  safe: Point;
}

/** Nobody goes back to a place that is closer than this to an edge, in metres. */
const CLEAR = 2.4;
const SIDES = [[CLEAR, 0], [-CLEAR, 0], [0, CLEAR], [0, -CLEAR]] as const;

/**
 * Advances somebody by one step while no fight is on. They run through the
 * whole world, faster than in a fight, and nothing hurts them. Like in a fight,
 * their place counts from the boss that the team has to do with.
 */
export function stepTraveler(player: Player, actions: Actions, trail: Trail, teammates: PlayerState[], home: Boss): PlayerEvent[] {
  const origin = SITES[home];
  const { position, velocity } = player;
  const { jump, travel, fall } = tuning;
  const ground = (x: number, z: number) => groundAt(x + origin.x, z + origin.z);

  for (const left of ['skillCooldown', 'secondCooldown', 'attackCooldown', 'dashCooldown', 'jumpPressLeft'] as const) {
    player[left] = countDown(player[left]);
  }
  if (player.respawnLeft > 0) {
    player.respawnLeft -= 1;
    if (player.respawnLeft > 0) return [];
    comeBack(player, { x: trail.safe.x - origin.x, z: trail.safe.z - origin.z }, home);
    return [];
  }

  const events: PlayerEvent[] = [];
  if (actions.attack && player.attackCooldown === 0) {
    player.attackCooldown = steps(tuning.roles[player.role].interval);
    events.push({ type: 'attacked', behind: false });
  }
  if (actions.jump) player.jumpPressLeft = steps(jump.earlyPress) + 1;
  steer(player, actions, travel.speed);
  const dashing = player.dashLeft > 0;
  if (dashing) player.dashLeft -= 1;

  const before = { ...position };
  const canStepTo = (x: number, z: number) => {
    const height = ground(x, z);
    return height === undefined || height <= before.y + travel.stepUp;
  };
  const [x, z] = [position.x + velocity.x * STEP, position.z + velocity.z * STEP];
  // Along a steep side, they slide.
  if (canStepTo(x, z)) Object.assign(position, { x, z });
  else if (canStepTo(x, before.z)) position.x = x;
  else if (canStepTo(before.x, z)) position.z = z;

  pushOut(position, velocity, origin);
  if (position.y >= 0) makeWay(position, teammates);

  const height = ground(position.x, position.z);
  if (player.grounded) {
    if (height !== undefined && height > position.y - travel.stepDown) position.y = height;
    else {
      player.grounded = false;
      player.edgeGraceLeft = steps(jump.edgeGrace);
      velocity.y = 0;
    }
  } else {
    player.edgeGraceLeft = countDown(player.edgeGraceLeft);
    if (!dashing) {
      position.y += velocity.y * STEP - (jump.gravity * STEP * STEP) / 2;
      velocity.y -= jump.gravity * STEP;
    }
    if (height !== undefined && position.y <= height && before.y >= height - travel.stepUp) {
      position.y = height;
      velocity.y = 0;
      player.grounded = true;
    }
  }
  // It is a jump from the moment that the button goes down.
  if (velocity.y > jumpSpeed() - jump.gravity * STEP * 1.5) player.edgeGraceLeft = 0;

  const isClear = player.grounded && SIDES.every(([dx, dz]) => ground(position.x + dx, position.z + dz) !== undefined);
  if (isClear) trail.safe = { x: position.x + origin.x, z: position.z + origin.z };
  if (position.y < -fall.depth) {
    player.respawnLeft = steps(travel.backAfter);
    events.push({ type: 'fell' });
  }
  player.sinceHurt += 1;
  return events;
}

/** Puts a traveler down in a place, with everything else as it was. */
export function comeBack(player: Player, place: Point, home: Boss): void {
  const { role, charge, facing, skillCooldown, secondCooldown, health } = player;
  Object.assign(player, createPlayer(place, role), { charge, facing, skillCooldown, secondCooldown, health });
  player.position.y = groundAt(place.x + SITES[home].x, place.z + SITES[home].z) ?? 0;
}

/** Keeps a body out of trees, walls and bosses. */
function pushOut(position: { x: number; y: number; z: number }, velocity: { x: number; z: number }, origin: Point): void {
  const { radius } = tuning.body;
  const move = (out: Point | undefined) => {
    if (!out) return;
    position.x += out.x;
    position.z += out.z;
    // What is left of the speed goes along the side.
    const length = Math.hypot(out.x, out.z) || 1;
    const into = Math.min(0, (velocity.x * out.x + velocity.z * out.z) / length);
    velocity.x -= (out.x / length) * into;
    velocity.z -= (out.z / length) * into;
  };
  const world = () => ({ x: position.x + origin.x, z: position.z + origin.z });
  const { x, z } = world();
  for (const thing of thingsNear(x, z)) {
    if (position.y < thing.y + thing.height && position.y + tuning.body.height > thing.y) move(wayOutOf(thing, world(), radius));
  }
  for (const boss of BOSSES) {
    const site = SITES[boss];
    move(wayOutOf({ kind: 'rock', x: site.x, z: site.z, y: 0, height: 9, radius: tuning.warden.radius, turn: 0, look: 0 }, world(), radius));
  }
}
