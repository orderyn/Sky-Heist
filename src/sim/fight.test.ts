import { describe, expect, it } from 'vitest';
import { STEP, steps, tuning } from '../tuning';
import type { Point } from './arena';
import { createSoloFight, type Fight, type FightEvent } from './fight';
import { type Actions, createPlayer, standStill } from './player';
import type { AttackKind } from './warden';

const TO_WARDEN = { x: -1, z: 0 };
const act = (actions: Partial<Actions> = {}): Actions => ({
  ...standStill(TO_WARDEN),
  ...actions,
});

/** A fight with the player standing this far from the edge of the Warden's body. */
function fightAt(distance: number) {
  const fight = createSoloFight();
  const player = fight.players[0]!;
  player.position.x = tuning.warden.radius + distance;
  player.position.z = 0;
  return { fight, player, warden: fight.warden };
}

/** The same, with a Warden that starts no attacks of its own. */
function calmFightAt(distance: number) {
  const calm = fightAt(distance);
  calm.warden.swipeCooldown = calm.warden.rockCooldown = Infinity;
  const attackIn = (kind: AttackKind, delay: number) => {
    const { fight, player, warden } = calm;
    const landsAt = fight.time + delay;
    warden.attacks.push({ kind, target: player, startsAt: fight.time, landsAt });
  };
  return { ...calm, attackIn };
}

/** Runs steps and returns everything that happened. */
function run(fight: Fight, count: number, actions: (step: number) => Partial<Actions> = () => ({})) {
  const events: (FightEvent & { at: number })[] = [];
  for (let i = 0; i < count; i++) {
    fight.step([act(actions(i))]);
    events.push(...fight.events.map((event) => ({ ...event, at: fight.time })));
  }
  return events;
}

const direction = (degrees: number): Point => ({
  x: Math.cos((degrees * Math.PI) / 180),
  z: Math.sin((degrees * Math.PI) / 180),
});

describe('blade', () => {
  const { damage, interval, reach, lockOn } = tuning.attack;

  it('swings every 0.4 s for as long as the button is held', () => {
    const { fight, warden } = calmFightAt(1);
    const swings = run(fight, steps(interval) * 5, () => ({ attack: true }));
    expect(swings.map(({ type, at }) => [type, at])).toEqual(
      [0, 1, 2, 3, 4].map((i) => ['swing', 1 + i * steps(interval)]),
    );
    expect(warden.health).toBe(tuning.solo.wardenHealth - 5 * damage);
  });

  it('hits only within its reach', () => {
    for (const [distance, hit] of [
      [reach - 0.01, true],
      [reach + 0.01, false],
    ] as const) {
      const { fight } = calmFightAt(distance);
      expect(run(fight, 1, () => ({ attack: true }))).toMatchObject([{ type: 'swing', hit }]);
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
        const { fight } = calmFightAt(reach);
        const aim = direction(180 + side * (edge + past));
        expect(run(fight, 1, () => ({ attack: true, aim }))).toMatchObject([{ hit }]);
      }
    }
  });
});

describe('parry', () => {
  const window = steps(tuning.parry.window);

  /** What a swipe does when parry is pressed this many steps before it lands. */
  const pressBefore = (early: number) => {
    const { fight, player, attackIn } = calmFightAt(1);
    attackIn('swipe', 30);
    const events = run(fight, 35, (i) => ({ parry: i === 29 - early }));
    return { types: events.map(({ type }) => type), events, player };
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
    const { fight, player } = calmFightAt(1);
    const everything = { move: { x: 0, z: 1 }, attack: true, jump: true, dash: true, parry: true };
    expect(run(fight, window, (i) => ({ parry: i === 0 }))).toMatchObject([{ type: 'missed' }]);
    const events = run(fight, steps(tuning.parry.missPenalty), () => everything);
    expect(events).toEqual([]);
    expect(player.position).toMatchObject({ y: 0, z: 0 });
    run(fight, 1, () => everything);
    expect(player.position.z).toBeGreaterThan(0);
  });

  it('can be used again right after a success', () => {
    const { fight, attackIn } = calmFightAt(1);
    attackIn('swipe', 10);
    attackIn('swipe', 14);
    const events = run(fight, 60, (i) => ({ parry: i === 8 || i === 11 }));
    expect(events.map(({ type }) => type)).toEqual(['parried', 'parried']);
  });

  it('cancels one hit, not two', () => {
    const { fight, attackIn } = calmFightAt(1);
    attackIn('swipe', 10);
    attackIn('swipe', 12);
    const events = run(fight, 20, (i) => ({ parry: i === 8 }));
    expect(events.map(({ type }) => type)).toEqual(['parried', 'hurt']);
  });

  it('sends a rock back at the Warden', () => {
    const { fight, warden, attackIn } = calmFightAt(6);
    attackIn('rock', 10);
    const events = run(fight, 60, (i) => ({ parry: i === 5 }));
    const { returnTime, returnDamage } = tuning.warden.rock;
    expect(events).toMatchObject([
      { type: 'parried', kind: 'rock', at: 10 },
      { type: 'rockReturned', at: 10 + steps(returnTime) },
    ]);
    expect(warden.health).toBe(tuning.solo.wardenHealth - returnDamage);
  });
});

describe('the Warden', () => {
  /** Keeps the player alive so that a long run can be watched. */
  const endure = (fight: Fight, seconds: number) => {
    const landings: { kind: AttackKind; at: number }[] = [];
    for (let i = 0; i < steps(seconds); i++) {
      fight.players[0]!.health = tuning.health;
      fight.step([act()]);
      for (const { kind, landsAt } of fight.warden.attacks) {
        if (landsAt === fight.time) landings.push({ kind, at: landsAt });
      }
    }
    return landings;
  };
  const gaps = (landings: { at: number }[]) =>
    landings.slice(1).map(({ at }, i) => (at - landings[i]!.at) * STEP);

  it('swipes every 2.5 s and throws a rock every 4 s, up to a short wait to space them out', () => {
    const { fight } = fightAt(1);
    const landings = endure(fight, 120);
    for (const [kind, interval] of [
      ['swipe', tuning.warden.swipe.interval],
      ['rock', tuning.warden.rock.interval],
    ] as const) {
      const between = gaps(landings.filter((landing) => landing.kind === kind));
      const average = between.reduce((a, b) => a + b) / between.length;
      expect(Math.min(...between)).toBeGreaterThanOrEqual(interval - 1e-9);
      expect(average).toBeLessThan(interval * 1.15);
    }
    expect(Math.min(...gaps(landings))).toBeGreaterThanOrEqual(tuning.warden.spacing - 1e-9);
  });

  it('warns of every attack at least 0.8 s before it lands', () => {
    const { fight } = fightAt(1);
    for (let i = 0; i < steps(60); i++) {
      fight.players[0]!.health = tuning.health;
      fight.step([act()]);
      for (const { startsAt, landsAt } of fight.warden.attacks) {
        expect(landsAt - startsAt).toBeGreaterThanOrEqual(steps(tuning.warden.warning));
      }
    }
  });

  it('deals the damage in the design doc', () => {
    for (const [kind, damage] of [
      ['swipe', 20],
      ['rock', 15],
    ] as const) {
      const { fight, player, attackIn } = calmFightAt(1);
      attackIn(kind, 1);
      run(fight, 1);
      expect(player.health).toBe(tuning.health - damage);
    }
  });

  it('cannot swipe someone out of reach, who still has to watch for rocks', () => {
    const { fight, attackIn } = calmFightAt(tuning.warden.swipe.reach + 0.1);
    attackIn('swipe', 1);
    expect(run(fight, 5)).toEqual([]);
    expect(fight.tally.swipe.total).toBe(0);

    const kinds = new Set(endure(fightAt(tuning.warden.swipe.reach + 0.1).fight, 20).map((a) => a.kind));
    expect([...kinds]).toEqual(['rock']);
  });

  it('takes half a second for a sixth of a full turn', () => {
    const { fight, player, warden } = calmFightAt(3);
    const { x } = player.position;
    player.position.x = x * Math.cos(Math.PI / 3);
    player.position.z = x * Math.sin(Math.PI / 3);
    run(fight, steps(0.5) - 1);
    expect(warden.heading).toBeLessThan(Math.PI / 3 - 0.01);
    run(fight, 1);
    expect(warden.heading).toBeCloseTo(Math.PI / 3);
  });

  it('turns the short way round', () => {
    const { fight, player, warden } = calmFightAt(3);
    warden.heading = 3;
    player.position.x = 6 * Math.cos(-3);
    player.position.z = 6 * Math.sin(-3);
    run(fight, 5);
    expect(warden.heading).toBeGreaterThan(3);
  });

  it('watches the nearest player', () => {
    const { fight, player, warden } = calmFightAt(6);
    fight.players.push(createPlayer({ x: -6, z: 0 }));
    run(fight, steps(2));
    expect(Math.cos(warden.heading)).toBeCloseTo(-1);
    fight.players[1]!.health = 0;
    run(fight, steps(2));
    expect(Math.cos(warden.heading)).toBeCloseTo(1);
    expect(player.health).toBe(tuning.health);
  });
});

describe('health', () => {
  it('comes back slowly while playing alone, and never past full', () => {
    const { fight, player } = calmFightAt(6);
    player.health = 50;
    run(fight, steps(2));
    expect(player.health).toBeCloseTo(50 + 2 * tuning.solo.healing);
    run(fight, steps(60));
    expect(player.health).toBe(tuning.health);
  });

  it('drops by 30 in a fall, and the player is back at their start after 3 s', () => {
    const { fight, player, warden } = fightAt(10);
    const outward = { move: { x: 1, z: 0 } };
    let events: ReturnType<typeof run> = [];
    while (!events.length) events = run(fight, 1, () => outward);
    expect(events).toMatchObject([{ type: 'fell' }]);
    expect(player.health).toBe(tuning.health - tuning.fall.damage);

    warden.attacks = [];
    const wait = steps(tuning.fall.respawnDelay);
    expect(run(fight, wait - 1, () => outward)).toEqual([]);
    expect(warden.attacks).toEqual([]);
    expect(run(fight, 1)).toMatchObject([{ type: 'returned' }]);
    expect(player.position).toEqual({ ...player.spawn, y: 0 });
    expect(player.health).toBe(tuning.health - tuning.fall.damage);
  });

  it('loses the fight at zero, from a hit or from a fall', () => {
    const { fight, player, attackIn } = calmFightAt(1);
    player.health = 10;
    attackIn('swipe', 1);
    expect(run(fight, 60, () => ({ attack: true })).map(({ type }) => type)).toEqual([
      'swing',
      'hurt',
      'lost',
    ]);
    expect(fight.outcome).toBe('lost');

    const fall = calmFightAt(10);
    fall.player.health = tuning.fall.damage - 5;
    const events = run(fall.fight, 200, () => ({ move: { x: 1, z: 0 } }));
    expect(events.map(({ type }) => type)).toEqual(['fell', 'lost']);
  });
});

describe('the end', () => {
  it('comes when the Warden has no health left, and calls off what it had started', () => {
    const { fight, player, warden } = fightAt(1);
    while (!warden.attacks.length) run(fight, 1);
    warden.health = tuning.attack.damage;
    const lasted = fight.time + 1;
    const last = run(fight, 1, () => ({ attack: true }));
    expect(last.map(({ type }) => type)).toEqual(['swing', 'won']);
    expect(warden.attacks).toMatchObject([{ result: 'missed' }]);

    const { health } = player;
    expect(run(fight, steps(10))).toEqual([]);
    expect(warden.attacks).toHaveLength(1);
    expect(player.health).toBe(health);
    expect(fight.duration).toBe(lasted);
  });

  it('comes when nobody is left standing, and attacks under way land on nobody', () => {
    const { fight, player, warden, attackIn } = calmFightAt(1);
    player.health = 10;
    attackIn('swipe', 10);
    attackIn('rock', 46);
    expect(run(fight, 60).map(({ type }) => type)).toEqual(['hurt', 'lost']);
    expect(warden.attacks).toMatchObject([
      { kind: 'swipe', result: 'hurt' },
      { kind: 'rock', result: 'missed' },
    ]);
    expect(fight.tally.rock.total).toBe(0);
    expect(fight.duration).toBe(10);
  });
});

it('keeps players from standing inside each other', () => {
  const { fight, player } = calmFightAt(3);
  const other = createPlayer({ x: player.position.x + 2, z: 0 });
  fight.players.push(other);
  run(fight, 60, () => ({ move: { x: 1, z: 0 } }));
  const gap = other.position.x - player.position.x;
  expect(gap).toBeGreaterThanOrEqual(2 * tuning.body.radius - 1e-9);
});
