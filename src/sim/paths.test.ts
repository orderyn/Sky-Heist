import { describe, expect, it } from 'vitest';
import { tuning } from '../tuning';
import { apart, type Cell, createArena, gridToWorld, type Point, tilesApart } from './arena';
import { findWay, type IsSafe, reachFrom } from './paths';

const everywhere: IsSafe = () => true;

/** The island with some patches missing. */
const islandWith = (...holes: Cell[]) => {
  const arena = createArena();
  arena.holes = holes.map(({ q, r }, id) => ({ id, q, r, fallsAt: 0, growsAt: 1e9 }));
  return arena;
};

/** Walks along the way in small steps. Gives where that ends, and how far it was. */
function walk(arena: ReturnType<typeof createArena>, from: Point, goal: Point, isSafe = everywhere) {
  let at = from;
  let length = 0;
  for (let i = 0; i < 2000; i++) {
    const { stop } = findWay(arena, at, goal, isSafe);
    const left = apart(at, stop);
    if (left < 1e-6) break;
    const step = Math.min(0.1, left);
    at = { x: at.x + ((stop.x - at.x) / left) * step, z: at.z + ((stop.z - at.z) / left) * step };
    length += step;
    const tile = arena.tileAt(at.x, at.z);
    if (!tile) throw new Error(`fell at ${at.x}, ${at.z}`);
    expect(Math.hypot(at.x, at.z)).toBeGreaterThan(tuning.warden.radius + tuning.body.radius);
  }
  return { at, length };
}

describe('finding a way', () => {
  it('goes straight there when nothing is in between', () => {
    const goal = { x: 8, z: 6 };
    expect(findWay(createArena(), { x: 8, z: -6 }, goal, everywhere)).toEqual({ stop: goal, end: goal });
  });

  it('leads around the Warden', () => {
    const goal = { x: -6, z: 0.5 };
    const { at, length } = walk(createArena(), { x: 6, z: 0 }, goal);
    expect(at).toEqual(goal);
    expect(length).toBeGreaterThan(12);
    expect(length).toBeLessThan(17);
  });

  it('leads around holes, from anywhere to anywhere', () => {
    const arena = islandWith({ q: 4, r: 0 }, { q: -5, r: 2 }, { q: 0, r: -4 });
    const standing = arena.tiles.filter(({ q, r }) => arena.standing(q, r));
    expect(standing.length).toBeLessThan(105);
    for (const [i, from] of standing.entries()) {
      const goal = standing[(i * 37 + 11) % standing.length]!;
      expect(apart(walk(arena, from, goal).at, goal)).toBeLessThan(1e-6);
    }
  });

  it('ends on the closest safe tile when the goal has fallen', () => {
    const arena = islandWith({ q: 4, r: 0 });
    const goal = gridToWorld(4, 0);
    const { at } = walk(arena, { x: -9, z: 0 }, goal);
    expect(apart(at, goal)).toBeLessThan(4.1);
  });

  it('leads out of danger by the shortest way, and never back in', () => {
    const arena = createArena();
    const red = { q: 4, r: 0 };
    const isSafe: IsSafe = (tile) => tilesApart(tile, red) > 2;
    const from = { x: 8, z: 2.5 };
    const { at, length } = walk(arena, from, from, isSafe);
    expect(isSafe(arena.tileAt(at.x, at.z)!)).toBe(true);
    expect(length).toBeLessThan(4);

    // Past the red tiles rather than across them.
    const [left, right] = [{ x: 7, z: -7 }, { x: 7, z: 7 }];
    let at2: Point = left;
    for (let i = 0; i < 400 && apart(at2, right) > 0.05; i++) {
      const { stop } = findWay(arena, at2, right, isSafe);
      const far = apart(at2, stop) || 1;
      at2 = { x: at2.x + ((stop.x - at2.x) / far) * 0.1, z: at2.z + ((stop.z - at2.z) / far) * 0.1 };
      expect(isSafe(arena.tileAt(at2.x, at2.z)!)).toBe(true);
    }
    expect(apart(at2, right)).toBeLessThan(0.1);
  });

  it('knows what is cut off', () => {
    // A ring of patches around the edge of the island leaves the tile at its very end alone.
    const arena = islandWith({ q: 4, r: 0 }, { q: 5, r: -3 }, { q: 4, r: 2 });
    const reached = reachFrom(arena, { x: -8, z: 0 }, everywhere);
    const standing = arena.tiles.filter(({ q, r }) => arena.standing(q, r));
    expect(reached.length).toBeLessThan(standing.length);
    const alone = gridToWorld(6, 0);
    expect(arena.tileAt(alone.x, alone.z)).toBeDefined();
    const { end } = findWay(arena, { x: -8, z: 0 }, alone, everywhere);
    expect(reached.some(({ tile }) => tile === end)).toBe(true);
  });

  it('stays put when there is nowhere to go', () => {
    const from = { x: 8, z: 0 };
    expect(findWay(createArena(), from, { x: -8, z: 0 }, () => false)).toEqual({ stop: from, end: from });
  });
});
