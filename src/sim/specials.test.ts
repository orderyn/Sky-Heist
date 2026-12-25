import { describe, expect, it } from 'vitest';
import { STEP, steps, tuning } from '../tuning';
import { WARDEN } from './combat';
import { Duel, NOTHING, withoutSpecials } from './duel';
import { drill } from './drill';
import { fullHealth, type Role, ROLES } from './roles';
import { blowsOf, goneAt, SPECIALS, type SpellKind } from './specials';

const { specials } = tuning;
const WHOLE = 1e6;

/** Someone with a full meter in front of a boss that does nothing and has plenty of health. */
const ready = (role: Role) => {
  const duel = new Duel(3, role).calm();
  duel.player.charge = 1;
  Object.assign(duel.warden, { health: WHOLE, fullHealth: WHOLE });
  const cast = (kind: SpellKind) => duel.run(1, () => ({ special: SPECIALS[role].indexOf(kind) as 0 | 1 }));
  return { duel, cast, lost: () => WHOLE - duel.warden.health };
};

describe('the meter', () => {
  it('fills up with hits, parries and blocks, and with skills', () => {
    const duel = new Duel(1, 'tank').calm();
    const { player } = duel;
    duel.run(1, () => ({ attack: true }));
    expect(player.charge).toBeCloseTo(tuning.charge.hit.tank);
    duel.attackIn('swipe', 5);
    duel.run(5, (i) => ({ parry: i === 0 }));
    expect(player.charge).toBeCloseTo(tuning.charge.hit.tank + tuning.charge.parry);
    duel.run(steps(1));
    const before = player.charge;
    duel.run(1, () => ({ skill: true }));
    expect(player.charge).toBeCloseTo(before + tuning.charge.skill);
  });

  it('gets nothing from a swing at the air, and never holds more than it can', () => {
    const duel = new Duel(9, 'dps').calm();
    duel.run(60, () => ({ attack: true }));
    expect(duel.player.charge).toBe(0);
    const near = new Duel(1, 'dps').calm();
    near.player.charge = 0.999;
    near.run(60, () => ({ attack: true }));
    expect(near.player.charge).toBe(1);
  });

  it('is full after about 40 s of a real fight', () => {
    const { fight, run, of } = drill({ phase: 0, health: 40_000 });
    const fullAt = new Map<Role, number>();
    run(60, () => {
      for (const role of ROLES) if (of(role).charge === 1 && !fullAt.has(role)) fullAt.set(role, fight.time * STEP);
    });
    expect(fullAt.size).toBe(4);
    for (const at of fullAt.values()) expect(at).toBeGreaterThan(18);
  });
});

describe('a special skill', () => {
  it('needs a full meter, and uses all of it', () => {
    const { duel, cast } = ready('dps');
    duel.player.charge = 0.99;
    cast('skycleave');
    expect(duel.fight.spells).toEqual([]);
    duel.player.charge = 1;
    expect(cast('skycleave')).toMatchObject([{ type: 'special', kind: 'skycleave' }]);
    expect(duel.player.charge).toBe(0);
    expect(duel.fight.spells).toMatchObject([{ kind: 'skycleave', seat: ROLES.indexOf('dps') }]);
    const [spell] = duel.fight.spells;
    duel.run(goneAt(spell!) - duel.fight.time + 1);
    expect(duel.fight.spells).toEqual([]);
  });

  it('keeps whoever casts it where they are, nothing gets them', () => {
    const { duel, cast } = ready('subDps');
    cast('explosion');
    const { x } = duel.player.position;
    const attack = duel.attackIn('swipe', 30);
    duel.run(60, () => ({ move: { x: 1, z: 0 } }));
    expect(attack.result).toBe('avoided');
    expect(duel.player.position.x).toBe(x);
    expect(duel.player.health).toBe(100);
    duel.run(steps(3));
    expect(duel.player).toMatchObject({ grounded: true, castLeft: 0 });
  });

  it.each([
    ['tank', 'worldbreaker'],
    ['dps', 'crimsonDomain'],
    ['subDps', 'singularity'],
    ['subDps', 'explosion'],
    ['healer', 'zenith'],
  ] as const)('of the %s hurts the boss for all of its damage: %s', (role, kind) => {
    const { duel, cast, lost } = ready(role);
    cast(kind);
    duel.run(steps(specials[kind].lasts));
    expect(lost()).toBeCloseTo(specials[kind].damage);
    const blows = blowsOf(kind);
    expect(blows.reduce((sum, { damage }) => sum + damage, 0)).toBeCloseTo(specials[kind].damage);
  });

  it('that cuts the sky does more for every crack', () => {
    const { duel, cast, lost } = ready('dps');
    duel.warden.cracks = 5;
    cast('skycleave');
    duel.run(steps(specials.skycleave.lasts));
    const { damage, damagePerCrack } = specials.skycleave;
    expect(lost()).toBeCloseTo(damage + 5 * damagePerCrack);
    expect(duel.warden.cracks).toBe(0);
  });

  it('that breaks the world leaves five cracks and a boss that reels', () => {
    const { duel, cast } = ready('tank');
    cast('worldbreaker');
    duel.run(steps(specials.worldbreaker.at) + 5);
    expect(duel.warden.cracks).toBe(5);
    expect(duel.warden.reelsUntil).toBeGreaterThan(duel.fight.time);
  });

  it('that stops the clock keeps the boss from doing anything', () => {
    const { duel, cast } = ready('tank');
    duel.fight.phases = [{ until: 0, round: 4, bigAttacks: [{ kind: 'slam', at: 3 }] }];
    duel.warden.swipeCooldown = 1;
    cast('stoppedClock');
    duel.run(steps(specials.stoppedClock.from) + 1);
    const { clock } = duel.fight;
    duel.run(steps(specials.stoppedClock.to - specials.stoppedClock.from) - 5);
    expect(duel.fight.clock).toBe(clock);
    expect(duel.fight.isStopped).toBe(true);
    expect(duel.warden.strikes).toEqual([]);
    duel.run(steps(4));
    expect(duel.fight.isStopped).toBe(false);
    expect(duel.fight.clock).toBeGreaterThan(clock);
  });

  it('that brings the wind of life gets everyone up and mends the ground', () => {
    const { duel, cast } = ready('healer');
    const friend = duel.addTeammate('dps', 9, 0);
    friend.health = 0;
    duel.health = 30;
    duel.fight.arena.holes.push({ id: 99, q: 0, r: 5, fallsAt: 0, growsAt: 1e9 });
    cast('lifewind');
    duel.run(steps(specials.lifewind.at) + 1);
    expect(friend.health).toBe(fullHealth(friend.seat));
    expect(duel.player.health).toBe(fullHealth(ROLES.indexOf('healer')));
    expect(duel.fight.arena.holes).toEqual([]);
  });

  it('goes through the shield of a phase that is changing, but never past its goal', () => {
    const { duel, cast } = ready('dps');
    duel.fight.phases = [{ until: 0.5, round: 1, bigAttacks: [] }, NOTHING];
    duel.warden.health = WHOLE / 2 + 1000;
    cast('crimsonDomain');
    duel.run(steps(specials.crimsonDomain.lasts));
    expect(duel.fight.phase).toBe(1);
    expect(duel.warden.health).toBeLessThanOrEqual(WHOLE / 2);
    expect(duel.warden.health).toBeGreaterThan(WHOLE / 2 - specials.crimsonDomain.damage);
    expect(WARDEN).toBe(0);
  });
});

describe('stand-ins', () => {
  it('use their special skills, and win sooner with them', () => {
    const play = () => {
      const { fight, run } = drill({ phase: 0, seed: 2, health: 40_000 });
      const seen = new Set<string>();
      run(200, () => {
        for (const { kind } of fight.spells) seen.add(kind);
      });
      return { seen, duration: fight.duration };
    };
    const withThem = play();
    const back = withoutSpecials();
    const without = play();
    back();
    expect(withThem.seen.size).toBeGreaterThan(3);
    expect(without.seen.size).toBe(0);
    expect(withThem.duration).toBeLessThan(without.duration);
  });
});
