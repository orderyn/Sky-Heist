import { describe, expect, it } from 'vitest';
import { STEP, steps, tuning } from '../tuning';
import type { Point } from './arena';
import { spotOf, WARDEN } from './combat';
import { Duel } from './duel';
import { standStill } from './player';
import type { Report } from './report';
import { fullHealth, type Role, ROLES } from './roles';

const { mostCracks, bulwark, breaker, volley, mend, revive, orbHealing } = tuning;
const FULL = tuning.bosses.warden.health;
const hit: Report = { type: 'hit', target: WARDEN, behind: false };
const lost = ({ warden }: Duel) => FULL - warden.health;

describe('the skill', () => {
  it.each(ROLES)('of the %s can be used again after its wait', (role) => {
    const duel = new Duel(1, role).calm();
    const wait = steps(tuning.roles[role].skillWait);
    const used = duel.run(2 * wait + 1, () => ({ skill: true })).filter(({ type }) => type === 'skill');
    expect(used.map(({ at }) => at)).toEqual([1, 1 + wait, 1 + 2 * wait]);
  });

  it.each(['dps', 'subDps'] as const)('of the %s is not used up when nothing is in reach', (role) => {
    const duel = new Duel(role === 'dps' ? 2.1 : 1, role).calm();
    const away = { skill: true, ...(role === 'subDps' && { aim: { x: 1, z: 0 } }) };
    expect(duel.run(1, () => away)).toMatchObject([{ type: 'outOfReach' }]);
    expect(duel.player.skillCooldown).toBe(0);
    expect(lost(duel)).toBe(0);
  });

  it('does nothing before and after a fight', () => {
    const duel = new Duel(1, 'healer').calm();
    duel.fight.outcome = 'waiting';
    expect(duel.run(10, () => ({ skill: true }))).toEqual([]);
  });
});

describe('cracks', () => {
  it('come from the sub-DPS, one for each hit and three for a Volley, up to five', () => {
    const duel = new Duel(10, 'subDps').calm();
    duel.run(1, () => ({ attack: true }));
    expect(duel.warden.cracks).toBe(1);
    duel.run(1, () => ({ skill: true }));
    expect(duel.warden.cracks).toBe(1 + volley.cracks);
    duel.run(steps(5), () => ({ attack: true }));
    expect(duel.warden.cracks).toBe(mostCracks);
  });

  it('come from nobody else', () => {
    for (const role of ['tank', 'dps', 'healer'] as const) {
      const duel = new Duel(1, role).calm();
      duel.run(steps(3), () => ({ attack: true }));
      expect(duel.warden.cracks).toBe(0);
    }
  });

  it('are shattered by Breaker, for 100 damage each', () => {
    const duel = new Duel(1).calm();
    duel.warden.cracks = 5;
    duel.run(1, () => ({ skill: true }));
    expect(lost(duel)).toBe(breaker.damage + 5 * breaker.damagePerCrack);
    expect(duel.warden.cracks).toBe(0);
    expect(duel.fight.lastBreak).toEqual({ id: 1, seat: ROLES.indexOf('dps'), target: WARDEN, damage: 600 });
    duel.run(steps(tuning.roles.dps.skillWait), () => ({ skill: true }));
    expect(duel.fight.lastBreak).toMatchObject({ id: 2, damage: breaker.damage });
  });
});

describe('the DPS', () => {
  const fromBehind = (degrees: number, role: Role, action: 'attack' | 'skill') => {
    const duel = new Duel(1, role).calm();
    duel.warden.heading = Math.PI + (degrees * Math.PI) / 180;
    duel.run(1, () => ({ [action]: true }));
    return lost(duel);
  };

  it('does half as much damage again from behind', () => {
    const { damage } = tuning.roles.dps;
    expect(fromBehind(0, 'dps', 'attack')).toBe(damage * 1.5);
    expect(fromBehind(59, 'dps', 'attack')).toBe(damage * 1.5);
    expect(fromBehind(61, 'dps', 'attack')).toBe(damage);
    expect(fromBehind(0, 'dps', 'skill')).toBe(breaker.damage * 1.5);
  });

  it('is the only one who does', () => {
    for (const role of ['tank', 'subDps', 'healer'] as const) {
      expect(fromBehind(0, role, 'attack')).toBe(tuning.roles[role].damage);
    }
  });
});

describe('Bulwark', () => {
  /** What a swipe does to someone in this place while a tank at (5, 0) holds up the shield. */
  const behindShield = (x: number, z: number, facing = { x: -1, z: 0 }) => {
    const duel = new Duel(1, 'healer').calm();
    Object.assign(duel.player.position, { x, z });
    const tank = duel.addTeammate('tank', 5, 0);
    Object.assign(tank, { facing, bulwarkLeft: 10 });
    const rock = duel.attackIn('rock', 1);
    duel.run(1);
    return rock.result;
  };

  it('shelters the people behind it, and nobody else', () => {
    expect(behindShield(6, 0)).toBe('blocked');
    expect(behindShield(9, 3)).toBe('blocked');
    // In front of it, beside it, and on the other side of the Warden.
    expect(behindShield(3.6, 0)).toBe('hurt');
    expect(behindShield(5, 4)).toBe('hurt');
    expect(behindShield(-6, 0)).toBe('hurt');
  });

  it('has to face the Warden', () => {
    expect(behindShield(6, 0, { x: 1, z: 0 })).toBe('hurt');
    expect(behindShield(6, 0, { x: 0, z: 1 })).toBe('hurt');
  });

  it('takes every hit on the tank for up to 5 s, without an attack from them', () => {
    const duel = new Duel(1, 'tank').calm();
    const attacks = [10, 100, steps(bulwark.duration), steps(bulwark.duration) + 1].map((delay) =>
      duel.attackIn('swipe', delay),
    );
    const events = duel.run(steps(bulwark.duration), (i) => ({ skill: i === 0, attack: true }));
    expect(events.map(({ type }) => type)).toEqual(['skill', 'blocked', 'blocked', 'blocked']);
    expect(duel.run(1, () => ({ attack: true }))).toMatchObject([{ type: 'attacked' }, { type: 'hurt' }]);
    expect(attacks.map(({ result }) => result)).toEqual(['blocked', 'blocked', 'blocked', 'hurt']);
  });

  it('comes down early for a parry, or when the skill is used again', () => {
    for (const action of ['parry', 'skill']) {
      const duel = new Duel(1, 'tank').calm();
      duel.run(20, (i) => ({ skill: i === 0, ...(i === 19 && { [action]: true }) }));
      expect(duel.player.bulwarkLeft).toBe(0);
    }
  });
});

describe('the healer', () => {
  it('heals the teammate who is hurt the most with every hit', () => {
    const duel = new Duel(5, 'healer').calm();
    const tank = duel.addTeammate('tank', 5, 5);
    const dps = duel.addTeammate('dps', -5, 5);
    const down = duel.addTeammate('subDps', -9, 5);
    tank.health = 90;
    dps.health = 50;
    down.health = 0;
    duel.health = 10;
    duel.run(1, () => ({ attack: true }));
    // 90 of 200 is a smaller share than 50 of 100.
    expect([tank.health, dps.health, down.health]).toEqual([90 + orbHealing, 50, 0]);
    expect(duel.player.health).toBe(10);
    dps.health = 20;
    duel.run(steps(0.5), () => ({ attack: true }));
    expect(dps.health).toBe(20 + orbHealing);
  });

  it('puts a circle on the ground that heals everyone in it for 5 s', () => {
    const duel = new Duel(5, 'healer').calm();
    const { x } = duel.player.position;
    const near = duel.addTeammate('tank', x + mend.radius - 0.1, 4);
    const far = duel.addTeammate('dps', x - mend.radius - 0.1, 4);
    near.health = far.health = 20;
    duel.run(1, () => ({ skill: true, aim: { x: 0, z: 1 }, aimDistance: 4 }));
    expect(duel.fight.circles).toMatchObject([{ x, z: 4 }]);
    duel.run(steps(mend.duration + 1));
    expect(near.health).toBeCloseTo(20 + mend.healingPerSecond * mend.duration, 0);
    expect(far.health).toBe(20);
    expect(duel.fight.circles).toEqual([]);
  });

  it('never heals past full', () => {
    const duel = new Duel(5, 'healer').calm();
    const tank = duel.addTeammate('tank', duel.player.position.x - 3, 0);
    tank.health = 199;
    duel.run(steps(1), () => ({ skill: true, aimDistance: 3 }));
    expect(tank.health).toBe(fullHealth(tank.seat));
  });

  describe('places the circle', () => {
    const at = (x: number, z: number) => ({ position: { x, z } });
    const spot = (aimDistance: number, aim: Point, ...teammates: { position: Point }[]) =>
      spotOf({ x: 9, z: 0 }, { ...standStill(aim), aimDistance }, teammates);
    const across = { x: 0, z: 1 };
    const inward = { x: -1, z: 0 };

    it('where they point, up to 8 m away', () => {
      expect(spot(3, across)).toEqual({ x: 9, z: 3 });
      expect(spot(0, across)).toEqual({ x: 9, z: 0 });
      expect(spot(Infinity, across)).toEqual({ x: 9, z: mend.distance });
    });

    it('in front of the Warden rather than under it', () => {
      const { x } = spot(Infinity, inward);
      expect(x).toBeCloseTo(tuning.warden.radius + tuning.body.radius);
    });

    it('on a teammate on the far side of the Warden too', () => {
      const from = { x: 4, z: 0 };
      const tank = at(-3.3, 0.2);
      const pointAt = (aimDistance: number) =>
        spotOf(from, { ...standStill(inward), aimDistance }, [tank]);
      expect(pointAt(7.3)).toEqual(tank.position);
      expect(pointAt(Infinity)).toEqual(tank.position);
      expect(pointAt(1).x).toBeGreaterThan(tuning.warden.radius);
    });

    it('on the teammate they look at', () => {
      expect(spot(Infinity, inward, at(4, 0.3), at(7, 1))).toEqual({ x: 4, z: 0.3 });
      expect(spot(4, inward, at(4, 0.3))).toEqual({ x: 4, z: 0.3 });
      // Not one who is far from that spot, out of reach or off to the side.
      expect(spot(0, inward, at(4, 0.3))).toEqual({ x: 9, z: 0 });
      expect(spot(Infinity, across, at(9, mend.distance + 0.5))).toEqual({ x: 9, z: mend.distance });
      expect(spot(4, across, at(7, 4))).toEqual({ x: 9, z: 4 });
    });
  });
});

describe('someone who is down', () => {
  const timeToRevive = (helper: Role, distance: number) => {
    const duel = new Duel(5, helper).calm();
    const { x } = duel.player.position;
    const down = duel.addTeammate(helper === 'dps' ? 'tank' : 'dps', x + distance, 0);
    down.health = 0;
    for (let i = 1; i <= steps(5); i++) {
      duel.run(1);
      if (down.health > 0) return { seconds: i * STEP, health: down.health / fullHealth(down.seat) };
    }
    return undefined;
  };

  it('is back up with half their health once a teammate has been beside them for 3 s', () => {
    for (const helper of ['tank', 'dps', 'subDps'] as const) {
      expect(timeToRevive(helper, revive.reach - 0.01)).toEqual({ seconds: revive.time, health: 0.5 });
    }
    expect(timeToRevive('tank', revive.reach + 0.01)).toBeUndefined();
  });

  it('needs only half that time with the healer', () => {
    expect(timeToRevive('healer', 1)).toEqual({ seconds: revive.healerTime, health: 0.5 });
  });

  it('slips back when the teammate leaves', () => {
    const duel = new Duel(5, 'tank').calm();
    const down = duel.addTeammate('dps', duel.player.position.x + 1, 0);
    down.health = 0;
    duel.run(steps(2));
    expect(down.revival).toBeCloseTo(2 / 3);
    duel.player.position.z = 5;
    duel.run(steps(1));
    expect(down.revival).toBeCloseTo(1 / 3);
    duel.run(steps(2));
    expect(down.revival).toBe(0);
  });

  it('cannot be hit, or healed by a circle or an orb', () => {
    const duel = new Duel(5, 'healer').calm();
    const down = duel.addTeammate('dps', -8, 0);
    down.health = 0;
    duel.fight.circles.push({ id: 1, by: 3, follows: false, x: -8, z: 0, endsAt: 1e9 });
    duel.run(steps(2), () => ({ attack: true }));
    expect(down.health).toBe(0);
    duel.fight.settle(down, hit);
    expect(duel.fight.outcome).toBe('fighting');
  });
});
