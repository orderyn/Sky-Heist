import { describe, expect, it } from 'vitest';
import { scatter } from '../random';
import { STEP, steps, tuning } from '../tuning';
import { startingPlace } from './arena';
import { Fight, type Fighter } from './fight';
import { createPlayer } from './player';
import { fullHealth, type Role, ROLES, roleIn } from './roles';
import { StandIn } from './stand-in';
import { createWarden, distanceFromWarden, isBehind } from './warden';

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
  const warden = createWarden(tuning.untilPhases.wardenHealth, startingPlace(0), scatter(seed));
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
  it('beat the Warden by themselves, and never fall off', () => {
    for (const seed of [1, 2, 3]) {
      const { fight, fighters, run } = fightOf({ seed });
      let lowest = 0;
      run(300, () => {
        lowest = Math.min(lowest, ...fighters.map(({ position }) => position.y));
      });
      expect(fight.outcome).toBe('won');
      expect(fight.duration * STEP).toBeGreaterThan(90);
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

  it('save Breaker for the cracks', () => {
    const { fight, warden, run } = fightOf();
    const shattered: number[] = [];
    let cracks = 0;
    let last = 0;
    run(60, () => {
      if (fight.lastBreak && fight.lastBreak.id !== last) {
        last = fight.lastBreak.id;
        shattered.push(cracks);
      }
      cracks = warden.cracks;
    });
    expect(shattered.length).toBeGreaterThanOrEqual(5);
    expect(Math.min(...shattered)).toBeGreaterThanOrEqual(4);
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
