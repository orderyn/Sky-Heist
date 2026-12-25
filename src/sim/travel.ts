import { STEP, steps, tuning } from '../tuning';
import type { Point } from './arena';
import type { Boss } from './bosses';
import { BOSSES } from './bosses';
import { chargeFrom, lowerParry, makeWay, type Mate, type PlayerEvent, raiseParry, settleBlows, strike, withHelp } from './combat';
import { blowReaches, type Monster, powerOf, wildField } from './hunt';
import { type Actions, countDown, createPlayer, isFree, jumpSpeed, type Player, restDash, standStill, steer } from './player';
import { type Report, reportOf } from './report';
import { ROLES } from './roles';
import type { Attack } from './warden';
import { groundAt, SITES, thingsNear, toWorld, villagePlace, wayOutOf } from './world';

/** Where a traveler goes back to after a fall, in the world's coordinates. */
export interface Trail {
  safe: Point;
  /** Steps until somebody who is down gets up in the village. */
  downLeft?: number;
}

/** A small monster as a player sees it. */
export type Beast = Pick<Monster, 'id' | 'kind' | 'level' | 'x' | 'z' | 'heading'>;

/** The small monsters around a player. Their places count from the same boss as the player's. */
export interface Wilds {
  /** The step on the shared clock. */
  time: number;
  /** Those that are close enough to matter. */
  beasts: Beast[];
  /** The attacks on this player. */
  attacks: Attack[];
  /** Some are after this player, so they move as they do in a fight. */
  engaged: boolean;
}

const QUIET: Wilds = { time: 0, beasts: [], attacks: [], engaged: false };

/** Nobody goes back to a place that is closer than this to an edge, in metres. */
const CLEAR = 2.4;
const SIDES = [[CLEAR, 0], [-CLEAR, 0], [0, CLEAR], [0, -CLEAR]] as const;

/**
 * Advances somebody by one step while no fight is on. They run through the
 * whole world, faster than in a fight unless something is after them, and only
 * the small monsters hurt them. Like in a fight, their place counts from the
 * boss that the team has to do with.
 */
export function stepTraveler(
  player: Player,
  asked: Actions,
  trail: Trail,
  teammates: Mate[],
  home: Boss,
  wilds: Wilds = QUIET,
): PlayerEvent[] {
  const origin = SITES[home];
  const { position, velocity } = player;
  const { jump, travel, fall } = tuning;
  const ground = (x: number, z: number) => groundAt(x + origin.x, z + origin.z);

  for (const left of ['skillCooldown', 'secondCooldown', 'jumpPressLeft', 'castLeft'] as const) {
    player[left] = countDown(player[left]);
  }
  restDash(player);
  if (player.respawnLeft > 0) {
    player.respawnLeft -= 1;
    if (player.respawnLeft > 0) return [];
    comeBack(player, { x: trail.safe.x - origin.x, z: trail.safe.z - origin.z }, home);
    return [];
  }

  if (player.health > 0) trail.downLeft = steps(tuning.hunt.downFor);
  else if ((trail.downLeft = countDown(trail.downLeft ?? 0)) === 0) {
    const seat = ROLES.indexOf(player.role);
    trail.safe = villagePlace(seat);
    comeBack(player, { x: trail.safe.x - origin.x, z: trail.safe.z - origin.z }, home);
    player.health = player.stats.health;
    return [{ type: 'woke' }];
  }

  const field = wildField(wilds.beasts);
  const able = isFree(player) && player.stuckLeft === 0;
  const actions = able ? withHelp(player, asked, field) : standStill(player.castLeft > 0 ? player.facing : asked.aim);
  player.stuckLeft = countDown(player.stuckLeft);
  player.sinceHurt += 1;
  const events: PlayerEvent[] = [
    ...raiseParry(player, { ...actions, helped: asked.helped ?? false }),
    ...strike(player, actions, { field, teammates, holes: [], fighting: true }),
  ];
  if (actions.jump) player.jumpPressLeft = steps(jump.earlyPress) + 1;
  steer(player, actions, wilds.engaged ? tuning.run.speed : travel.speed);
  if (player.castLeft > 0) Object.assign(velocity, { x: 0, y: 0, z: 0 });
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
  stepAside(position, wilds.beasts);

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

  const landing = wilds.attacks.filter(({ result, landsAt }) => !result && landsAt === wilds.time);
  const attacker = ({ by }: Attack) => wilds.beasts.find(({ id }) => id === by);
  events.push(
    ...settleBlows(player, landing, {
      teammates,
      power: (attack) => powerOf(attacker(attack)?.level ?? 1),
      isHit(attack) {
        const beast = attacker(attack);
        return beast !== undefined && blowReaches(beast.kind, beast, position);
      },
      from: (attack) => attacker(attack) ?? position,
    }),
  );
  if (player.health === 0) player.bulwarkLeft = player.frenzyLeft = player.castLeft = 0;
  player.charge = Math.min(1, player.charge + chargeFrom(events, player.stats));
  return [...events, ...lowerParry(player, asked.helped)];
}

/** What the room has to know about something that a traveler did. Places in it count from the village. */
export function wildReport(event: PlayerEvent, home: Boss): Report | undefined {
  const report = reportOf(event);
  if (!report || !('spot' in report) || !report.spot) return report;
  return { ...report, spot: toWorld(home, report.spot) };
}

/** Monsters are solid, but light enough that nobody gets stuck between them. */
function stepAside(position: { x: number; z: number }, beasts: Beast[]): void {
  for (const { kind, x, z } of beasts) {
    const [dx, dz] = [position.x - x, position.z - z];
    const distance = Math.hypot(dx, dz);
    const overlap = tuning.hunt[kind].radius + tuning.body.radius - distance;
    if (overlap <= 0 || distance === 0) continue;
    position.x += (dx / distance) * overlap * 0.4;
    position.z += (dz / distance) * overlap * 0.4;
  }
}

/** Puts a traveler down in a place, with everything else as it was. */
export function comeBack(player: Player, place: Point, home: Boss): void {
  const { role, stats, charge, facing, skillCooldown, secondCooldown, health } = player;
  Object.assign(player, createPlayer(place, role, stats), { charge, facing, skillCooldown, secondCooldown, health });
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
