import {
  BoxGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Group,
  IcosahedronGeometry,
  type Mesh,
  MeshBasicMaterial,
  Vector3,
} from 'three';
import type { Attack, AttackKind, Warden } from '../sim/warden';
import { radians, STEP, steps, tuning } from '../tuning';
import { add, clamp01, flat, mix, scatter, smooth, stretchBetween } from './shapes';

/**
 * How one arm and the upper body are held. The fist is placed by degrees out
 * to the arm's own side, metres from the middle, and metres up. `twist` brings
 * that shoulder forward and `lean` bends the body forward, both in degrees.
 */
interface Pose {
  angle: number;
  out: number;
  up: number;
  twist: number;
  lean: number;
}

/** A pose to reach at a time, in seconds from the moment the attack lands. */
interface Frame {
  at: number;
  pose: Pose;
  ease?: (portion: number) => number;
}

const REST: Pose = { angle: 61, out: 4.1, up: 1.5, twist: 0, lean: 0 };
const RAISED: Pose = { angle: 105, out: 5.2, up: 7.2, twist: -25, lean: -6 };
const HOLDING: Pose = { angle: 120, out: 3.4, up: 8.6, twist: -28, lean: -8 };
const THROWN: Pose = { angle: 25, out: 4.4, up: 7.4, twist: 22, lean: 10 };
const FOLLOWED: Pose = { angle: 5, out: 4.8, up: 3.4, twist: 30, lean: 16 };

const speedUp = (t: number) => t * t;
const slowDown = (t: number) => 1 - (1 - t) * (1 - t);

const WAIST = 2.6;
/** Length of the upper arm, and of the forearm. */
const BONE = 2.3;
/** How far to the side of a player the fist is when it touches them. */
const FIST_TO_PLAYER = 1.2;
const COLLAPSE_TIME = 2.6;
const EYES = 0xffd23c;

interface Arm {
  kind: AttackKind;
  /** 1 for its right arm, on the +z side, and -1 for its left. */
  side: 1 | -1;
  shoulder: Vector3;
  upper: Mesh;
  lower: Mesh;
  fist: Group;
  /** Where the current swipe is headed. It stays put once the swipe has landed. */
  strike: { angle: number; out: number };
}

/** The Warden's figure and the rock it throws. */
export class Giant {
  readonly group = new Group();
  /** Turns with the Warden. It faces +x at a heading of 0. */
  private readonly figure = new Group();
  /** Everything above the waist. */
  private readonly torso = new Group();
  private readonly head = new Group();
  private readonly arms: Arm[];
  private readonly rock: Mesh;
  /** Where the flying rock was let go, and where it was parried. */
  private rockFrom: Vector3 | undefined;
  private rockParriedAt: Vector3 | undefined;

  private readonly light = flat(0x8b857b);
  private readonly medium = flat(0x79736a);
  private readonly dark = flat(0x5e594f);
  private readonly moss = flat(0x6f9a55);
  private readonly stones = [this.light, this.medium, this.dark, this.moss];
  private readonly eyes = new MeshBasicMaterial({ color: EYES });
  private opacity = 1;
  private flash = 0;
  private collapsing: number | undefined;

  constructor() {
    const random = scatter(5);
    const { group, figure, torso, head, light, medium, dark, moss } = this;
    // Switching this on later would rebuild the shaders in the middle of a fight.
    for (const material of [...this.stones, this.eyes]) material.transparent = true;
    group.add(figure);
    figure.add(torso);
    torso.position.y = WAIST;
    torso.rotation.order = 'ZYX';

    const boulder = (
      parent: Group,
      radius: number,
      at: [number, number, number],
      material = medium,
      scale: [number, number, number] = [1, 1, 1],
    ) => {
      const mesh = add(parent, new DodecahedronGeometry(radius, 0), material, ...at);
      mesh.scale.set(...scale);
      mesh.rotation.set(random() * 0.6, random() * 3, random() * 0.6);
    };

    // The rubble at its feet stays behind when it falls.
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      const radius = 0.6 + random() * 0.4;
      const out = tuning.warden.radius - radius * 0.75;
      boulder(
        group,
        radius,
        [Math.cos(angle) * out, 0.15, Math.sin(angle) * out],
        i % 3 ? medium : dark,
      );
    }
    add(figure, new CylinderGeometry(1.6, 2.3, 3.1, 7), medium, 0, 1.35, 0);

    const chest = add(torso, new IcosahedronGeometry(1, 1), light, 0.25, 4.25 - WAIST, 0);
    chest.scale.set(1.9, 1.95, 2.65);
    add(torso, new CylinderGeometry(0.75, 0.95, 1.1, 7), medium, 0.5, 6 - WAIST, 0);

    head.position.set(1, 6.95 - WAIST, 0);
    torso.add(head);
    const skull = add(head, new DodecahedronGeometry(1.05, 0), light);
    skull.rotation.set(0.2, 0.35, 0);
    add(head, new BoxGeometry(0.5, 0.3, 1.55), dark, 0.72, 0.34, 0);
    add(head, new BoxGeometry(0.6, 0.5, 1.05), medium, 0.6, -0.62, 0);
    for (const z of [-0.37, 0.37]) {
      add(head, new BoxGeometry(0.16, 0.2, 0.36), this.eyes, 0.98, 0.06, z).castShadow = false;
    }
    boulder(head, 0.62, [-0.85, 0.83, 0], moss, [1.35, 0.4, 1.35]);

    this.arms = ([-1, 1] as const).map((side): Arm => {
      boulder(torso, 1.15, [0.2, 5.45 - WAIST, 2.45 * side], light, [1, 0.95, 1.05]);
      boulder(torso, 0.75, [0.1, 6.2 - WAIST, 2.35 * side], moss, [1.3, 0.42, 1.3]);
      const fist = new Group();
      figure.add(fist);
      boulder(fist, 1.05, [0, 0, 0], medium, [1, 0.95, 1.05]);
      for (const x of [-0.5, 0.15, 0.7]) boulder(fist, 0.42, [x, 0.62, 0.35], dark);
      return {
        kind: side === -1 ? 'swipe' : 'rock',
        side,
        shoulder: new Vector3(0.3, 5.4 - WAIST, 2.75 * side),
        upper: add(figure, new CylinderGeometry(0.62, 0.74, 1, 7), medium),
        lower: add(figure, new CylinderGeometry(0.8, 0.62, 1, 7), light),
        fist,
        strike: { angle: 0, out: 4 },
      };
    });

    this.rock = add(this.group, new DodecahedronGeometry(0.62, 0), dark);
  }

  /** Whitens the stone for a moment. */
  showHurt(): void {
    this.flash = 1;
  }

  collapse(): void {
    this.collapsing = 0;
  }

  /** Stands it up again for a new fight. */
  reset(): void {
    this.collapsing = undefined;
    this.eyes.color.set(EYES);
  }

  /** A point on its chest, on the side that faces `toward`. */
  chest(toward: { x: number; z: number }): Vector3 {
    const distance = Math.hypot(toward.x, toward.z) || 1;
    return new Vector3((toward.x / distance) * 2.2, 4.2, (toward.z / distance) * 2.2);
  }

  /**
   * Poses the Warden for one moment on the fight's clock. `hidden` fades it,
   * for when it stands between the camera and the player.
   */
  pose(warden: Warden, heading: number, time: number, hidden: boolean, elapsed: number): void {
    const { figure, torso } = this;
    figure.rotation.y = -heading;
    const breath = Math.sin(time * STEP * 1.6);

    const held = this.arms.map((arm) => {
      const attack = warden.attacks.find(({ kind }) => kind === arm.kind);
      return { arm, attack, pose: attack ? this.attackPose(arm, attack, heading, time) : REST };
    });
    const bend = (part: 'twist' | 'lean') =>
      radians(held.reduce((sum, { arm, pose }) => {
        return sum + pose[part] * (part === 'twist' ? arm.side : 1);
      }, 0));

    let sunk = 0;
    if (this.collapsing !== undefined) {
      this.collapsing += elapsed;
      sunk = speedUp(clamp01(this.collapsing / COLLAPSE_TIME));
      this.eyes.color.set(0x3a352c);
    }
    figure.position.set(sunk > 0 && sunk < 1 ? Math.sin(time * 1.9) * 0.08 : 0, -9.5 * sunk, 0);
    torso.rotation.set(0, bend('twist'), -bend('lean') - sunk * 0.9);
    torso.position.y = WAIST + breath * 0.04;
    this.head.rotation.y = -torso.rotation.y * 0.8;
    torso.updateMatrix();
    figure.updateMatrix();

    for (const { arm, attack, pose } of held) {
      const fist = this.placeArm(arm, pose, breath * 0.06);
      if (arm.kind === 'rock') this.placeRock(attack, fist, time);
    }
    this.colorStones(hidden, elapsed);
  }

  private attackPose(arm: Arm, attack: Attack, heading: number, time: number): Pose {
    const at = (time - attack.landsAt) * STEP;
    if (attack.kind === 'rock') {
      const release = -tuning.warden.warning;
      return sample(at, [
        { at: release - tuning.warden.rock.windUp, pose: REST },
        { at: release - 0.12, pose: HOLDING },
        { at: release, pose: THROWN, ease: speedUp },
        { at: release + 0.16, pose: FOLLOWED, ease: slowDown },
        { at: release + 0.8, pose: REST },
      ]);
    }

    if (attack.result === undefined) {
      const { x, z } = attack.target.position;
      const furthest = tuning.warden.radius + tuning.warden.swipe.reach;
      const out = Math.min(Math.hypot(x, z), furthest);
      const bearing = Math.atan2(z, x) - heading;
      const ahead = Math.atan2(Math.sin(bearing), Math.cos(bearing)) * arm.side;
      const beside = Math.asin(FIST_TO_PLAYER / out);
      arm.strike = { angle: ((ahead + beside) * 180) / Math.PI, out };
    }
    const { angle, out } = arm.strike;
    const strike: Pose = { angle, out, up: 1.1, twist: 30, lean: 20 };
    const after: Frame[] =
      attack.result === 'parried'
        ? [{ at: 0.18, pose: { ...RAISED, up: 6, twist: -32, lean: -14 }, ease: slowDown }]
        : [
            {
              at: 0.18,
              pose: { angle: angle - 65, out: out * 0.9, up: 1.7, twist: 45, lean: 16 },
              ease: slowDown,
            },
          ];
    return sample(at, [
      { at: -tuning.warden.warning, pose: REST },
      { at: -0.24, pose: RAISED },
      { at: 0, pose: strike, ease: speedUp },
      ...after,
      { at: 0.85, pose: REST },
    ]);
  }

  /** Bends the arm so that the fist is where the pose puts it. Returns that place, in the world. */
  private placeArm(arm: Arm, pose: Pose, sway: number): Vector3 {
    const angle = radians(pose.angle) * arm.side;
    const fist = new Vector3(
      Math.cos(angle) * pose.out,
      pose.up + sway,
      Math.sin(angle) * pose.out,
    );
    const shoulder = arm.shoulder.clone().applyMatrix4(this.torso.matrix);
    const along = fist.clone().sub(shoulder);
    const half = along.length() / 2;
    along.normalize();
    // The elbow points out and a little back. A target past arm's length stretches the arm.
    const elbowSide = new Vector3(-0.4, 0.3, arm.side).projectOnPlane(along).normalize();
    const elbow = shoulder
      .clone()
      .addScaledVector(along, half)
      .addScaledVector(elbowSide, Math.sqrt(Math.max(0, BONE * BONE - half * half)));
    stretchBetween(arm.upper, shoulder, elbow);
    stretchBetween(arm.lower, elbow, fist);
    arm.fist.position.copy(fist);
    arm.fist.quaternion.copy(arm.lower.quaternion);
    return fist.applyMatrix4(this.figure.matrix);
  }

  private placeRock(attack: Attack | undefined, hand: Vector3, time: number): void {
    const { rock } = this;
    rock.visible = false;
    if (!attack) {
      this.rockFrom = this.rockParriedAt = undefined;
      return;
    }

    const release = attack.landsAt - steps(tuning.warden.warning);
    const { x, y, z } = attack.target.position;
    const target = new Vector3(x, y + 1, z);
    if (time < release) {
      rock.visible = this.collapsing === undefined;
      rock.position.copy(hand).y += 0.9;
    } else if (!attack.result && this.collapsing === undefined) {
      this.rockFrom ??= rock.position.clone();
      const portion = clamp01((time - release) / (attack.landsAt - release));
      rock.visible = true;
      rock.position.lerpVectors(this.rockFrom, target, portion);
      rock.position.y += 6 * portion * (1 - portion);
    } else if (attack.result === 'parried') {
      this.rockParriedAt ??= target.clone();
      const portion = (time - attack.landsAt) / steps(tuning.warden.rock.returnTime);
      rock.visible = portion < 1;
      rock.position.lerpVectors(this.rockParriedAt, this.chest(this.rockParriedAt), portion);
    }
    rock.rotation.set(time * 0.13, time * 0.09, 0);
  }

  private colorStones(hidden: boolean, elapsed: number): void {
    this.flash *= Math.exp(-14 * elapsed);
    this.opacity = mix(this.opacity, hidden ? 0.16 : 1, 1 - Math.exp(-12 * elapsed));
    for (const material of [...this.stones, this.eyes]) material.opacity = this.opacity;
    for (const stone of this.stones) stone.emissive.setScalar(this.flash * 0.22);
  }
}

/** Finds the pose at a time by easing between the frames on either side of it. */
function sample(at: number, frames: Frame[]): Pose {
  const next = frames.findIndex((frame) => at < frame.at);
  if (next === 0) return frames[0]!.pose;
  if (next === -1) return frames.at(-1)!.pose;
  const from = frames[next - 1]!;
  const to = frames[next]!;
  const portion = (to.ease ?? smooth)((at - from.at) / (to.at - from.at));
  const between = (key: keyof Pose) => mix(from.pose[key], to.pose[key], portion);
  return {
    angle: between('angle'),
    out: between('out'),
    up: between('up'),
    twist: between('twist'),
    lean: between('lean'),
  };
}
