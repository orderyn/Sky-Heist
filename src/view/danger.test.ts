import { describe, expect, it } from 'vitest';
import { apart, gridToWorld, isInHole, PILLARS, type Point, worldToGrid } from '../sim/arena';
import { isRed } from '../sim/warden';
import { tuning } from '../tuning';
import { wayOut } from './danger';
import { figure, ground, HERE, hole, NOW, strike } from './test-figures';

const [TANK, DPS, SUB_DPS] = [0, 1, 2];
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
    const way = wayOut(situation(DPS, { strikes: [slam] }))!.end;
    expect(isRed(cellOf(way), slam, ground())).toBe(false);
    expect(apart(way, gridToWorld(HERE.q, HERE.r))).toBeLessThan(8);
    expect(wayOut(situation(TANK, { strikes: [slam] }))).toBeUndefined();
  });

  it('leads off ground that is about to break, for everyone', () => {
    const arena = ground({ holes: [hole] });
    const way = wayOut(situation(TANK, { arena }))!.end;
    expect(isInHole(cellOf(way), hole)).toBe(false);
  });

  it('leads out of a breath of fire, but not for a tank who can block it', () => {
    const breath = strike('breath', 2, { q: 5, r: 0 });
    const way = wayOut(situation(DPS, { strikes: [breath] }))!.end;
    expect(isRed(cellOf(way), breath, ground())).toBe(false);
    expect(wayOut(situation(TANK, { strikes: [breath] }))).toBeUndefined();
    const me = figure(TANK, HERE, { skillCooldown: 100 });
    expect(wayOut(situation(TANK, { me, strikes: [breath] }))).toBeDefined();
  });

  it('leads under a burning rock that nobody has, until there is somebody under each', () => {
    const rocks = [{ q: 4, r: 0 }, { q: 0, r: 4 }].map((at, i) => strike('meteor', 3, { id: i + 1, ...at }));
    const [first, second] = rocks as [(typeof rocks)[0], (typeof rocks)[0]];
    const me = figure(DPS, { q: 2, r: 2 });
    const cellsOf = (team: number[][]) => team.map(([seat, q, r]) => figure(seat!, { q: q!, r: r! }));
    const way = wayOut(situation(DPS, { me, strikes: rocks, team: cellsOf([[TANK, 4, 0]]) }))!.end;
    expect(isRed(cellOf(way), second, ground())).toBe(true);
    expect(isRed(cellOf(way), first, ground())).toBe(false);
    expect(wayOut(situation(DPS, { me, strikes: rocks, team: cellsOf([[TANK, 4, 0], [SUB_DPS, 0, 4]]) }))).toBeUndefined();
    // Of two under one rock, the one with the higher seat goes to the next.
    const both = { strikes: rocks, team: cellsOf([[TANK, 4, 0]]) };
    expect(isRed(cellOf(wayOut(situation(DPS, both))!.end), second, ground())).toBe(true);
    const asTank = { strikes: rocks, team: cellsOf([[DPS, 4, 0]]) };
    expect(wayOut(situation(TANK, asTank))).toBeUndefined();
  });

  it('leads off burning ground, and never onto it', () => {
    const fires = [HERE, { q: 4, r: -2 }].map((at, id) => ({ id, ...at, startsAt: 0, endsAt: NOW + 500 }));
    const arena = ground({ fires });
    const way = wayOut(situation(DPS, { arena }))!.end;
    expect(arena.isBurning(cellOf(way))).toBe(false);
  });

  it('leads behind a pillar before the blast, unless a Bulwark helps', () => {
    const stones = PILLARS.map((cell, id) => {
      return { id: id + 1, kind: 'pillar' as const, ...cell, risesAt: 0, health: 400, cracks: 0 };
    });
    const arena = ground({ stones });
    const blast = strike('pillars', 3, { q: 0, r: 0 });
    const me = figure(DPS, { q: 3, r: -3 });
    expect(isRed(cellOf(me.at), blast, arena)).toBe(true);
    const way = wayOut(situation(DPS, { me, arena, strikes: [blast] }))!.end;
    expect(isRed(cellOf(way), blast, arena)).toBe(false);

    const [x, z] = [-me.at.x, -me.at.z].map((one) => one / Math.hypot(me.at.x, me.at.z)) as [number, number];
    const tank = figure(TANK, { q: 2, r: -2 }, { bulwarkLeft: 60, facing: { x, z } });
    expect(wayOut(situation(DPS, { me, team: [tank], arena, strikes: [blast] }))).toBeUndefined();
  });

  it('leads to the island that a Skyfall hits', () => {
    const skyfall = strike('skyfall', 3);
    const { stop, end } = wayOut(situation(DPS, { me: figure(DPS, { q: -4, r: 0 }), strikes: [skyfall] }))!;
    expect(isRed(cellOf(end), skyfall, ground())).toBe(true);
    // The first stop is beside the Warden, who stands in the way.
    expect(apart(stop, { x: 0, z: 0 })).toBeGreaterThan(tuning.warden.radius);
    expect(stop).not.toEqual(end);
    expect(wayOut(situation(DPS, { strikes: [skyfall] }))).toBeUndefined();
  });

  it('says nothing about marks, or to someone who is down', () => {
    expect(wayOut(situation(DPS, { strikes: [strike('mark', 2, { follows: DPS })] }))).toBeUndefined();
    const down = { ...figure(DPS, HERE), health: 0 };
    expect(wayOut(situation(DPS, { me: down, strikes: [strike('slam', 2)] }))).toBeUndefined();
    expect(wayOut(situation(DPS, { me: { ...figure(DPS, HERE), time: NOW + 600 }, strikes: [strike('slam', 2)] }))).toBeUndefined();
  });
});
