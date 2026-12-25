import { describe, expect, it } from 'vitest';
import { STEP, steps, tuning } from '../tuning';
import { WARDEN } from './combat';
import { Duel } from './duel';
import { createPlayer, lose } from './player';
import { type Role, ROLES } from './roles';

const { shieldThrow, frenzy, weakSpot, barrier, roles } = tuning;
const FULL = tuning.bosses.warden.health;
const lost = ({ warden }: Duel) => FULL - warden.health;

describe('the second skill', () => {
  it.each(ROLES)('of the %s can be used again after its wait, whatever the first one does', (role) => {
    const duel = new Duel(1, role).calm();
    const wait = steps(roles[role].secondWait);
    const all = duel.run(wait + 1, () => ({ second: true, skill: role !== 'tank' }));
    const used = all.filter(({ type }) => type === 'second');
    expect(used.map(({ at }) => at)).toEqual([1, 1 + wait]);
    expect(all.some(({ type }) => type === 'skill')).toBe(role !== 'tank');
  });

  it.each(['tank', 'subDps'] as const)('of the %s is not used up when nothing is in reach', (role) => {
    const duel = new Duel(1, role).calm();
    expect(duel.run(1, () => ({ second: true, aim: { x: 1, z: 0 } }))).toMatchObject([{ type: 'outOfReach' }]);
    expect(duel.player.secondCooldown).toBe(0);
  });

  it('does nothing before a fight', () => {
    const duel = new Duel(1, 'healer').calm();
    duel.fight.outcome = 'waiting';
    expect(duel.run(10, () => ({ second: true }))).toEqual([]);
  });
});

describe('Shield Throw', () => {
  it('hits from afar, cracks the Warden and holds its attention', () => {
    const duel = new Duel(9, 'tank').calm();
    duel.run(1, () => ({ attack: true }));
    expect(lost(duel)).toBe(0);
    duel.run(1, () => ({ second: true }));
    expect(lost(duel)).toBe(shieldThrow.damage);
    expect(duel.warden.cracks).toBe(shieldThrow.cracks);

    // Somebody who stands closer has to wait until that is over.
    duel.addTeammate('dps', -4, 0);
    duel.run(steps(shieldThrow.attention) - 10);
    expect(duel.warden.eyesOn).toBe(ROLES.indexOf('tank'));
    duel.run(20);
    expect(duel.warden.eyesOn).toBe(ROLES.indexOf('dps'));
  });

  it('holds its attention for no less time after another hit', () => {
    const duel = new Duel(1, 'tank').calm();
    duel.run(1, () => ({ second: true }));
    const { heldUntil } = duel.warden;
    duel.run(1, () => ({ attack: true }));
    expect(duel.warden.heldUntil).toBe(heldUntil);
  });

  it('has to wait while both hands hold the Bulwark', () => {
    const duel = new Duel(1, 'tank').calm();
    duel.run(1, () => ({ skill: true }));
    expect(duel.run(30, () => ({ second: true }))).toEqual([]);
  });
});

describe('Frenzy', () => {
  it('doubles the attacks for as long as it lasts, and no longer', () => {
    const duel = new Duel(1).calm();
    const attacks = (seconds: number) =>
      duel.run(steps(seconds), () => ({ attack: true })).filter(({ type }) => type === 'attacked').length;
    const usual = attacks(frenzy.duration);
    duel.run(1, () => ({ second: true }));
    expect(attacks(frenzy.duration)).toBe(usual * frenzy.speed);
    expect(attacks(frenzy.duration)).toBeLessThanOrEqual(usual + 1);
  });

  it('ends when the DPS goes down', () => {
    const duel = new Duel(1).calm();
    duel.run(1, () => ({ second: true }));
    duel.health = 0;
    duel.run(2);
    expect(duel.player.frenzyLeft).toBe(0);
  });
});

describe('Weak Spot', () => {
  it('lets everyone do more damage to the target for a while', () => {
    const duel = new Duel(9, 'subDps').calm();
    const dps = duel.addTeammate('dps', 0, 4);
    const hit = () => {
      const before = duel.warden.health;
      duel.fight.settle(dps, { type: 'hit', target: WARDEN, behind: false });
      return before - duel.warden.health;
    };
    expect(hit()).toBe(roles.dps.damage);
    duel.run(1, () => ({ second: true }));
    expect(hit()).toBeCloseTo(roles.dps.damage * (1 + weakSpot.bonus));
    duel.run(steps(weakSpot.duration) + 1);
    expect(hit()).toBe(roles.dps.damage);
  });

  it('works on a pillar, and then not on the others', () => {
    const duel = new Duel(5, 'subDps').calm();
    const pillar = (id: number, q: number, r: number) =>
      ({ id, kind: 'pillar', q, r, risesAt: 0, health: 500, cracks: 0 }) as const;
    duel.fight.arena.stones = [pillar(50, 5, 0), pillar(51, -5, 0)];
    duel.player.position.z = 3;
    duel.run(1, () => ({ second: true, aim: { x: 1, z: 0 } }));
    const { weakSpot: found } = duel.fight;
    if (found) expect(found.target).toBe(50);
    duel.fight.weakSpot = { target: 50, until: duel.fight.time + 10 };
    const [fighter] = duel.fight.fighters;
    for (const target of [50, 51]) duel.fight.settle(fighter!, { type: 'hit', target, behind: false });
    const [weak, other] = duel.fight.arena.stones;
    expect(500 - weak!.health).toBeCloseTo(roles.subDps.damage * (1 + weakSpot.bonus));
    expect(500 - other!.health).toBe(roles.subDps.damage);
  });
});

describe('Barrier', () => {
  const guarded = (role: Role = 'healer') => {
    const duel = new Duel(5, role).calm();
    const [tank, dps] = [duel.addTeammate('tank', 5, 0), duel.addTeammate('dps', -11, 0)];
    dps.health = 0;
    duel.run(1, () => ({ second: true }));
    return { duel, tank, dps };
  };

  it('covers everyone who is up, however far away, until its time is over', () => {
    const { duel, tank, dps } = guarded();
    expect([duel.player.guard, tank.guard, dps.guard]).toEqual([barrier.amount, barrier.amount, 0]);
    duel.run(steps(barrier.duration) - 2);
    expect(tank.guard).toBe(barrier.amount);
    duel.run(1);
    expect(tank.guard).toBe(0);
  });

  it('takes damage before their health does', () => {
    const { duel } = guarded();
    const { player, fight } = duel;
    const { damage } = tuning.warden.rock;
    duel.attackIn('rock', 1);
    duel.run(2);
    expect(player).toMatchObject({ health: 100, guard: barrier.amount - damage });
    duel.attackIn('slam', 1);
    duel.attackIn('swipe', 1);
    duel.run(2);
    expect(fight.fighters[0]!.health).toBe(player.health);
    expect(player.guard).toBe(0);
  });

  it('is not stronger when it is used up in one go', () => {
    const one = { health: 100, guard: 40 };
    lose(one, 65);
    expect(one).toEqual({ health: 75, guard: 0 });
    lose(one, 200);
    expect(one).toEqual({ health: 0, guard: 0 });
    expect(createPlayer({ x: 5, z: 0 }, 'dps').guard).toBe(0);
  });

  it('counts for a Skyfall and for the grip of the hand', () => {
    const { duel, tank } = guarded();
    tank.heldLeft = 100;
    const [q, r] = [4, 0];
    duel.fight.arena.stones = [{ id: 9, kind: 'hand', q, r, risesAt: 0, health: 240, cracks: 0, holds: 0 }];
    duel.run(steps(1));
    expect(tank.health).toBe(200);
    expect(tank.guard).toBeCloseTo(barrier.amount - tuning.warden.grasp.drain, 0);
    expect(steps(1) * STEP).toBe(1);
  });
});
