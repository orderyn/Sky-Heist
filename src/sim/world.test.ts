import { describe, expect, it } from 'vitest';
import { STEP, steps, tuning } from '../tuning';
import { apart, type Point } from './arena';
import { BOSSES } from './bosses';
import { type Actions, createPlayer, type Player, standStill } from './player';
import { ROLES, TEAM_SIZE } from './roles';
import { stepTraveler, type Trail } from './travel';
import {
  ARENA_RADIUS,
  bossNear,
  gapToRoad,
  gatePlace,
  groundAt,
  inland,
  isInArena,
  landAt,
  NET,
  ROADS,
  SITES,
  THINGS,
  thingsNear,
  toArena,
  toWorld,
  villagePlace,
  wayOutOf,
} from './world';

const { body, travel } = tuning;
/** Someone in the world at this place, whose own coordinates count from the Warden. */
const traveler = (at: Point) => {
  const player = createPlayer(toArena('warden', at), 'dps');
  player.position.y = groundAt(at.x, at.z) ?? 0;
  const trail: Trail = { safe: at };
  const place = () => toWorld('warden', player.position);
  const run = (seconds: number, act: (player: Player) => Partial<Actions> = () => ({})) => {
    for (let i = 0; i < steps(seconds); i++) {
      stepTraveler(player, { ...standStill(player.facing), ...act(player) }, trail, [], 'warden');
    }
  };
  const goTo = (to: Point) => (): Partial<Actions> => {
    const { x, z } = place();
    const left = Math.hypot(to.x - x, to.z - z) || 1;
    return { move: left < 0.3 ? { x: 0, z: 0 } : { x: (to.x - x) / left, z: (to.z - z) / left } };
  };
  return { player, trail, place, run, goTo };
};

describe('the world', () => {
  it('has a road from the village to every boss, with nothing in the way and no steep part', () => {
    for (const boss of BOSSES) {
      const { player, place, run, goTo } = traveler(ROADS[boss][0]!);
      const { gate, from, way, x, z } = SITES[boss];
      const edge = { x: x - way.x * (ARENA_RADIUS - 2), z: z - way.z * (ARENA_RADIUS - 2) };
      let lowest = 0;
      for (const stop of [...ROADS[boss], gate, { x: way.x * (from + 2), z: way.z * (from + 2) }, edge]) {
        for (let i = 0; i < 600 && apart(place(), stop) > 0.5; i++) run(STEP, goTo(stop));
        expect(apart(place(), stop)).toBeLessThanOrEqual(0.5);
        lowest = Math.min(lowest, player.position.y);
      }
      expect(lowest).toBeGreaterThan(-0.6);
      expect(isInArena(toArena(boss, place()))).toBe(true);
      expect(bossNear(place())).toBe(boss);
    }
  });

  it('keeps the bosses apart from the land and from each other', () => {
    for (const boss of BOSSES) {
      const { x, z } = SITES[boss];
      for (let degree = 0; degree < 360; degree += 5) {
        const angle = (degree * Math.PI) / 180;
        const far = ARENA_RADIUS + 3;
        expect(inland(x + Math.cos(angle) * far, z + Math.sin(angle) * far)).toBeLessThan(0);
      }
      for (const other of BOSSES) if (other !== boss) expect(apart(SITES[boss], SITES[other])).toBeGreaterThan(150);
    }
    expect(bossNear({ x: 0, z: 0 })).toBeUndefined();
  });

  it('has a clear place for everyone in the village and at every bridge', () => {
    for (const at of [villagePlace, ...BOSSES.map((boss) => (seat: number) => gatePlace(boss, seat))]) {
      const places = Array.from({ length: TEAM_SIZE }, (_, seat) => at(seat));
      for (const [i, { x, z }] of places.entries()) {
        expect(groundAt(x, z)).toBeDefined();
        for (const thing of thingsNear(x, z)) expect(wayOutOf(thing, { x, z }, body.radius)).toBeUndefined();
        for (const other of places.slice(i + 1)) expect(apart(places[i]!, other)).toBeGreaterThan(1.5);
      }
    }
  });

  it('has a village, woods and rocks, all of them on the land and off the roads', () => {
    const count = (kind: string) => THINGS.filter((thing) => thing.kind === kind).length;
    expect(count('house')).toBeGreaterThan(9);
    expect(count('leaf')).toBeGreaterThan(100);
    expect(count('pine')).toBeGreaterThan(100);
    expect(count('rock')).toBeGreaterThan(40);
    for (const { kind, x, z, radius } of THINGS) {
      expect(inland(x, z)).toBeGreaterThan(1);
      if (kind !== 'lamp') expect(gapToRoad({ x, z })).toBeGreaterThan(kind === 'fence' ? 2 : radius * 0.5 + 0.5);
    }
  });

  it('is as high in between the points of its net as they are', () => {
    for (let i = -20; i < 20; i++) {
      const [x, z] = [i * NET, 13 * NET];
      const middle = landAt(x + NET / 2, z);
      expect(middle).toBeCloseTo((landAt(x, z) + landAt(x + NET, z)) / 2);
    }
  });
});

describe('someone who travels', () => {
  it('runs faster than in a fight, and keeps to the ground', () => {
    const { player, place, run } = traveler(ROADS.ember[8]!);
    const from = place();
    const { way } = SITES.ember;
    let highest = 0;
    run(2, () => {
      const { x, z } = place();
      highest = Math.max(highest, Math.abs(player.position.y - (groundAt(x, z) ?? 0)));
      return { move: way };
    });
    expect(apart(from, place())).toBeGreaterThan(tuning.run.speed * 2.5);
    expect(apart(from, place())).toBeLessThan(travel.speed * 2);
    expect(highest).toBeLessThan(0.7);
  });

  it('cannot walk through houses, trees or bosses, but can jump over a fence', () => {
    for (const kind of ['house', 'leaf', 'fence'] as const) {
      const thing = THINGS.find((one) => one.kind === kind)!;
      const out = { x: Math.cos(thing.turn + Math.PI / 2), z: Math.sin(thing.turn + Math.PI / 2) };
      const start = { x: thing.x + out.x * 2, z: thing.z + out.z * 2 };
      const { place, run, player } = traveler(kind === 'house' ? { x: thing.x + out.x * 6, z: thing.z + out.z * 6 } : start);
      const side = () => (place().x - thing.x) * out.x + (place().z - thing.z) * out.z;
      const away = { x: -out.x, z: -out.z };
      run(0.6, () => ({ move: away }));
      expect(side(), kind).toBeGreaterThan(0);
      if (kind !== 'fence') continue;
      run(0.6, (one) => ({ move: away, jump: one.grounded }));
      expect(side()).toBeLessThan(0);
      expect(player.health).toBe(100);
    }
    const { place, run } = traveler({ x: SITES.storm.x + 6, z: SITES.storm.z });
    run(2, () => ({ move: { x: -1, z: 0 } }));
    expect(apart(place(), SITES.storm)).toBeGreaterThan(tuning.warden.radius);
  });

  it('comes back unhurt after a fall over the edge', () => {
    const far = Math.PI;
    const at = { x: Math.cos(far + 0.6) * 60, z: Math.sin(far + 0.6) * 60 };
    const { player, place, run } = traveler(at);
    const out = { x: Math.cos(far + 0.6), z: Math.sin(far + 0.6) };
    let fell = false;
    for (let i = 0; i < 40 && !fell; i++) {
      run(0.5, () => ({ move: out, jump: true }));
      fell = player.position.y < -3;
    }
    expect(fell).toBe(true);
    run(4);
    expect(player).toMatchObject({ grounded: true, health: 100, respawnLeft: 0 });
    expect(inland(place().x, place().z)).toBeGreaterThan(1);
  });

  it('looks the same from every boss', () => {
    const start = villagePlace(ROLES.indexOf('tank'));
    const ends = BOSSES.map((home) => {
      const player = createPlayer(toArena(home, start), 'tank');
      const trail = { safe: start };
      for (let i = 0; i < 90; i++) stepTraveler(player, { ...standStill({ x: 1, z: 0 }), move: { x: 0.6, z: 0.8 } }, trail, [], home);
      return toWorld(home, player.position);
    });
    for (const end of ends) expect(apart(end, ends[0]!)).toBeLessThan(1e-6);
  });
});
