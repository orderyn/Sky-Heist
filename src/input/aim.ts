import { radians, tuning } from '../tuning';

const { behind, above, tilt, maxTilt, fieldOfView, aimHeight } = tuning.camera;
/** The camera swings around a point just above the player's head, at this distance. */
export const PIVOT_HEIGHT = above - behind * Math.tan(radians(tilt));
export const CAMERA_DISTANCE = behind / Math.cos(radians(tilt));

/** How far above the middle of the picture the aim dot is, as an angle. */
const DOT = Math.atan((1 - 2 * aimHeight) * Math.tan(radians(fieldOfView / 2)));

/** How far ahead of the player the aim dot meets the ground, when the camera looks down by `look`. */
function groundAhead(look: number): number {
  if (look <= DOT) return Infinity;
  const height = PIVOT_HEIGHT + Math.sin(look) * CAMERA_DISTANCE;
  return height / Math.tan(look - DOT) - Math.cos(look) * CAMERA_DISTANCE;
}

const NEAREST = groundAhead(radians(maxTilt));

/**
 * How far away a player points for something that goes on the ground. The dot
 * itself never gets closer than a few metres, so within the healer's reach the
 * distance is stretched, and looking all the way down gives the player's feet.
 */
export function aimDistance(look: number): number {
  const ahead = groundAhead(look);
  const { distance } = tuning.mend;
  if (ahead >= distance) return ahead;
  return Math.max(0, (distance * (ahead - NEAREST)) / (distance - NEAREST));
}
