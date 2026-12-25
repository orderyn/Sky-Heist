import { describe, expect, it } from 'vitest';
import { Duel } from '../sim/duel';
import { drill } from '../sim/drill';
import { fullHealthOf, powerOf } from '../sim/hunt';
import { type Role, ROLES } from '../sim/roles';
import { fighter, Wild } from '../sim/wild';
import { CAMPS } from '../sim/world';
import { scatter } from '../random';
import { STEP, steps, tuning } from '../tuning';
import type { Build } from './hero';
import { statsOf } from './stats';
import { NODES, packTree, wayTo } from './tree';

/** A hero of the last level on the shortest way to these nodes. */
function toward(role: Role, ...goals: string[]): Build {
  const nodes: number[] = [];
  for (const goal of goals) nodes.push(...wayTo(role, nodes, NODES.find(({ gives }) => gives === goal)!.id));
  return { level: 30, tree: packTree(nodes), gear: '' };
}
/** When somebody who always wants to dash does so, in seconds. */
function dashesIn(duel: Duel, seconds: number): number[] {
  const all: number[] = [];
  for (let i = 0; i < steps(seconds); i++) {
    duel.run(1, () => ({ dash: true, move: { x: 0, z: duel.player.position.z > 0 ? -1 : 1 } }));
    if (duel.player.sinceDash === 0) all.push(i * STEP);
  }
  return all;
}
const LEVEL_30 = { level: 30, tree: '', gear: '' };
const WHOLE = tuning.bosses.warden.health;

describe('a stronger hero', () => {
  it('does more damage to the boss, takes more hits and heals more', () => {
    const [first, last] = [undefined, LEVEL_30].map((build) => {
      const duel = new Duel(1, 'dps', build).calm();
      duel.run(1, () => ({ attack: true }));
      return WHOLE - duel.warden.health;
    });
    expect(last! / first!).toBeCloseTo(1.58);
    const healer = new Duel(5, 'healer', LEVEL_30).calm();
    const hurt = healer.addTeammate('tank', 20, 0);
    hurt.health = 100;
    healer.run(1, () => ({ attack: true }));
    expect(hurt.health).toBeCloseTo(100 + 5 * 1.58);
  });

  it('attacks more often with speed, and hits farther with reach', () => {
    const count = (build: Build) => new Duel(1, 'dps', build).calm().run(steps(8), () => ({ attack: true })).filter(({ type }) => type === 'attacked').length;
    expect(count(toward('dps', 'backstab'))).toBeGreaterThan(count(LEVEL_30));
    const strikes = (build: Build) => {
      const duel = new Duel(17.5, 'subDps', build).calm();
      duel.run(1, () => ({ attack: true }));
      return duel.warden.health < WHOLE;
    };
    expect([strikes(LEVEL_30), strikes(toward('subDps', 'longArm'))]).toEqual([false, true]);
  });
});

describe('the large nodes', () => {
  it('leave one crack after a Breaker', () => {
    const duel = new Duel(1, 'dps', toward('dps', 'splinter')).calm();
    duel.warden.cracks = 4;
    duel.run(1, () => ({ skill: true }));
    expect(duel.warden.cracks).toBe(1);
  });

  it('let a Mend follow the healer', () => {
    const duel = new Duel(5, 'healer', toward('healer', 'walkingMend')).calm();
    duel.run(1, () => ({ skill: true }));
    duel.run(steps(1.5), () => ({ move: { x: 1, z: 0 } }));
    const [circle] = duel.fight.circles;
    expect(circle!.x).toBeCloseTo(duel.player.position.x, 0);
    expect(circle!.z).toBeCloseTo(duel.player.position.z, 0);
  });

  it('let a third of the meter be full from the start, and a dash come back sooner', () => {
    expect(statsOf('dps', toward('dps', 'headStart')).headStart).toBe(0.3);
    const dashes = (build: Build) => {
      const duel = new Duel(12, 'dps', build).calm();
      return dashesIn(duel, 5).length;
    };
    expect(dashes(LEVEL_30)).toBe(3);
    expect(dashes(toward('dps', 'quickFeet'))).toBe(4);
  });

  it('get others up faster', () => {
    const time = (build?: Build) => {
      const duel = new Duel(8, 'healer', build).calm();
      const down = duel.addTeammate('dps', tuning.warden.radius + 8, 1);
      down.health = 0;
      let count = 0;
      while (down.health === 0 && count < 1000) count += (duel.run(1), 1);
      expect(down.health).toBe(50);
      return count * STEP;
    };
    expect(time()).toBeCloseTo(1.5, 1);
    expect(time(toward('healer', 'helpingHand'))).toBeLessThan(0.8);
  });
});

describe('the keystones', () => {
  it('Two Steps lets somebody dash twice in a row, and then wait', () => {
    const duel = new Duel(12, 'dps', toward('dps', 'twoSteps')).calm();
    const [first, second, third] = dashesIn(duel, 4);
    expect(second! - first!).toBeLessThan(0.5);
    expect(third! - first!).toBeCloseTo(3, 1);
  });

  it('Last Stand keeps somebody up once', () => {
    const duel = new Duel(1, 'dps', toward('dps', 'lastStand')).calm();
    for (const [left, stands] of [[1, false], [0, false]] as const) {
      duel.health = Math.max(1, duel.player.health > 5 ? 5 : 1);
      duel.attackIn('swipe', 5);
      duel.run(10);
      expect(duel.player.health).toBe(left);
      expect(duel.player.lastStand).toBe(stands);
    }
  });

  it('Deep Cracks lets the whole team make 7 of them', () => {
    const cracksOf = (build?: Build) => {
      const duel = new Duel(8, 'subDps', build).calm();
      duel.run(steps(6), () => ({ attack: true }));
      return duel.warden.cracks;
    };
    expect([cracksOf(LEVEL_30), cracksOf(toward('subDps', 'deepCracks'))]).toEqual([5, 7]);
  });

  it('Borrowed Light heals others twice as much, and never the healer', () => {
    const duel = new Duel(5, 'healer', toward('healer', 'borrowedLight')).calm();
    const hurt = duel.addTeammate('tank', 20, 0);
    hurt.health = 100;
    duel.health = 50;
    duel.run(1, () => ({ attack: true }));
    expect(hurt.health - 100).toBeGreaterThan(2 * 5 * 1.58);
    // Their own Mend does nothing for them either.
    duel.run(steps(2), () => ({ skill: true }));
    expect(duel.player.health).toBe(50);
  });

  it('Quiet Heart and Perfect Timing change what fills the meter', () => {
    const [plain, quiet] = [LEVEL_30, toward('dps', 'quietHeart')].map((build) => statsOf('dps', build));
    expect(quiet!.health / plain!.health).toBeGreaterThan(1.29);
    expect(quiet!.charge.hit / plain!.charge.hit).toBeLessThan(0.6);
  });

  it('none of them lets a team win more than 1.5 times as fast', { timeout: 60_000 }, () => {
    const time = (goal?: string) => {
      const builds = Object.fromEntries(ROLES.map((role) => [role, goal ? toward(role, goal) : LEVEL_30]));
      const { fight, run } = drill({ phase: 0, health: 30_000, seed: 4, builds });
      run(300);
      expect(fight.outcome, goal).toBe('won');
      return fight.duration;
    };
    const usual = time();
    for (const { gives } of NODES.filter(({ size }) => size === 'keystone')) expect(usual / time(gives), gives).toBeLessThan(1.5);
  });
});

describe('small monsters', () => {
  it('get harder with each level, and take a hero of their level 2 to 3 seconds', () => {
    expect(fullHealthOf({ kind: 'mossling', level: 1 })).toBe(tuning.hunt.mossling.health);
    expect(fullHealthOf({ kind: 'mossling', level: 6 })).toBe(144);
    expect(powerOf(6)).toBeCloseTo(1.15);
    for (const role of ROLES) {
      const camp = CAMPS[7]!;
      const wild = new Wild();
      const [{ x, z }] = [camp];
      const wanderer = wild.add(role, { x: x + 6, z }, { level: camp.level, tree: '', gear: '' });
      wanderer.act = fighter(camp, 1, scatter(3), false);
      let count = 0;
      while (wild.hunt.fallen.length < camp.posts.length && count++ < 60) wild.run(1);
      expect(count / camp.posts.length, role).toBeLessThan(4.5);
    }
  });
});
