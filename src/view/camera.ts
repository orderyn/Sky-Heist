import type { PerspectiveCamera } from 'three';
import { radians, tuning } from '../tuning';
import { mix } from './shapes';

/** Where the mouse points the camera, in radians. */
export interface Look {
  /** The way it looks across the ground, as an angle from +x toward +z. */
  turn: number;
  /** How far it looks down. */
  tilt: number;
}

const { behind, above, tilt } = tuning.camera;
/** The camera swings around a point just above the player's head. */
const PIVOT_HEIGHT = above - behind * Math.tan(radians(tilt));
const DISTANCE = behind / Math.cos(radians(tilt));

/** How quickly the camera follows a player up and down, per second. */
const RISE_RATE = 9;
const SHAKE_FADE = 7;
const lessMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** Follows one player from behind. */
export class FollowCamera {
  private height = 0;
  private shaking = 0;

  constructor(private readonly camera: PerspectiveCamera) {}

  /** Shakes the view. `strength` is about how many metres it moves. */
  shake(strength: number): void {
    if (!lessMotion.matches) this.shaking = Math.max(this.shaking, strength);
  }

  follow(player: { x: number; y: number; z: number }, look: Look, elapsed: number): void {
    // Jumps move the view less than the player, and it never drops far below the island.
    this.height = mix(this.height, Math.max(player.y, -1.5), 1 - Math.exp(-RISE_RATE * elapsed));
    this.shaking *= Math.exp(-SHAKE_FADE * elapsed);

    const flat = Math.cos(look.tilt);
    const x = Math.cos(look.turn);
    const z = Math.sin(look.turn);
    const pivotY = this.height + PIVOT_HEIGHT;
    const jolt = () => (Math.random() - 0.5) * 2 * this.shaking;
    this.camera.position.set(
      player.x - x * flat * DISTANCE + jolt(),
      pivotY + Math.sin(look.tilt) * DISTANCE + jolt(),
      player.z - z * flat * DISTANCE + jolt(),
    );
    this.camera.lookAt(player.x, pivotY, player.z);
  }
}
