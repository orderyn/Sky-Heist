import { Line3, type PerspectiveCamera, Vector3 } from 'three';
import { CAMERA_DISTANCE, PIVOT_HEIGHT } from '../input/aim';
import { mix, type Place } from '../math';
import { tuning } from '../tuning';

/** Where the mouse points the camera, in radians. */
export interface Look {
  /** The way it looks across the ground, as an angle from +x toward +z. */
  turn: number;
  /** How far it looks down. */
  tilt: number;
}

/** How quickly the camera follows a player up and down, per second. */
const RISE_RATE = 9;
const SHAKE_FADE = 7;
/** A dash widens the view by this many degrees. */
const RUSH = 7;
/**
 * While there is something huge to see, the view is wider by this many degrees, and the camera
 * goes this much further back, looks up by this many radians, and at a place this much higher, in metres.
 */
const GRAND = { wider: 13, back: 0.5, tilt: 0.3, up: 2.6 };
export const lessMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** How far a point is from the nearest place on a line. */
export const gapTo = (line: Line3, point: Vector3) =>
  line.closestPointToPoint(point, true, new Vector3()).distanceTo(point);

/** What the camera has to keep out of. */
export interface Room {
  free(from: Vector3, back: Vector3): number;
  ground(at: Vector3): number;
}

/** Follows one player from behind. */
export class FollowCamera {
  /** Runs from the camera to the player. Whatever stands in it hides them. */
  readonly sight = new Line3();
  private height = 0;
  private shaking = 0;
  private rush = 0;
  private portion = 1;
  private grand = 0;

  constructor(private readonly camera: PerspectiveCamera) {}

  /** Shakes the view. `strength` is about how many metres it moves. */
  shake(strength: number): void {
    if (!lessMotion.matches) this.shaking = Math.max(this.shaking, strength);
  }

  /** Goes back to show something huge, from 0 to 1. */
  widen(grand: number, elapsed: number): void {
    this.grand = mix(this.grand, grand, 1 - Math.exp(-3 * elapsed));
  }

  /**
   * `room` tells how much of the way back from a place to the camera is free,
   * from 0 to 1, and how high the ground is there.
   */
  follow(player: Place, look: Look, isDashing: boolean, elapsed: number, room?: Room): void {
    this.rush = mix(this.rush, isDashing && !lessMotion.matches ? RUSH : 0, 1 - Math.exp(-(isDashing ? 18 : 7) * elapsed));
    this.camera.fov = tuning.camera.fieldOfView + this.rush + GRAND.wider * this.grand;
    // Jumps move the view less than the player, and it never drops far below the island.
    this.height = mix(this.height, Math.max(player.y, -1.5), 1 - Math.exp(-RISE_RATE * elapsed));
    this.shaking *= Math.exp(-SHAKE_FADE * elapsed);

    // It never looks up from under the ground.
    const tilt = Math.min(look.tilt, Math.max(0.08, look.tilt - GRAND.tilt * this.grand));
    const flat = Math.cos(tilt);
    const x = Math.cos(look.turn);
    const z = Math.sin(look.turn);
    const pivotY = this.height + PIVOT_HEIGHT;
    const back = new Vector3(-x * flat, Math.sin(tilt), -z * flat).multiplyScalar(CAMERA_DISTANCE);
    const free = room?.free(new Vector3(player.x, pivotY, player.z), back) ?? 1;
    // It moves in at once, and back out slowly.
    this.portion = free < this.portion ? free : mix(this.portion, free, 1 - Math.exp(-4 * elapsed));
    back.multiplyScalar(this.portion * (1 + GRAND.back * this.grand));
    const jolt = () => (Math.random() - 0.5) * 2 * this.shaking;
    this.camera.position.set(
      player.x + back.x + jolt(),
      pivotY + back.y + jolt(),
      player.z + back.z + jolt(),
    );
    if (room) this.camera.position.y = Math.max(this.camera.position.y, room.ground(this.camera.position) + 0.45);
    this.camera.lookAt(player.x, pivotY + GRAND.up * this.grand, player.z);

    const { start, end } = this.sight;
    start.copy(this.camera.position);
    // It stops just short of the player, because what touches them is not in the way.
    end.set(player.x, player.y + 1, player.z);
    end.sub(start).setLength(Math.max(0, end.length() - 0.7)).add(start);
  }
}
