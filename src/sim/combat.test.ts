import { describe, expect, it } from 'vitest';
import { steps, tuning } from '../tuning';
import { Arena, type Point } from './arena';
import { stepPlayer, WARDEN } from './combat';
import { Duel } from './duel';
import { createPlayer, standStill } from './player';
import { ROLES } from './roles';

const FULL = tuning.bosses.warden.health;

const direction = (degrees: number): Point => ({
  x: Math.cos((degrees * Math.PI) / 180),
  z: Math.sin((degrees * Math.PI) / 180),
});

/** What the first attack of a duel hits, if anything. */
const targetOf = (duel: Duel, aim = direction(180)) => {
  const [event] = duel.calm().run(1, () => ({ attack: true, aim }));
  if (event?.type !== 'attacked') throw new Error('there was no attack');
  return event.target;
};

describe('attacks', () => {
  it.each(ROLES)('of the %s come as fast as in the design doc, for as long as the button is held', (role) => {
    const { interval, damage } = tuning.roles[role];
    const duel = new Duel(1, role).calm();
    const attacks = duel.run(steps(interval) * 5, () => ({ attack: true }));
    expect(attacks.map(({ type, at }) => [type, at])).toEqual(
      [0, 1, 2, 3, 4].map((i) => ['attacked', 1 + i * steps(interval)]),
    );
    expect(duel.warden.health).toBe(FULL - 5 * damage);
  });

  it.each(ROLES)('of the %s hit only within their reach', (role) => {
    const { reach } = tuning.roles[role];
    for (const [distance, target] of [
      [reach - 0.01, WARDEN],
      [reach + 0.01, undefined],
    ] as const) {
      expect(targetOf(new Duel(distance, role))).toBe(target);
    }
  });

  it('lock on when the aim is within 10 degrees of the edge of the Warden', () => {
    const { reach } = tuning.roles.dps;
    const edge =
      (Math.asin(tuning.warden.radius / (tuning.warden.radius + reach)) * 180) / Math.PI;
    for (const side of [-1, 1]) {
      for (const [past, target] of [
        [tuning.lockOn - 1, WARDEN],
        [tuning.lockOn + 1, undefined],
      ] as const) {
        const aim = direction(180 + side * (edge + past));
        expect(targetOf(new Duel(reach), aim)).toBe(target);
      }
    }
  });
});

describe('parry', () => {
  const window = steps(tuning.roles.dps.parryWindow);

  /** What a swipe does when parry is pressed this many steps before it lands. */
  const pressBefore = (early: number) => {
    const duel = new Duel(1).calm();
    duel.attackIn('swipe', 30);
    const events = duel.run(35, (i) => ({ parry: i === 29 - early }));
    return { types: events.map(({ type }) => type), events, player: duel.player };
  };

  it('cancels a hit that lands within 0.2 s of the press', () => {
    for (let early = 0; early < window; early++) {
      expect(pressBefore(early)).toMatchObject({
        types: ['parried'],
        player: { health: tuning.roles.dps.health },
      });
    }
  });

  it('cancels nothing when it is pressed too early or too late, and says which', () => {
    expect(pressBefore(window).events).toMatchObject([
      { type: 'missed' },
      { type: 'hurt', early: true },
    ]);
    expect(pressBefore(-1).types).toEqual(['hurt', 'late']);
    expect(pressBefore(window).player.health).toBeLessThan(tuning.roles.dps.health);
  });

  it('gives the tank more time', () => {
    for (const [role, early, result] of [
      ['tank', 17, 'parried'],
      ['tank', 18, 'hurt'],
      ['healer', 12, 'hurt'],
    ] as const) {
      const duel = new Duel(1, role).calm();
      const swipe = duel.attackIn('swipe', 30);
      duel.run(30, (i) => ({ parry: i === 29 - early }));
      expect(swipe.result).toBe(result);
    }
  });

  it('leaves the player stuck for half a second when it cancels nothing', () => {
    const duel = new Duel(1).calm();
    const buttons = { attack: true, skill: true, jump: true, dash: true, parry: true };
    const everything = { move: { x: 0, z: 1 }, ...buttons };
    expect(duel.run(window, (i) => ({ parry: i === 0 }))).toMatchObject([{ type: 'missed' }]);
    expect(duel.run(steps(tuning.parry.missPenalty), () => everything)).toEqual([]);
    expect(duel.player.position).toMatchObject({ y: 0, z: 0 });
    duel.run(1, () => everything);
    expect(duel.player.position.z).toBeGreaterThan(0);
  });

  it('can be used again right after a success', () => {
    const duel = new Duel(1).calm();
    duel.attackIn('swipe', 10);
    duel.attackIn('swipe', 14);
    const events = duel.run(60, (i) => ({ parry: i === 8 || i === 11 }));
    expect(events.map(({ type }) => type)).toEqual(['parried', 'parried']);
  });

  it('cancels one hit, not two', () => {
    const duel = new Duel(1).calm();
    duel.attackIn('swipe', 10);
    duel.attackIn('swipe', 12);
    const events = duel.run(20, (i) => ({ parry: i === 8 }));
    expect(events.map(({ type }) => type)).toEqual(['parried', 'hurt']);
  });

  it('sends a rock back at the Warden', () => {
    const duel = new Duel(6).calm();
    duel.attackIn('rock', 10);
    const { returnTime, returnDamage } = tuning.warden.rock;
    expect(duel.run(10, (i) => ({ parry: i === 5 }))).toMatchObject([{ type: 'parried' }]);
    duel.run(steps(returnTime) - 1);
    expect(duel.warden.health).toBe(FULL);
    duel.run(1);
    expect(duel.warden.health).toBe(FULL - returnDamage);
    duel.run(60);
    expect(duel.warden.health).toBe(FULL - returnDamage);
  });
});

describe('two players', () => {
  const arena = new Arena({ firstRing: 0, lastRing: 9, core: 0 });
  /** One walks into the other for a second. */
  const meet = (health: number) => {
    const around = { time: 1, arena, heading: 0, attacks: [], fighting: false, power: 1, shielded: false, freed: false };
    const left = createPlayer({ x: -4, z: 0 }, 'tank');
    const right = { ...createPlayer({ x: -1, z: 0 }, 'dps'), health };
    const walk = (player: typeof left, teammates: (typeof left)[], x: number) =>
      stepPlayer(
        player,
        { ...standStill({ x: 1, z: 0 }), move: { x, z: 0 } },
        { ...around, teammates },
      );
    for (let i = 0; i < 60; i++) {
      walk(left, health > 0 ? [right] : [], 1);
      walk(right, [left], 0);
    }
    return { left, right };
  };

  it('cannot stand inside each other', () => {
    const { left, right } = meet(100);
    // Someone who walks into a teammate pushes them along, and may sink in a little.
    expect(right.position.x).toBeGreaterThan(0);
    expect(right.position.x - left.position.x).toBeGreaterThan(2 * tuning.body.radius * 0.8);
  });

  it('do not push each other along when one is down', () => {
    expect(meet(0).right.position.x).toBe(-1);
  });
});

describe('help for whoever plays with their fingers', () => {
  const { lockOn, parryBonus } = tuning.touch;

  it('turns them to what they nearly aim at', () => {
    const { reach } = tuning.roles.dps;
    const edge = (Math.asin(tuning.warden.radius / (tuning.warden.radius + reach)) * 180) / Math.PI;
    for (const [past, target] of [
      [lockOn - 1, WARDEN],
      [lockOn + 1, undefined],
    ] as const) {
      const duel = new Duel(reach).calm();
      const [event] = duel.run(1, () => ({ attack: true, aim: direction(180 + edge + past), helped: true }));
      expect(event).toMatchObject({ type: 'attacked' });
      expect((event as { target?: number }).target).toBe(target);
      // Others draw their attack along the way they face.
      if (target === WARDEN) expect(duel.player.facing.x).toBeCloseTo(-1);
    }
  });

  it('gives them longer to parry', () => {
    const window = steps(tuning.roles.dps.parryWindow + parryBonus);
    for (const [early, result] of [
      [window - 1, 'parried'],
      [window, 'hurt'],
    ] as const) {
      const duel = new Duel(1).calm();
      const swipe = duel.attackIn('swipe', 60);
      duel.run(60, (i) => ({ parry: i === 59 - early, helped: true }));
      expect(swipe.result).toBe(result);
    }
  });

  it('leaves the circle of a healer where they point', () => {
    const duel = new Duel(6, 'healer').calm();
    const aim = direction(150);
    const [event] = duel.run(1, () => ({ skill: true, aim, aimDistance: 3, helped: true }));
    const { x, z } = duel.player.position;
    expect(event).toMatchObject({ type: 'skill' });
    const { spot } = event as { spot: Point };
    expect([spot.x, spot.z]).toEqual([expect.closeTo(x + 3 * aim.x), expect.closeTo(z + 3 * aim.z)]);
  });
});
