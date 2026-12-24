import { tuning } from '../tuning';
import { apart, type Arena, gridToWorld, nearest, NEIGHBOURS, type Point, stoneRadius, type Tile } from './arena';

/** Says whether someone would step on a tile of their own accord. */
export type IsSafe = (tile: Tile) => boolean;

/** Walkers keep this far away from the edge of the ground they can use, in metres. */
const MARGIN = 0.35;
/** A straight line is looked at in points this far apart. */
const SPACING = 0.5;
/** Crossing a tile that is not safe is as bad as a detour of this many tiles. */
const DETOUR = 8;
/** Walkers stay at least this far from the side of the Warden or a pillar. */
const CLEARANCE = tuning.body.radius + 0.05;

/** A jump over a missing tile is as bad as walking over this many. */
const LEAP = 4;

/** A tile that can be reached, over how many others, and from which one. */
export interface Reached {
  tile: Tile;
  length: number;
  from: Reached | undefined;
  /** The last step is a jump over a gap. */
  leaps: boolean;
}

export interface Way {
  /** Where to go right now, in a straight line. */
  stop: Point;
  /** Whether that is on the other side of a gap. */
  leaps: boolean;
  /** Where the whole way leads. */
  end: Point;
}

/** Every tile that someone can get to from where they are, by the shortest way. They jump over gaps that are one tile wide. */
export function reachFrom(arena: Arena, from: Point, isSafe: IsSafe): Reached[] {
  const under = arena.tileAt(from.x, from.z);
  const start = under ?? nearest(arena.tiles.filter(({ q, r }) => arena.standing(q, r)), from);
  if (!start) return [];
  const blocked = new Set(arena.standingStones.map(({ q, r }) => arena.standing(q, r)));
  const reached = new Map<Tile, Reached>([[start, { tile: start, length: 0, from: undefined, leaps: false }]]);
  const next = [...reached.values()];
  for (let at = next.shift(); at; at = next.shift()) {
    // A shorter way to this tile has turned up since.
    if (reached.get(at.tile) !== at) continue;
    const { q, r } = at.tile;
    const visit = (tile: Tile, cost: number, leaps: boolean) => {
      const known = reached.get(tile)?.length ?? Infinity;
      if (at.length + cost >= known || blocked.has(tile)) return;
      const length = at.length + (isSafe(tile) ? cost : cost + DETOUR);
      if (length >= known) return;
      const found = { tile, length, from: at, leaps };
      reached.set(tile, found);
      next.push(found);
    };
    const leap = (dq: number, dr: number) => {
      const tile = arena.standing(q + dq, r + dr);
      if (tile && isFree(arena, between(at.tile, tile))) visit(tile, LEAP, true);
    };
    const beside = NEIGHBOURS.map(([dq, dr]) => arena.standing(q + dq, r + dr));
    for (const [i, tile] of beside.entries()) {
      if (tile) {
        visit(tile, 1, false);
        continue;
      }
      // Straight over the missing tile, or between it and the next one if that is missing too.
      const after = (i + 1) % NEIGHBOURS.length;
      const [[dq, dr], [toQ, toR]] = [NEIGHBOURS[i]!, NEIGHBOURS[after]!];
      leap(2 * dq, 2 * dr);
      if (!beside[after]) leap(dq + toQ, dr + toR);
    }
  }
  return [...reached.values()];
}

const between = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });

/**
 * How to get to `goal`. If the goal itself is not safe or out of reach, the
 * way leads to the closest safe tile.
 */
export function findWay(arena: Arena, from: Point, goal: Point, isSafe: IsSafe): Way {
  const under = arena.tileAt(from.x, from.z);
  // Whoever is in the middle of danger just wants to get out.
  const isOpen: IsSafe = under && !isSafe(under) ? () => true : isSafe;
  const wanted = arena.tileAt(goal.x, goal.z);
  if (wanted && isSafe(wanted) && isClear(arena, from, goal, isOpen)) return { stop: goal, leaps: false, end: goal };

  const reached = reachFrom(arena, from, isSafe);
  const safe = reached.filter(({ tile }) => isSafe(tile)).map(({ tile }) => tile);
  const last = wanted && safe.includes(wanted) ? wanted : nearest(safe, goal);
  if (!last) return { stop: from, leaps: false, end: from };
  // A spot that is too close to the edge is not worth it either.
  const end = last === wanted && isClear(arena, last, goal, isOpen) ? goal : last;

  let step = reached.find(({ tile }) => tile === last)!;
  while (step.from && !isClear(arena, from, step.tile, isOpen)) {
    if (step.leaps && !step.from.from) return { stop: step.tile, leaps: true, end };
    step = step.from;
  }
  return { stop: step.tile, leaps: false, end };
}

/** Whether a straight line runs over ground that someone can use, and past the Warden and the pillars. */
function isClear(arena: Arena, from: Point, to: Point, isOpen: IsSafe): boolean {
  const distance = apart(from, to);
  if (distance === 0) return true;
  const way = { x: (to.x - from.x) / distance, z: (to.z - from.z) / distance };
  const count = Math.ceil(distance / SPACING);
  for (let i = 1; i <= count; i++) {
    const along = Math.min(distance, i * SPACING);
    const at = { x: from.x + way.x * along, z: from.z + way.z * along };
    if (!isFree(arena, at)) return false;
    for (const aside of [0, -MARGIN, MARGIN]) {
      const tile = arena.tileAt(at.x - way.z * aside, at.z + way.x * aside);
      if (!tile || !isOpen(tile)) return false;
    }
  }
  return true;
}

/** Whether there is room for a body beside the Warden and everything it has raised. */
function isFree(arena: Arena, at: Point): boolean {
  if (Math.hypot(at.x, at.z) < tuning.warden.radius + CLEARANCE) return false;
  return arena.standingStones.every(
    ({ kind, q, r }) => apart(at, gridToWorld(q, r)) >= stoneRadius(kind) + CLEARANCE,
  );
}
