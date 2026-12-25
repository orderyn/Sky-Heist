import {
  Bone,
  BoxGeometry,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Matrix4,
  Object3D,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Uint16BufferAttribute,
  Vector3,
} from 'three';
import { mix } from '../math';
import type { People, Pose } from './clips';
import { cloth } from './figures';
import { addBlade } from './gear';
import type { Placing, Rig } from './sculpt';

const SKIN = 0xe8b48c;
const HAIR = 0x5a2b1c;
const ORANGE = 0xf08a24;
const RED = 0xe5431b;
const SHIRT = 0x2f2a33;
const CLOTH = 0x3d4252;
const LEATHER = 0x6b4630;
const DARK_LEATHER = 0x4a2f20;
const STEEL = 0xc2ccd8;
const BRASS = 0xd9b45c;

/** The size of the blade, next to the one of the figures made of simple shapes. */
const SIZE = 0.72;
/** People are this much bigger than they were recorded, to stand out as much as the figures made of simple shapes. */
const TALL = 1.1;
/** The axis through a fist, from the palm to the back of the hand. */
const ACROSS = new Vector3(1, 0, 0);

/** A piece of clothing: its color, and how far it stands off the body, in metres. */
type Wear = [color: number, thick: number];

/** What covers each spot of the body, which stands with its arms out and looks along +x. */
function wearAt(bone: string, { x, y, z }: Vector3): Wear {
  if (/hand|index|middle|ring|pinky|thumb/.test(bone)) return [DARK_LEATHER, 0.003];
  if (bone.startsWith('lowerarm')) return Math.abs(z) > 0.56 ? [LEATHER, 0.012] : [SKIN, 0];
  if (bone.startsWith('upperarm')) return Math.abs(z) < 0.27 ? [SHIRT, 0.012] : [SKIN, 0];
  if (bone === 'Head' || bone === 'neck_01') return [SKIN, 0];
  if (/foot|ball/.test(bone)) return [DARK_LEATHER, 0.012];
  if (/thigh|calf/.test(bone)) return y < 0.4 ? [LEATHER, 0.022] : [CLOTH, 0.014];
  if (y < 1) return [CLOTH, 0.014];
  // The coat is open at the front.
  return x > 0.02 && Math.abs(z) < 0.035 + 0.12 * Math.max(0, y - 1.18) ? [SHIRT, 0.012] : [ORANGE, 0.024];
}

/** A body on its bones, ready to take on a pose. */
export class Body {
  readonly cape: Bone[] = [];
  private readonly turning = new Object3D();
  private readonly back = new Object3D();
  private readonly chest: Bone;
  /** How the weapon lies in the hand of someone who fights, and how far it is lowered now, in radians. */
  private readonly ready: Quaternion;
  private lowered = 0;

  constructor(
    rig: Rig,
    private readonly bones: Bone[],
    base: Object3D,
    readonly weapon: Bone,
    addTails: (back: Object3D, cape: Bone[]) => void,
  ) {
    this.chest = bones.find(({ name }) => name === 'spine_03')!;
    this.turning.add(base, this.back);
    this.turning.scale.setScalar(TALL);
    rig.tops.push(this.turning);
    addTails(this.back, this.cape);
    this.ready = weapon.quaternion.clone();
  }

  /** Lets the weapon hang by this angle, in radians. */
  lower(angle: number, elapsed: number): void {
    this.lowered = mix(this.lowered, angle, 1 - Math.exp(-(angle === 0 ? 45 : 9) * elapsed));
    this.weapon.quaternion.setFromAxisAngle(ACROSS, this.lowered).multiply(this.ready);
    this.weapon.position.set(0, 0.09, 0.03).add(new Vector3(-0.52 * SIZE, 0, 0).applyQuaternion(this.weapon.quaternion));
  }

  take(pose: Pose): void {
    this.bones.forEach((bone, index) => bone.quaternion.copy(pose.turns[index]!));
    this.bones[0]!.position.copy(pose.hips);
    // What hangs from the shoulders moves along with the chest, but always hangs down.
    const { back, chest, turning } = this;
    turning.updateMatrixWorld(true);
    const [neck, front] = [new Vector3(0, 0.17, 0), new Vector3(0, 0.17, 1)].map((spot) => turning.worldToLocal(chest.localToWorld(spot)));
    back.position.copy(neck!);
    back.rotation.y = Math.atan2(-(front!.z - neck!.z), front!.x - neck!.x);
  }

  tumble(turned: number): void {
    const { turning } = this;
    turning.rotation.z = -turned;
    turning.position.set(0, 1, 0).sub(new Vector3(0, 1, 0).applyEuler(turning.rotation));
  }
}

/** Builds the DPS out of the body that belongs to the recorded movements, with a face, hair and clothes made here. */
export function dressUp(rig: Rig, { SKELETON, BODY }: People, data: ArrayBuffer): Body {
  // The recorded people look along +z, and the figures of the game along +x.
  const base = new Object3D();
  base.rotation.y = Math.PI / 2;
  const bones: Bone[] = [];
  for (const { name, parent, at, turn } of SKELETON) {
    const bone = rig.bone(bones[parent] ?? base, ...(at as [number, number, number]));
    bone.name = name;
    bone.quaternion.fromArray(turn);
    bones.push(bone);
  }
  base.updateMatrixWorld(true);
  for (const bone of bones) rig.rests.set(bone, bone.matrixWorld.clone().invert());

  rig.sculpture.addReady(skinOf(BODY, SKELETON, data));
  const named = (name: string) => bones.find((bone) => bone.name === name)!;
  addFace(rig, named('Head'));
  addClothes(rig, named);

  const weapon = rig.bone(named('hand_r'));
  // The blade goes through the fist, with an edge toward the knuckles.
  weapon.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(new Vector3(0, 0, 1), new Vector3(1, 0, 0), new Vector3(0, 1, 0)));
  weapon.scale.setScalar(SIZE);
  addBlade(rig, weapon);

  // A head and hands that are a little too big read better from far off.
  named('Head').scale.setScalar(1.14);
  for (const hand of ['hand_l', 'hand_r']) named(hand).scale.setScalar(1.1);

  return new Body(rig, bones, base, weapon, (back, cape) => {
    for (const aside of [-0.07, 0.08]) {
      cloth(rig, { body: back, cape }, RED, { width: 0.1, wider: 0.06, length: 0.85, back: 0.15, up: 0.03, aside });
    }
  });
}

/** The body itself, in the colors of what covers it. */
function skinOf(body: People['BODY'], skeleton: People['SKELETON'], data: ArrayBuffer): BufferGeometry {
  const { count, corners } = body;
  const places = new Float32Array(data, body.places, 3 * count);
  const normals = new Int8Array(data, body.normals, 3 * count);
  const joints = new Uint8Array(data, body.joints, 4 * count);
  const weights = new Uint8Array(data, body.weights, 4 * count);
  const index = new Uint16Array(data, body.index, corners);
  // Corners in the same place share one direction, so that no seam opens where clothes stand off.
  const keyOf = (i: number) => [0, 1, 2].map((axis) => Math.round(places[3 * i + axis]! * 1000)).join();
  const outward = new Map<string, Vector3>();
  for (let i = 0; i < count; i++) {
    const out = new Vector3(normals[3 * i + 2], normals[3 * i + 1], -normals[3 * i]!).normalize();
    const same = outward.get(keyOf(i));
    if (same) same.add(out);
    else outward.set(keyOf(i), out);
  }
  for (const out of outward.values()) out.normalize();
  const [place, normal, color, bone, weight]: number[][] = [[], [], [], [], []];
  const paint = new Color();
  // Every corner stands on its own, like in all the other pieces.
  for (const i of index) {
    const spot = new Vector3(places[3 * i + 2], places[3 * i + 1], -places[3 * i]!);
    const out = outward.get(keyOf(i))!;
    const [first] = [0, 1, 2, 3].sort((a, b) => weights[4 * i + b]! - weights[4 * i + a]!);
    const [wear, thick] = wearAt(skeleton[joints[4 * i + first!]!]!.name, spot);
    // Folds and undersides are darker.
    paint.set(wear).multiplyScalar(0.88 + 0.12 * out.y);
    place!.push(...spot.addScaledVector(out, thick).toArray());
    normal!.push(...out.toArray());
    color!.push(paint.r, paint.g, paint.b);
    const sum = [0, 1, 2, 3].reduce((all, j) => all + weights[4 * i + j]!, 0);
    for (let j = 0; j < 4; j++) {
      bone!.push(joints[4 * i + j]!);
      weight!.push(weights[4 * i + j]! / sum);
    }
  }
  const piece = new BufferGeometry();
  piece.setAttribute('position', new Float32BufferAttribute(place!, 3));
  piece.setAttribute('normal', new Float32BufferAttribute(normal!, 3));
  piece.setAttribute('color', new Float32BufferAttribute(color!, 3));
  piece.setAttribute('extra', new Float32BufferAttribute(new Float32Array(2 * corners), 2));
  piece.setAttribute('skinIndex', new Uint16BufferAttribute(bone!, 4));
  piece.setAttribute('skinWeight', new Float32BufferAttribute(weight!, 4));
  return piece;
}

/** Eyes, brows, nose, mouth, ears and wild hair with a band. All places are as the body stands, in metres. */
function addFace(rig: Rig, head: Bone): void {
  const add = (shape: BufferGeometry, color: number, placing: Placing) => rig.add(head, shape, color, placing);
  for (const side of [-1, 1]) {
    add(new SphereGeometry(0.02, 12, 9), 0xffffff, { at: [0.0985, 1.7, 0.035 * side], turn: [0, -16 * side, 0], scale: [0.42, 1.05, 1.05], smooth: true });
    add(new SphereGeometry(0.0125, 10, 8), 0x6b3a1c, { at: [0.1045, 1.699, 0.034 * side], turn: [0, -16 * side, 0], scale: [0.36, 1.25, 0.95], smooth: true });
    add(new SphereGeometry(0.0065, 8, 6), 0x120c0a, { at: [0.1082, 1.699, 0.034 * side], scale: [0.3, 1.4, 1], smooth: true });
    add(new BoxGeometry(0.012, 0.006, 0.046), 0x241410, { at: [0.1045, 1.7205, 0.036 * side], turn: [-6 * side, -18 * side, 0] });
    add(new BoxGeometry(0.014, 0.01, 0.046), HAIR, { at: [0.1065, 1.738, 0.036 * side], turn: [12 * side, -16 * side, 0] });
    add(new SphereGeometry(0.024, 8, 6), SKIN, { at: [0.0, 1.69, 0.09 * side], scale: [0.8, 1.2, 0.45], smooth: true });
  }
  add(new ConeGeometry(0.0105, 0.034, 6), SKIN, { at: [0.119, 1.677, 0], turn: [0, 0, 16], smooth: true });
  add(new BoxGeometry(0.008, 0.006, 0.034), 0x9a4a3c, { at: [0.1045, 1.643, 0] });

  add(new SphereGeometry(0.112, 14, 9, 0, Math.PI * 2, 0, 1.7), HAIR, { at: [-0.012, 1.735, 0], turn: [0, 0, 24], scale: [1.06, 1, 0.94] });
  add(new TorusGeometry(0.109, 0.011, 6, 22).rotateX(Math.PI / 2), 0xfff1dc, { at: [-0.002, 1.762, 0], turn: [0, 0, 10], scale: [1.04, 1, 0.95] });
  const spikes: [up: number, round: number, long: number][] = [
    [66, 180, 0.16], [44, 180, 0.2], [22, 180, 0.19], [2, 172, 0.15], [4, -160, 0.15], [54, 135, 0.16], [54, -135, 0.16],
    [28, 145, 0.17], [28, -145, 0.17], [8, 128, 0.13], [8, -128, 0.13], [48, 92, 0.13], [48, -92, 0.13], [24, 100, 0.11], [24, -100, 0.11],
    [70, 40, 0.12], [70, -40, 0.12], [46, 40, 0.1], [44, -36, 0.11], [48, 4, 0.12], [30, 20, 0.08], [30, -18, 0.09], [84, 0, 0.12],
  ];
  for (const [aside, tip, long] of [[-0.05, 14, 0.085], [-0.012, -8, 0.1], [0.03, 10, 0.09], [0.066, -14, 0.075]] as const) {
    add(new ConeGeometry(0.026, long, 4), HAIR, { at: [0.104 - 3 * aside * aside, 1.768, aside], turn: [tip, 0, 198], scale: [0.6, 1, 1.1] });
  }
  for (const [up, round, long] of spikes) {
    const [a, b] = [(up * Math.PI) / 180, (round * Math.PI) / 180];
    const out = 0.09 + long * 0.32;
    add(new ConeGeometry(0.05, long, 5).rotateZ(a - Math.PI / 2).rotateY(-b), HAIR, {
      at: [Math.cos(a) * Math.cos(b) * out - 0.012, 1.742 + Math.sin(a) * out, Math.cos(a) * Math.sin(b) * out],
    });
  }
}

/** What stands off the body: scarf, belts, coat tails, a steel shoulder, and cuffs. */
function addClothes(rig: Rig, named: (name: string) => Bone): void {
  const [chest, belly, hips, neck] = [named('spine_03'), named('spine_01'), named('pelvis'), named('neck_01')];
  const ring = (radius: number, thick: number) => new TorusGeometry(radius, thick, 7, 18).rotateX(Math.PI / 2);
  rig.add(neck, ring(0.088, 0.04), RED, { at: [-0.03, 1.52, 0], turn: [0, 0, 14], smooth: true });
  rig.add(neck, ring(0.095, 0.034), 0xc93512, { at: [-0.03, 1.485, 0], turn: [6, 0, 16], smooth: true });
  rig.add(chest, new BoxGeometry(0.07, 0.07, 0.11), RED, { at: [-0.14, 1.49, 0] });
  rig.add(hips, ring(0.135, 0.022), LEATHER, { at: [0, 1.045, 0], scale: [0.96, 1.5, 1.14] });
  rig.add(hips, new BoxGeometry(0.02, 0.055, 0.07), BRASS, { at: [0.15, 1.045, 0] });
  rig.add(hips, new BoxGeometry(0.06, 0.09, 0.08), DARK_LEATHER, { at: [0.02, 1, 0.175], turn: [0, 0, 0] });
  rig.add(belly, new TorusGeometry(0.2, 0.014, 5, 26), LEATHER, { at: [0, 1.27, 0], turn: [48, 90, 0], scale: [0.98, 1, 0.76] });
  // The lower part of the coat, in four flaps.
  for (const [round, wide] of [[48, 62], [-48, 62], [132, 74], [-132, 74]] as const) {
    const flap = new CylinderGeometry(0.15, 0.215, 0.27, 6, 1, true, ((round - wide / 2 + 90) * Math.PI) / 180, (wide * Math.PI) / 180);
    const inside = flap.clone().scale(0.985, 1, 0.985);
    inside.setIndex([...inside.index!.array].reverse());
    rig.add(hips, flap, 0xd9741a, { at: [0, 0.915, 0], shade: 0.3 });
    rig.add(hips, inside, 0x8a4a14, { at: [0, 0.915, 0] });
  }
  const [shoulder, arm] = [named('clavicle_r'), named('upperarm_r')];
  rig.add(shoulder, new SphereGeometry(0.1, 12, 7, 0, Math.PI * 2, 0, Math.PI / 2), STEEL, { at: [-0.06, 1.455, 0.2], turn: [18, 0, 0], scale: [1.05, 0.85, 1.1] });
  rig.add(arm, new SphereGeometry(0.085, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0x8592a3, { at: [-0.06, 1.44, 0.28], turn: [40, 0, 0], scale: [1.05, 0.8, 1.1] });
  for (const [side, sign] of [['l', -1], ['r', 1]] as const) {
    rig.add(named(`lowerarm_${side}`), new TorusGeometry(0.044, 0.011, 6, 14), BRASS, { at: [-0.07, 1.43, 0.565 * sign] });
    rig.add(named(`calf_${side}`), ring(0.071, 0.017), DARK_LEATHER, { at: [-0.015, 0.405, 0.095 * sign], scale: [1, 1.6, 0.95] });
  }
}
