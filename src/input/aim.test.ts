import { expect, it } from 'vitest';
import { radians, tuning } from '../tuning';
import { aimDistance } from './aim';

it('points farther away the higher the player looks, from their feet to the horizon', () => {
  const { minTilt, maxTilt, tilt } = tuning.camera;
  expect(aimDistance(radians(maxTilt))).toBeCloseTo(0);
  // The usual view reaches as far as a healer can.
  expect(aimDistance(radians(tilt))).toBeGreaterThan(tuning.mend.distance);
  expect(aimDistance(radians(minTilt))).toBe(Infinity);
  let last = 0;
  for (let look = maxTilt; look >= minTilt; look -= 0.5) {
    const distance = aimDistance(radians(look));
    expect(distance).toBeGreaterThanOrEqual(last);
    // It never jumps while it matters.
    if (distance < tuning.mend.distance) expect(distance - last).toBeLessThan(0.6);
    last = distance;
  }
});
