import { describe, expect, it } from 'vitest';
import type { PlayerState } from '../sim/player';
import { STEP } from '../tuning';
import { Moves } from './moves';
import { figure, HERE } from './test-figures';

const still = { x: 0, y: 0, z: 0 };

/** Shows one player in a row of states, a step apart, and returns what their feet did. */
function watch(...states: Partial<PlayerState>[]) {
  const moves = new Moves();
  return states.flatMap((state) => moves.look([figure(1, HERE, state)], STEP).map(({ kind }) => kind));
}

describe('footwork', () => {
  it('notices a jump and the landing', () => {
    const up = { grounded: false, velocity: { ...still, y: 8 } };
    const down = { grounded: false, velocity: { ...still, y: -8 } };
    expect(watch({ grounded: true, velocity: still }, up, up, down, { grounded: true, velocity: still })).toEqual([
      'jumped',
      'landed',
    ]);
  });

  it('notices a dash once', () => {
    const dash = { dashLeft: 5, velocity: { ...still, x: 20 } };
    expect(watch({ dashLeft: 0 }, dash, { ...dash, dashLeft: 4 }, { dashLeft: 0 })).toEqual(['dashed']);
  });

  it('counts steps by how far somebody runs', () => {
    const run = { grounded: true, velocity: { ...still, x: 7 } };
    const steps = watch(...Array.from({ length: 61 }, () => run));
    // 7 m in a second.
    expect(steps).toEqual(['stepped', 'stepped', 'stepped', 'stepped']);
  });

  it('leaves out whoever has just come back or is held', () => {
    const inAir = { grounded: false, velocity: { ...still, y: -9 } };
    expect(watch({ ...inAir, respawnLeft: 1 }, { grounded: true, respawnLeft: 0 })).toEqual([]);
    expect(watch({ ...inAir, heldLeft: 9 }, { grounded: true })).toEqual([]);
  });
});
