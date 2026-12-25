import { describe, expect, it } from 'vitest';
import { STEP, steps, tuning } from '../tuning';
import { createArena, islandOf, type Loss, PILLARS, ringOf } from './arena';
import { WARDEN } from './combat';
import { Duel } from './duel';
import type { Fighter } from './fight';
import type { Phase } from './warden';

const FULL = tuning.bosses.warden.health;
const CHANGE = steps(tuning.phaseChange);

/** A player who is always in good health next to a Warden with this much of its own. */
const duelAt = (share: number, role: 'tank' | 'dps' = 'tank') => {
  const duel = new Duel(1, role);
  duel.warden.health = share * FULL;
  duel.fight.phase = tuning.bosses.warden.phases.findIndex(({ until }) => share > until);
  return duel;
};
const last = tuning.bosses.warden.phases.length - 1;

describe('the phases', () => {
  it('change when the Warden has 70% and 30% of its 42,000 health left', () => {
    expect(FULL).toBe(42_000);
    const duel = new Duel(1, 'dps');
    const { fight, warden } = duel;
    warden.swipeCooldown = warden.rockCooldown = Infinity;
    const changes: number[] = [];
    for (let i = 0; i < 2; i++) {
      const { phase } = fight;
      warden.health = fight.phases[phase]!.until * FULL + 1;
      while (fight.phase === phase) duel.run(1, () => ({ attack: true }));
      changes.push(warden.health);
      duel.run(CHANGE);
    }
    // The last blow does no more than it takes to get there.
    expect(changes).toEqual([0.7 * FULL, 0.3 * FULL]);
    expect(fight.phase).toBe(last);
  });

  it('leave 5 s in between in which the Warden does nothing and nobody can hurt it', () => {
    const duel = duelAt(0.7001);
    const { fight, warden } = duel;
    const rock = duel.attackIn('rock', 60);
    const slam = duel.strikeIn('slam', 60, { q: 4, r: 0 });
    fight.arena.holes.push({ id: 99, q: 0, r: 4, fallsAt: 0, growsAt: 1e9 });
    warden.reelsUntil = 1e9;
    warden.cracks = 4;
    duel.run(1, () => ({ attack: true }));
    expect(fight).toMatchObject({ phase: 1, isChanging: true, isShielded: true });
    // Everything it had begun is called off, and all the ground is back.
    expect(rock.result).toBe('avoided');
    expect(warden.strikes).not.toContain(slam);
    expect(warden.reelsUntil).toBeUndefined();
    expect(fight.arena.holes).toEqual([]);

    const { heading } = warden;
    duel.player.position.z = 6;
    duel.run(CHANGE - 1, () => ({ attack: true }));
    expect(warden.health).toBe(0.7 * FULL);
    expect(warden.heading).toBe(heading);
    expect(warden.attacks.filter(({ result }) => !result)).toEqual([]);
    expect(warden.cracks).toBe(4);
    expect(fight.isChanging).toBe(true);
    duel.run(1);
    expect(fight).toMatchObject({ isChanging: false, isShielded: false });
    Object.assign(duel.player.position, { x: 3.8, z: 0 });
    duel.run(steps(tuning.roles.tank.interval), () => ({ attack: true }));
    expect(warden.health).toBeLessThan(0.7 * FULL);
  });

  /** When each big attack of a phase starts and lands, in seconds since the phase began, while the team breaks everything at once. */
  const watch = (phase: number, seconds: number) => {
    const duel = new Duel(3, 'tank');
    const { fight, warden } = duel;
    fight.phase = phase;
    const friend = duel.addTeammate('dps', -5, 0);
    const seen = new Map<number, { kind: string; start: number; land: number }>();
    for (let i = 0; i < steps(seconds); i++) {
      duel.health = 200;
      friend.health = 100;
      duel.run(1);
      const { time } = fight;
      for (const { id, kind, startsAt, landsAt, results } of warden.strikes) {
        seen.set(id, { kind, start: startsAt * STEP, land: landsAt * STEP });
        // The pretend friend has nobody to answer for them.
        if (time === landsAt) results[friend.seat] ??= 'avoided';
      }
      for (const { id, kind, risesAt } of fight.arena.standingStones) {
        // A practiced team needs 9 s for the pillars after the blast.
        const isDue = kind === 'pillar' && time >= risesAt + steps(8 + 9);
        if (isDue) fight.settle(friend, { type: 'skill', targets: [id], behind: false, spot: { x: 0, z: 0 } });
        const stone = fight.arena.stones.find((one) => one.id === id)!;
        if (isDue && stone.health > 0) stone.health = 1;
      }
    }
    return [...seen.values()];
  };

  it('each have the big attacks of the design doc, in its order', () => {
    const [slam, mark] = [1.6, 4];
    expect(watch(0, 45)).toEqual([
      { kind: 'slam', start: 8, land: 8 + slam },
      { kind: 'mark', start: 22.5, land: 22.5 + mark },
      { kind: 'mark', start: 22.5, land: 22.5 + mark },
      { kind: 'slam', start: 42.5, land: 42.5 + slam },
    ]);
    // Nobody gets caught here, so the Slam comes 3 s earlier than in the doc.
    const second = watch(1, 58);
    expect(second.slice(0, 3).map(({ kind }) => kind)).toEqual(['pillars', 'grasp', 'slam']);
    const [pillars, grasp, fist, again] = second;
    expect(pillars).toMatchObject({ start: 4, land: 12 });
    expect(grasp!.start).toBeCloseTo(35, 0);
    expect(fist!.start).toBeCloseTo(41, 0);
    expect(again).toMatchObject({ kind: 'pillars' });
    expect(again!.start).toBeCloseTo(53.5, 0);
    expect(watch(2, 50)).toEqual([
      { kind: 'slam', start: 6, land: 6 + slam },
      { kind: 'mark', start: 19.5, land: 19.5 + mark },
      { kind: 'mark', start: 19.5, land: 19.5 + mark },
      { kind: 'skyfall', start: 33.5, land: 39.5 },
      { kind: 'slam', start: 48.5, land: 48.5 + slam },
    ]);
  });

  it('end in a win once the last one is over', () => {
    const duel = duelAt(0.0001, 'dps');
    duel.warden.health = tuning.roles.dps.damage;
    expect(duel.run(1, () => ({ attack: true }))).toMatchObject([{ type: 'attacked' }, { type: 'won' }]);
    expect(duel.fight.phase).toBe(last);
  });
});

describe('the split', () => {
  /** Someone beside the tiles that fall, at the end of the second phase. */
  const split = () => {
    const duel = duelAt(0.3001);
    duel.warden.swipeCooldown = duel.warden.rockCooldown = Infinity;
    duel.run(1, () => ({ attack: true }));
    expect(duel.fight.phase).toBe(last);
    return duel;
  };
  const standing = ({ fight: { arena } }: Duel) => arena.tiles.filter(({ q, r }) => arena.standing(q, r));

  it('leaves three islands of 80 tiles after 5 s', () => {
    const duel = split();
    duel.run(CHANGE - 1);
    expect(standing(duel)).toHaveLength(264);
    duel.run(1);
    const left = standing(duel);
    expect(left).toHaveLength(240);
    for (const island of [0, 1, 2]) {
      expect(left.filter((tile) => tile.island === island)).toHaveLength(80);
    }
    // No two tiles of different islands touch.
    const { arena } = duel.fight;
    for (const tile of left) {
      expect(arena.around(tile).every((next) => next.island === tile.island)).toBe(true);
    }
  });

  it('leaves gaps that a jump at a run clears, and nobody can mend', () => {
    const duel = duelAt(1).calm();
    const { player } = duel;
    const { arena } = duel.fight;
    const loss: Loss = { fallsAt: 0 };
    arena.losses.push(loss);
    const islandUnder = () => arena.tileAt(player.position.x, player.position.z)?.island;
    // Straight across one of the lines between the islands, at every ring.
    const line = { x: Math.cos(Math.PI / 3), z: Math.sin(Math.PI / 3) };
    const way = { x: -line.z, z: line.x };
    for (const along of [4.5, 6, 7.5, 9, 10.5]) {
      const place = { x: line.x * along - way.x * 3, y: 0, z: line.z * along - way.z * 3 };
      Object.assign(player, { position: place, velocity: { x: 0, y: 0, z: 0 }, grounded: true });
      expect(islandUnder()).toBe(0);
      const act = () => {
        const { position, grounded } = player;
        const ahead = arena.tileAt(position.x + way.x * 0.3, position.z + way.z * 0.3);
        return { move: way, jump: grounded && !ahead };
      };
      for (let i = 0; i < 90 && !(player.grounded && islandUnder() === 1); i++) duel.run(1, act);
      expect(player, `at ${along} m`).toMatchObject({ grounded: true, health: 200 });
      expect(islandUnder(), `at ${along} m`).toBe(1);
    }
    duel.fight.circles.push({ id: 1, by: 3, follows: false, x: 3, z: 3 * Math.sqrt(3), endsAt: 1e9 });
    duel.run(10);
    expect(arena.standing(0, 3)).toBeUndefined();
    expect(arena.losses).toEqual([loss]);
  });
});

describe('Skyfall', () => {
  const { shared, missed, fallsAfter } = tuning.warden.skyfall;

  /** A tank on the first island, and three more who stand where they are told. Nobody but the tank answers by themselves. */
  const skyfall = (...places: [number, number][]) => {
    const duel = new Duel(5, 'tank').calm();
    const { fight } = duel;
    fight.phases = tuning.bosses.warden.phases.map((phase): Phase => ({ ...phase, bigAttacks: [] }));
    fight.phase = last;
    fight.arena.losses.push({ fallsAt: 0 });
    const roles = ['dps', 'subDps', 'healer'] as const;
    const friends = places.map(([x, z], i) => duel.addTeammate(roles[i]!, x, z));
    const strike = duel.strikeIn('skyfall', 10, { q: 4, r: 0 });
    const answer = (friend: Fighter, result: 'hurt' | 'avoided') =>
      fight.settle(friend, { type: 'answer', attack: strike.id, kind: 'skyfall', result });
    return { duel, fight, friends, strike, answer };
  };

  it('splits 240 damage between everyone on the island, and nobody else', () => {
    const { duel, fight, friends, strike, answer } = skyfall([8, 0], [-6, 6], [9, 2]);
    expect(duel.run(10)).toMatchObject([{ type: 'hurt', attack: { kind: 'skyfall' } }]);
    // Nothing happens to anybody until all of them have said where they were.
    expect(duel.player.health).toBe(200);
    answer(friends[0]!, 'hurt');
    answer(friends[1]!, 'avoided');
    duel.run(1);
    expect(duel.player.health).toBe(200);
    answer(friends[2]!, 'hurt');
    duel.run(1);
    expect(strike.share).toBe(shared / 3);
    expect(fight.fighters.map(({ health }) => health)).toEqual([120, 20, 100, 20]);
    duel.run(5);
    expect(duel.player.health).toBe(120);
  });

  it('does not wait forever for someone who says nothing', () => {
    const { duel, strike } = skyfall([8, 0]);
    duel.run(10 + steps(1) + 1);
    expect(strike.share).toBe(shared);
    expect(duel.fight.outcome).toBe('fighting');
    expect(duel.player.health).toBe(0);
  });

  it('takes 80 from each of the four if nobody is there', () => {
    const { duel, fight, friends, answer } = skyfall([-6, 6], [-6, -6], [0, 11]);
    Object.assign(duel.player.position, { x: -5, z: 6 });
    duel.run(9);
    friends[2]!.health = 0;
    duel.run(1);
    for (const friend of friends) answer(friend, 'avoided');
    duel.run(1);
    expect(fight.fighters.map(({ health }) => health)).toEqual([200 - missed, 20, 20, 0]);
  });

  it('cannot be parried or blocked', () => {
    for (const action of ['parry', 'skill']) {
      const { duel } = skyfall();
      const events = duel.run(10, (i) => ({ [action]: i === 5 }));
      expect(events).toContainEqual(expect.objectContaining({ type: 'hurt' }));
    }
  });

  it('takes the island 3 s later, for good', () => {
    const { duel, fight } = skyfall();
    duel.health = 1e6;
    duel.run(10 + steps(fallsAfter) - 1);
    expect(fight.arena.standing(4, 0)).toBeDefined();
    duel.run(1);
    const left = fight.arena.tiles.filter(({ q, r }) => fight.arena.standing(q, r));
    expect(new Set(left.map(({ island }) => island))).toEqual(new Set([1, 2]));
    duel.run(steps(60));
    expect(fight.arena.standing(4, 0)).toBeUndefined();
    // Whoever was on it is back on one of the others.
    const { q, r } = fight.arena.tileAt(duel.player.position.x, duel.player.position.z)!;
    expect(islandOf({ q, r })).not.toBe(0);
  });

  it('lands on the island that the Warden faces, and loses the fight with the last one', () => {
    const duel = new Duel(1, 'tank');
    const { fight, warden } = duel;
    fight.phase = last;
    fight.arena.losses.push({ fallsAt: 0 });
    warden.swipeCooldown = warden.rockCooldown = Infinity;
    const fallen: (number | undefined)[] = [];
    const ends: number[] = [];
    // The tank stays on whichever island is left that comes next.
    const places = [{ x: 3.8, z: 0 }, { x: -1.9, z: 3.3 }, { x: -1.9, z: -3.3 }];
    while (fight.outcome === 'fighting') {
      duel.health = 200;
      const { losses } = fight.arena;
      if (losses.length - 1 > fallen.length) {
        fallen.push(losses.at(-1)!.island);
        ends.push(losses.at(-1)!.fallsAt * STEP);
      }
      const island = [0, 1, 2].find((one) => !losses.some((loss) => loss.island === one));
      if (island !== undefined) Object.assign(duel.player.position, places[island], { y: 0 });
      duel.run(1, () => ({ attack: true, aim: { x: -duel.player.position.x / 3.8, z: -duel.player.position.z / 3.8 } }));
      warden.health = 1000;
    }
    expect(fight.outcome).toBe('lost');
    expect(fallen).toEqual([0, 1, 2]);
    // The team has a little more than 2 minutes.
    expect(ends).toEqual([42.5, 85, 127.5]);
    expect(fight.duration * STEP).toBe(127.5);
  });
});

describe('the ground', () => {
  it('has a pillar on each of the lines along which it splits later', () => {
    const { tiles } = createArena();
    for (const pillar of PILLARS) {
      expect(ringOf(pillar)).toBe(4);
      expect(islandOf(pillar)).toBeUndefined();
      expect(tiles.some(({ q, r }) => q === pillar.q && r === pillar.r)).toBe(true);
    }
    expect(WARDEN).toBe(0);
  });
});
