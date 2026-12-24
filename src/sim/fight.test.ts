import { describe, expect, it } from 'vitest';
import { scatter } from '../random';
import { STEP, steps, tuning } from '../tuning';
import { Duel } from './duel';
import { Fight, type Fighter } from './fight';
import { createPlayer } from './player';
import { type AttackKind, createWarden } from './warden';

describe('the Warden', () => {
  /** Keeps the player alive so that a long run can be watched. */
  const endure = (duel: Duel, seconds: number) => {
    const landings: { kind: AttackKind; at: number }[] = [];
    for (let i = 0; i < steps(seconds); i++) {
      duel.health = tuning.health;
      duel.run(1);
      for (const { kind, landsAt } of duel.warden.attacks) {
        if (landsAt === duel.fight.time) landings.push({ kind, at: landsAt });
      }
      if (duel.fight.outcome === 'lost') throw new Error('the player should have lived');
    }
    return landings;
  };
  const gaps = (landings: { at: number }[]) =>
    landings.slice(1).map(({ at }, i) => (at - landings[i]!.at) * STEP);

  it('swipes every 2.5 s and throws a rock every 4 s, up to a short wait to space them out', () => {
    const landings = endure(new Duel(1), 120);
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

  it('settles on every attack 0.15 s before it starts, and warns 0.8 s before it lands', () => {
    const duel = new Duel(1);
    const known = new Set<number>();
    for (let i = 0; i < steps(60); i++) {
      duel.health = tuning.health;
      duel.run(1);
      for (const { id, startsAt, landsAt } of duel.warden.attacks) {
        if (known.has(id)) continue;
        known.add(id);
        expect(startsAt - duel.fight.time).toBe(steps(tuning.warden.notice));
        expect(landsAt - startsAt).toBeGreaterThanOrEqual(steps(tuning.warden.warning));
      }
    }
    expect(known.size).toBeGreaterThan(20);
  });

  it('deals the damage in the design doc', () => {
    for (const [kind, damage] of [
      ['swipe', 20],
      ['rock', 15],
    ] as const) {
      const duel = new Duel(1).calm();
      duel.attackIn(kind, 2);
      duel.run(1);
      const { health } = duel.player;
      duel.run(1);
      expect(duel.player.health).toBeCloseTo(health - damage, 0);
    }
  });

  it('cannot swipe someone out of reach, who still has to watch for rocks', () => {
    const outOfReach = tuning.warden.swipe.reach + 0.1;
    const duel = new Duel(outOfReach).calm();
    const swipe = duel.attackIn('swipe', 1);
    expect(duel.run(5)).toMatchObject([{ type: 'avoided' }]);
    expect(swipe.result).toBe('avoided');
    expect(duel.player.health).toBe(tuning.health);

    const kinds = new Set(endure(new Duel(outOfReach), 20).map(({ kind }) => kind));
    expect([...kinds]).toEqual(['rock']);
  });

  it('takes half a second for a sixth of a full turn', () => {
    const { player, warden, run } = bound(new Duel(3).calm());
    const { x } = player.position;
    player.position.x = x * Math.cos(Math.PI / 3);
    player.position.z = x * Math.sin(Math.PI / 3);
    run(steps(0.5) - 1);
    expect(warden.heading).toBeLessThan(Math.PI / 3 - 0.01);
    run(1);
    expect(warden.heading).toBeCloseTo(Math.PI / 3);
  });

  it('turns the short way round', () => {
    const { player, warden, run } = bound(new Duel(3).calm());
    warden.heading = 3;
    player.position.x = 6 * Math.cos(-3);
    player.position.z = 6 * Math.sin(-3);
    run(5);
    expect(warden.heading).toBeGreaterThan(3);
  });
});

/** Lets a duel be taken apart. */
const bound = (duel: Duel) => ({
  player: duel.player,
  warden: duel.warden,
  run: (count: number) => duel.run(count),
});

describe('a team', () => {
  const fighterAt = (seat: number, x: number, z: number): Fighter => {
    const player = createPlayer({ x, z });
    return { ...player, seat, away: false, cutOff: false };
  };
  const teamFight = (...fighters: Fighter[]) => {
    const warden = createWarden(1e9, { x: 1, z: 0 }, scatter(7));
    const fight = new Fight(0, warden, fighters);
    fight.outcome = 'fighting';
    const run = (seconds: number, eachStep = () => {}) => {
      for (let i = 0; i < steps(seconds); i++) {
        fight.step();
        for (const fighter of fighters) if (fighter.health > 0) fighter.health = tuning.health;
        eachStep();
      }
    };
    return { fight, warden, run };
  };
  const targetsOf = (kind: AttackKind, { warden, run }: ReturnType<typeof teamFight>, seconds: number) => {
    const targets = new Map<number, number>();
    run(seconds, () => {
      for (const attack of warden.attacks) if (attack.kind === kind) targets.set(attack.id, attack.target);
    });
    return [...targets.values()];
  };

  it('is watched one at a time, starting with the nearest', () => {
    const [near, far] = [fighterAt(0, 4, 0), fighterAt(1, -6, 0)];
    const { warden, run } = teamFight(near, far);
    run(1);
    expect(Math.cos(warden.heading)).toBeCloseTo(1);
    near.health = 0;
    run(2);
    expect(Math.cos(warden.heading)).toBeCloseTo(-1);
  });

  it('does not make the Warden dither between two players who are equally near', () => {
    const [left, right] = [fighterAt(0, 4, 0), fighterAt(1, -4, 0)];
    const team = teamFight(left, right);
    let turns = 0;
    let last = team.warden.heading;
    let way = 0;
    team.run(10, () => {
      left.position.x = 4 + Math.random() * 0.1;
      right.position.x = -4 - Math.random() * 0.1;
      const now = Math.sign(team.warden.heading - last);
      if (now !== 0 && now !== way) turns += 1;
      if (now !== 0) way = now;
      last = team.warden.heading;
    });
    // It can turn to the other one after each of its swipes, and at no other time.
    expect(turns).toBeLessThanOrEqual(10 / tuning.warden.swipe.interval + 1);
  });

  it('gets rocks thrown at everyone in turn, by chance', () => {
    const fighters = [0, 1, 2, 3].map((seat) => fighterAt(seat, 8 - seat, 3 * seat));
    const targets = targetsOf('rock', teamFight(...fighters), 400);
    for (const { seat } of fighters) {
      const share = targets.filter((target) => target === seat).length / targets.length;
      expect(share).toBeGreaterThan(0.12);
      expect(share).toBeLessThan(0.4);
    }
  });

  it('is safe from the Warden while in a menu or cut off', () => {
    for (const absent of ['away', 'cutOff'] as const) {
      const [here, gone] = [fighterAt(0, 8, 0), fighterAt(1, 4, 0)];
      gone[absent] = true;
      const team = teamFight(here, gone);
      expect(new Set(targetsOf('rock', team, 30))).toEqual(new Set([0]));
      expect(targetsOf('swipe', team, 30)).toEqual([]);
    }
  });

  it('loses once nobody who is still connected can stand', () => {
    const [first, second] = [fighterAt(0, 8, 0), fighterAt(1, 6, 0)];
    const { fight, run } = teamFight(first, second);
    first.health = 0;
    second.away = true;
    run(1);
    expect(fight.outcome).toBe('fighting');
    second.cutOff = true;
    run(0.1);
    expect(fight.outcome).toBe('lost');
  });
});

describe('health', () => {
  it('comes back slowly while nobody can heal, and never past full', () => {
    const duel = new Duel(6).calm();
    duel.fight.settle(duel.fight.fighters[0]!, { type: 'fell' });
    duel.run(steps(2));
    const { healing } = tuning.untilRoles;
    expect(duel.player.health).toBeCloseTo(tuning.health - tuning.fall.damage + 2 * healing);
    duel.run(steps(60));
    expect(duel.player.health).toBe(tuning.health);
  });

  it('drops by 30 in a fall, and the player is back at their start after 3 s', () => {
    const duel = new Duel(10);
    const { player, warden } = duel;
    const outward = () => ({ move: { x: 1, z: 0 } });
    let events = duel.run(1, outward);
    while (!events.length) events = duel.run(1, outward);
    expect(events).toMatchObject([{ type: 'fell' }]);
    expect(player.health).toBe(tuning.health - tuning.fall.damage);

    warden.attacks = [];
    const wait = steps(tuning.fall.respawnDelay);
    expect(duel.run(wait - 1, outward)).toEqual([]);
    expect(warden.attacks).toEqual([]);
    expect(duel.run(1)).toMatchObject([{ type: 'returned' }]);
    expect(player.position).toEqual({ ...player.spawn, y: 0 });
    expect(player.health).toBeCloseTo(tuning.health - tuning.fall.damage, 0);
  });

  it('loses the fight at zero, from a hit or from a fall', () => {
    const hit = new Duel(1).calm();
    hit.health = 10;
    hit.attackIn('swipe', 1);
    const events = hit.run(60, () => ({ attack: true }));
    expect(events.map(({ type }) => type)).toEqual(['swing', 'hurt', 'lost']);

    const fall = new Duel(10).calm();
    const outward = () => ({ move: { x: 1, z: 0 } });
    while (fall.player.position.y >= 0) fall.run(1, outward);
    fall.health = tuning.fall.damage - 5;
    expect(fall.run(200, outward).map(({ type }) => type)).toEqual(['fell', 'lost']);
  });
});

describe('the end', () => {
  it('comes when the Warden has no health left, and calls off what it had started', () => {
    const duel = new Duel(1);
    const { warden, fight } = duel;
    while (!warden.attacks.length) duel.run(1);
    warden.health = tuning.attack.damage;
    const last = duel.run(1, () => ({ attack: true }));
    expect(last.map(({ type }) => type)).toEqual(['swing', 'won']);
    expect(warden.attacks).toMatchObject([{ result: 'avoided' }]);

    const { duration } = fight;
    const { health } = duel.player;
    expect(duel.run(steps(10))).toEqual([]);
    expect(warden.attacks).toEqual([]);
    expect(duel.player.health).toBe(health);
    expect(fight.duration).toBe(duration);
  });

  it('comes when nobody is left standing, and attacks under way land on nobody', () => {
    const duel = new Duel(1).calm();
    duel.health = 10;
    duel.attackIn('swipe', 10);
    duel.attackIn('rock', 46);
    const events = duel.run(60);
    expect(events.map(({ type }) => type)).toEqual(['hurt', 'lost', 'avoided']);
    expect(duel.fight.duration).toBe(10);
  });

  it('gives up on an attack that nobody answers, and does not hold it against anyone', () => {
    const { fight, warden } = new Duel(1).calm();
    warden.attacks.push({ id: 1, kind: 'swipe', target: 0, startsAt: 0, landsAt: 10 });
    for (let i = 0; i < 10 + steps(1); i++) fight.step();
    expect(warden.attacks[0]!.result).toBeUndefined();
    fight.step();
    expect(warden.attacks[0]!.result).toBe('avoided');
    expect(fight.fighters[0]!.health).toBe(tuning.health);
  });
});
