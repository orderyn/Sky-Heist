import { describe, expect, it } from 'vitest';
import { scatter } from '../random';
import { STEP, steps, tuning } from '../tuning';
import { startingPlace, tilesApart, worldToGrid } from './arena';
import { Fight, type Fighter } from './fight';
import { createPlayer } from './player';
import { fullHealth, type Role, ROLES, roleIn } from './roles';
import { StandIn } from './stand-in';
import { type AttackResult, createWarden, distanceFromWarden, isBehind, isRed, type StrikeKind } from './warden';

/** A fight of four stand-ins, or of three when one role does nothing. */
function fightOf({ without, seed = 1 }: { without?: Role; seed?: number } = {}) {
  const fighters = ROLES.map(
    (role, seat): Fighter => ({
      ...createPlayer(startingPlace(seat), role),
      seat,
      revival: 0,
      playedBy: role === without ? 'person' : 'standIn',
    }),
  );
  const warden = createWarden(tuning.phase.wardenHealth, startingPlace(0), scatter(seed));
  const fight = new Fight(0, warden, fighters);
  fight.outcome = 'fighting';
  const standIns = fighters.flatMap(({ seat }) =>
    roleIn(seat) === without ? [] : [new StandIn(fight, seat)],
  );
  const run = (seconds: number, eachStep = () => {}) => {
    for (let i = 0; i < steps(seconds) && fight.outcome === 'fighting'; i++) {
      for (const standIn of standIns) standIn.step();
      fight.step();
      eachStep();
    }
  };
  const of = (role: Role) => fighters[ROLES.indexOf(role)]!;
  return { fight, warden, fighters, run, of };
}

describe('stand-ins', () => {
  it('beat the first phase by themselves in about the time of the design doc, and never fall', () => {
    for (const seed of [1, 2, 3, 4]) {
      const { fight, fighters, run } = fightOf({ seed });
      let lowest = 0;
      run(300, () => {
        lowest = Math.min(lowest, ...fighters.map(({ position }) => position.y));
      });
      expect(fight.outcome).toBe('won');
      expect(fight.duration * STEP).toBeGreaterThan(75);
      expect(fight.duration * STEP).toBeLessThan(120);
      expect(lowest).toBe(0);
    }
  });

  it('keep to their places: the tank in front, the DPS behind, the others out of reach of swipes', () => {
    const { warden, run, of } = fightOf();
    run(4);
    const count = { front: 0, behind: 0, far: 0, all: 0 };
    run(40, () => {
      count.all += 1;
      const { x, z } = of('tank').position;
      if (Math.cos(Math.atan2(z, x) - warden.heading) > 0.8) count.front += 1;
      if (isBehind(of('dps').position, warden.heading)) count.behind += 1;
      const { reach } = tuning.warden.swipe;
      if ([of('subDps'), of('healer')].every((one) => distanceFromWarden(one.position) > reach)) {
        count.far += 1;
      }
    });
    for (const share of ['front', 'behind', 'far'] as const) {
      expect(count[share] / count.all, share).toBeGreaterThan(0.9);
    }
  });

  it('save Breaker for the cracks, and for the opening after a parried Slam', () => {
    const blows: { cracks: number; damage: number; at: number }[] = [];
    let openings = 0;
    for (const seed of [1, 2, 3]) {
      const { fight, warden, run } = fightOf({ seed });
      let cracks = 0;
      run(100, () => {
        const { lastBreak, duration } = fight;
        const count = blows.length;
        if (lastBreak && lastBreak.id === 1 + blows.filter(({ at }) => at > seed * 1e6).length) {
          blows.push({ cracks, damage: lastBreak.damage, at: seed * 1e6 + duration });
        }
        if (blows.length > count) expect(cracks).toBeGreaterThanOrEqual(4);
        cracks = warden.cracks;
      });
      openings += fight.slams.parried;
    }
    expect(openings).toBeGreaterThan(2);
    // From behind a Warden that reels, five cracks are worth 1350.
    const big = blows.filter(({ damage }) => damage >= 1125);
    expect(big.length).toBeGreaterThanOrEqual(openings - 1);
  });

  /** How the big attacks of one kind ended for each role. */
  const endings = (kind: StrikeKind, options: { without?: Role; seed?: number }, seconds = 100) => {
    const { warden, run } = fightOf(options);
    const all = new Map<number, (AttackResult | undefined)[]>();
    run(seconds, () => {
      for (const { id, kind: one, results } of warden.strikes) if (one === kind) all.set(id, results);
    });
    return (role: Role) => [...all.values()].map((results) => results[ROLES.indexOf(role)]);
  };

  it('get out of the way of a Slam, except for the tank, who parries about half', () => {
    const ends = [1, 2, 3, 4, 5, 6].map((seed) => endings('slam', { seed }));
    const tank = ends.flatMap((of) => of('tank'));
    expect(tank.length).toBeGreaterThan(12);
    expect(tank).not.toContain('avoided');
    const share = tank.filter((result) => result === 'parried').length / tank.length;
    expect(share).toBeGreaterThan(0.25);
    expect(share).toBeLessThan(0.75);

    // Without the tank, the fist comes down on the others.
    const alone = endings('slam', { without: 'tank' });
    for (const role of ['dps', 'subDps', 'healer'] as const) {
      expect(alone(role).length).toBeGreaterThan(2);
      expect(new Set(alone(role))).toEqual(new Set(['avoided']));
    }
  });

  it('take their Shockmarks to the edge, far from each other', () => {
    const { fight, warden, fighters, run } = fightOf();
    const { arena } = fight;
    let landed = 0;
    run(70, () => {
      const marks = warden.strikes.filter((one) => one.kind === 'mark' && one.landsAt === fight.time);
      for (const [i, one] of marks.entries()) {
        landed += 1;
        const lost = arena.tiles.filter((tile) => tilesApart(tile, one) <= tuning.patch.rings);
        expect(lost.length).toBeLessThanOrEqual(5);
        for (const other of marks.slice(i + 1)) expect(tilesApart(one, other)).toBeGreaterThan(2);
      }
      // Everyone is hit by their own and by nobody else's.
      for (const { position } of marks.length ? fighters : []) {
        const cell = worldToGrid(position.x, position.z);
        expect(marks.filter((one) => isRed(cell, 'mark', one))).toHaveLength(1);
      }
    });
    expect(landed).toBe(8);
  });

  it('bring back ground with Mend when nobody needs it more', () => {
    const { fight, warden, run, of } = fightOf({ without: 'dps' });
    warden.health = Infinity;
    fight.bigAttacks = [];
    of('dps').health = 0;
    of('dps').respawnLeft = 1e9;
    run(4);
    const hole = { id: 99, q: 4, r: 0, fallsAt: 0, growsAt: 1e9 };
    fight.arena.holes.push(hole);
    const seconds = () => {
      const from = fight.duration;
      while (fight.arena.holes.length > 0 && fight.duration < from + steps(60)) run(STEP);
      return (fight.duration - from) * STEP;
    };
    expect(seconds()).toBeLessThan(tuning.roles.healer.skillWait);
    expect(of('healer').position.y).toBe(0);

    // Someone who is badly hurt comes first, also when they are too far away at first.
    run(tuning.roles.healer.skillWait);
    of('subDps').health = 10;
    fight.arena.holes.push(hole);
    run(2.5);
    const [circle] = fight.circles;
    const { x, z } = of('subDps').position;
    expect(Math.hypot(circle!.x - x, circle!.z - z)).toBeLessThan(tuning.mend.radius);
    expect(of('subDps').health).toBeGreaterThan(20);
    expect(fight.arena.holes).toHaveLength(1);
  });

  it('use every skill, and parry about half of the hits', () => {
    const { warden, run, of } = fightOf();
    const parried = new Map<number, boolean>();
    const used = new Set<Role>();
    run(90, () => {
      for (const { id, result } of warden.attacks) {
        if (result === 'parried' || result === 'hurt') parried.set(id, result === 'parried');
      }
      for (const role of ROLES) if (of(role).skillCooldown > 0) used.add(role);
    });
    expect(used.size).toBe(4);
    const share = [...parried.values()].filter(Boolean).length / parried.size;
    expect(share).toBeGreaterThan(0.3);
    expect(share).toBeLessThan(0.7);
  });

  it.each(ROLES)('get the %s back on their feet', (role) => {
    const { fight, run, of } = fightOf({ without: role });
    const { position } = of(role);
    // Close to the edge, where help could push them off.
    Object.assign(position, { x: 11, z: 0 });
    run(3);
    of(role).health = 0;
    run(9);
    expect(of(role).health).toBeGreaterThan(0);
    expect(of(role).position).toEqual({ x: 11, y: 0, z: 0 });
    expect(fight.outcome).toBe('fighting');
  });

  it('carry on from where a player was', () => {
    const { fight, fighters } = fightOf();
    const seat = ROLES.indexOf('healer');
    Object.assign(fighters[seat]!, { skillCooldown: 300, health: 12 });
    fighters[seat]!.position.x = 7;
    new StandIn(fight, seat).step();
    expect(fighters[seat]!).toMatchObject({ skillCooldown: 299, health: 12 });
    expect(fighters[seat]!.position.x).toBeCloseTo(7, 0);
    expect(fullHealth(seat)).toBe(100);
  });
});
