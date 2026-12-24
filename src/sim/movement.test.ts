import { describe, expect, it } from 'vitest';
import { STEP, steps, tuning } from '../tuning';
import { Arena } from './arena';
import { type Actions, createPlayer, NO_ACTIONS, type Player } from './player';
import { World } from './world';

const RIGHT = { x: 1, z: 0 };
const act = (actions: Partial<Actions>): Actions => ({ ...NO_ACTIONS, ...actions });

/** A field wide enough that nobody reaches an edge. */
const field = () => new Arena([{ q: 0, r: 0, rings: 20 }]);
const twoIslands = () =>
  new Arena([
    { q: 0, r: 0, rings: 2 },
    { q: 7, r: 0, rings: 2 },
  ]);

function worldWith(arena: Arena, ...players: Player[]) {
  return new World(arena, players);
}

function repeat(count: number, action: () => void) {
  for (let i = 0; i < count; i++) action();
}

/** Runs right, jumps, and reports how far and how high the jump went. */
function measureJump(crown: boolean) {
  const player = createPlayer({ x: -20, z: 0 });
  player.wearsCrown = crown;
  const world = worldWith(field(), player);
  repeat(30, () => world.step([act({ move: RIGHT })]));
  const from = player.position.x;
  let height = 0;
  let airSteps = 0;
  world.step([act({ move: RIGHT, jump: true })]);
  while (!player.grounded) {
    airSteps++;
    height = Math.max(height, player.position.y);
    world.step([act({ move: RIGHT })]);
  }
  return { distance: player.position.x - from, height, airTime: (airSteps + 1) * STEP };
}

describe('run', () => {
  it.each([
    ['without the crown', false, tuning.run.speed],
    ['with the crown', true, tuning.run.crownSpeed],
  ])('reaches top speed %s, in any direction', (_, crown, speed) => {
    for (const move of [RIGHT, { x: 1, z: 1 }, { x: 0, z: -1 }]) {
      const player = createPlayer({ x: 0, z: 0 });
      player.wearsCrown = crown;
      const world = worldWith(field(), player);
      repeat(10, () => world.step([act({ move })]));
      expect(Math.hypot(player.velocity.x, player.velocity.z)).toBeCloseTo(speed);
    }
  });

  it('is slower on a half-pushed stick and stops when released', () => {
    const player = createPlayer({ x: 0, z: 0 });
    const world = worldWith(field(), player);
    repeat(10, () => world.step([act({ move: { x: 0.5, z: 0 } })]));
    expect(player.velocity.x).toBeCloseTo(tuning.run.speed / 2);
    repeat(10, () => world.step([NO_ACTIONS]));
    expect(player.velocity.x).toBeCloseTo(0);
  });
});

describe('jump', () => {
  it('matches the heights and distances in the design doc', () => {
    // Landing falls on a whole step, so a jump can run up to one step long.
    const withinAStep = (actual: number, expected: number, perStep: number) => {
      expect(actual).toBeGreaterThan(expected - 0.01);
      expect(actual).toBeLessThan(expected + perStep + 0.01);
    };
    const normal = measureJump(false);
    expect(normal.height).toBeCloseTo(1.5, 1);
    withinAStep(normal.airTime, 0.69, STEP);
    withinAStep(normal.distance, 4.85, tuning.run.speed * STEP);
    const crown = measureJump(true);
    expect(crown.height).toBeCloseTo(1.5, 1);
    withinAStep(crown.distance, 3.64, tuning.run.crownSpeed * STEP);
  });

  it('fires on landing when pressed just before it, but not when pressed long before', () => {
    const jumpsAgain = (pressedBeforeLanding: number) => {
      const player = createPlayer({ x: 0, z: 0 });
      const world = worldWith(field(), player);
      const airSteps = 42;
      world.step([act({ jump: true })]);
      for (let i = 1; i < airSteps; i++) {
        world.step([act({ jump: i === airSteps - pressedBeforeLanding })]);
      }
      expect(player.grounded).toBe(true);
      world.step([NO_ACTIONS]);
      return !player.grounded;
    };
    expect(jumpsAgain(steps(tuning.jump.earlyPress))).toBe(true);
    expect(jumpsAgain(steps(tuning.jump.earlyPress) + 3)).toBe(false);
  });

  it('still works just after running off an edge, but only once and only briefly', () => {
    const jumpAfterLeaving = (delay: number) => {
      const player = createPlayer({ x: 3, z: 0 });
      const world = worldWith(new Arena([{ q: 0, r: 0, rings: 2 }]), player);
      while (player.grounded) world.step([act({ move: RIGHT })]);
      repeat(delay - 1, () => world.step([act({ move: RIGHT })]));
      world.step([act({ move: RIGHT, jump: true })]);
      const jumped = player.velocity.y > 0;
      repeat(3, () => world.step([act({ jump: false })]));
      const speed = player.velocity.y;
      world.step([act({ jump: true })]);
      expect(player.velocity.y).toBeLessThan(speed);
      return jumped;
    };
    expect(jumpAfterLeaving(1)).toBe(true);
    expect(jumpAfterLeaving(steps(tuning.jump.edgeGrace))).toBe(true);
    expect(jumpAfterLeaving(steps(tuning.jump.edgeGrace) + 1)).toBe(false);
  });
});

describe('dash', () => {
  it('covers its distance in its duration', () => {
    const player = createPlayer({ x: 0, z: 0 });
    const world = worldWith(field(), player);
    world.step([act({ dash: true })]);
    repeat(steps(tuning.dash.duration) - 1, () => world.step([NO_ACTIONS]));
    expect(player.position.x).toBeCloseTo(tuning.dash.distance);
    expect(player.dashLeft).toBe(0);
  });

  it('holds height in the air, whenever it is used', () => {
    for (const dashAt of [2, 15, 35]) {
      const player = createPlayer({ x: 0, z: 0 });
      const world = worldWith(field(), player);
      world.step([act({ jump: true })]);
      repeat(dashAt, () => world.step([NO_ACTIONS]));
      const height = player.position.y;
      world.step([act({ dash: true })]);
      repeat(steps(tuning.dash.duration) - 1, () => world.step([NO_ACTIONS]));
      expect(player.position.y).toBe(height);
    }
  });

  it('needs its full cooldown', () => {
    const player = createPlayer({ x: -10, z: 0 });
    const world = worldWith(field(), player);
    world.step([act({ dash: true })]);
    repeat(steps(tuning.dash.cooldown) - 1, () => world.step([act({ dash: true })]));
    expect(player.dashLeft).toBe(0);
    world.step([act({ dash: true })]);
    expect(player.dashLeft).toBeGreaterThan(0);
  });
});

describe('the 4 m gap', () => {
  /** Runs at the gap from a given start, pressing jump and dash on given steps. */
  function crosses(crown: boolean, start: number, jumpAt: number, dashAt = -1) {
    const player = createPlayer({ x: start, z: 0 });
    player.wearsCrown = crown;
    const world = worldWith(arena, player);
    for (let i = 0; i < 200; i++) {
      world.step([act({ move: RIGHT, jump: i === jumpAt, dash: i === dashAt })]);
      if (player.grounded && player.position.x > 7) return true;
      if (player.position.y < -1) return false;
    }
    return false;
  }
  const arena = twoIslands();
  // Small shifts of the start line, so a jump can fall anywhere within a step.
  const starts = Array.from({ length: 12 }, (_, i) => 1 + i * 0.01);
  const jumpSteps = Array.from({ length: 70 }, (_, i) => i + 10);

  it('is cleared by a normal running jump, with room for error', () => {
    for (const start of starts) {
      const working = jumpSteps.filter((step) => crosses(false, start, step));
      expect(working.length).toBeGreaterThanOrEqual(8);
    }
  });

  it('is never cleared by the crown carrier with a jump alone', () => {
    for (const start of starts) {
      for (const step of jumpSteps) expect(crosses(true, start, step)).toBe(false);
    }
  });

  it('is cleared by the crown carrier with a jump and a dash, with room for error', () => {
    for (const start of starts) {
      const working = jumpSteps.filter((step) => crosses(true, start, step, step + 15));
      expect(working.length).toBeGreaterThanOrEqual(8);
    }
  });
});

describe('shove', () => {
  const pair = (targetAt: { x: number; z: number }) => {
    const shover = createPlayer({ x: 0, z: 0 });
    const target = createPlayer(targetAt);
    return { shover, target, world: worldWith(field(), shover, target) };
  };

  it('pushes a player in front by the full distance while they have no control', () => {
    const { target, world } = pair({ x: 1.4, z: 0 });
    const fightingBack = act({ move: { x: -1, z: 0 }, jump: true, dash: true, shove: true });
    world.step([act({ shove: true })]);
    repeat(steps(tuning.shove.stun) - 1, () => world.step([NO_ACTIONS, fightingBack]));
    expect(target.position.x - 1.4).toBeCloseTo(tuning.shove.push);
    expect(target.grounded).toBe(true);
    repeat(20, () => world.step([NO_ACTIONS, act({ move: { x: -1, z: 0 } })]));
    expect(target.velocity.x).toBeCloseTo(-tuning.run.speed);
  });

  it('misses players who are out of reach, beside or behind', () => {
    for (const at of [{ x: 1.6, z: 0 }, { x: 0.2, z: 1.2 }, { x: -1, z: 0 }]) {
      const { target, world } = pair(at);
      world.step([act({ shove: true })]);
      expect(target.pushLeft).toBe(0);
    }
  });

  it('lets two players shove each other on the same step', () => {
    const { shover, target, world } = pair({ x: 1, z: 0 });
    target.facing = { x: -1, z: 0 };
    world.step([act({ shove: true }), act({ shove: true })]);
    expect(shover.pushLeft).toBeGreaterThan(0);
    expect(target.pushLeft).toBeGreaterThan(0);
  });

  it('needs its full cooldown', () => {
    const { shover, target, world } = pair({ x: 1, z: 0 });
    world.step([act({ shove: true })]);
    repeat(steps(tuning.shove.cooldown) - 1, () => {
      target.pushLeft = 0;
      target.position.x = shover.position.x + 1;
      world.step([act({ shove: true })]);
      expect(target.pushLeft).toBe(0);
    });
    target.position.x = shover.position.x + 1;
    world.step([act({ shove: true })]);
    expect(target.pushLeft).toBeGreaterThan(0);
  });

  it('can push someone off an island', () => {
    const shover = createPlayer({ x: 3, z: 0 });
    const target = createPlayer({ x: 4, z: 0 });
    const world = worldWith(twoIslands(), shover, target);
    world.step([act({ shove: true })]);
    repeat(90, () => world.step([]));
    expect(target.respawnLeft).toBeGreaterThan(0);
  });
});

describe('falling', () => {
  it('brings the player back to their start after the respawn delay', () => {
    const player = createPlayer({ x: 3, z: 0 });
    const world = worldWith(new Arena([{ q: 0, r: 0, rings: 2 }]), player);
    while (player.respawnLeft === 0) world.step([act({ move: RIGHT })]);
    repeat(steps(tuning.fall.respawnDelay) - 1, () => world.step([act({ move: RIGHT })]));
    expect(player.respawnLeft).toBe(1);
    world.step([act({ move: RIGHT })]);
    expect(player.respawnLeft).toBe(0);
    expect(player.position).toEqual({ x: 3, y: 0, z: 0 });
    expect(player.grounded).toBe(true);
  });

  it('never passes through the side of an island', () => {
    const player = createPlayer({ x: 3, z: 0 });
    player.wearsCrown = true;
    const arena = twoIslands();
    const world = worldWith(arena, player);
    let jumped = false;
    while (player.respawnLeft === 0) {
      const jump: boolean = !jumped && player.position.x > 4.8;
      jumped ||= jump;
      world.step([act({ move: RIGHT, jump })]);
      if (player.position.y < 0) {
        expect(arena.tileAt(player.position.x, player.position.z)).toBeUndefined();
      }
    }
  });
});

it('keeps players from standing inside each other', () => {
  const runner = createPlayer({ x: 0, z: 0 });
  const other = createPlayer({ x: 2, z: 0 });
  const world = worldWith(field(), runner, other);
  repeat(60, () => {
    world.step([act({ move: RIGHT })]);
    const gap = other.position.x - runner.position.x;
    expect(gap).toBeGreaterThanOrEqual(2 * tuning.body.radius - 1e-9);
  });
});
