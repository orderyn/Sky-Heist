import { tuning } from '../tuning';
import { apart, type Arena, nearest, type Point, type Tile } from './arena';

/** Says whether someone would step on a tile of their own accord. */
export type IsSafe = (tile: Tile) => boolean;

/** Walkers keep this far away from the edge of the ground they can use, in metres. */
const MARGIN = 0.35;
/** A straight line is looked at in points this far apart. */
const SPACING = 0.5;
/** Crossing a tile that is not safe is as bad as a detour of this many tiles. */
const DETOUR = 8;
/** Walkers stay at least this far from the middle of the Warden. */
const CLOSEST = tuning.warden.radius + tuning.body.radius + 0.05;

/** A tile that can be reached on foot, over how many others, and from which one. */
export interface Reached {
  tile: Tile;
  length: number;
  from: Reached | undefined;
}

/** Every tile that someone can walk to from where they are, by the shortest way. */
export function reachFrom(arena: Arena, from: Point, isSafe: IsSafe): Reached[] {
  const under = arena.tileAt(from.x, from.z);
  const start = under ?? nearest(arena.tiles.filter(({ q, r }) => arena.standing(q, r)), from);
  if (!start) return [];
  const reached = new Map<Tile, Reached>([[start, { tile: start, length: 0, from: undefined }]]);
  const next = [...reached.values()];
  for (let at = next.shift(); at; at = next.shift()) {
    // A shorter way to this tile has turned up since.
    if (reached.get(at.tile) !== at) continue;
    for (const tile of arena.around(at.tile)) {
      const length = at.length + (isSafe(tile) ? 1 : 1 + DETOUR);
      if (length >= (reached.get(tile)?.length ?? Infinity)) continue;
      const found = { tile, length, from: at };
      reached.set(tile, found);
      next.push(found);
    }
  }
  return [...reached.values()];
}

/**
 * How to get to `goal` on foot. `stop` is where to walk right now, in a
 * straight line. `end` is where the way leads, which is the closest safe tile
 * if the goal itself is not safe or out of reach.
 */
export function findWay(arena: Arena, from: Point, goal: Point, isSafe: IsSafe): { stop: Point; end: Point } {
  const under = arena.tileAt(from.x, from.z);
  // Whoever is in the middle of danger just wants to get out.
  const isOpen: IsSafe = under && !isSafe(under) ? () => true : isSafe;
  const wanted = arena.tileAt(goal.x, goal.z);
  if (wanted && isSafe(wanted) && isClear(arena, from, goal, isOpen)) return { stop: goal, end: goal };

  const reached = reachFrom(arena, from, isSafe);
  const safe = reached.filter(({ tile }) => isSafe(tile)).map(({ tile }) => tile);
  const last = wanted && safe.includes(wanted) ? wanted : nearest(safe, goal);
  if (!last) return { stop: from, end: from };
  const end = last === wanted ? goal : last;

  let step = reached.find(({ tile }) => tile === last);
  while (step?.from && !isClear(arena, from, step.tile, isOpen)) step = step.from;
  return { stop: step?.tile ?? end, end };
}

/** Whether a straight line runs over ground that someone can use, and past the Warden. */
function isClear(arena: Arena, from: Point, to: Point, isOpen: IsSafe): boolean {
  const distance = apart(from, to);
  if (distance === 0) return true;
  const way = { x: (to.x - from.x) / distance, z: (to.z - from.z) / distance };
  const count = Math.ceil(distance / SPACING);
  for (let i = 1; i <= count; i++) {
    const along = Math.min(distance, i * SPACING);
    const at = { x: from.x + way.x * along, z: from.z + way.z * along };
    if (Math.hypot(at.x, at.z) < CLOSEST) return false;
    for (const aside of [0, -MARGIN, MARGIN]) {
      const tile = arena.tileAt(at.x - way.z * aside, at.z + way.x * aside);
      if (!tile || !isOpen(tile)) return false;
    }
  }
  return true;
}
