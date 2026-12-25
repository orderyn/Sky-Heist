import { afterAll, describe, expect, it } from 'vitest';
import { STEP, steps, tuning } from '../tuning';
import { type Drill, drill } from './drill';
import { withoutSpecials } from './duel';
import { inPlay } from './player';
import { ROLES, roleIn } from './roles';
import { type AttackResult, distanceFromWarden, type StrikeKind } from './warden';

// The special skills have tests of their own.
afterAll(withoutSpecials());

/**
 * Plays a fight and gives how each big attack of one kind ended for everyone.
 * Nobody who is on their feet may fall off the island on the way.
 */
function play(options: Drill, kind: StrikeKind, seconds = 200, eachStep = (_: ReturnType<typeof drill>) => {}) {
  const set = drill(options);
  const { fight, warden, fighters } = set;
  const strikes = new Map<number, (AttackResult | undefined)[]>();
  set.run(seconds, () => {
    for (const { id, kind: one, results } of warden.strikes) if (one === kind) strikes.set(id, results);
    for (const { health, position, thrown } of fighters) {
      if (health > 0 && !thrown) expect(position.y).toBeGreaterThanOrEqual(0);
    }
    eachStep(set);
  });
  return { ...set, outcome: fight.outcome, ends: [...strikes.values()] };
}

describe('stand-ins in the second phase', () => {
  it.each([1, 2])('hide from the blast, and then break all three pillars together (seed %i)', (seed) => {
    let stand = 0;
    const waits: number[] = [];
    const { outcome, ends } = play({ phase: 1, seed, health: 22_000 }, 'pillars', 200, ({ fight, warden }) => {
      const pillars = fight.arena.standingStones.filter(({ kind }) => kind === 'pillar');
      const blast = warden.strikes.find((one) => one.kind === 'pillars' && one.landsAt === fight.time);
      if (blast) expect(pillars).toHaveLength(3);
      // None of them grows back.
      for (const { risesAt } of pillars) expect(fight.time - risesAt).toBe(stand);
      if (stand > 0 && pillars.length === 0) waits.push(stand * STEP - tuning.warden.pillars.warning);
      stand = pillars.length > 0 ? stand + 1 : 0;
    });
    expect(outcome).toBe('won');
    expect(ends.length).toBeGreaterThan(1);
    expect(new Set(ends.flat())).toEqual(new Set(['avoided']));
    for (const wait of waits) expect(wait).toBeLessThan(14);
  });

  it('free whoever the hand holds, long before it throws them, while the tank stays with the Warden', () => {
    const caught = new Set<string>();
    const near: boolean[] = [];
    let held = 0;
    let longest = 0;
    const all = [1, 2, 3].flatMap((seed) => {
      const { ends } = play({ phase: 1, seed, health: 22_000 }, 'grasp', 110, ({ fight, fighters, of }) => {
        const hand = fight.arena.standingStones.find(({ kind }) => kind === 'hand');
        held = hand ? held + 1 : 0;
        longest = Math.max(longest, held);
        if (hand) {
          caught.add(roleIn(hand.holds!));
          near.push(distanceFromWarden(of('tank').position) < tuning.warden.swipe.reach);
        }
        expect(fighters.some(({ thrown }) => thrown)).toBe(false);
      });
      return ends;
    });
    expect(near.filter(Boolean).length / near.length).toBeGreaterThan(0.9);
    expect(caught.size).toBeGreaterThan(1);
    expect(longest).toBeLessThan(steps(7));
    expect(all.length).toBeGreaterThan(4);
  });

  it('get away from about a third of all Grasps with a dash', () => {
    const ends = [1, 2].flatMap((seed) => {
      const set = drill({ phase: 1, seed });
      set.fight.phases = [{ until: 0, round: 10, bigAttacks: [{ kind: 'grasp', at: 3 }] }];
      const results = new Map<number, AttackResult>();
      set.run(200, () => {
        set.warden.health = 1e6;
        for (const { id, follows, results: of } of set.warden.strikes) {
          const result = of[follows!];
          if (result) results.set(id, result);
        }
      });
      return [...results.values()];
    });
    expect(ends.length).toBeGreaterThan(20);
    const share = ends.filter((result) => result === 'avoided').length / ends.length;
    expect(share).toBeGreaterThan(0.1);
    expect(share).toBeLessThan(0.55);
  });
});

describe('stand-ins in the last phase', () => {
  it.each([1, 2, 3])('share every Skyfall, and are off the island before it falls (seed %i)', (seed) => {
    const there: number[] = [];
    const { ends, fight } = play({ phase: 2, seed, health: 20_000 }, 'skyfall', 200, ({ fight, warden, fighters }) => {
      const { arena, time } = fight;
      const onTheirFeet = fighters.filter(inPlay);
      if (warden.strikes.some(({ kind, landsAt }) => kind === 'skyfall' && landsAt === time + 1)) {
        there.push(onTheirFeet.length);
      }
      for (const { island, fallsAt } of arena.losses) {
        // After the last one there is nowhere left to go.
        if (fallsAt !== time + 1 || island === undefined || arena.losses.length > 3) continue;
        for (const { position, grounded } of onTheirFeet) {
          const under = arena.tileAt(position.x, position.z);
          if (grounded) expect(under?.island).not.toBe(island);
        }
      }
    });
    const landed = ends.filter((results) => results.some(Boolean));
    expect(landed.length).toBeGreaterThan(1);
    expect(landed.map((results) => results.filter((one) => one === 'hurt').length)).toEqual(there);
    expect(fight.outcome).not.toBe('fighting');
  });
});

describe('stand-ins', () => {
  it.each([1, 2])('come close to winning a whole fight, or do (seed %i)', (seed) => {
    const seen = new Set<StrikeKind>();
    const { fight, warden } = play({ seed }, 'slam', 500, ({ warden }) => {
      for (const { kind } of warden.strikes) seen.add(kind);
    });
    expect(fight.outcome).not.toBe('fighting');
    expect(fight.phase).toBe(2);
    expect(warden.health / warden.fullHealth).toBeLessThan(0.1);
    expect(fight.duration * STEP).toBeGreaterThan(3.5 * 60);
    expect(fight.duration * STEP).toBeLessThan(5 * 60);
    expect(seen.size).toBe(5);
    expect(ROLES).toHaveLength(fight.fighters.length);
  });
});
