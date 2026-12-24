/** Eases from 0 to 1, starting and ending gently. */
export const smooth = (t: number) => t * t * (3 - 2 * t);

export const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

export const mix = (from: number, to: number, portion: number) => from + (to - from) * portion;

/** The same for two angles in radians, going the short way round. */
export const mixAngle = (from: number, to: number, portion: number) =>
  from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * portion;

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
