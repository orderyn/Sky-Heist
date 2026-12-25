import { describe, expect, it } from 'vitest';
import { pushOf } from './touch';

describe('the stick on a touchscreen', () => {
  it('does nothing for a thumb that only rests on it', () => {
    expect(pushOf(4, -3, 50)).toEqual({ aside: 0, ahead: 0 });
  });

  it('grows from nothing to a full run, and never beyond', () => {
    const strengths = [8, 20, 35, 50, 90].map((far) => pushOf(0, -far, 50).ahead);
    expect(strengths[0]).toBeLessThan(0.05);
    expect([...strengths].sort((a, b) => a - b)).toEqual(strengths);
    expect(strengths.slice(3)).toEqual([expect.closeTo(1), expect.closeTo(1)]);
  });

  it('goes the way the thumb does', () => {
    const { aside, ahead } = pushOf(60, 60, 50);
    expect(aside).toBeCloseTo(Math.SQRT1_2);
    expect(ahead).toBeCloseTo(-Math.SQRT1_2);
  });
});
