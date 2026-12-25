import {
  type Bone,
  BoxGeometry,
  type BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  type Group,
  IcosahedronGeometry,
  OctahedronGeometry,
  Quaternion,
  type SkinnedMesh,
  TorusGeometry,
  Vector3,
} from 'three';
import { scatter } from '../random';
import type { Boss } from '../sim/bosses';
import { radians, tuning } from '../tuning';
import { glowing, paint, Rig, type Tints } from './sculpt';
import { leaveNote, ROCK, WARDEN } from './shapes';

/** The stone that a boss is made of, what covers it from above, and the light along its edges. */
interface Stone {
  light: number;
  medium: number;
  dark: number;
  moss: number;
  rim: number;
}

export const STONES: Record<Boss, Stone> = {
  warden: { ...ROCK, rim: 0x33414e },
  // Lava that has cooled down, under a layer of ash.
  ember: { light: 0x6b5650, medium: 0x54423f, dark: 0x352a2b, moss: 0x8d8078, rim: 0x6b2c12 },
  // Slate with snow on it.
  storm: { light: 0x8398b8, medium: 0x687c9d, dark: 0x445370, moss: 0xe4eef8, rim: 0x3a5a86 },
};
const ICE = 0xbfe2f5;
const HORN = 0x2b2224;

/** Height of the waist, in metres. */
export const WAIST = 2.6;
/** The middle of its chest, and half its size each way. */
export const CHEST = new Vector3(0.25, 4.25, 0);
export const CHEST_SIZE = new Vector3(1.9, 1.95, 2.65);

/** The numbers of the pieces that fade by themselves: the body and the two arms. */
const BODY = 0;
const partOf = (side: 1 | -1) => (side === -1 ? 1 : 2);

/** One arm. The upper arm and the forearm are 1 m long, and get stretched into place. */
export interface ArmBones {
  upper: Bone;
  lower: Bone;
  fist: Bone;
}

/** The body of the Warden, with everything on it that moves. It faces +x and has its right side at +z. */
export interface Colossus {
  figure: Bone;
  /** Everything above the waist. */
  torso: Bone;
  head: Bone;
  jaw: Bone;
  /** First its left arm, then its right. */
  arms: [ArmBones, ArmBones];
  stone: SkinnedMesh;
  /** The signs carved into it, which glow. */
  runes: SkinnedMesh;
  tints: Tints;
}

const box = (x: number, y: number, z: number) => new BoxGeometry(x, y, z);
const lump = (radius: number) => new DodecahedronGeometry(radius, 0);
const drum = (top: number, bottom: number, height: number, sides = 7) =>
  new CylinderGeometry(top, bottom, height, sides);
const LEAVES = 0x5f9a4c;
const FULL = 0xffffff;
const FAINT = 0x9a9a9a;

export function buildColossus(parent: Group, boss: Boss): Colossus {
  const style = STONES[boss];
  const { medium, dark, moss } = style;
  const rig = new Rig();
  // The signs move with the same bones, so they are a second sculpture with the same numbers.
  const signs = new Rig();
  const random = scatter(5);
  const bone = (from: Group | Bone, x = 0, y = 0, z = 0) => {
    const made = rig.bone(from, x, y, z);
    signs.bones.push(made);
    return made;
  };
  const sign = (on: Bone, shape: BufferGeometry, color: number, placing: Parameters<Rig['add']>[3]) =>
    signs.add(on, shape, color, placing);

  const ground = bone(parent);
  const figure = bone(parent);
  const torso = bone(figure, 0, WAIST, 0);
  torso.rotation.order = 'ZYX';
  const head = bone(torso, 1, 6.95 - WAIST, 0);
  const jaw = bone(head, 0.25, -0.38, 0);

  // The rubble at its feet stays behind when it falls.
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2;
    const radius = 0.5 + random() * 0.45;
    const out = tuning.warden.radius - radius * 0.75;
    const shape = i % 4 === 1 ? box(radius * 1.7, radius * 1.3, radius * 1.4) : lump(radius);
    rig.add(ground, shape, i % 3 ? medium : dark, {
      at: [Math.cos(angle) * out, 0.12 + 0.12 * random(), Math.sin(angle) * out],
      turn: [random() * 34, random() * 170, random() * 34],
      rough: 0.06,
      shade: 0.3,
      moss,
    });
  }

  buildTrunk(rig, figure, style);
  buildChest(rig, torso, style);
  buildHead(rig, head, jaw, style);
  const arms = ([-1, 1] as const).map((side) => {
    buildShoulder(rig, torso, side, style);
    const [upper, lower, fist] = [bone(figure), bone(figure), bone(figure)];
    buildArm(rig, { upper, lower, fist }, side, style);
    return { upper, lower, fist };
  }) as Colossus['arms'];

  // A gem in its chest, and lines on its brow, its belt, its shoulders and its arms.
  const front = CHEST.x + 1.86;
  sign(torso, new OctahedronGeometry(0.25, 0), FULL, { at: [front, 4.92 - WAIST, 0], scale: [0.6, 1.5, 1] });
  for (const side of [-1, 1]) {
    sign(torso, box(0.06, 0.5, 0.07), FAINT, { at: [front - 0.02, 5.36 - WAIST, 0.26 * side], turn: [-34 * side, 0, 14] });
    sign(head, box(0.06, 0.07, 0.4), FULL, { at: [0.99, 0.46, 0.3 * side], turn: [-22 * side, 0, 0] });
  }
  sign(head, new OctahedronGeometry(0.15, 0), FULL, { at: [0.98, 0.56, 0], scale: [0.6, 1.4, 1] });
  for (let i = 0; i < 12; i++) {
    const angle = radians(i * 30 + 15);
    const tall = i % 3 === 0 ? 0.46 : 0.24;
    sign(figure, box(0.05, tall, 0.1), i % 3 === 0 ? FULL : FAINT, {
      at: [Math.cos(angle) * 2.0, 2.02, Math.sin(angle) * 2.0],
      turn: [0, -(i * 30 + 15), 0],
    });
  }
  // Down its back, for whoever fights from there.
  for (let i = 0; i < 3; i++) {
    sign(torso, box(0.07, 0.34, 0.12), i === 1 ? FULL : FAINT, {
      at: [CHEST.x - 2.02 + 0.1 * Math.abs(i - 1), 3.4 + i * 0.62 - WAIST, 0],
      turn: [0, 0, 12 * (1 - i)],
    });
  }
  arms.forEach(({ upper, lower, fist }, index) => {
    const side = index === 0 ? -1 : 1;
    const part = partOf(side);
    const circle = (radius: number, thick: number) => new TorusGeometry(radius, thick, 4, 18);
    sign(torso, circle(0.52, 0.055), FULL, { at: [0.62, 5.62 - WAIST, 3.42 * side], turn: [-14 * side, 24 * side, 0] });
    sign(torso, new OctahedronGeometry(0.17, 0), FULL, { at: [0.66, 5.62 - WAIST, 3.45 * side], scale: [1, 1.5, 0.5] });
    for (const up of [-0.2, 0.18]) {
      const ring = new TorusGeometry(0.76 + up * 0.22, 0.04, 4, 7).rotateX(Math.PI / 2);
      sign(lower, ring, FULL, { at: [0, up, 0], scale: [1, 0.5, 1], part });
    }
    sign(upper, box(0.07, 0.4, 0.1), FAINT, { at: [0.64, 0, 0], part });
    for (const z of [-0.45, 0, 0.45]) sign(fist, box(0.1, 0.12, 0.2), FULL, { at: [0.82, 0.92, z], part });
  });

  DRESSES[boss]({ rig, signs, figure, torso, head, jaw, arms }, style);

  const { material, tints } = paint(style.rim);
  // Switching this on later would rebuild the shaders in the middle of a fight.
  material.transparent = true;
  const stone = rig.build(material);
  const runes = signs.build(glowing(tints.solid));
  runes.castShadow = runes.receiveShadow = false;
  for (const one of [material, runes.material as typeof material]) leaveNote(one, WARDEN);
  parent.add(stone, runes);
  return { figure, torso, head, jaw, arms, stone, runes, tints };
}

/** Layers of rock from the ground up to its waist, with slabs that lean against them. */
function buildTrunk(rig: Rig, figure: Bone, { light, medium, dark, moss }: Stone): void {
  const put = (shape: BufferGeometry, color: number, placing: Parameters<Rig['add']>[3]) =>
    rig.add(figure, shape, color, { part: BODY, ...placing });
  put(drum(2.05, 2.4, 1.1, 9), dark, { at: [0, 0.35, 0], rough: 0.08, shade: 0.4 });
  put(drum(1.85, 2.1, 0.8, 9), medium, { at: [0, 1.2, 0], turn: [0, 13, 0], rough: 0.07, moss });
  put(drum(1.95, 1.75, 0.62, 12), light, { at: [0, 2.02, 0], rough: 0.02 });
  put(drum(1.6, 1.85, 0.5, 9), medium, { at: [0, 2.55, 0], turn: [0, 20, 0], rough: 0.05 });
  for (let i = 0; i < 9; i++) {
    const angle = radians(i * 40 + 10);
    put(box(0.34, 1.35 + 0.3 * (i % 3), 0.95), i % 2 ? medium : light, {
      at: [Math.cos(angle) * 2.12, 0.72, Math.sin(angle) * 2.12],
      turn: [0, -(i * 40 + 10), 14],
      rough: 0.06,
      shade: 0.35,
      moss,
    });
  }
}

function buildChest(rig: Rig, torso: Bone, { light, medium, dark, moss }: Stone): void {
  const put = (shape: BufferGeometry, color: number, placing: Parameters<Rig['add']>[3]) =>
    rig.add(torso, shape, color, { part: BODY, ...placing });
  put(new IcosahedronGeometry(1, 2), light, {
    at: [CHEST.x, CHEST.y - WAIST, 0],
    scale: [CHEST_SIZE.x, CHEST_SIZE.y, CHEST_SIZE.z],
    rough: 0.012,
    shade: 0.42,
    moss,
  });
  put(drum(0.8, 1.15, 1.1, 8), medium, { at: [0.5, 6 - WAIST, 0], rough: 0.04, moss });
  // The frame of the gem.
  put(new TorusGeometry(0.4, 0.09, 4, 6), dark, { at: [CHEST.x + 1.78, 4.92 - WAIST, 0], turn: [0, 90, 8] });
  // Broken slabs along its spine, between the places where it cracks.
  const slabs: [up: number, tall: number, back: number][] = [[3.1, 0.7, 1.75], [3.85, 0.95, 2.0], [4.65, 1.15, 1.98], [5.4, 1.2, 1.62]];
  for (const [index, [up, tall, back]] of slabs.entries()) {
    for (const side of [-1, 1]) {
      put(new ConeGeometry(0.34, tall, 4), index % 2 ? medium : dark, {
        at: [CHEST.x - back, up - WAIST, 0.3 * side],
        turn: [16 * side, 45, 52 - index * 7],
        rough: 0.05,
        moss,
      });
    }
  }
}

function buildHead(rig: Rig, head: Bone, jaw: Bone, { light, medium, dark, moss }: Stone): void {
  const put = (shape: BufferGeometry, color: number, placing: Parameters<Rig['add']>[3]) =>
    rig.add(head, shape, color, { part: BODY, ...placing });
  put(lump(1.02), light, { at: [-0.06, 0.05, 0], turn: [11, 20, 0], rough: 0.04, shade: 0.3 });
  // A heavy brow over dark sockets, a nose and cheeks.
  put(box(0.5, 0.34, 1.72), medium, { at: [0.7, 0.42, 0], turn: [0, 0, -10], rough: 0.05, moss });
  put(box(0.3, 0.42, 1.4), 0x2c2824, { at: [0.66, 0.08, 0] });
  put(box(0.42, 0.52, 0.24), medium, { at: [0.88, 0, 0], turn: [0, 0, 14], rough: 0.03 });
  for (const side of [-1, 1]) {
    put(box(0.5, 0.5, 0.42), light, { at: [0.52, -0.2, 0.72 * side], turn: [0, 24 * side, 0], rough: 0.05 });
    put(box(0.36, 0.95, 0.3), dark, { at: [0.05, -0.12, 0.98 * side], turn: [8 * side, 0, 6], rough: 0.05 });
  }
  const chin = (shape: BufferGeometry, color: number, placing: Parameters<Rig['add']>[3]) =>
    rig.add(jaw, shape, color, { part: BODY, ...placing });
  chin(box(0.85, 0.4, 1.12), medium, { at: [0.32, -0.26, 0], turn: [0, 0, 4], rough: 0.05, shade: 0.35 });
  chin(box(0.3, 0.42, 0.6), light, { at: [0.72, -0.36, 0], turn: [0, 0, -8], rough: 0.04 });
  for (const z of [-0.4, -0.14, 0.14, 0.4]) chin(box(0.12, 0.2, 0.15), 0xb4ab9c, { at: [0.68, 0, z] });
}

function buildShoulder(rig: Rig, torso: Bone, side: 1 | -1, { light, medium, dark, moss }: Stone): void {
  const put = (shape: BufferGeometry, color: number, placing: Parameters<Rig['add']>[3]) =>
    rig.add(torso, shape, color, { part: BODY, ...placing });
  const at = (x: number, y: number, z: number): [number, number, number] => [x, y - WAIST, z * side];
  put(lump(1.12), light, { at: at(0.2, 5.4, 2.4), scale: [1, 0.95, 1.05], turn: [20, 40 * side, 0], rough: 0.06, shade: 0.35 });
  put(drum(1.05, 1.42, 0.5, 6), medium, { at: at(0.15, 5.98, 2.62), turn: [22 * side, 30, 0], rough: 0.05, moss });
  put(drum(1.4, 1.2, 0.34, 6), dark, { at: at(0.15, 5.6, 2.74), turn: [22 * side, 30, 0], rough: 0.04 });
  put(drum(0.74, 0.74, 0.22, 10).rotateX(Math.PI / 2), dark, { at: at(0.6, 5.62, 3.3), turn: [-14 * side, 24 * side, 0] });
  for (const [x, z, tall] of [[-0.75, 2.5, 0.8], [0.95, 2.75, 0.55], [-0.4, 3.25, 0.5]] as const) {
    put(new ConeGeometry(0.24, tall, 4), light, { at: at(x, 6.2 + tall / 3, z), turn: [16 * side, 45, x * -14], rough: 0.05 });
  }
}

/** The pieces of an arm are as tall as a share of its length, which is about 2.3 m each for its two halves. */
function buildArm(rig: Rig, { upper, lower, fist }: ArmBones, side: 1 | -1, { light, medium, dark, moss }: Stone): void {
  const part = partOf(side);
  const HALF = 2.3;
  const flat = (scale: number): [number, number, number] => [1, scale / HALF, 1];
  rig.add(upper, drum(0.6, 0.72, 1, 8), medium, { part, shade: 0.25, rough: 0.03 });
  rig.add(upper, lump(0.78), light, { at: [0, 0.42, 0], scale: flat(0.95), part, rough: 0.04 });
  rig.add(upper, box(0.3, 0.55, 0.9), light, { at: [0.5, 0, 0], part, rough: 0.05, moss });

  rig.add(lower, drum(0.78, 0.58, 1, 8), light, { part, shade: 0.3, rough: 0.03 });
  for (let i = 0; i < 5; i++) {
    const angle = radians(i * 72);
    rig.add(lower, box(0.24, 0.62, 0.62), i % 2 ? medium : dark, {
      at: [Math.cos(angle) * 0.72, 0.02, Math.sin(angle) * 0.72],
      turn: [0, -i * 72, -6],
      part,
      rough: 0.05,
    });
  }

  rig.add(fist, lump(1.02), medium, { scale: [1, 0.95, 1.05], turn: [10, 30, 0], part, rough: 0.05, shade: 0.2 });
  rig.add(fist, box(1.1, 0.5, 1.5), light, { at: [0.12, 0.52, 0], part, rough: 0.05 });
  for (const [i, z] of [-0.58, -0.19, 0.2, 0.6].entries()) {
    const long = i === 1 || i === 2 ? 0.62 : 0.54;
    rig.add(fist, box(0.56, 0.44, 0.35), light, { at: [0.55, 0.78, z], turn: [0, 0, -14], part, rough: 0.04 });
    rig.add(fist, box(0.42, long, 0.33), medium, { at: [0.9, 0.42, z], turn: [0, 0, 8], part, rough: 0.04 });
  }
  rig.add(fist, box(0.8, 0.4, 0.36), light, { at: [0.55, 0, -0.78 * side], turn: [0, 24 * side, 30], part, rough: 0.05 });
}

/** Everything that a boss can wear. */
type Parts = { rig: Rig; signs: Rig } & Pick<Colossus, 'figure' | 'torso' | 'head' | 'jaw' | 'arms'>;
type Placing = Parameters<Rig['add']>[3];

/** What only one of them has. */
const DRESSES: Record<Boss, (parts: Parts, stone: Stone) => void> = {
  warden: dressWarden,
  ember: dressEmber,
  storm: dressStorm,
};

/** Its shoulders carry what has grown or been built there while it slept. */
function dressWarden({ rig, torso, head }: Parts, { light, medium, moss }: Stone): void {
  const hang = (shape: BufferGeometry, color: number, placing: Placing) =>
    rig.add(torso, shape, color, { part: BODY, ...placing });
  const crown = (shape: BufferGeometry, color: number, placing: Placing) =>
    rig.add(head, shape, color, { part: BODY, ...placing });
  // Roots and leaves that hang from its collar.
  for (const [round, long] of [[64, 1.1], [-66, 1.35], [58, 0.7], [-172, 0.9], [168, 1.2]] as const) {
    const angle = radians(round);
    const out = 1.02;
    const at: [number, number, number] = [
      CHEST.x + Math.cos(angle) * CHEST_SIZE.x * out * 0.86,
      5.2 - long / 2 - WAIST,
      Math.sin(angle) * CHEST_SIZE.z * out * 0.86,
    ];
    hang(box(0.09, long, 0.2), LEAVES, { at, turn: [round > 0 ? -10 : 10, -round, 0], rough: 0.05, shade: 0.45 });
  }
  // What is left of a stone crown.
  const points: [round: number, tall: number][] = [[0, 0.8], [38, 1.15], [-38, 0.6], [78, 0.75], [-78, 1.2], [122, 1.0], [-122, 0.5], [180, 0.85]];
  crown(drum(0.98, 1.02, 0.26, 10), medium, { at: [-0.12, 0.72, 0], rough: 0.03, moss });
  for (const [round, tall] of points) {
    const angle = radians(round);
    crown(new CylinderGeometry(0.1, 0.27, tall, 4), light, {
      at: [-0.12 + Math.cos(angle) * 0.88, 0.76 + tall / 2, Math.sin(angle) * 0.88],
      turn: [Math.sin(angle) * 12, -round + 45, -Math.cos(angle) * 12],
      rough: 0.05,
      moss,
    });
  }
  crown(lump(0.62), moss, { at: [-0.35, 0.86, 0], scale: [1.2, 0.42, 1.2] });

  // A small tree.
  const at = (x: number, y: number, z: number): [number, number, number] => [x, y - WAIST, z];
  hang(drum(0.07, 0.13, 0.95, 6), 0x6b4a35, { at: at(0.1, 6.65, -2.5), turn: [-8, 0, 6] });
  for (const [x, y, z, size] of [[0.12, 7.35, 2.45, 0.52], [-0.25, 7.05, 2.2, 0.34], [0.4, 7.08, 2.75, 0.32]] as const) {
    hang(new IcosahedronGeometry(size, 1), LEAVES, { at: at(x, y, -z), rough: 0.07, shade: 0.35 });
  }
  // The gate of a shrine.
  for (const z of [2.2, 2.95]) hang(box(0.18, 0.85, 0.18), 0xb4ab9c, { at: at(0.1, 6.62, z), turn: [6, 0, 0], shade: 0.25 });
  hang(box(0.26, 0.16, 1.25), 0xb4ab9c, { at: at(0.1, 7.08, 2.54), turn: [6, 0, 0], moss });
}

/** Horns, a volcano on each shoulder, and lava that shines through every crack. */
function dressEmber({ rig, signs, figure, torso, head, jaw, arms }: Parts, { medium, dark }: Stone): void {
  const glow = (on: Bone, shape: BufferGeometry, placing: Placing, color = FULL) => signs.add(on, shape, color, placing);
  for (const side of [-1, 1] as const) {
    // Each horn bends out, forward and up.
    const bends: [x: number, y: number, z: number, thick: number, long: number, out: number][] = [
      [-0.1, 0.72, 0.95, 0.36, 0.75, 64],
      [0, 1.12, 1.42, 0.3, 0.75, 38],
      [0.16, 1.68, 1.7, 0.23, 0.75, 12],
      [0.36, 2.26, 1.72, 0.15, 0.7, -10],
    ];
    for (const [x, y, z, thick, long, out] of bends) {
      const shape = new CylinderGeometry(thick * 0.8, thick, long, 6);
      rig.add(head, shape, HORN, { at: [x, y, z * side], turn: [out * side, 0, -14], part: BODY, rough: 0.03, shade: 0.2 });
    }
    glow(head, new ConeGeometry(0.13, 0.6, 5), { at: [0.5, 2.78, 1.6 * side], turn: [-18 * side, 0, -16] });
    // A volcano, open at the top.
    const top: [number, number, number] = [0.1, 6.62 - WAIST, 2.5 * side];
    rig.add(torso, drum(0.58, 1.15, 1.15, 8), dark, { at: top, turn: [10 * side, 0, 0], part: BODY, rough: 0.07, shade: 0.25 });
    rig.add(torso, new TorusGeometry(0.56, 0.13, 4, 8).rotateX(Math.PI / 2), medium, { at: [0.1, 7.17 - WAIST, 2.6 * side], turn: [10 * side, 0, 0], part: BODY, rough: 0.05 });
    glow(torso, drum(0.5, 0.5, 0.08, 8), { at: [0.1, 7.2 - WAIST, 2.6 * side], turn: [10 * side, 0, 0] });
    for (const [round, long] of [[20, 0.9], [140, 0.7], [255, 0.8]] as const) {
      const angle = radians(round);
      const at: [number, number, number] = [0.1 + Math.cos(angle) * 0.92, 6.55 - WAIST, 2.5 * side + Math.sin(angle) * 0.92];
      glow(torso, box(0.1, long, 0.16), { at, turn: [0, -round, 27] }, FAINT);
    }
    // Tusks.
    rig.add(jaw, new ConeGeometry(0.13, 0.62, 5), 0xcbb8a4, { at: [0.72, 0.12, 0.52 * side], turn: [10 * side, 0, -8], part: BODY });
  }
  // A crown of flames.
  for (const round of [-60, -30, 0, 30, 60]) {
    const angle = radians(round);
    const tall = 0.95 - Math.abs(round) * 0.006;
    glow(head, new ConeGeometry(0.17, tall, 4), { at: [-0.1 + Math.cos(angle) * 0.78, 0.8 + tall / 2, Math.sin(angle) * 0.78], turn: [0, 45, 0] }, round % 60 === 0 ? FULL : FAINT);
  }
  // Teeth that glow, because there is fire behind them.
  glow(jaw, box(0.5, 0.1, 0.9), { at: [0.34, -0.02, 0] });
  // Lava in the seams of its chest, its belly and its arms, each a crooked line.
  const seam = (on: Bone, points: [number, number, number][], thick: number, part = BODY) => {
    for (let i = 1; i < points.length; i++) {
      const [from, to] = [new Vector3(...points[i - 1]!), new Vector3(...points[i]!)];
      const way = to.clone().sub(from);
      const middle = from.clone().add(to).multiplyScalar(0.5);
      const shape = box(thick, way.length() * 1.08, thick);
      const turn = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), way.normalize());
      shape.applyQuaternion(turn);
      signs.add(on, shape, FULL, { at: [middle.x, middle.y, middle.z], part });
    }
  };
  const around = (points: [round: number, up: number][], out: number): [number, number, number][] =>
    points.map(([round, up]) => [Math.cos(radians(round)) * out, up, Math.sin(radians(round)) * out]);
  for (const start of [0, 72, 144, 216, 288]) {
    seam(figure, around([[start, 1.5], [start + 14, 1.05], [start + 5, 0.75], [start + 24, 0.2]], 2.34), 0.11);
    seam(figure, around([[start + 40, 2.3], [start + 47, 2.0], [start + 40, 1.72]], 1.98), 0.09);
  }
  arms.forEach(({ lower, fist }, index) => {
    const part = partOf(index === 0 ? -1 : 1);
    for (const start of [30, 150, 270]) seam(lower, around([[start, 0.42], [start + 22, 0.12], [start - 4, -0.12], [start + 14, -0.4]], 0.84), 0.09, part);
    for (const z of [-0.38, 0.02, 0.4]) signs.add(fist, box(0.5, 0.07, 0.07), FULL, { at: [0.7, 1.0, z], turn: [0, 0, -14], part });
  });
}

/** A ring of light behind its head, and crystals that grow out of it everywhere. */
function dressStorm({ rig, signs, torso, head, arms }: Parts, { light }: Stone): void {
  const crystal = (on: Bone, at: [number, number, number], turn: [number, number, number], size: number, long: number, part = BODY) => {
    const shape = new CylinderGeometry(0.62, 1, 0.72, 5).translate(0, 0.36, 0);
    rig.add(on, shape, ICE, { at, turn, scale: [size, long, size], part, shade: 0.45 });
    const tip = new ConeGeometry(0.62, 0.34, 5).translate(0, 0.89, 0);
    signs.add(on, tip, FULL, { at, turn, scale: [size, long, size], part });
  };
  for (const side of [-1, 1] as const) {
    // A fan of them on each shoulder, the longest in the middle.
    const fan: [x: number, z: number, lean: number, size: number, long: number][] = [
      [0.05, 2.55, 14, 0.42, 2.7],
      [0.6, 2.75, 30, 0.32, 1.9],
      [-0.5, 2.7, 26, 0.34, 2.1],
      [0.15, 3.2, 48, 0.3, 1.7],
      [0.15, 1.95, -8, 0.26, 1.4],
    ];
    for (const [x, z, lean, size, long] of fan) crystal(torso, [x, 5.85 - WAIST, z * side], [lean * side, 0, -x * 26], size, long);
  }
  // Down its back, in place of a spine.
  for (const [up, back, long] of [[3.6, 1.7, 1.2], [4.5, 1.85, 1.7], [5.4, 1.5, 1.9]] as const) {
    for (const side of [-1, 1]) crystal(torso, [CHEST.x - back, up - WAIST, 0.55 * side], [18 * side, 0, 58], 0.26, long);
  }
  // A crest, and the ring of light behind it.
  for (const [x, lean, long] of [[0.42, -16, 0.9], [0, 2, 1.35], [-0.42, 24, 1.1]] as const) {
    crystal(head, [x, 0.72, 0], [0, 0, lean], 0.2, long);
  }
  const HALO: [number, number, number] = [-0.95, 0.35, 0];
  signs.add(head, new TorusGeometry(1.75, 0.075, 5, 32).rotateY(Math.PI / 2), FULL, { at: HALO });
  signs.add(head, new TorusGeometry(1.42, 0.035, 4, 32).rotateY(Math.PI / 2), FAINT, { at: HALO });
  for (let i = 0; i < 10; i++) {
    const angle = radians(i * 36 + 18);
    const at: [number, number, number] = [HALO[0], HALO[1] + Math.sin(angle) * 2.05, Math.cos(angle) * 2.05];
    signs.add(head, new OctahedronGeometry(0.17, 0), FULL, { at, scale: [0.6, 1.6, 1], turn: [90 - (i * 36 + 18), 0, 0] });
  }
  // A beard of ice.
  for (const [z, long] of [[-0.42, 0.7], [-0.15, 1.05], [0.15, 1.0], [0.42, 0.65]] as const) {
    rig.add(head, new ConeGeometry(0.17, long, 5).rotateX(Math.PI), ICE, { at: [0.95, -0.62 - long / 2, z], part: BODY, shade: 0.3 });
  }
  arms.forEach(({ lower, upper }, index) => {
    const side = index === 0 ? -1 : 1;
    const part = partOf(side);
    // The bones of an arm are stretched to more than twice their length.
    for (const [up, long] of [[0.28, 0.5], [0, 0.62], [-0.26, 0.45]] as const) {
      crystal(lower, [0, up, 0.62 * side], [62 * side, 0, 0], 0.2, long, part);
    }
    rig.add(upper, new OctahedronGeometry(0.42, 0), light, { at: [0, 0.1, 0.62 * side], scale: [1, 0.6, 0.7], part });
  });
}
