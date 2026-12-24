import { expect, it } from 'vitest';
import { Sharpness } from './sharpness';

/** Draws frames for a while on a computer that takes `cost` seconds for one with a pixel ratio of 1. */
function draw(sharpness: Sharpness, cost: (ratio: number) => number, frames = 1000): number {
  for (let i = 0; i < frames; i++) sharpness.look(cost(sharpness.ratio));
  return sharpness.ratio;
}

it('stays sharp on a fast computer, but no sharper than the screen', () => {
  expect(draw(new Sharpness(2), () => 1 / 60)).toBe(1.5);
  expect(draw(new Sharpness(1), () => 1 / 60)).toBe(1);
  expect(draw(new Sharpness(1.1), () => 1 / 60)).toBe(1.1);
});

it('draws fewer pixels until the frames are quick enough', () => {
  expect(draw(new Sharpness(2), (ratio) => Math.max(1 / 60, 0.019 * ratio ** 2))).toBe(1);
  expect(draw(new Sharpness(2), (ratio) => 0.2 * ratio ** 2)).toBe(0.65);
});

it('stays sharp when that is not what takes the time', () => {
  expect(draw(new Sharpness(2), () => 1 / 30)).toBe(1.5);
});
