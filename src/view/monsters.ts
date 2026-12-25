import {
  type Bone,
  BoxGeometry,
  type BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  type SkinnedMesh,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { clamp01, mix, smooth, speedUp } from '../math';
import type { BeastAttack, BeastFigure } from '../online/beasts';
import { apart, type Point } from '../sim/arena';
import type { MonsterKind } from '../sim/world';
import { STEP, steps, tuning } from '../tuning';
import { paint, Rig, type Tints } from './sculpt';
import { flat } from './shapes';

const { slinger } = tuning.hunt;
const STONE = 0x8d8a7a;
const DARK_STONE = 0x5e5c52;
const MOSS = 0x7ec24a;
const LEAF = 0xa6dc58;
const HIDE = 0x8a6a9c;
const PALE = 0xcdb8d6;
const CLOTH = 0xb5532f;
const BONE = 0xf2ead2;
const EYE = 0xffd34a;
const DARK = 0x1a1a20;

/** Those farther away than this, in metres, are too small to see. In a simpler picture it is less. */
const TOO_FAR = 75;
const SIMPLY_TOO_FAR = 42;
/** Only those closer than this have a shadow, in metres. */
const SHADOWS = 24;
/** At most this many are drawn, the closest ones. */
const MOST = 30;

/** The parts of a small monster that move. It faces +x. */
interface Joints {
  body: Bone;
  arms: [Bone, Bone];
  legs: [Bone, Bone];
  /** The sprout of a Mossling, and the head of a Slinger. */
  top: Bone;
}

const ball = (radius: number, fine = 1) => new IcosahedronGeometry(radius, fine);

/** A round lump of moss and stone with big claws and small legs. */
function sculptMossling(rig: Rig, root: Bone): Joints {
  const body = rig.bone(root, 0, 0.5, 0);
  rig
    .add(body, new DodecahedronGeometry(0.46, 1), STONE, { scale: [1, 0.92, 1.04], rough: 0.05, shade: 0.35, moss: MOSS })
    // A thick cap of moss, which hangs down over its back.
    .add(body, ball(0.45, 2), MOSS, { at: [-0.07, 0.15, 0], scale: [1, 0.74, 1.08], rough: 0.045, shade: 0.3 })
    .add(body, ball(0.16), LEAF, { at: [-0.32, 0.32, 0.2], rough: 0.03 })
    .add(body, ball(0.13), 0x6db040, { at: [-0.22, 0.42, -0.2], rough: 0.03 })
    // Its brow makes it look angry.
    .add(body, new BoxGeometry(0.14, 0.09, 0.3), DARK_STONE, { at: [0.42, 0.17, 0.17], turn: [22, 0, -12], rough: 0.02 })
    .add(body, new BoxGeometry(0.14, 0.09, 0.3), DARK_STONE, { at: [0.42, 0.17, -0.17], turn: [-22, 0, -12], rough: 0.02 })
    .add(body, new BoxGeometry(0.1, 0.13, 0.4), DARK, { at: [0.41, -0.14, 0] });
  for (const z of [-0.17, 0.17]) {
    rig
      .add(body, new SphereGeometry(0.1, 10, 8), DARK, { at: [0.385, 0.06, z], smooth: true })
      .add(body, new SphereGeometry(0.076, 10, 8), EYE, { at: [0.43, 0.06, z], smooth: true, glint: 1 });
  }
  for (const [z, up] of [[-0.14, 0], [-0.05, 1], [0.05, 0], [0.14, 1]] as const) {
    rig.add(body, new ConeGeometry(0.038, 0.1, 4), BONE, { at: [0.46, up ? -0.17 : -0.12, z], turn: [up ? 0 : 180, 0, 0] });
  }
  const top = rig.bone(body, -0.05, 0.46, 0);
  rig
    .add(top, new CylinderGeometry(0.018, 0.028, 0.22, 5), 0x5a8a34, { at: [0, 0.1, 0] })
    .add(top, ball(0.13), LEAF, { at: [0.09, 0.24, 0.05], scale: [1.1, 0.28, 0.6], turn: [0, -20, 24] })
    .add(top, ball(0.11), 0x8cd24c, { at: [-0.09, 0.22, -0.04], scale: [1.1, 0.28, 0.6], turn: [0, 20, -26] });

  const arms = [-1, 1].map((side) => {
    const arm = rig.bone(body, 0.06, 0.02, side * 0.46);
    rig
      .add(arm, ball(0.15), MOSS, { rough: 0.03, shade: 0.3 })
      .add(arm, new CylinderGeometry(0.085, 0.12, 0.34, 6), STONE, { at: [0.08, -0.2, side * 0.04], turn: [0, 0, 20], rough: 0.02 })
      .add(arm, new DodecahedronGeometry(0.17, 0), DARK_STONE, { at: [0.18, -0.42, side * 0.05], rough: 0.03, moss: MOSS });
    for (const z of [-0.1, 0, 0.1]) {
      rig.add(arm, new ConeGeometry(0.045, 0.24, 4), BONE, { at: [0.35, -0.46, side * 0.05 + z], turn: [0, 0, -100] });
    }
    return arm;
  }) as [Bone, Bone];
  const legs = [-1, 1].map((side) => {
    const leg = rig.bone(root, 0, 0.3, side * 0.2);
    rig
      .add(leg, new CylinderGeometry(0.11, 0.13, 0.26, 6), DARK_STONE, { at: [0, -0.12, 0], rough: 0.02 })
      .add(leg, new BoxGeometry(0.32, 0.12, 0.23), STONE, { at: [0.06, -0.24, 0], rough: 0.02, moss: MOSS });
    return leg;
  }) as [Bone, Bone];
  return { body, arms, legs, top };
}

/** A thin one with long arms and long ears, a rag around its neck, and a bag of stones. */
function sculptSlinger(rig: Rig, root: Bone): Joints {
  const body = rig.bone(root, 0, 0.62, 0);
  rig
    .add(body, new CylinderGeometry(0.17, 0.25, 0.5, 8), HIDE, { at: [0, 0.02, 0], rough: 0.02, shade: 0.3 })
    .add(body, new SphereGeometry(0.2, 9, 7), PALE, { at: [0.07, -0.02, 0], scale: [0.95, 1.1, 0.8], smooth: true })
    .add(body, new CylinderGeometry(0.27, 0.32, 0.2, 7), 0x5b4433, { at: [0, -0.25, 0], rough: 0.03 })
    .add(body, new TorusGeometry(0.2, 0.085, 5, 9).rotateX(Math.PI / 2), CLOTH, { at: [0.01, 0.27, 0], rough: 0.02 })
    .add(body, new BoxGeometry(0.05, 0.42, 0.28), CLOTH, { at: [-0.25, 0.08, 0], turn: [0, 0, -14], shade: 0.35 })
    .add(body, ball(0.17), 0x6d5036, { at: [-0.12, -0.2, -0.3], scale: [1, 1.05, 0.8], rough: 0.02, shade: 0.3 })
    .add(body, ball(0.08, 0), STONE, { at: [-0.08, -0.04, -0.31] });
  const top = rig.bone(body, 0.02, 0.36, 0);
  rig
    .add(top, new SphereGeometry(0.235, 11, 9), HIDE, { at: [0.02, 0.13, 0], scale: [1.08, 0.9, 1], smooth: true, shade: 0.2 })
    .add(top, new ConeGeometry(0.075, 0.26, 6), PALE, { at: [0.33, 0.07, 0], turn: [0, 0, -100] })
    .add(top, new BoxGeometry(0.09, 0.05, 0.38), 0x4d3a58, { at: [0.2, 0.235, 0], turn: [0, 0, -20] })
    // A crest, so that it can be told from afar.
    .add(top, new ConeGeometry(0.06, 0.34, 4), CLOTH, { at: [-0.06, 0.42, 0], turn: [0, 0, 18] })
    .add(top, new ConeGeometry(0.05, 0.26, 4), 0xe08a3a, { at: [-0.17, 0.35, 0], turn: [0, 0, 42] });
  for (const side of [-1, 1]) {
    rig
      .add(top, new SphereGeometry(0.06, 9, 7), DARK, { at: [0.205, 0.155, side * 0.1], smooth: true })
      .add(top, new SphereGeometry(0.046, 9, 7), EYE, { at: [0.238, 0.155, side * 0.105], smooth: true, glint: 1 })
      .add(top, new ConeGeometry(0.1, 0.52, 5), HIDE, { at: [-0.06, 0.2, side * 0.42], turn: [side * 76, 0, 10], scale: [1, 1, 0.45] })
      .add(top, new ConeGeometry(0.06, 0.38, 4), PALE, { at: [-0.015, 0.2, side * 0.39], turn: [side * 76, 0, 10], scale: [1, 1, 0.4] });
  }
  const arms = [-1, 1].map((side) => {
    const arm = rig.bone(body, 0.02, 0.18, side * 0.24);
    rig
      .add(arm, new SphereGeometry(0.08, 8, 6), HIDE, { smooth: true })
      .add(arm, new CylinderGeometry(0.05, 0.06, 0.5, 6), HIDE, { at: [0.03, -0.24, side * 0.03], turn: [0, 0, 6] })
      .add(arm, new CylinderGeometry(0.075, 0.075, 0.14, 6), 0x5b4433, { at: [0.05, -0.38, side * 0.04] })
      .add(arm, new SphereGeometry(0.095, 8, 6), PALE, { at: [0.06, -0.52, side * 0.04], smooth: true });
    return arm;
  }) as [Bone, Bone];
  const legs = [-1, 1].map((side) => {
    const leg = rig.bone(root, 0, 0.42, side * 0.13);
    rig
      .add(leg, new CylinderGeometry(0.075, 0.055, 0.38, 6), HIDE, { at: [0, -0.18, 0] })
      .add(leg, new BoxGeometry(0.27, 0.08, 0.15), 0x5b4433, { at: [0.06, -0.38, 0] });
    return leg;
  }) as [Bone, Bone];
  return { body, arms, legs, top };
}

const SCULPT: Record<MonsterKind, (rig: Rig, root: Bone) => Joints> = { mossling: sculptMossling, slinger: sculptSlinger };
/** Everyone of a kind has the same shape, which is made only once. */
const shapes = new Map<MonsterKind, BufferGeometry>();

/** One small monster. */
class Beast {
  readonly mesh: SkinnedMesh;
  private readonly root: Bone;
  private readonly joints: Joints;
  private readonly tints: Tints;
  private readonly rig = new Rig();
  /** Whom it shows right now. */
  id: number | undefined;
  private flash = 0;
  private walked = 0;
  private speed = 0;
  private grown = 0;
  private daze = 0;
  private wake = 0;
  private readonly last = new Vector3();
  private age = Math.random() * 10;

  constructor(readonly kind: MonsterKind) {
    // Its bones hang from its mesh, which is made of them.
    const root = (this.root = this.rig.bone(new Group()));
    this.joints = SCULPT[kind](this.rig, root);
    const { material, tints } = paint(kind === 'mossling' ? 0x2c3a18 : 0x35243c);
    tints.glint.value.set(0xffb020);
    this.tints = tints;
    if (!shapes.has(kind)) shapes.set(kind, this.rig.sculpture.build());
    this.mesh = this.rig.dress(shapes.get(kind)!, material);
    this.mesh.add(root);
  }

  /** Somebody else is shown with it from now on. */
  take(id: number, isNew: boolean): void {
    this.id = id;
    this.flash = this.daze = this.wake = this.speed = 0;
    // One that has come back grows out of the ground.
    this.grown = isNew ? 0 : 1;
    this.last.set(NaN, 0, 0);
  }

  showHurt(): void {
    this.flash = 1;
  }

  pose(figure: BeastFigure, time: number, elapsed: number): void {
    const { x, y, z, heading, isAwake, isDazed, attack } = figure;
    const { root, joints, kind, last } = this;
    const { body, arms, legs, top } = joints;
    this.age += elapsed;
    const ease = (now: number, to: number, pace: number) => mix(now, to, 1 - Math.exp(-pace * elapsed));
    const gone = Number.isNaN(last.x) ? 0 : Math.hypot(x - last.x, z - last.z);
    last.set(x, y, z);
    if (elapsed > 0) this.speed = ease(this.speed, Math.min(8, gone / elapsed), 12);
    this.walked += gone;
    this.grown = Math.min(1, this.grown + elapsed / 0.6);
    this.daze = ease(this.daze, isDazed ? 1 : 0, 14);
    this.wake = ease(this.wake, isAwake ? 1 : 0, 6);
    this.flash *= Math.exp(-11 * elapsed);
    this.tints.flash.value = 0.75 * this.flash;
    this.tints.gray.value = 0.35 * this.daze;

    const runs = clamp01(this.speed / 3);
    const isRound = kind === 'mossling';
    const swing = Math.sin(this.walked * (isRound ? 3.4 : 3));
    const hop = Math.abs(swing) * runs * (isRound ? 0.13 : 0.07);
    const breath = Math.sin(this.age * (isAwake ? 5 : 1.8));
    root.position.set(x, y + hop, z);
    root.rotation.set(0, -heading, 0);
    const squash = 1 - 0.12 * this.flash;
    const grown = smooth(this.grown);
    root.scale.set(grown / squash, grown * squash, grown / squash);
    legs[0].rotation.z = 0.9 * swing * runs;
    legs[1].rotation.z = -0.9 * swing * runs;
    // A sleepy one sits lower, and a dazed one sways.
    const sway = this.daze * Math.sin(this.age * 7);
    body.rotation.set(0.28 * sway, 0, -0.16 * runs + 0.16 * this.daze + 0.02 * breath);
    top.rotation.set(0.3 * sway, 0.25 * sway, 0.12 * breath * (isRound ? 1 : 0.3) - (1 - this.wake) * (isRound ? 0 : 0.35));

    const move = attack ? moveOf(attack, time) : undefined;
    if (isRound) {
      body.position.y = 0.5 - 0.09 * (1 - this.wake) + 0.012 * breath;
      const [back, slash] = [move?.back ?? 0, move?.strike ?? 0];
      // It rears up with both claws in the air, and comes down on whoever is there.
      body.rotation.z += 0.42 * back - 0.6 * slash;
      root.translateX(-0.18 * back + 0.75 * slash);
      root.position.y += 0.1 * back + 0.22 * Math.sin(Math.PI * clamp01(slash));
      for (const [i, arm] of arms.entries()) {
        const side = i === 0 ? -1 : 1;
        const rest = 0.12 * breath + 0.45 * swing * runs * side;
        arm.rotation.set(side * (0.25 * back - 0.15), 0, rest + 2.5 * back - 0.55 * slash + 0.7 * this.daze * sway);
      }
      return;
    }
    body.position.y = 0.62 - 0.08 * (1 - this.wake) + 0.012 * breath;
    const [back, slash] = [move?.back ?? 0, move?.strike ?? 0];
    body.rotation.z += 0.28 * back - 0.45 * slash;
    body.rotation.y = 0.5 * back - 0.45 * slash;
    // The right arm throws, and the left one points at the target.
    arms[1].rotation.set(0.12, 0, -0.35 * swing * runs + 3.3 * back + 1.1 * slash);
    arms[0].rotation.set(-0.12, 0, 0.35 * swing * runs + 1.5 * back);
  }

  /** Where the hand is that throws, out in the scene. */
  hand(): Vector3 {
    this.root.updateWorldMatrix(true, true);
    return this.joints.arms[1].localToWorld(new Vector3(0.08, -0.62, 0.04));
  }
}

/** How far back it leans before it strikes, and how far into the blow it is, from 0 to 1. */
function moveOf({ kind, startsAt, landsAt }: BeastAttack, time: number): { back: number; strike: number } {
  // The rock leaves the hand well before it gets there.
  const at = kind === 'sling' ? startsAt + steps(slinger.windUp) : landsAt;
  const left = (at - time) * STEP;
  const ready = (at - startsAt) * STEP;
  if (left > ready) return { back: 0, strike: 0 };
  const REACH = 0.09;
  const RECOVER = 0.4;
  if (left > REACH) return { back: smooth(clamp01((ready - left) / (ready - REACH) / 0.6)), strike: 0 };
  if (left > 0) return { back: left / REACH, strike: speedUp(1 - left / REACH) };
  return { back: 0, strike: 1 - smooth(clamp01(-left / RECOVER)) };
}

/** A rock on its way to somebody, or back to whoever threw it. */
class Rock {
  readonly mesh = new Group();
  private readonly from = new Vector3();
  id: number | undefined;

  constructor() {
    const stone = new Mesh(new DodecahedronGeometry(0.2, 0), flat(0x9b8f80));
    stone.castShadow = true;
    const glow = new MeshBasicMaterial({ color: 0xffb648, transparent: true, opacity: 0.32, depthWrite: false });
    this.mesh.add(stone, new Mesh(new SphereGeometry(0.31, 10, 8), glow));
    this.mesh.visible = false;
  }

  draw(attack: BeastAttack | undefined, time: number, hand: () => Vector3, target: Vector3 | undefined, thrower: Vector3): boolean {
    const { mesh } = this;
    mesh.visible = false;
    if (!attack) {
      this.id = undefined;
      return false;
    }
    const { startsAt, landsAt, result } = attack;
    const leaves = startsAt + steps(slinger.windUp);
    if (time < startsAt) return false;
    if (this.id !== attack.id || time < leaves) this.from.copy(hand());
    this.id = attack.id;
    if (time < leaves || !target) {
      mesh.visible = time < leaves;
      mesh.position.copy(this.from);
      mesh.scale.setScalar(smooth(clamp01((time - startsAt) / steps(0.2))));
      return false;
    }
    mesh.scale.setScalar(1);
    mesh.rotation.set(time * 0.21, time * 0.13, 0);
    const portion = (time - leaves) / (landsAt - leaves);
    if (portion < 1) {
      mesh.visible = true;
      mesh.position.lerpVectors(this.from, target, portion);
      mesh.position.y += 2.4 * portion * (1 - portion);
      return true;
    }
    if (result !== 'parried') return false;
    const back = (time - landsAt) / steps(slinger.returnTime);
    if (back >= 1) return false;
    mesh.visible = true;
    mesh.position.lerpVectors(target, thrower, back);
    mesh.position.y += 1.2 * back * (1 - back);
    return true;
  }
}

/** What there is to know for one frame. Places count from the village. */
export interface HuntPicture {
  beasts: BeastFigure[];
  /** Where the player is. */
  place: Point;
  /** The step at which a player is drawn, and where their chest is, by their seat. */
  timeOf(seat: number | undefined): number;
  chest(seat: number): Vector3 | undefined;
}

/** Draws the small monsters that are close enough to see. */
export class Monsters {
  readonly group = new Group();
  private readonly pool: Beast[] = [];
  private readonly rocks: Rock[] = [];
  /** Where each was seen last, also after it is gone. */
  private readonly places = new Map<number, { at: Vector3; kind: MonsterKind }>();
  private known: Set<number> | undefined;
  private far = TOO_FAR;

  /** The first ones are made at once, so that nothing stops when somebody comes to a camp. */
  constructor() {
    for (const kind of ['mossling', 'slinger'] as const) for (let i = 0; i < 6; i++) this.add(kind);
  }

  simplify(isSimple: boolean): void {
    this.far = isSimple ? SIMPLY_TOO_FAR : TOO_FAR;
  }

  private add(kind: MonsterKind): Beast {
    const beast = new Beast(kind);
    beast.mesh.visible = false;
    this.pool.push(beast);
    this.group.add(beast.mesh);
    return beast;
  }

  /** Returns where rocks are in the air. */
  draw({ beasts, place, timeOf, chest }: HuntPicture, elapsed: number): Vector3[] {
    const seen = beasts
      .filter((one) => apart(one, place) < this.far)
      .sort((a, b) => apart(a, place) - apart(b, place))
      .slice(0, MOST);
    for (const beast of this.pool) {
      if (beast.id === undefined || seen.some(({ id }) => id === beast.id)) continue;
      beast.id = undefined;
      beast.mesh.visible = false;
    }
    const flying: Vector3[] = [];
    let used = 0;
    for (const figure of seen) {
      const { id, kind, x, y, z, attack } = figure;
      const time = timeOf(attack?.target);
      let beast = this.pool.find((one) => one.id === id);
      if (!beast) {
        beast = this.pool.find((one) => one.id === undefined && one.kind === kind) ?? this.add(kind);
        beast.take(id, this.known !== undefined && !this.known.has(id));
        beast.mesh.visible = true;
      }
      beast.mesh.castShadow = apart(figure, place) < SHADOWS;
      beast.pose(figure, time, elapsed);
      const middle = new Vector3(x, y + tuning.hunt[kind].height / 2, z);
      this.places.set(id, { at: middle, kind });
      if (attack?.kind !== 'sling') continue;
      const rock = this.rocks[used] ?? this.addRock();
      used += 1;
      const hand = () => this.group.worldToLocal(beast.hand());
      if (rock.draw(attack, time, hand, chest(attack.target), middle)) flying.push(rock.mesh.position.clone());
    }
    for (const rock of this.rocks.slice(used)) rock.draw(undefined, 0, () => new Vector3(), undefined, new Vector3());
    this.known = new Set(beasts.map(({ id }) => id));
    return flying;
  }

  private addRock(): Rock {
    const rock = new Rock();
    this.rocks.push(rock);
    this.group.add(rock.mesh);
    return rock;
  }

  showHurt(id: number): void {
    this.pool.find((one) => one.id === id)?.showHurt();
  }

  /** The middle of one, and how far its side is from there. */
  middleOf(id: number): { at: Vector3; radius: number } | undefined {
    const place = this.places.get(id);
    return place && { at: place.at.clone(), radius: tuning.hunt[place.kind].radius };
  }
}

/** The colors of the bits that fly off. */
export const MONSTER_COLORS: Record<MonsterKind, number> = { mossling: MOSS, slinger: HIDE };
