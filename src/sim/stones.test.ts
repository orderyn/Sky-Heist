import { describe, expect, it } from 'vitest';
import { STEP, steps, tuning } from '../tuning';
import {
  type Cell,
  createArena,
  gridToWorld,
  PILLARS,
  type Stone,
  type Tile,
  tilesApart,
  worldToGrid,
} from './arena';
import { targetsAhead, WARDEN } from './combat';
import { Duel, NOTHING } from './duel';
import type { Fighter } from './fight';
import { type Role, ROLES } from './roles';
import { attacksOn, isBehind, isRed, startStrike } from './warden';

const { pillars, grasp } = tuning.warden;
const NOTICE = steps(tuning.warden.notice);
const BLAST = NOTICE + steps(pillars.warning);
const [FIRST, SECOND, THIRD] = PILLARS as [Cell, Cell, Cell];

const placeOf = ({ q, r }: Cell) => gridToWorld(q, r);
const towards = ({ position }: { position: { x: number; z: number } }, to: { x: number; z: number }) => {
  const [x, z] = [to.x - position.x, to.z - position.z];
  const distance = Math.hypot(x, z);
  return { x: x / distance, z: z / distance };
};

/** A player who is about to deal with the pillars. */
const withPillars = (role: Role = 'dps') => {
  const duel = new Duel(6, role).calm();
  const { fight, warden, player } = duel;
  startStrike('pillars', warden, [], fight.arena, fight.time);
  const stones = () => fight.arena.stones;
  const go = (cell: Cell, x = 0, z = 0) => {
    const at = placeOf(cell);
    Object.assign(player.position, { x: at.x + x, y: 0, z: at.z + z });
  };
  /** Breaks one as the news of a hard enough hit would. */
  const crush = (index: number) => {
    const stone = stones()[index]!;
    stone.health = 1;
    fight.settle(fight.fighters[0]!, { type: 'hit', target: stone.id, behind: false });
    expect(stone.goneAt).toBe(fight.time);
  };
  return { duel, fight, warden, player, stones, go, crush };
};

describe('the pillars', () => {
  it('rise with 500 health each, and take the holes in the ground away', () => {
    const { duel, fight, stones } = withPillars();
    expect(stones()).toMatchObject(PILLARS.map((cell) => ({ kind: 'pillar', ...cell, health: 500 })));
    expect(fight.isShielded).toBe(false);
    fight.arena.holes.push({ id: 99, q: 0, r: 4, fallsAt: 0, growsAt: 1e9 });
    startStrike('pillars', duel.warden, [], fight.arena, fight.time);
    expect(fight.arena.holes).toEqual([]);
    duel.run(NOTICE);
    expect(fight.arena.standingStones).toHaveLength(3);
  });

  it('protect the Warden from all damage and cracks for as long as one stands', () => {
    const { duel, fight, warden, player, go, crush } = withPillars('subDps');
    warden.cracks = 2;
    duel.run(NOTICE);
    const { health } = warden;
    // From here, the Warden hides the last one.
    go({ q: -4, r: 4 });
    crush(0);
    crush(1);
    expect(fight.isShielded).toBe(true);
    const aim = towards(player, { x: 0, z: 0 });
    expect(duel.run(1, () => ({ attack: true, aim }))).toMatchObject([{ type: 'attacked', target: WARDEN }]);
    // Volley would be wasted, so it waits for something that it can crack.
    expect(duel.run(1, () => ({ skill: true, aim }))).toMatchObject([{ type: 'outOfReach' }]);
    fight.settle(fight.fighters[0]!, { type: 'skill', targets: [WARDEN], behind: false, spot: aim });
    expect(warden).toMatchObject({ health, cracks: 2 });
    crush(2);
    expect(fight.isShielded).toBe(false);
    duel.run(steps(0.5), () => ({ attack: true, aim }));
    expect(warden.health).toBeLessThan(health);
    expect(warden.cracks).toBe(3);
  });

  it('stand in the way', () => {
    const { duel, player, go } = withPillars();
    // Someone who is right where one comes up is moved aside, and not thrown.
    go(FIRST, 0.1, 0);
    let fastest = 0;
    let before = { ...player.position };
    for (let i = 0; i < NOTICE + steps(0.3); i++) {
      duel.run(1);
      fastest = Math.max(fastest, Math.hypot(player.position.x - before.x, player.position.z - before.z));
      before = { ...player.position };
    }
    const middle = placeOf(FIRST);
    const distance = () => Math.hypot(player.position.x - middle.x, player.position.z - middle.z);
    expect(distance()).toBeCloseTo(pillars.radius + tuning.body.radius);
    expect(fastest * tuning.stepsPerSecond).toBeLessThan(10);
    expect(player.grounded).toBe(true);
    // Nobody runs or dashes through.
    for (let i = 0; i < 60; i++) {
      duel.run(1, () => ({ move: towards(player, middle), dash: i === 10 }));
      expect(distance()).toBeGreaterThan(pillars.radius + tuning.body.radius - 0.01);
    }
  });

  it('are what an attack hits that is aimed at them, or past them at the Warden', () => {
    const { duel, fight, player, stones, go } = withPillars('subDps');
    duel.run(NOTICE);
    const at = (x: number, z: number) => targetsAhead(player.position, towards(player, { x, z }), 12, fight.arena, true);
    go({ q: 0, r: 5 });
    const [first, , third] = stones() as [Stone, Stone, Stone];
    expect(at(0, 0)).toEqual([first.id, WARDEN]);
    // From here the two others are to the left and right of the Warden.
    go({ q: 0, r: 4 }, 2.2, -1.4);
    expect(at(placeOf(THIRD).x, placeOf(THIRD).z)[0]).toBe(third.id);
    // The Warden hides the one on its other side.
    go({ q: 5, r: 0 });
    expect(at(placeOf(SECOND).x, placeOf(SECOND).z)).toEqual([WARDEN]);
  });

  it('take cracks and Breaker like the Warden does, but have no back to hit', () => {
    const { duel, fight, player, warden, stones, go } = withPillars('dps');
    duel.run(NOTICE);
    go(FIRST, 1, 1.8);
    warden.heading = Math.atan2(player.position.z, player.position.x) + Math.PI;
    expect(isBehind(player.position, warden.heading)).toBe(true);
    const aim = towards(player, placeOf(FIRST));
    const [first] = stones();
    first!.cracks = 2;
    warden.cracks = 5;
    duel.run(1, () => ({ attack: true, aim }));
    expect(first!.health).toBe(500 - 24);
    duel.run(1, () => ({ skill: true, aim }));
    expect(first).toMatchObject({ health: 500 - 24 - 300, cracks: 0 });
    expect(fight.lastBreak).toMatchObject({ target: first!.id, damage: 300 });
    expect(warden.cracks).toBe(5);
  });

  it('can take cracks two at a time from a Volley between them', () => {
    const { duel, warden, stones, player, go } = withPillars('subDps');
    duel.run(NOTICE);
    go({ q: 8, r: 0 });
    const aim = towards(player, { x: 0, z: 0 });
    expect(duel.run(1, () => ({ skill: true, aim }))).toMatchObject([{ type: 'skill' }]);
    expect(stones().map(({ cracks }) => cracks)).toEqual([3, 0, 3]);
    expect(warden.cracks).toBe(0);
  });

  describe('and their blast', () => {
    const safe = ({ fight, warden }: ReturnType<typeof withPillars>) => {
      const [strike] = warden.strikes;
      return createArena().tiles.filter((tile) => !isRed(tile, strike!, fight.arena));
    };

    it('leave five safe tiles behind each of them', () => {
      const set = withPillars();
      set.duel.run(NOTICE);
      expect(safe(set)).toHaveLength(15);
      for (const pillar of PILLARS) {
        const behind = [5, 6, 7, 8, 9].map((ring) => ({ q: (pillar.q / 4) * ring, r: (pillar.r / 4) * ring }));
        for (const cell of behind) expect(safe(set).some((tile) => tilesApart(tile, cell) === 0)).toBe(true);
      }
      set.crush(0);
      expect(safe(set)).toHaveLength(10);
    });

    /** What the blast does to someone in this place. */
    const blast = (place: Cell | Tile, act: (step: number) => object = () => ({}), role: Role = 'dps') => {
      const set = withPillars(role);
      set.go(place);
      const events = set.duel.run(BLAST, (i) => act(BLAST - i - 1));
      return { ...set, ending: events.at(-1)! };
    };

    it('hits everyone without cover for 90 damage after 8 s', () => {
      const open = blast({ q: 5, r: 0 });
      expect(open.ending).toMatchObject({ type: 'hurt', attack: { kind: 'pillars' }, at: BLAST });
      expect(open.player.health).toBe(10);
      const hidden = blast({ q: 0, r: 5 });
      expect(hidden.ending).toMatchObject({ type: 'avoided' });
      expect(hidden.player.health).toBe(100);
    });

    it('cannot be parried, but a Bulwark takes it for everyone behind it', () => {
      const parried = blast({ q: 5, r: 0 }, (left) => ({ parry: left === 5 }));
      expect(parried.ending).toMatchObject({ type: 'hurt', early: false });
      const tank = blast({ q: 5, r: 0 }, (left) => ({ skill: left === 20 }), 'tank');
      expect(tank.ending).toMatchObject({ type: 'blocked' });
      expect(tank.player.health).toBe(200);
    });

    it('halves what the pillars have left', () => {
      const { duel, fight, stones, go } = withPillars();
      go({ q: 0, r: 5 });
      duel.run(BLAST - 1);
      stones()[1]!.health = 120;
      duel.run(1);
      expect(stones().map(({ health }) => health)).toEqual([250, 60, 250]);
      expect(fight.isWaiting).toBe(true);
    });

    it('never comes if all three are broken before', () => {
      const { duel, fight, warden, crush } = withPillars();
      duel.run(BLAST - 10);
      for (const index of [0, 1, 2]) crush(index);
      expect(fight.isWaiting).toBe(false);
      expect(warden.strikes).toEqual([]);
      expect(duel.run(20)).toEqual([]);
      expect(duel.player.health).toBe(100);
    });
  });

  it('make the Warden reel for 8 s once all three are broken', () => {
    const { duel, fight, warden, stones, crush } = withPillars();
    duel.run(NOTICE);
    crush(2);
    duel.run(steps(pillars.growsBackAfter) - 1);
    crush(0);
    // The first one would grow back now, but the third falls on the same step.
    crush(1);
    const { time } = fight;
    expect(warden.reelsUntil).toBe(time + steps(8));
    // The screens still have to show how the last two broke.
    duel.run(steps(2));
    expect(stones()).toHaveLength(2);
    duel.run(1);
    expect(stones()).toEqual([]);
  });

  it('grow back 6 s after they broke, while another one stands', () => {
    const { duel, fight, stones, go, crush } = withPillars();
    go({ q: 0, r: 5 });
    duel.run(BLAST - steps(3));
    crush(1);
    crush(2);
    stones()[1]!.cracks = 5;
    duel.run(steps(6) - 1);
    expect(fight.arena.standingStones).toHaveLength(1);
    duel.run(1);
    // They came back after the blast, so they are no stronger than the one that went through it.
    expect(stones()).toMatchObject([{ health: 250 }, { health: 250, cracks: 0 }, { health: 250 }]);
    expect(fight.arena.standingStones).toHaveLength(3);

    const early = withPillars();
    early.duel.run(NOTICE);
    early.crush(1);
    early.duel.run(steps(6));
    expect(early.stones()[1]).toMatchObject({ health: 500 });
  });
});

describe('the clock of a phase', () => {
  it('waits until the pillars are broken, and counts on while the Warden reels', () => {
    const { duel, fight, go, crush } = withPillars();
    go({ q: 0, r: 5 });
    fight.phases = [{ until: 0, round: 100, bigAttacks: [{ kind: 'slam', at: 50 }] }];
    duel.run(BLAST);
    const { clock } = fight;
    expect(clock).toBe(BLAST - 1);
    duel.run(steps(9));
    expect(fight.clock).toBe(clock);
    for (const index of [0, 1, 2]) crush(index);
    duel.run(steps(8));
    expect(fight.clock).toBe(clock + steps(8));
  });

  it('waits while the hand holds someone', () => {
    const { duel, fight } = caught();
    const { clock } = fight;
    fight.phases = [{ until: 0, round: 100, bigAttacks: [{ kind: 'slam', at: 50 }] }];
    duel.run(steps(2));
    expect(fight.clock).toBe(clock);
  });
});

/** Someone about to be grabbed on the tile they stand on, together with a tank. */
const grab = (role: Role = 'dps') => {
  const duel = new Duel(5, role).calm();
  const { fight, warden, player } = duel;
  const tank = duel.addTeammate('tank', 0, -6);
  startStrike('grasp', warden, fight.fighters, fight.arena, fight.time);
  return { duel, fight, warden, player, tank };
};
const GRAB = NOTICE + steps(grasp.warning);

/** The same, but the hand has them. */
const caught = (role: Role = 'dps') => {
  const set = grab(role);
  set.duel.run(GRAB);
  const [hand] = set.fight.arena.stones;
  if (hand?.kind !== 'hand') throw new Error('nobody was caught');
  return { ...set, hand };
};

describe('the Grasp', () => {
  it('comes for any player but the tank', () => {
    const picked = new Set<number>();
    for (let i = 0; i < 60; i++) {
      const duel = new Duel(5, 'tank').calm();
      const { fight, warden } = duel;
      for (const role of ['dps', 'subDps', 'healer'] as const) duel.addTeammate(role, 0, 6);
      let next = (i % 20) / 20;
      warden.random = () => (next = (next + 0.37) % 1);
      startStrike('grasp', warden, fight.fighters, fight.arena, 0);
      picked.add(warden.strikes[0]!.follows!);
      expect(attacksOn(warden, warden.strikes[0]!.follows!)).toHaveLength(1);
      expect(attacksOn(warden, ROLES.indexOf('tank'))).toHaveLength(0);
    }
    expect(picked).toEqual(new Set([1, 2, 3]));
    const alone = new Duel(5, 'tank').calm();
    startStrike('grasp', alone.warden, alone.fight.fighters, alone.fight.arena, 0);
    expect(alone.warden.strikes).toEqual([]);
  });

  it('gets someone who stands, runs or jumps, 1 s after their tile starts to shake', () => {
    for (const act of [{}, { move: { x: 0, z: 1 } }, { jump: true, move: { x: 0, z: 1 } }]) {
      const { duel, fight, player } = grab();
      const events = duel.run(GRAB, () => act);
      expect(events).toMatchObject([{ type: 'hurt', attack: { kind: 'grasp' }, at: GRAB }]);
      const [hand] = fight.arena.stones;
      expect(hand).toMatchObject({ kind: 'hand', holds: 1, health: 240 });
      expect(player.health).toBeCloseTo(100, 0);
      // It has them in the middle of the tile that it came out of.
      expect(player.position).toEqual({ ...placeOf(hand!), y: 0 });
    }
  });

  it('misses someone who dashes at the last moment, but not any earlier', () => {
    const ends = (before: number) => {
      const { duel, player } = grab();
      duel.run(GRAB, (i) => ({ aim: { x: 0, z: 1 }, dash: i === GRAB - before - 1 }));
      return player.heldLeft === 0;
    };
    const window = steps(grasp.dodge);
    expect([0, 5, 10, window - 1].map(ends)).toEqual([true, true, true, true]);
    expect([window, 25, 40].map(ends)).toEqual([false, false, false]);
  });

  it('closes on the tile that a player has just dashed off, and under anyone it catches', () => {
    const run = (before: number) => {
      const { duel, warden, player } = grab();
      const [strike] = warden.strikes;
      const from = worldToGrid(player.position.x, player.position.z);
      duel.run(GRAB, (i) => ({ aim: { x: 0, z: 1 }, dash: i === GRAB - before - 1 }));
      return { moved: tilesApart(strike!, from), apart: tilesApart(strike!, worldToGrid(player.position.x, player.position.z)) };
    };
    const window = steps(grasp.dodge);
    for (const before of [window - 1, 10, 3]) expect(run(before).moved).toBe(0);
    expect(run(window - 1).apart).toBeGreaterThan(0);
    // This one started too early, so the tile went along.
    for (const before of [window, 25]) expect(run(before)).toMatchObject({ moved: 2, apart: 0 });
  });

  it('keeps hold of the player, who cannot do anything', () => {
    const { duel, player, hand } = caught();
    const place = { ...player.position };
    const all = { attack: true, skill: true, parry: true, jump: true, dash: true, move: { x: 1, z: 0 } };
    expect(duel.run(steps(2), () => ({ ...all, aim: { x: 0, z: 1 } }))).toEqual([]);
    expect(player.position).toEqual(place);
    // They can still look around.
    expect(player.facing).toEqual({ x: 0, z: 1 });
    expect(hand.health).toBe(240);
  });

  it('drains 10 health a second', () => {
    const { duel, player } = caught();
    duel.run(steps(3));
    expect(player.health).toBeCloseTo(70, 0);
  });

  it('is left alone by swipes and rocks', () => {
    const { duel, fight, warden, tank } = caught();
    warden.swipeCooldown = warden.rockCooldown = 0;
    fight.phases = [NOTHING];
    const rock = duel.attackIn('rock', 5);
    const targets = new Set<number>();
    for (let i = 0; i < steps(6); i++) {
      tank.health = 200;
      duel.run(1);
      for (const { id, target } of warden.attacks) if (id !== rock.id) targets.add(target);
    }
    expect(rock.result).toBe('avoided');
    expect(targets).toEqual(new Set([tank.seat]));
  });

  it('lets go once the team has dealt 240 damage to the hand', () => {
    const { duel, fight, player, hand, tank } = caught();
    const friend: Fighter = duel.addTeammate('subDps', 6, 6);
    fight.settle(friend, { type: 'skill', targets: [hand.id], behind: false, spot: { x: 0, z: 0 } });
    expect(hand.cracks).toBe(3);
    for (let i = 0; i < 15; i++) fight.settle(friend, { type: 'hit', target: hand.id, behind: false });
    expect(hand.health).toBe(15);
    duel.run(1);
    expect(player.heldLeft).toBeGreaterThan(0);
    fight.settle(tank, { type: 'hit', target: hand.id, behind: false });
    fight.settle(friend, { type: 'hit', target: hand.id, behind: false });
    expect(fight.arena.standingStones).toEqual([]);
    duel.run(10, () => ({ move: { x: 0, z: 1 } }));
    expect(player).toMatchObject({ heldLeft: 0, thrown: false, grounded: true });
    expect(player.position.z).toBeGreaterThan(0.4);
    expect(fight.isWaiting).toBe(false);
  });

  it('throws them off the island after 8 s, from wherever it holds them', () => {
    for (const distance of [0.6, 4, 8]) {
      for (const angle of [0, 1, 2.5, 4]) {
        const { duel, player, fight } = grab();
        const out = tuning.warden.radius + distance;
        Object.assign(player.position, { x: Math.cos(angle) * out, z: Math.sin(angle) * out });
        const events = duel.run(GRAB + steps(8), (i) => ({ move: { x: i < GRAB ? 0 : -1, z: 0 } }));
        expect(events.map(({ type }) => type)).toEqual(['hurt', 'thrown']);
        expect(events[1]!.at * STEP).toBeCloseTo((GRAB + steps(8)) * STEP, 1);
        const { health } = player;
        expect(health).toBeCloseTo(20, 0);
        duel.run(1);
        expect(fight.arena.standingStones).toEqual([]);
        duel.health = 50;
        // Nothing they press gets them back.
        const later = duel.run(steps(2), () => ({ move: { x: -1, z: 0 }, dash: true, jump: true }));
        expect(later).toMatchObject([{ type: 'fell' }]);
        expect(player.health).toBe(50 - tuning.fall.damage);
        expect(duel.run(steps(tuning.fall.respawnDelay))).toMatchObject([{ type: 'returned' }]);
        expect(player).toMatchObject({ thrown: false, grounded: true });
      }
    }
  });

  it('lets go of someone whose health runs out', () => {
    const { duel, player, fight } = caught();
    duel.health = 5;
    duel.run(steps(1));
    expect(player).toMatchObject({ health: 0, heldLeft: 0 });
    expect(fight.arena.standingStones).toEqual([]);
    expect(duel.fight.fighters[0]!.position.y).toBe(0);
  });
});
