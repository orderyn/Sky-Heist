import { describe, expect, it } from 'vitest';
import { STEP, steps, tuning } from '../tuning';
import { Arena, type Point } from './arena';
import { type Actions, createPlayer, movePlayer, standStill } from './player';

const RIGHT = { x: 1, z: 0 };
const act = (actions: Partial<Actions>): Actions => ({ ...standStill(RIGHT), ...actions });

/** A field wide enough that nobody reaches an edge. */
const field = new Arena({ firstRing: 0, lastRing: 20, core: 0 });
/** An island that ends 5 m from its middle. */
const small = new Arena({ firstRing: 0, lastRing: 2, core: 0 });

/** One player, moved by `step`. */
function runner(start: Point, arena: Arena) {
  const player = createPlayer(start, 'dps');
  const step = (actions: Partial<Actions> = {}, times = 1) => {
    for (let i = 0; i < times; i++) movePlayer(player, act(actions), arena);
  };
  return { player, step };
}

describe('run', () => {
  it('reaches top speed in any direction, whichever way the player looks', () => {
    for (const move of [RIGHT, { x: 1, z: 1 }, { x: 0, z: -1 }]) {
      const { player, step } = runner({ x: 0, z: 0 }, field);
      step({ move, aim: { x: 0, z: 1 } }, 10);
      expect(Math.hypot(player.velocity.x, player.velocity.z)).toBeCloseTo(tuning.run.speed);
      expect(player.facing).toEqual({ x: 0, z: 1 });
    }
  });

  it('stops when the keys are released', () => {
    const { player, step } = runner({ x: 0, z: 0 }, field);
    step({ move: RIGHT }, 10);
    step({}, 10);
    expect(player.velocity.x).toBeCloseTo(0);
  });
});

describe('jump', () => {
  it('matches the height and distance in the design doc', () => {
    const { player, step } = runner({ x: -20, z: 0 }, field);
    step({ move: RIGHT }, 30);
    const from = player.position.x;
    let height = 0;
    let airSteps = 0;
    step({ move: RIGHT, jump: true });
    while (!player.grounded) {
      airSteps++;
      height = Math.max(height, player.position.y);
      step({ move: RIGHT });
    }
    // Landing falls on a whole step, so a jump can run up to one step long.
    const withinAStep = (actual: number, expected: number, perStep: number) => {
      expect(actual).toBeGreaterThan(expected - 0.01);
      expect(actual).toBeLessThan(expected + perStep + 0.01);
    };
    expect(height).toBeCloseTo(1.5, 1);
    withinAStep((airSteps + 1) * STEP, 0.69, STEP);
    withinAStep(player.position.x - from, 4.85, tuning.run.speed * STEP);
  });

  it('fires on landing when pressed just before it, but not when pressed long before', () => {
    const jumpsAgain = (pressedBeforeLanding: number) => {
      const { player, step } = runner({ x: 0, z: 0 }, field);
      const airSteps = 42;
      step({ jump: true });
      for (let i = 1; i < airSteps; i++) step({ jump: i === airSteps - pressedBeforeLanding });
      expect(player.grounded).toBe(true);
      step();
      return !player.grounded;
    };
    expect(jumpsAgain(steps(tuning.jump.earlyPress))).toBe(true);
    expect(jumpsAgain(steps(tuning.jump.earlyPress) + 3)).toBe(false);
  });

  it('still works just after running off an edge, but only once and only briefly', () => {
    const jumpAfterLeaving = (delay: number) => {
      const { player, step } = runner({ x: 3, z: 0 }, small);
      while (player.grounded) step({ move: RIGHT });
      step({ move: RIGHT }, delay - 1);
      step({ move: RIGHT, jump: true });
      const jumped = player.velocity.y > 0;
      step({}, 3);
      const speed = player.velocity.y;
      step({ jump: true });
      expect(player.velocity.y).toBeLessThan(speed);
      return jumped;
    };
    expect(jumpAfterLeaving(1)).toBe(true);
    expect(jumpAfterLeaving(steps(tuning.jump.edgeGrace))).toBe(true);
    expect(jumpAfterLeaving(steps(tuning.jump.edgeGrace) + 1)).toBe(false);
  });
});

describe('dash', () => {
  const duration = steps(tuning.dash.duration);

  it('covers its distance in its duration', () => {
    const { player, step } = runner({ x: 0, z: 0 }, field);
    step({ dash: true });
    step({}, duration - 1);
    expect(player.position.x).toBeCloseTo(tuning.dash.distance);
    expect(player.dashLeft).toBe(0);
  });

  it('goes where the player moves, or where they look when they stand still', () => {
    const aim = { x: 0, z: -1 };
    for (const [move, end] of [
      [{ x: -1, z: 0 }, { x: -tuning.dash.distance, z: 0 }],
      [{ x: 0, z: 0 }, { x: 0, z: -tuning.dash.distance }],
    ] as const) {
      const { player, step } = runner({ x: 0, z: 0 }, field);
      step({ dash: true, move, aim });
      step({ aim }, duration - 1);
      expect(player.position.x).toBeCloseTo(end.x);
      expect(player.position.z).toBeCloseTo(end.z);
    }
  });

  it('holds height in the air, whenever it is used', () => {
    for (const dashAt of [2, 15, 35]) {
      const { player, step } = runner({ x: 0, z: 0 }, field);
      step({ jump: true });
      step({}, dashAt);
      const height = player.position.y;
      step({ dash: true });
      step({}, duration - 1);
      expect(player.position.y).toBe(height);
    }
  });

  it('needs its full cooldown', () => {
    const { player, step } = runner({ x: -10, z: 0 }, field);
    step({ dash: true }, steps(tuning.dash.cooldown));
    expect(player.dashLeft).toBe(0);
    step({ dash: true });
    expect(player.dashLeft).toBeGreaterThan(0);
  });
});

it('never passes through the side of the island while falling', () => {
  const { player, step } = runner({ x: 4, z: 0 }, small);
  step({ move: RIGHT }, 20);
  expect(player.position.y).toBeLessThan(0);
  while (player.position.y > -tuning.fall.depth) {
    step({ move: { x: -1, z: 0 } });
    expect(small.tileAt(player.position.x, player.position.z)).toBeUndefined();
  }
});

it('cannot run or dash through the Warden, but slides around it', () => {
  const arena = new Arena({ ...tuning.island, core: tuning.warden.radius });
  const { player, step } = runner({ x: 8, z: 0.5 }, arena);
  const closest = tuning.warden.radius + tuning.body.radius;
  const left = { x: -1, z: 0 };
  for (let i = 0; i < 180; i++) {
    step({ move: left, dash: i === 25, jump: i === 60 });
    const distance = Math.hypot(player.position.x, player.position.z);
    expect(distance).toBeGreaterThanOrEqual(closest - 1e-9);
  }
  expect(player.position.x).toBeLessThan(-closest);
  expect(player.grounded).toBe(true);
});
