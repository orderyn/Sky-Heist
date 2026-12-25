import { describe, expect, it } from 'vitest';
import { scatter } from '../random';
import { STEP, steps, tuning } from '../tuning';
import { WARDEN } from './combat';
import { Duel, NOTHING } from './duel';
import { Fight, type Fighter } from './fight';
import { createPlayer } from './player';
import { fullHealth, type Role, ROLES, roleIn } from './roles';
import { type AttackKind, createWarden } from './warden';

const DPS_HEALTH = tuning.roles.dps.health;

describe('the Warden', () => {
  /** One player and a Warden without big attacks. */
  const plainDuel = (distance: number) => {
    const duel = new Duel(distance);
    duel.fight.phases = [NOTHING];
    return duel;
  };
  /** Keeps the player alive so that a long run can be watched. */
  const endure = (duel: Duel, seconds: number) => {
    const landings: { kind: AttackKind; at: number }[] = [];
    for (let i = 0; i < steps(seconds); i++) {
      duel.health = DPS_HEALTH;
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
    const landings = endure(plainDuel(1), 120);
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
    const duel = plainDuel(1);
    const known = new Set<number>();
    for (let i = 0; i < steps(60); i++) {
      duel.health = DPS_HEALTH;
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
      expect(duel.player.health).toBe(health - damage);
    }
  });

  it('cannot swipe someone out of reach, who still has to watch for rocks', () => {
    const outOfReach = tuning.warden.swipe.reach + 0.1;
    const duel = new Duel(outOfReach).calm();
    const swipe = duel.attackIn('swipe', 1);
    expect(duel.run(5)).toMatchObject([{ type: 'avoided' }]);
    expect(swipe.result).toBe('avoided');
    expect(duel.player.health).toBe(DPS_HEALTH);

    const kinds = new Set(endure(plainDuel(outOfReach), 20).map(({ kind }) => kind));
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

/** Four players, or fewer, who do nothing by themselves. */
const fighterAt = (role: Role, x: number, z: number): Fighter => ({
  ...createPlayer({ x, z }, role),
  seat: ROLES.indexOf(role),
  revival: 0,
  guardUntil: 0,
  playedBy: 'person',
});

function teamFight(...fighters: Fighter[]) {
  const warden = createWarden(1e9, { x: 1, z: 0 }, scatter(7));
  const fight = new Fight(0, warden, fighters);
  fight.outcome = 'fighting';
  fight.phases = [NOTHING];
  const run = (seconds: number, eachStep = () => {}) => {
    for (let i = 0; i < steps(seconds); i++) {
      fight.step();
      for (const one of fighters) if (one.health > 0) one.health = fullHealth(one.seat);
      eachStep();
    }
  };
  return { fight, warden, run };
}

describe('a team', () => {
  const targetsOf = (kind: AttackKind, { warden, run }: ReturnType<typeof teamFight>, seconds: number) => {
    const targets = new Map<number, Role>();
    run(seconds, () => {
      for (const { id, kind: one, target } of warden.attacks) {
        if (one === kind) targets.set(id, roleIn(target));
      }
    });
    return [...targets.values()];
  };

  it('is watched one at a time, starting with the nearest', () => {
    const [near, far] = [fighterAt('dps', 4, 0), fighterAt('tank', -6, 0)];
    const { warden, run } = teamFight(near, far);
    run(1);
    expect(Math.cos(warden.heading)).toBeCloseTo(1);
    near.health = 0;
    run(2);
    expect(Math.cos(warden.heading)).toBeCloseTo(-1);
  });

  it('does not make the Warden dither between two players who are equally near', () => {
    const [left, right] = [fighterAt('dps', 4, 0), fighterAt('subDps', -4, 0)];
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

  it('gets rocks thrown at everyone but the tank, by chance', () => {
    const fighters = ROLES.map((role, seat) => fighterAt(role, 8 - seat, 3 * seat));
    const targets = targetsOf('rock', teamFight(...fighters), 400);
    for (const role of ['dps', 'subDps', 'healer'] as const) {
      const share = targets.filter((target) => target === role).length / targets.length;
      expect(share).toBeGreaterThan(0.2);
      expect(share).toBeLessThan(0.5);
    }
    expect(targets).not.toContain('tank');
    const alone = teamFight(fighterAt('tank', 9, 0));
    expect(targetsOf('rock', alone, 20)).toContain('tank');
  });

  it('is safe from the Warden while nobody plays', () => {
    const [here, gone] = [fighterAt('dps', 8, 0), fighterAt('subDps', 4, 0)];
    gone.playedBy = 'nobody';
    const team = teamFight(here, gone);
    expect(new Set(targetsOf('rock', team, 30))).toEqual(new Set(['dps']));
    expect(targetsOf('swipe', team, 30)).toEqual([]);
  });

  it('loses once all of them are down', () => {
    const fighters = ROLES.map((role, seat) => fighterAt(role, 8, 3 * seat));
    const { fight, run } = teamFight(...fighters);
    for (const one of fighters.slice(1)) one.health = 0;
    run(0.5);
    expect(fight.outcome).toBe('fighting');
    fighters[0]!.health = 0;
    run(0.1);
    expect(fight.outcome).toBe('lost');
  });
});

describe('the Warden’s attention', () => {
  const lookingAt = ({ warden }: ReturnType<typeof teamFight>, { position: { x, z } }: Fighter) =>
    Math.cos(warden.heading - Math.atan2(z, x));

  it('stays on the tank for 4 s after each of their hits', () => {
    const [tank, dps] = [fighterAt('tank', -5, 0), fighterAt('dps', 4, 0)];
    const team = teamFight(tank, dps);
    // It would finish a swipe that is under way before it looks elsewhere.
    team.warden.swipeCooldown = Infinity;
    team.run(1);
    expect(lookingAt(team, dps)).toBeCloseTo(1);
    team.fight.settle(dps, { type: 'hit', target: WARDEN, behind: false });
    team.run(0.5);
    expect(lookingAt(team, dps)).toBeCloseTo(1);

    team.fight.settle(tank, { type: 'hit', target: WARDEN, behind: false });
    team.run(2);
    expect(lookingAt(team, tank)).toBeCloseTo(1);
    team.run(1.9);
    expect(lookingAt(team, tank)).toBeCloseTo(1);
    team.run(2);
    expect(lookingAt(team, dps)).toBeCloseTo(1);
  });

  it('stays on the tank for as long as the Bulwark is up', () => {
    const [tank, dps] = [fighterAt('tank', -5, 0), fighterAt('dps', 4, 0)];
    const team = teamFight(tank, dps);
    tank.bulwarkLeft = 1;
    team.warden.swipeCooldown = Infinity;
    team.run(10);
    expect(lookingAt(team, tank)).toBeCloseTo(1);
  });
});

describe('health', () => {
  it('drops by 30 in a fall, and someone alone is back where they started after 3 s', () => {
    const duel = new Duel(10);
    const { player, warden } = duel;
    const outward = () => ({ move: { x: 1, z: 0 } });
    let events = duel.run(1, outward);
    while (!events.length) events = duel.run(1, outward);
    expect(events).toMatchObject([{ type: 'fell' }]);
    expect(player.health).toBe(DPS_HEALTH - tuning.fall.damage);

    warden.attacks = [];
    const wait = steps(tuning.fall.respawnDelay);
    expect(duel.run(wait - 1, outward)).toEqual([]);
    expect(warden.attacks).toEqual([]);
    expect(duel.run(1)).toMatchObject([{ type: 'returned' }]);
    // This is the middle of the tile that they started on.
    expect(player.position).toEqual({ x: 12, y: 0, z: 0 });
    expect(player.health).toBe(DPS_HEALTH - tuning.fall.damage);
  });

  it('loses the fight at zero, from a hit or from a fall', () => {
    const hit = new Duel(1).calm();
    hit.health = 10;
    hit.attackIn('swipe', 1);
    const events = hit.run(60, () => ({ attack: true }));
    expect(events.map(({ type }) => type)).toEqual(['attacked', 'hurt', 'lost']);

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
    fight.phases = [{ ...tuning.bosses.warden.phases[0]!, until: 0 }];
    while (!warden.attacks.length) duel.run(1);
    warden.health = tuning.roles.dps.damage;
    const last = duel.run(1, () => ({ attack: true }));
    expect(last.map(({ type }) => type)).toEqual(['attacked', 'won']);
    expect(warden.attacks).toMatchObject([{ result: 'avoided' }]);

    const { duration } = fight;
    const { health } = duel.player;
    expect(duel.run(steps(10))).toEqual([]);
    expect(warden.attacks).toEqual([]);
    expect(duel.player.health).toBe(health);
    expect(fight.duration).toBe(duration);
  });

  it('comes when nobody is left standing, and calls off the same', () => {
    const duel = new Duel(1).calm();
    duel.health = 10;
    duel.attackIn('swipe', 10);
    const rock = duel.attackIn('rock', 46);
    const events = duel.run(60);
    expect(events.map(({ type }) => type)).toEqual(['hurt', 'lost']);
    expect(rock.result).toBe('avoided');
    expect(duel.fight.duration).toBe(10);
  });

  it('gives up on an attack that nobody answers, and does not hold it against anyone', () => {
    const { fight, warden } = new Duel(1).calm();
    warden.attacks.push({ id: 1, kind: 'swipe', target: 0, startsAt: 0, landsAt: 10 });
    for (let i = 0; i < 10 + steps(1); i++) fight.step();
    expect(warden.attacks[0]!.result).toBeUndefined();
    fight.step();
    expect(warden.attacks[0]!.result).toBe('avoided');
    expect(fight.fighters[0]!.health).toBe(DPS_HEALTH);
  });
});
