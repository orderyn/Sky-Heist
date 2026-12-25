import { describe, expect, it } from 'vitest';
import { STEP, steps, tuning } from '../tuning';
import { type Cell, gridToWorld, ringOf, worldToGrid } from './arena';
import { BOSSES } from './bosses';
import { drill } from './drill';
import { Duel } from './duel';
import { fullHealth, ROLES } from './roles';
import type { StrikeKind } from './warden';

const { breath, meteor, quake, gale } = tuning.warden;
const TANK = ROLES.indexOf('tank');
/** At the edge, straight ahead of a boss that faces along +x. */
const AHEAD: Cell = { q: tuning.island.lastRing, r: 0 };
const OUT = { x: 1, z: 0 };

const lost = ({ player: { health, role } }: Duel) => fullHealth(ROLES.indexOf(role)) - health;
const farOut = ({ player: { position } }: Duel) => Math.hypot(position.x, position.z);

describe('the plans of the bosses', () => {
  it.each(BOSSES)('leave time between two big attacks (%s)', (boss) => {
    for (const { round, bigAttacks } of tuning.bosses[boss].phases) {
      const spans = bigAttacks.map(({ kind, at }) => {
        const more = kind === 'quake' ? (quake.waves - 1) * quake.apart : 0;
        return { at, ends: at + tuning.warden[kind].warning + more };
      });
      for (const [i, { ends }] of spans.entries()) {
        const next = spans[i + 1]?.at ?? round + spans[0]!.at;
        expect(next - ends).toBeGreaterThan(2);
      }
    }
  });
});

describe('a breath of fire', () => {
  it('hurts whoever stands in front of the boss, and nobody beside it', () => {
    const [ahead, beside] = [new Duel(3).calm(), new Duel(3).calm()];
    ahead.strikeIn('breath', 30, AHEAD);
    beside.strikeIn('breath', 30, { q: 0, r: tuning.island.lastRing });
    ahead.run(31);
    beside.run(31);
    expect(lost(ahead)).toBe(breath.damage);
    expect(lost(beside)).toBe(0);
  });

  it('leaves burning ground, which hurts until it has burnt out', () => {
    const duel = new Duel(3).calm();
    duel.strikeIn('breath', 10, AHEAD);
    duel.run(10 + steps(breath.burnsAfter) + 1);
    const { fight, player } = duel;
    const here = () => worldToGrid(player.position.x, player.position.z);
    expect(fight.arena.isBurning(here())).toBe(true);
    duel.health = 100;
    duel.run(steps(2));
    expect(100 - player.health).toBeCloseTo(2 * tuning.fire.damagePerSecond, 0);
    // Nobody burns in the air.
    duel.health = 100;
    let burnt = 0;
    duel.run(steps(1), (i) => {
      burnt += player.position.y > 0.1 && player.health < 100 ? 1 : 0;
      return { jump: i === 0 };
    });
    expect(100 - player.health).toBeLessThan(tuning.fire.damagePerSecond * 0.7);
    duel.health = 100;
    duel.run(steps(tuning.fire.lasts));
    expect(fight.arena.fires).toEqual([]);
  });

  it('cannot be parried, but a Bulwark stops it, and then the boss reels', () => {
    const parrying = new Duel(1, 'tank').calm();
    parrying.strikeIn('breath', 20, AHEAD);
    parrying.run(21, (i) => ({ parry: i === 15 }));
    expect(lost(parrying)).toBe(breath.damage);
    expect(parrying.warden.reelsUntil).toBeUndefined();

    const blocking = new Duel(1, 'tank').calm();
    const strike = blocking.strikeIn('breath', 20, AHEAD);
    blocking.run(21, (i) => ({ skill: i === 2 }));
    expect(strike.results[TANK]).toBe('blocked');
    expect(lost(blocking)).toBe(0);
    expect(blocking.warden.reelsUntil).toBeGreaterThan(blocking.fight.time);
    expect(blocking.fight.arena.fires).toEqual([]);
    expect(blocking.fight.openings).toEqual({ won: 1, total: 1 });
  });

  it('does not get past the shield of the tank', () => {
    const duel = new Duel(3, 'dps').calm();
    const tank = duel.addTeammate('tank', tuning.warden.radius + 1, 0);
    Object.assign(tank, { facing: { x: -1, z: 0 }, bulwarkLeft: 60 });
    duel.strikeIn('breath', 20, AHEAD);
    duel.run(21);
    expect(lost(duel)).toBe(0);
  });

  it('leaves a fire that Mend puts out', () => {
    const duel = new Duel(3, 'healer').calm();
    const at = worldToGrid(duel.player.position.x, 0);
    duel.fight.arena.fires.push({ id: 9, ...at, startsAt: 0, endsAt: steps(60) });
    duel.run(steps(0.5));
    expect(duel.fight.arena.fires).toHaveLength(1);
    duel.run(steps(0.5), (i) => ({ skill: i === 0, aimDistance: 0 }));
    expect(duel.fight.arena.fires).toEqual([]);
  });
});

describe('a burning rock', () => {
  const under = (duel: Duel) => worldToGrid(duel.player.position.x, duel.player.position.z);

  it('hurts only the one who stands under it, a little', () => {
    const duel = new Duel(3).calm();
    const strike = duel.strikeIn('meteor', 10, under(duel));
    duel.run(steps(1));
    expect(lost(duel)).toBe(meteor.damage);
    expect(strike.share).toBe(0);
    expect(duel.fight.arena.fires).toEqual([]);
  });

  it('hurts everyone more if nobody does, and sets fire to the ground', () => {
    const duel = new Duel(3).calm();
    const healer = duel.addTeammate('healer', 0, 8);
    duel.strikeIn('meteor', 10, { q: -4, r: 0 });
    // It takes a moment until it is clear that nobody will say they were there.
    duel.run(steps(3));
    expect(meteor.missed).toBeGreaterThan(meteor.damage);
    expect(lost(duel)).toBe(meteor.missed);
    expect(healer.health).toBe(fullHealth(healer.seat) - meteor.missed);
    expect(duel.fight.arena.isBurning({ q: -4, r: 0 })).toBe(true);
  });

  it('comes once for each player, in different places, and none is out of reach', () => {
    const { fight, warden, run } = drill({ boss: 'ember', phase: 0 });
    fight.phases = [{ until: 0, round: 60, bigAttacks: [{ kind: 'meteor', at: 2 }] }];
    run(3);
    const rocks = warden.strikes.filter(({ kind }) => kind === 'meteor');
    expect(rocks).toHaveLength(ROLES.length);
    for (const [i, rock] of rocks.entries()) {
      expect(ringOf(rock)).toBe(meteor.ring);
      for (const other of rocks.slice(i + 1)) {
        const [a, b] = [gridToWorld(rock.q, rock.r), gridToWorld(other.q, other.r)];
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(5);
      }
    }
  });
});

describe('a shockwave', () => {
  /** The step on which it hurts someone who stands still at this distance from the boss. */
  const hurtsAt = (distance: number) => {
    const duel = new Duel(distance).calm();
    duel.strikeIn('quake', steps(quake.warning), { q: 0, r: 0 });
    return duel.run(steps(quake.warning) + 5).find(({ type }) => type === 'hurt')!.at;
  };

  it('gets to those who are farther away later', () => {
    const [near, far] = [hurtsAt(1), hurtsAt(5)];
    expect((far - near) * STEP * quake.speed).toBeCloseTo(4, 0);
  });

  it('hurts once, and not whoever jumps over it', () => {
    const [still, jumping] = [new Duel(3).calm(), new Duel(3).calm()];
    const arrives = hurtsAt(3);
    for (const duel of [still, jumping]) duel.strikeIn('quake', steps(quake.warning), { q: 0, r: 0 });
    still.run(steps(quake.warning) + 5);
    jumping.run(steps(quake.warning) + 5, (i) => ({ jump: i === arrives - 12 }));
    expect(lost(still)).toBe(quake.damage);
    expect(lost(jumping)).toBe(0);
  });
});

describe('a Gale', () => {
  const blow = (duel: Duel, act: Parameters<Duel['run']>[1]) => {
    duel.strikeIn('gale', steps(gale.warning), { q: 0, r: 0 });
    const from = farOut(duel);
    duel.run(steps(gale.warning), act);
    return farOut(duel) - from;
  };

  it('blows whoever stands still outward, and those who run against it get closer', () => {
    expect(blow(new Duel(1).calm(), () => ({}))).toBeGreaterThan(5);
    expect(blow(new Duel(4).calm(), () => ({ move: { x: -OUT.x, z: 0 } }))).toBeLessThan(-2);
  });

  it('does not get past a Bulwark', () => {
    const duel = new Duel(3).calm();
    const tank = duel.addTeammate('tank', tuning.warden.radius + 1, 0);
    Object.assign(tank, { facing: { x: -1, z: 0 }, bulwarkLeft: steps(10) });
    expect(blow(duel, () => ({}))).toBeCloseTo(0, 1);
  });
});

describe('the last phase of the Ember King', () => {
  it('begins as the outermost ring falls, and nothing else', () => {
    const { fight, run } = drill({ boss: 'ember' });
    fight.phases = [{ until: 0.999, round: 60, bigAttacks: [] }, { until: 0, round: 60, bigAttacks: [], sheds: true }];
    run(12);
    expect(fight.phase).toBe(1);
    expect(fight.isChanging).toBe(false);
    const { arena } = fight;
    for (const tile of arena.tiles) {
      expect(Boolean(arena.standing(tile.q, tile.r))).toBe(ringOf(tile) < tuning.island.lastRing);
    }
  });
});

describe('stand-ins', () => {
  /** How the big attacks of one kind ended for each role, in a whole fight. */
  const ends = (boss: 'ember' | 'storm', kind: StrikeKind) => {
    const { fight, warden, fighters, run } = drill({ boss, seed: 3 });
    const seen = new Map<number, { results: (string | undefined)[]; share?: number }>();
    let falls = 0;
    run(400, () => {
      for (const strike of warden.strikes) if (strike.kind === kind) seen.set(strike.id, strike);
      const isBlowing = warden.strikes.some((one) => one.kind === 'gale');
      if (isBlowing) falls += fighters.filter(({ position, health }) => health > 0 && position.y < 0).length;
    });
    return { outcome: fight.outcome, strikes: [...seen.values()], openings: fight.openings, falls };
  };

  it('block the breath of the Ember King, and catch its burning rocks', () => {
    const breaths = ends('ember', 'breath');
    expect(breaths.outcome).toBe('won');
    expect(breaths.strikes.length).toBeGreaterThan(3);
    expect(breaths.openings.won).toBeGreaterThan(0);
    // The other three stay out of it.
    for (const { results } of breaths.strikes) expect(results.slice(1)).not.toContain('hurt');
    const rocks = ends('ember', 'meteor').strikes.filter(({ share }) => share !== undefined);
    expect(rocks.length).toBeGreaterThan(8);
    expect(rocks.filter(({ share }) => share === 0).length / rocks.length).toBeGreaterThan(0.9);
  });

  it('jump over most waves of the Storm Herald, and hold out against its wind', () => {
    const { outcome, strikes, falls } = ends('storm', 'quake');
    expect(outcome).toBe('won');
    const results = strikes.flatMap((one) => one.results);
    expect(results.filter((one) => one === 'avoided').length / results.length).toBeGreaterThan(0.5);
    expect(falls).toBe(0);
  });
});
