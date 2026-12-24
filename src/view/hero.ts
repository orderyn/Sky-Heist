import {
  BoxGeometry,
  CapsuleGeometry,
  Color,
  DoubleSide,
  Group,
  type Line3,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  RingGeometry,
  SphereGeometry,
  Vector3,
} from 'three';
import { clamp01, mix, smooth } from '../math';
import type { Figure } from '../online/teammate';
import { radians, tuning } from '../tuning';
import { gapTo } from './camera';
import { add, flat } from './shapes';

/** The colour of the player in each seat: orange, blue, violet and teal. */
export const SEAT_COLORS = [0xf08a24, 0x3f7fd6, 0x9460d8, 0x1fa58c];
/** While stuck after a missed parry. */
const GRAY = new Color(0x7d7468);
const GOLD = 0xffc21a;
const SWING_TIME = 0.17;
/** The blade waits at the end of a swing this long before it goes back. */
const SWING_HOLD = 0.14;
/** How solid someone looks who is in a menu or cut off, and someone who is in the way of the camera. */
const AWAY = 0.3;
const IN_THE_WAY = 0.14;
/** A figure needs this much room to itself in the picture, and this much around the camera. */
const ROOM = 0.8;
const ROOM_AT_CAMERA = 2.2;

/** Degrees the blade points to the left of straight ahead, and up. */
interface BladePose {
  left: number;
  up: number;
}
const CARRIED: BladePose = { left: -48, up: 52 };
const GUARDING: BladePose = { left: 62, up: 38 };
const LOWERED: BladePose = { left: -30, up: -24 };

/** One player's figure, with the DPS blade. */
export class Hero {
  readonly group = new Group();
  private readonly body = new Group();
  private readonly blade = new Group();
  private readonly slash: Mesh<RingGeometry, MeshBasicMaterial>;
  private readonly color: Color;
  private readonly cloth: MeshLambertMaterial;
  private readonly steel = flat(0xd5dbe2);
  private readonly materials = new Set<Material>();

  private bladePose = { ...CARRIED };
  /** Swings go left and right in turn: 1 for a swing that ends on the left. */
  private swingTo: 1 | -1 = -1;
  private flash = 0;
  private strides = 0;
  private laidDown = 0;
  private opacity = 1;

  constructor(color: number) {
    this.color = new Color(color);
    this.cloth = new MeshLambertMaterial({ color });
    const { body, blade, cloth, steel } = this;
    this.group.add(body);

    add(body, new CapsuleGeometry(0.38, 0.62, 6, 16), cloth, 0, 0.72, 0);
    add(body, new SphereGeometry(0.3, 18, 14), new MeshLambertMaterial({ color: 0xf0c9a4 }), 0, 1.42, 0);
    add(body, new SphereGeometry(0.33, 18, 12, 0, Math.PI * 2, 0, 1.5), cloth, 0, 1.45, 0);
    add(body, new BoxGeometry(0.1, 0.1, 0.36), flat(0x22303d), 0.27, 1.4, 0);
    for (const z of [-0.42, 0.42]) add(body, new SphereGeometry(0.17, 12, 10), cloth, 0, 1.08, z);

    blade.position.y = 1;
    blade.rotation.order = 'YZX';
    body.add(blade);
    const wood = flat(0x80552f);
    add(blade, new BoxGeometry(0.42, 0.1, 0.1), wood, 0.6, 0, 0);
    add(blade, new BoxGeometry(0.1, 0.14, 0.56), wood, 0.83, 0, 0);
    add(blade, new BoxGeometry(1.35, 0.08, 0.32), steel, 1.55, 0, 0);
    body.traverse((part) => {
      if (part instanceof Mesh) this.materials.add(part.material);
    });
    // Switching this on later would rebuild the shaders in the middle of a fight.
    for (const material of this.materials) material.transparent = true;

    this.slash = new Mesh(
      new RingGeometry(0.95, tuning.attack.reach + 0.35, 28, 1, radians(-80), radians(160)).rotateX(
        -Math.PI / 2,
      ),
      new MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        side: DoubleSide,
        depthWrite: false,
      }),
    );
    this.slash.position.y = 1;
    this.group.add(this.slash);
  }

  swing(): void {
    this.swingTo = this.swingTo === 1 ? -1 : 1;
  }

  /** Reddens the figure for a moment. */
  showHurt(): void {
    this.flash = 1;
  }

  /** `sight` is the line that this figure must not stand in, unless it is the player's own. */
  pose(
    { state, at, health, away, sinceSwing }: Figure,
    sight: Line3 | undefined,
    elapsed: number,
  ): void {
    const { group, body } = this;
    group.visible = state.respawnLeft === 0;
    group.position.set(at.x, at.y, at.z);
    group.rotation.y = -Math.atan2(state.facing.z, state.facing.x);
    const solid = sight && this.isIn(sight) ? IN_THE_WAY : away ? AWAY : 1;
    this.opacity = mix(this.opacity, solid, 1 - Math.exp(-12 * elapsed));
    for (const material of this.materials) material.opacity = this.opacity;

    const stuck = state.stuckLeft > 0;
    this.laidDown = mix(this.laidDown, health === 0 ? 1 : 0, 1 - Math.exp(-9 * elapsed));

    // Lean into the run, or right into a dash.
    const { x: speedX, z: speedZ } = state.velocity;
    const { facing } = state;
    const lean = state.dashLeft > 0 ? 0.028 : 0.02;
    const ahead = (speedX * facing.x + speedZ * facing.z) * lean;
    const aside = (speedZ * facing.x - speedX * facing.z) * lean;
    this.strides += Math.hypot(speedX, speedZ) * elapsed * (state.grounded ? 1 : 0);
    const slump = stuck ? 0.42 : 0;
    const rate = 1 - Math.exp(-16 * elapsed);
    body.rotation.z = mix(body.rotation.z, -ahead - slump - this.laidDown * 1.5, rate);
    body.rotation.x = mix(body.rotation.x, aside, rate);
    body.position.y = Math.abs(Math.sin(this.strides * 1.5)) * 0.09 + this.laidDown * 0.25;

    this.poseBlade(state, sinceSwing, elapsed);

    this.flash *= Math.exp(-9 * elapsed);
    this.cloth.emissive.setRGB(this.flash * 0.8, 0, 0);
    this.cloth.color.lerp(stuck ? GRAY : this.color, 1 - Math.exp(-18 * elapsed));
    this.steel.emissive.set(state.parryLeft > 0 ? GOLD : 0);
  }

  private isIn(sight: Line3): boolean {
    return [0.3, 1, 1.7].some((height) => {
      const point = this.group.position.clone().add(new Vector3(0, height, 0));
      return gapTo(sight, point) < ROOM || sight.start.distanceTo(point) < ROOM_AT_CAMERA;
    });
  }

  private poseBlade(state: Figure['state'], sinceSwing: number, elapsed: number): void {
    const { blade, slash, bladePose } = this;
    if (state.parryLeft === 0 && state.stuckLeft === 0 && sinceSwing < SWING_TIME + SWING_HOLD) {
      const along = smooth(clamp01(sinceSwing / SWING_TIME));
      bladePose.left = this.swingTo * mix(-115, 95, along);
      bladePose.up = 4;
    } else {
      const wanted = state.parryLeft > 0 ? GUARDING : state.stuckLeft > 0 ? LOWERED : CARRIED;
      const rate = 1 - Math.exp(-(state.parryLeft > 0 ? 45 : 15) * elapsed);
      bladePose.left = mix(bladePose.left, wanted.left, rate);
      bladePose.up = mix(bladePose.up, wanted.up, rate);
    }
    blade.rotation.set(0, radians(bladePose.left), radians(bladePose.up));

    const fade = 1 - clamp01(sinceSwing / 0.24);
    slash.visible = fade > 0 && state.parryLeft === 0;
    slash.material.opacity = 0.55 * fade;
    // The arc opens in the direction of the swing.
    slash.scale.z = this.swingTo;
    slash.rotation.y = this.swingTo * mix(-0.7, 0.25, clamp01(sinceSwing / SWING_TIME));
  }
}
