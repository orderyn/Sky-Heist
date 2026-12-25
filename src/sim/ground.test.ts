import { describe, expect, it } from 'vitest';
import { steps, tuning } from '../tuning';
import { type Cell, createArena, gridToWorld, tilesApart, worldToGrid } from './arena';
import { spotOf } from './combat';
import { Duel } from './duel';
import { standStill } from './player';
import { ROLES } from './roles';
import { attacksOn, cellAhead } from './warden';

const { slam, mark, reeling } = tuning.warden;
const { growsBackAfter } = tuning.patch;
const TANK = ROLES.indexOf('tank');
/** The middle of a Slam straight ahead of a Warden that faces along +x. */
const AHEAD: Cell = { q: 5, r: 0 };

const standsAt = (duel: Duel, { q, r }: Cell) => Boolean(duel.fight.arena.standing(q, r));
const cellOf = ({ player: { position } }: Duel) => worldToGrid(position.x, position.z);

describe('the order of big attacks', () => {
  /** When each big attack starts and lands, in seconds since the fight began. */
  const watch = (seconds: number) => {
    const duel = new Duel(1, 'tank');
    const seen = new Map<number, { kind: string; start: number; land: number; notice: number }>();
    const landings: number[] = [];
    for (let i = 0; i < steps(seconds); i++) {
      duel.health = 200;
      duel.run(1);
      const { time, warden } = duel.fight;
      for (const { id, kind, startsAt, landsAt } of warden.strikes) {
        if (seen.has(id)) continue;
        const [start, land] = [startsAt / 60, landsAt / 60];
        seen.set(id, { kind, start, land, notice: startsAt - time });
      }
      for (const { landsAt } of warden.attacks) if (landsAt === time) landings.push(time / 60);
    }
    return { strikes: [...seen.values()], landings };
  };

  it('is the one in the design doc, round after round', () => {
    const notice = steps(tuning.warden.notice);
    const { strikes } = watch(70);
    expect(strikes).toEqual([
      { kind: 'slam', start: 8, land: 9.6, notice },
      { kind: 'mark', start: 22.5, land: 26.5, notice },
      { kind: 'slam', start: 42.5, land: 44.1, notice },
      { kind: 'mark', start: 57, land: 61, notice },
    ]);
  });

  it('leaves no swipes and rocks to deal with at the same time', () => {
    const { strikes, landings } = watch(70);
    expect(landings.length).toBeGreaterThan(20);
    for (const { start, land } of strikes) {
      expect(landings.filter((at) => at >= start && at <= land)).toEqual([]);
    }
  });
});

describe('a Slam', () => {
  it('covers 37 tiles from the Warden nearly to the edge, in any direction it faces', () => {
    const { tiles } = createArena();
    for (let degree = 0; degree < 360; degree += 3) {
      const heading = (degree * Math.PI) / 180;
      const middle = cellAhead(heading, 5);
      expect(tiles.filter((tile) => tilesApart(tile, middle) <= slam.rings)).toHaveLength(37);
      const { x, z } = gridToWorld(middle.q, middle.r);
      expect(Math.cos(Math.atan2(z, x) - heading)).toBeGreaterThan(Math.cos(Math.PI / 20));
    }
  });

  it('keeps the way it goes once the tiles are red', () => {
    const duel = new Duel(3, 'tank');
    duel.warden.swipeCooldown = duel.warden.rockCooldown = Infinity;
    duel.run(steps(8));
    const [strike] = duel.warden.strikes;
    expect(strike).toMatchObject(AHEAD);
    Object.assign(duel.player.position, { x: -6, z: 0 });
    duel.run(steps(1.5));
    expect(strike).toMatchObject(AHEAD);
    expect(duel.warden.heading).toBeCloseTo(0);
    duel.run(steps(1.6));
    expect(Math.cos(duel.warden.heading)).toBeCloseTo(-1);
  });

  it('hits whoever is on the red tiles, and nobody else', () => {
    const on = new Duel(1, 'tank').calm();
    on.strikeIn('slam', 5, AHEAD);
    expect(on.run(5)).toMatchObject([{ type: 'hurt', at: 5, attack: { kind: 'slam', at: AHEAD } }]);
    expect(on.player.health).toBe(tuning.roles.tank.health - slam.damage);

    const off = new Duel(1, 'dps').calm();
    Object.assign(off.player.position, { x: 0, z: 4 });
    const strike = off.strikeIn('slam', 5, AHEAD);
    expect(off.run(5)).toMatchObject([{ type: 'avoided' }]);
    expect(strike.results[ROLES.indexOf('dps')]).toBe('avoided');
    expect(off.player.health).toBe(tuning.roles.dps.health);
  });

  it('that the tank parries makes the Warden reel for 4 s, and breaks nothing', () => {
    const duel = new Duel(1, 'tank');
    const { fight, warden } = duel;
    warden.swipeCooldown = warden.rockCooldown = 0;
    duel.strikeIn('slam', 10, AHEAD);
    expect(duel.run(10, (i) => ({ parry: i === 2 }))).toMatchObject([{ type: 'parried' }]);
    expect(fight.openings).toEqual({ won: 1, total: 1 });

    duel.player.position.x = -5;
    let calm = 0;
    while (warden.attacks.length === 0) {
      calm += 1;
      duel.run(1);
    }
    expect(calm).toBeCloseTo(steps(reeling.duration), -1);
    expect(fight.arena.holes).toEqual([]);
  });

  it('makes the Warden take half as much damage again while it reels', () => {
    const duel = new Duel(1, 'dps').calm();
    const { warden, fight } = duel;
    const { damage } = tuning.roles.dps;
    warden.reelsUntil = fight.time + steps(1);
    warden.heading = Math.PI;
    warden.cracks = 5;
    duel.run(1, () => ({ skill: true }));
    // The biggest hit in the design doc.
    expect(fight.lastBreak!.damage).toBe(1350);
    duel.run(1, () => ({ attack: true }));
    expect(warden.fullHealth - warden.health).toBe(1350 + damage * 1.5 * 1.5);
    duel.run(steps(2));
    const { health } = warden;
    warden.heading = Math.PI;
    duel.run(1, () => ({ attack: true }));
    expect(health - warden.health).toBe(damage * 1.5);
  });

  it('breaks the seven tiles in its middle half a second later in every other case', () => {
    const cases = [
      { role: 'tank', act: {}, result: 'hurt' },
      { role: 'tank', act: { skill: true }, result: 'blocked' },
      { role: 'dps', act: { parry: true }, result: 'parried' },
    ] as const;
    for (const { role, act, result } of cases) {
      const duel = new Duel(1, role).calm();
      const strike = duel.strikeIn('slam', 5, AHEAD);
      duel.run(5, (i) => (i === 0 ? act : {}));
      expect(strike.results[duel.fight.fighters[0]!.seat]).toBe(result);
      expect(duel.warden.reelsUntil).toBeUndefined();
      duel.run(steps(slam.fallsAfter) - 1);
      expect(standsAt(duel, AHEAD)).toBe(true);
      duel.run(1);
      const fallen = duel.fight.arena.tiles.filter((tile) => !standsAt(duel, tile));
      expect(fallen).toHaveLength(7);
      expect(fallen.every((tile) => tilesApart(tile, AHEAD) <= 1)).toBe(true);
      duel.run(steps(growsBackAfter) - 1);
      expect(standsAt(duel, AHEAD)).toBe(false);
      duel.run(1);
      expect(standsAt(duel, AHEAD)).toBe(true);
    }
  });

  it('is saved by a parry that the news of comes in late', () => {
    const { fight, warden } = new Duel(1, 'tank').calm();
    const strike = { id: 5, kind: 'slam', ...AHEAD, startsAt: 0, landsAt: 10, results: [] } as const;
    warden.strikes.push({ ...strike, results: [] });
    for (let i = 0; i < 10 + steps(slam.fallsAfter) - 1; i++) fight.step();
    expect(fight.arena.holes).toHaveLength(1);
    const report = { type: 'answer', attack: 5, kind: 'slam', result: 'parried' } as const;
    fight.settle(fight.fighters[0]!, report);
    fight.step();
    expect(fight.arena.holes).toEqual([]);
    expect(warden.reelsUntil).toBeGreaterThan(fight.time);
  });
});

describe('Shockmarks', () => {
  it('follow everyone who is standing', () => {
    const duel = new Duel(6, 'tank');
    const down = duel.addTeammate('dps', 0, 8);
    duel.addTeammate('healer', -8, 0);
    duel.warden.swipeCooldown = duel.warden.rockCooldown = Infinity;
    down.health = 0;
    duel.run(steps(24), () => ({ move: { x: 0, z: 0 } }));
    const marks = duel.warden.strikes.filter(({ kind }) => kind === 'mark');
    expect(marks.map(({ follows }) => follows)).toEqual([TANK, ROLES.indexOf('healer')]);
    for (let i = 0; i < steps(1); i++) {
      duel.run(1, () => ({ move: { x: 0, z: 1 } }));
      expect(marks[0]).toMatchObject(cellOf(duel));
    }
    expect(marks[1]).toMatchObject({ q: -4, r: 0 });
  });

  it('always hit the one they follow, with 30 damage that nothing stops', () => {
    for (const act of [{ parry: true }, { skill: true }, { jump: true }, { dash: true }]) {
      const duel = new Duel(5, 'tank').calm();
      duel.strikeIn('mark', 5, cellOf(duel), TANK);
      const events = duel.run(5, (i) => (i === 0 ? act : {}));
      expect(events).toContainEqual(expect.objectContaining({ type: 'hurt', early: false }));
      expect(duel.player.health).toBe(tuning.roles.tank.health - mark.damage);
    }
  });

  it('all count where they overlap', () => {
    const duel = new Duel(5, 'tank').calm();
    const { q, r } = cellOf(duel);
    duel.strikeIn('mark', 5, { q, r }, TANK);
    duel.strikeIn('mark', 5, { q: q + 1, r });
    duel.strikeIn('mark', 5, { q: q + 2, r });
    duel.run(5);
    expect(duel.player.health).toBe(tuning.roles.tank.health - 2 * mark.damage);
  });

  it('break the ground 2 s later, where the player says that it happened', () => {
    const { fight, warden } = new Duel(5, 'tank').calm();
    const [tank] = fight.fighters;
    warden.strikes.push({ id: 5, kind: 'mark', q: 4, r: 0, follows: TANK, startsAt: 0, landsAt: 10, results: [] });
    for (let i = 0; i < 20; i++) fight.step();
    const answer = { type: 'answer', attack: 5, kind: 'mark', result: 'hurt' } as const;
    fight.settle(tank!, { ...answer, at: { q: 5, r: 0 } });
    expect(fight.arena.holes).toMatchObject([{ q: 5, r: 0, fallsAt: 10 + steps(mark.fallsAfter) }]);
    // Someone else cannot move it.
    const other = { ...tank!, seat: 1 };
    fight.settle(other, { ...answer, at: { q: 0, r: 5 } });
    expect(fight.arena.holes).toMatchObject([{ q: 5, r: 0 }]);
  });
});

describe('a hole', () => {
  /** A player beside the Warden, and a hole that opens in five steps around the tile they stand on. */
  const overHole = (role = 'dps' as const) => {
    const duel = new Duel(5, role).calm();
    const { time } = duel.fight;
    const hole = { id: 1, ...cellOf(duel), fallsAt: time + 5, growsAt: time + 5 + steps(growsBackAfter) };
    duel.fight.arena.holes.push(hole);
    return { duel, hole };
  };

  it('lets people fall as the ground goes, for 30 damage', () => {
    const { duel } = overHole();
    duel.run(4);
    expect(duel.player.grounded).toBe(true);
    duel.run(1);
    expect(duel.player.grounded).toBe(false);
    expect(duel.run(steps(2))).toMatchObject([{ type: 'fell' }]);
    expect(duel.player.health).toBe(tuning.roles.dps.health - tuning.fall.damage);
  });

  it('is wider than a jump, but not than a jump with a dash', () => {
    for (const [dash, made] of [[false, false], [true, true]] as const) {
      const duel = new Duel(10, 'dps').calm();
      // Along the ring, across the middle of the hole.
      Object.assign(duel.player.position, { x: 8, z: -5.5 });
      duel.fight.arena.holes.push({ id: 1, ...AHEAD, fallsAt: 0, growsAt: 1e9 });
      const act = () => {
        const { z } = duel.player.position;
        return { move: { x: 0, z: 1 }, jump: z > -3.1, dash: dash && z > -1 };
      };
      for (let i = 0; i < 200 && duel.player.position.z < 3.2; i++) duel.run(1, act);
      expect(duel.player.position.y >= 0 && duel.player.position.z >= 3.2).toBe(made);
    }
  });

  it('is gone at once when a Mend lies on its middle, also before it opens', () => {
    for (const fallsAt of [-10, 1000]) {
      const duel = new Duel(5, 'healer').calm();
      const near = { id: 1, q: 4, r: 1, fallsAt, growsAt: 1e9 };
      const far = { id: 2, q: 0, r: -4, fallsAt, growsAt: 1e9 };
      duel.fight.arena.holes.push(near, far);
      const { x, z } = gridToWorld(4, 1);
      const { position } = duel.player;
      const aimDistance = Math.hypot(x - position.x, z - position.z);
      const aim = { x: (x - position.x) / aimDistance, z: (z - position.z) / aimDistance };
      duel.run(1, () => ({ skill: true, aim, aimDistance }));
      expect(duel.fight.arena.holes).toEqual([far]);
    }
  });

  it('draws the healer’s circle to its middle', () => {
    const hole = { id: 1, q: 4, r: 1, fallsAt: 0, growsAt: 1e9 };
    const { x, z } = gridToWorld(4, 1);
    const from = { x, z: z + 7 };
    const aim = { x: 0.05, z: -Math.sqrt(1 - 0.05 ** 2) };
    expect(spotOf(from, { ...standStill(aim), aimDistance: 6 }, [], [hole])).toEqual({ x, z });
    expect(spotOf(from, { ...standStill(aim), aimDistance: Infinity }, [], [hole])).toEqual({ x, z });
    expect(spotOf(from, { ...standStill(aim), aimDistance: 2 }, [], [hole]).z).toBeCloseTo(z + 5);
  });
});

describe('someone who fell', () => {
  it('comes back on solid ground near a teammate, away from red tiles', () => {
    const duel = new Duel(5, 'dps').calm();
    const { arena } = duel.fight;
    const healer = duel.addTeammate('healer', -8, 0);
    duel.addTeammate('tank', 0, -10);
    const at = worldToGrid(healer.position.x, healer.position.z);
    // The healer stands at the edge of a hole.
    arena.holes.push({ id: 1, q: at.q + 2, r: at.r, fallsAt: 0, growsAt: 1e9 });
    Object.assign(duel.player.position, { x: -9, z: 9, y: -7.99 });
    duel.player.grounded = false;
    expect(duel.run(5)).toMatchObject([{ type: 'fell' }]);
    duel.run(steps(tuning.fall.respawnDelay) - steps(1));
    const red = duel.strikeIn('slam', 200, { q: at.q - 1, r: at.r + 3 });
    expect(duel.run(steps(1) + 5)).toMatchObject([{ type: 'returned' }]);

    const { position } = duel.player;
    const cell = cellOf(duel);
    expect(Math.hypot(position.x - healer.position.x, position.z - healer.position.z)).toBeLessThan(3.5);
    expect(arena.holes.some((hole) => tilesApart(hole, cell) <= 1)).toBe(false);
    expect(tilesApart(cell, red)).toBeGreaterThan(slam.rings);
    expect(attacksOn(duel.warden, 1)).toHaveLength(1);
  });
});
