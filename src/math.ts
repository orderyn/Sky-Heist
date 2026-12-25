/** Eases from 0 to 1, starting and ending gently. */
export const smooth = (t: number) => t * t * (3 - 2 * t);

/** Eases from 0 to 1, getting faster or slower all the way. */
export const speedUp = (t: number) => t * t;
export const slowDown = (t: number) => 1 - (1 - t) * (1 - t);

export const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

export const clamp = (value: number, least: number, most: number) => Math.max(least, Math.min(most, value));

export const mix = (from: number, to: number, portion: number) => from + (to - from) * portion;

/** How far it is from one angle to another, going the short way round. All angles are in radians. */
export const turnBetween = (from: number, to: number) =>
  Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** Like `mix`, for two angles. */
export const mixAngle = (from: number, to: number, portion: number) =>
  from + turnBetween(from, to) * portion;

export interface Place {
  x: number;
  y: number;
  z: number;
}

export const mixPlaces = (from: Place, to: Place, portion: number): Place => ({
  x: mix(from.x, to.x, portion),
  y: mix(from.y, to.y, portion),
  z: mix(from.z, to.z, portion),
});

export const distanceBetween = (a: Place, b: Place) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
