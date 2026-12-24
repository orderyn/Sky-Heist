import { MathUtils, PerspectiveCamera, Vector3 } from 'three';
import type { Point } from '../sim/arena';
import { tuning } from '../tuning';

const PITCH = MathUtils.degToRad(50);
/** Space kept around the tiles, in metres. */
const MARGIN = 2;

/**
 * Points the camera at the standing tiles, as close as it can get while still
 * showing all of them. It never follows the players, so nobody can leave the view.
 */
export function frameTiles(camera: PerspectiveCamera, tiles: Point[]): void {
  const reach = tuning.tile.width / 2 + MARGIN;
  const minX = Math.min(...tiles.map((tile) => tile.x)) - reach;
  const maxX = Math.max(...tiles.map((tile) => tile.x)) + reach;
  const minZ = Math.min(...tiles.map((tile) => tile.z)) - reach;
  const maxZ = Math.max(...tiles.map((tile) => tile.z)) + reach;
  const target = new Vector3((minX + maxX) / 2, 0, (minZ + maxZ) / 2);

  const back = new Vector3(0, Math.sin(PITCH), Math.cos(PITCH));
  const up = new Vector3(0, Math.cos(PITCH), -Math.sin(PITCH));
  const halfHeight = Math.tan(MathUtils.degToRad(camera.fov / 2));
  const halfWidth = halfHeight * camera.aspect;

  let distance = 0;
  for (const x of [minX, maxX]) {
    for (const z of [minZ, maxZ]) {
      // The top corners allow for the height of a jump.
      for (const y of [0, tuning.jump.height + tuning.body.height]) {
        const corner = new Vector3(x, y, z).sub(target);
        const toward = corner.dot(back);
        distance = Math.max(
          distance,
          Math.abs(corner.x) / halfWidth + toward,
          Math.abs(corner.dot(up)) / halfHeight + toward,
        );
      }
    }
  }

  camera.position.copy(target).addScaledVector(back, distance);
  camera.lookAt(target);
}
