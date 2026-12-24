import {
  BoxGeometry,
  CapsuleGeometry,
  Color,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  RingGeometry,
  SphereGeometry,
} from 'three';
import type { Player } from '../sim/player';
import { radians, STEP, steps, tuning } from '../tuning';
import { add, clamp01, flat, mix, smooth } from './shapes';

const ORANGE = new Color(0xf08a24);
/** While stuck after a missed parry. */
const GRAY = new Color(0x7d7468);
const GOLD = 0xffc21a;
const SWING_TIME = 0.17;
/** The blade waits at the end of a swing this long before it goes back. */
const SWING_HOLD = 0.14;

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
  private readonly cloth = new MeshLambertMaterial({ color: ORANGE });
  private readonly steel = flat(0xd5dbe2);

  private bladePose = { ...CARRIED };
  /** Swings go left and right in turn: 1 for a swing that ends on the left. */
  private swingTo: 1 | -1 = -1;
  private flash = 0;
  private strides = 0;
  private laidDown = 0;

  constructor() {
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

  /** `at` is where to draw the player, and `portion` how far between two steps this moment is. */
  pose(
    player: Player,
    at: { x: number; y: number; z: number },
    portion: number,
    elapsed: number,
  ): void {
    const { group, body } = this;
    group.visible = player.respawnLeft === 0;
    group.position.set(at.x, at.y, at.z);
    group.rotation.y = -Math.atan2(player.facing.z, player.facing.x);

    const down = player.health === 0;
    const stuck = player.stuckLeft > 0;
    this.laidDown = mix(this.laidDown, down ? 1 : 0, 1 - Math.exp(-9 * elapsed));

    // Lean into the run, or right into a dash.
    const { x: speedX, z: speedZ } = player.velocity;
    const { facing } = player;
    const lean = player.dashLeft > 0 ? 0.028 : 0.02;
    const ahead = (speedX * facing.x + speedZ * facing.z) * lean;
    const aside = (speedZ * facing.x - speedX * facing.z) * lean;
    this.strides += Math.hypot(speedX, speedZ) * elapsed * (player.grounded ? 1 : 0);
    const slump = stuck ? 0.42 : 0;
    const rate = 1 - Math.exp(-16 * elapsed);
    body.rotation.z = mix(body.rotation.z, -ahead - slump - this.laidDown * 1.5, rate);
    body.rotation.x = mix(body.rotation.x, aside, rate);
    body.position.y = Math.abs(Math.sin(this.strides * 1.5)) * 0.09 + this.laidDown * 0.25;

    this.poseBlade(player, portion, elapsed);

    this.flash *= Math.exp(-9 * elapsed);
    this.cloth.emissive.setRGB(this.flash * 0.8, 0, 0);
    this.cloth.color.lerp(stuck ? GRAY : ORANGE, 1 - Math.exp(-18 * elapsed));
    this.steel.emissive.set(player.parryLeft > 0 ? GOLD : 0);
  }

  private poseBlade(player: Player, portion: number, elapsed: number): void {
    const { blade, slash, bladePose } = this;
    const sinceSwing =
      player.attackCooldown === 0
        ? Infinity
        : (steps(tuning.attack.interval) - player.attackCooldown - 1 + portion) * STEP;

    if (player.parryLeft === 0 && player.stuckLeft === 0 && sinceSwing < SWING_TIME + SWING_HOLD) {
      const along = smooth(clamp01(sinceSwing / SWING_TIME));
      bladePose.left = this.swingTo * mix(-115, 95, along);
      bladePose.up = 4;
    } else {
      const wanted = player.parryLeft > 0 ? GUARDING : player.stuckLeft > 0 ? LOWERED : CARRIED;
      const rate = 1 - Math.exp(-(player.parryLeft > 0 ? 45 : 15) * elapsed);
      bladePose.left = mix(bladePose.left, wanted.left, rate);
      bladePose.up = mix(bladePose.up, wanted.up, rate);
    }
    blade.rotation.set(0, radians(bladePose.left), radians(bladePose.up));

    const fade = 1 - clamp01(sinceSwing / 0.24);
    slash.visible = fade > 0 && player.parryLeft === 0;
    slash.material.opacity = 0.55 * fade;
    // The arc opens in the direction of the swing.
    slash.scale.z = this.swingTo;
    slash.rotation.y = this.swingTo * mix(-0.7, 0.25, clamp01(sinceSwing / SWING_TIME));
  }
}
