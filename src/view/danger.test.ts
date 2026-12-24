import { describe, expect, it } from 'vitest';
import { apart, gridToWorld, isInHole, PILLARS, type Point, worldToGrid } from '../sim/arena';
import { isRed } from '../sim/warden';
import { wayOut } from './danger';
import { figure, ground, HERE, hole, NOW, strike, THERE } from './test-figures';

const [TANK, DPS] = [0, 1];
type Situation = Parameters<typeof wayOut>[0];

const situation = (seat: number, change: Partial<Situation> = {}): Situation => ({
  me: figure(seat, HERE),
  team: [],
  fighting: true,
  strikes: [],
  arena: ground(),
  ...change,
});
const cellOf = ({ x, z }: Point) => worldToGrid(x, z);

describe('the way out of danger', () => {
  it('is not needed while nothing happens', () => {
    expect(wayOut(situation(DPS))).toBeUndefined();
  });

  it('leads off the red tiles of a Slam, but not for the tank', () => {
    const slam = strike('slam', 2);
    const way = wayOut(situation(DPS, { strikes: [slam] }))!;
    expect(isRed(cellOf(way), slam, ground())).toBe(false);
    expect(apart(way, gridToWorld(HERE.q, HERE.r))).toBeLessThan(6);
    expect(wayOut(situation(TANK, { strikes: [slam] }))).toBeUndefined();
  });

  it('leads off ground that is about to break, for everyone', () => {
    const arena = ground({ holes: [hole] });
    const way = wayOut(situation(TANK, { arena }))!;
    expect(isInHole(cellOf(way), hole)).toBe(false);
  });

  it('leads behind a pillar before the blast, unless a Bulwark helps', () => {
    const stones = PILLARS.map((cell, id) => {
      return { id: id + 1, kind: 'pillar' as const, ...cell, risesAt: 0, health: 400, cracks: 0 };
    });
    const arena = ground({ stones });
    const blast = strike('pillars', 3, { q: 0, r: 0 });
    const me = figure(DPS, { q: 3, r: -3 });
    expect(isRed(cellOf(me.at), blast, arena)).toBe(true);
    const way = wayOut(situation(DPS, { me, arena, strikes: [blast] }))!;
    expect(isRed(cellOf(way), blast, arena)).toBe(false);

    const [x, z] = [-me.at.x, -me.at.z].map((one) => one / Math.hypot(me.at.x, me.at.z)) as [number, number];
    const tank = figure(TANK, { q: 2, r: -2 }, { bulwarkLeft: 60, facing: { x, z } });
    expect(wayOut(situation(DPS, { me, team: [tank], arena, strikes: [blast] }))).toBeUndefined();
  });

  it('leads to the island that a Skyfall hits', () => {
    const skyfall = strike('skyfall', 3);
    const way = wayOut(situation(DPS, { me: figure(DPS, THERE), strikes: [skyfall] }))!;
    expect(isRed(cellOf(way), skyfall, ground())).toBe(true);
    expect(wayOut(situation(DPS, { strikes: [skyfall] }))).toBeUndefined();
  });

  it('says nothing about marks, or to someone who is down', () => {
    expect(wayOut(situation(DPS, { strikes: [strike('mark', 2, { follows: DPS })] }))).toBeUndefined();
    const down = { ...figure(DPS, HERE), health: 0 };
    expect(wayOut(situation(DPS, { me: down, strikes: [strike('slam', 2)] }))).toBeUndefined();
    expect(wayOut(situation(DPS, { me: { ...figure(DPS, HERE), time: NOW + 600 }, strikes: [strike('slam', 2)] }))).toBeUndefined();
  });
});
