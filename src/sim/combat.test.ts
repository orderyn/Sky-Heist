import { describe, expect, it } from 'vitest';
import { steps, tuning } from '../tuning';
import { Arena, type Point } from './arena';
import { stepPlayer } from './combat';
import { Duel } from './duel';
import { createPlayer, standStill } from './player';

const direction = (degrees: number): Point => ({
  x: Math.cos((degrees * Math.PI) / 180),
  z: Math.sin((degrees * Math.PI) / 180),
});

describe('blade', () => {
  const { damage, interval, reach, lockOn } = tuning.attack;

  it('swings every 0.4 s for as long as the button is held', () => {
    const duel = new Duel(1).calm();
    const swings = duel.run(steps(interval) * 5, () => ({ attack: true }));
    expect(swings.map(({ type, at }) => [type, at])).toEqual(
      [0, 1, 2, 3, 4].map((i) => ['swing', 1 + i * steps(interval)]),
    );
    expect(duel.warden.health).toBe(tuning.untilRoles.wardenHealth - 5 * damage);
  });

  it('hits only within its reach', () => {
    for (const [distance, hit] of [
      [reach - 0.01, true],
      [reach + 0.01, false],
    ] as const) {
      const duel = new Duel(distance).calm();
      expect(duel.run(1, () => ({ attack: true }))).toMatchObject([{ type: 'swing', hit }]);
    }
  });

  it('locks on when the aim is within 10 degrees of the edge of the Warden', () => {
    const edge =
      (Math.asin(tuning.warden.radius / (tuning.warden.radius + reach)) * 180) / Math.PI;
    for (const side of [-1, 1]) {
      for (const [past, hit] of [
        [lockOn - 1, true],
        [lockOn + 1, false],
      ] as const) {
        const aim = direction(180 + side * (edge + past));
        const duel = new Duel(reach).calm();
        expect(duel.run(1, () => ({ attack: true, aim }))).toMatchObject([{ hit }]);
      }
    }
  });
});

describe('parry', () => {
  const window = steps(tuning.parry.window);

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
        player: { health: tuning.health },
      });
    }
  });

  it('cancels nothing when it is pressed too early or too late, and says which', () => {
    expect(pressBefore(window).events).toMatchObject([
      { type: 'missed' },
      { type: 'hurt', early: true },
    ]);
    expect(pressBefore(-1).types).toEqual(['hurt', 'late']);
    expect(pressBefore(window).player.health).toBeLessThan(tuning.health);
  });

  it('leaves the player stuck for half a second when it cancels nothing', () => {
    const duel = new Duel(1).calm();
    const everything = { move: { x: 0, z: 1 }, attack: true, jump: true, dash: true, parry: true };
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
    const full = tuning.untilRoles.wardenHealth;
    const { returnTime, returnDamage } = tuning.warden.rock;
    expect(duel.run(10, (i) => ({ parry: i === 5 }))).toMatchObject([{ type: 'parried' }]);
    duel.run(steps(returnTime) - 1);
    expect(duel.warden.health).toBe(full);
    duel.run(1);
    expect(duel.warden.health).toBe(full - returnDamage);
    duel.run(60);
    expect(duel.warden.health).toBe(full - returnDamage);
  });
});

it('keeps players from standing inside each other', () => {
  const arena = new Arena({ firstRing: 0, lastRing: 9, core: 0 });
  const [left, right] = [createPlayer({ x: -4, z: 0 }), createPlayer({ x: -1, z: 0 })];
  const closest = 2 * tuning.body.radius;
  const walk = (player: typeof left, other: typeof left, x: number) =>
    stepPlayer(
      player,
      { ...standStill({ x: 1, z: 0 }), move: { x, z: 0 } },
      { time: 1, arena, attacks: [], teammates: [other.position], fighting: false },
    );
  for (let i = 0; i < 60; i++) {
    walk(left, right, 1);
    walk(right, left, 0);
  }
  // Someone who walks into a teammate pushes them along, and may sink in a little.
  expect(right.position.x).toBeGreaterThan(0);
  expect(right.position.x - left.position.x).toBeGreaterThan(closest * 0.8);
});
