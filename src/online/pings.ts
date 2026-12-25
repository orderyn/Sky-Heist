import { apart, type Arena, nearest, type Point, stoneRadius } from '../sim/arena';
import { WARDEN } from '../sim/combat';
import { middleOf } from '../sim/fight';
import type { Actions } from '../sim/player';
import { steps, tuning } from '../tuning';
import type { Figure } from './teammate';

/** Something that a player points out to the others. */
export interface Ping extends Point {
  /** The step at which they did, which also tells it from their last one. */
  time: number;
  /** The Warden, a pillar or the hand, with the same number as in an attack. */
  target?: number;
  /** The seat of a teammate. Without this and a target, it is about the ground. */
  about?: number;
}

/** A ping shows for this long, in seconds. */
export const PING_LASTS = 5;
/** Nobody can ping again sooner than this, in seconds. */
export const PING_WAIT = 0.5;

/** Whether a ping still shows. Clocks can differ a little, so it may seem to come from just ahead. */
export const isFresh = ({ time }: Ping, now: number) => Math.abs(now - time) < steps(PING_LASTS);

/** Nobody points at the ground farther away than this, in metres. */
const FARTHEST = 26;
/** How close to a teammate the aim dot has to meet the ground, in metres. */
const NEAR = 1.6;

/** What a player at `from` points at. Out in the world, there is no `arena`. */
export function pointAt(from: Point, { aim, aimDistance }: Actions, arena: Arena | undefined, team: Figure[]): Omit<Ping, 'time'> {
  const reach = Math.min(aimDistance, FARTHEST);
  /** How far ahead the aim meets something round, if it does before it meets the ground. */
  const meets = (at: Point, radius: number) => {
    const [x, z] = [at.x - from.x, at.z - from.z];
    const ahead = x * aim.x + z * aim.z;
    const aside = Math.abs(x * aim.z - z * aim.x);
    return aside < radius && ahead > 0 && ahead - radius < reach ? ahead : Infinity;
  };
  const ground = { x: from.x + aim.x * reach, z: from.z + aim.z * reach };
  const mate = nearest(team.map(({ seat, at: { x, z } }) => ({ about: seat, x, z })), ground);
  if (mate && apart(mate, ground) < NEAR) return mate;

  if (!arena) return ground;

  const things = [
    { target: WARDEN, x: 0, z: 0, ahead: meets({ x: 0, z: 0 }, tuning.warden.radius) },
    ...arena.standingStones.map((stone) => {
      const at = middleOf(stone);
      return { target: stone.id, ...at, ahead: meets(at, stoneRadius(stone.kind) + 0.4) };
    }),
  ].sort((a, b) => a.ahead - b.ahead);
  const { ahead, ...first } = things[0]!;
  if (ahead < Infinity) return first;
  // Past the edge of the ground there is nothing to point at but the tile closest to it.
  const { x, z } = arena.tileAt(ground.x, ground.z) ? ground : (nearest(arena.tiles.filter((t) => arena.standing(t.q, t.r)), ground) ?? ground);
  return { x, z };
}

/** Where the thing is now that somebody points at. */
export function placeOf({ x, z, target, about }: Ping, figures: Figure[], arena: Arena): Point {
  if (about !== undefined) return figures.find(({ seat }) => seat === about)?.at ?? { x, z };
  const stone = target !== undefined && arena.stones.find(({ id }) => id === target);
  return stone ? middleOf(stone) : { x, z };
}
