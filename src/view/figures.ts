import {
  type Bone,
  BoxGeometry,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  type Object3D,
  SphereGeometry,
  TorusGeometry,
  Uint16BufferAttribute,
} from 'three';
import type { Role } from '../sim/roles';
import type { Rig } from './sculpt';

export const ROLE_COLORS: Record<Role, number> = {
  tank: 0x3f7fd6,
  dps: 0xf08a24,
  subDps: 0x9460d8,
  healer: 0x1fa58c,
};

const STEEL = 0xc2ccd8;
const DARK_STEEL = 0x8592a3;
const LEATHER = 0x6b4630;
const DARK = 0x17202b;
const SKIN = 0xf0c9a4;
const BRASS = 0xc9a45a;

/** The parts of a figure that move. */
export interface Joints {
  body: Object3D;
  head: Bone;
  /** From the hips, first the left one. */
  legs: [Bone, Bone];
  /** The upper arm and the forearm, first on the left. Both are 1 m long and get stretched into place. */
  arms: [[Bone, Bone], [Bone, Bone]];
  /** Down the back, each one hanging from the one before it. */
  cape: Bone[];
}

/** Height of the hips, and of the neck, in metres. */
const HIPS = 0.52;
const NECK = 1.18;
const CAPE_ROWS = 4;

const ball = (radius: number, fine = 14) => new SphereGeometry(radius, fine, Math.ceil(fine * 0.7));
const dome = (radius: number) => new SphereGeometry(radius, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
const tube = (top: number, bottom: number, height: number, sides = 9) =>
  new CylinderGeometry(top, bottom, height, sides);
const box = (x: number, y: number, z: number) => new BoxGeometry(x, y, z);
/** A ring that lies flat. */
const hoop = (radius: number, thick: number, sides = 14) =>
  new TorusGeometry(radius, thick, 5, sides).rotateX(Math.PI / 2);
const spike = (radius: number, height: number, sides = 5) => new ConeGeometry(radius, height, sides);

/** Builds the figure of a role, which faces +x and has its right side at +z. */
export function figureFor(role: Role, rig: Rig, body: Bone): Joints {
  const sides = [-1, 1] as const;
  const head = rig.bone(body, 0, NECK, 0);
  const legs = sides.map((side) => rig.bone(body, 0, HIPS, 0.17 * side)) as Joints['legs'];
  const arms = sides.map(() => [rig.bone(body), rig.bone(body)]) as Joints['arms'];
  const joints: Joints = { body, head, legs, arms, cape: [] };
  FIGURES[role](rig, joints);
  return joints;
}

/** A sleeve and a hand for each arm. */
function sleeves(rig: Rig, { arms }: Joints, upper: number, lower: number, hand: number, wide = 0): void {
  for (const [over, under] of arms) {
    rig.add(over, tube(0.085 + wide / 3, 0.1, 1.05, 7), upper, { shade: 0.2 });
    rig.add(under, tube(0.1 + wide, 0.075, 0.86, 7), lower, { at: [0, wide ? 0.05 : -0.05, 0] });
    // It is as tall as the arm is long, which is about 0.3 m.
    rig.add(under, ball(0.095, 8), hand, { at: [0, 0.48, 0], scale: [1, 3.2, 1], smooth: true });
  }
}

function boots(rig: Rig, { legs }: Joints, cloth: number, leather: number): void {
  for (const leg of legs) {
    rig.add(leg, tube(0.14, 0.11, 0.36, 7), cloth, { at: [0, -0.16, 0], shade: 0.25 });
    rig.add(leg, tube(0.125, 0.12, 0.2, 7), leather, { at: [0, -0.36, 0] });
    rig.add(leg, box(0.3, 0.12, 0.19), leather, { at: [0.05, -0.46, 0] });
  }
}

/** Two dark eyes on a face. */
function eyes(rig: Rig, head: Bone, ahead: number, up: number): void {
  for (const side of [-1, 1]) rig.add(head, box(0.03, 0.085, 0.05), DARK, { at: [ahead, up, 0.1 * side] });
}

/**
 * Cloth that hangs down the back in rows, one for each of its bones. The back
 * and the front each have faces of their own.
 */
export function cloth(rig: Rig, joints: Pick<Joints, 'body' | 'cape'>, color: number, shape: { width: number; wider: number; length: number; back: number; up: number; aside?: number }): void {
  const { width, wider, length, back, up, aside = 0 } = shape;
  const step = length / CAPE_ROWS;
  if (joints.cape.length === 0) {
    for (let row = 0; row <= CAPE_ROWS; row++) {
      const parent = row === 0 ? joints.body : joints.cape[row - 1]!;
      joints.cape.push(rig.bone(parent, row === 0 ? -back : 0, row === 0 ? up : -step, 0));
    }
  }
  const COLUMNS = 4;
  const [place, normal, colors, bones]: number[][] = [[], [], [], []];
  const corner = (row: number, column: number, face: 1 | -1) => {
    const across = column / COLUMNS - 0.5;
    const wide = width + (wider * row) / CAPE_ROWS;
    // Folds that get deeper toward the hem.
    const fold = (0.02 + 0.05 * (row / CAPE_ROWS)) * Math.cos(column * Math.PI);
    place!.push(fold + 0.32 * across * across, 0, aside + across * wide);
    normal!.push(-face * 0.95, 0.1, across * 0.6 * -face);
    const paint = new Color(color).multiplyScalar((face === 1 ? 1 : 0.55) * (fold > 0 ? 0.86 : 1) * (row === CAPE_ROWS ? 0.75 : 1));
    colors!.push(paint.r, paint.g, paint.b);
    bones!.push(rig.numberOf(joints.cape[row]!), 0, 0, 0);
  };
  for (let row = 0; row < CAPE_ROWS; row++) {
    for (let column = 0; column < COLUMNS; column++) {
      const [a, b, c, d] = [[row, column], [row + 1, column], [row + 1, column + 1], [row, column + 1]] as const;
      for (const one of [a, b, c, a, c, d]) corner(one[0]!, one[1]!, 1);
      for (const one of [a, c, b, a, d, c]) corner(one[0]!, one[1]!, -1);
    }
  }
  const piece = new BufferGeometry();
  const count = place!.length / 3;
  piece.setAttribute('position', new Float32BufferAttribute(place!, 3));
  piece.setAttribute('normal', new Float32BufferAttribute(normal!, 3));
  piece.setAttribute('color', new Float32BufferAttribute(colors!, 3));
  piece.setAttribute('extra', new Float32BufferAttribute(new Float32Array(count * 2), 2));
  piece.setAttribute('skinIndex', new Uint16BufferAttribute(bones!, 4));
  const weights = Array.from({ length: count }, () => [1, 0, 0, 0]).flat();
  piece.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  rig.sculpture.addReady(piece);
}

const FIGURES: Record<Role, (rig: Rig, joints: Joints) => void> = {
  /** Plate armor, a closed helmet with a plume, and a cape. */
  tank(rig, joints) {
    const { body, head } = joints;
    const BLUE = ROLE_COLORS.tank;
    rig.add(body, tube(0.42, 0.33, 0.56, 10), STEEL, { at: [0, 0.86, 0], scale: [1, 1, 1.08], shade: 0.35 });
    rig.add(body, box(0.05, 0.66, 0.34), BLUE, { at: [0.385, 0.68, 0], turn: [0, 0, 7], shade: 0.25 });
    rig.add(body, box(0.03, 0.2, 0.07), 0xeaf3ff, { at: [0.42, 0.86, 0], turn: [0, 0, 7] });
    rig.add(body, box(0.03, 0.07, 0.2), 0xeaf3ff, { at: [0.422, 0.89, 0], turn: [0, 0, 7] });
    rig.add(body, tube(0.37, 0.38, 0.1, 10), LEATHER, { at: [0, 0.58, 0] });
    rig.add(body, tube(0.36, 0.46, 0.24, 8), DARK_STEEL, { at: [0, 0.44, 0], shade: 0.35 });
    rig.add(body, tube(0.2, 0.32, 0.14, 10), DARK_STEEL, { at: [0, 1.17, 0] });
    for (const side of [-1, 1]) {
      rig.add(body, dome(0.23), BLUE, { at: [0, 0.98, 0.52 * side], turn: [18 * side, 0, 0] });
      rig.add(body, dome(0.29), STEEL, { at: [0, 1.04, 0.45 * side], turn: [16 * side, 0, 0], scale: [1, 0.85, 1] });
      rig.add(body, hoop(0.285, 0.035), BLUE, { at: [0, 1.045, 0.45 * side], turn: [16 * side, 0, 0] });
    }
    rig.add(head, new IcosahedronGeometry(0.335, 1), STEEL, { at: [0, 0.23, 0], scale: [1, 1.05, 0.95], shade: 0.2 });
    rig.add(head, box(0.16, 0.24, 0.32), DARK_STEEL, { at: [0.22, 0.1, 0], turn: [0, 0, -8] });
    rig.add(head, box(0.13, 0.07, 0.42), DARK, { at: [0.255, 0.255, 0] });
    rig.add(head, hoop(0.325, 0.035), BLUE, { at: [0, 0.34, 0] });
    for (let i = 0; i < 7; i++) {
      const angle = 1.1 + i * 0.36;
      const tall = 0.2 + 0.09 * Math.sin((i / 6) * Math.PI);
      rig.add(head, box(tall, 0.13, 0.085), 0x6ea8ff, {
        at: [Math.cos(angle) * 0.4, 0.23 + Math.sin(angle) * 0.42, 0],
        turn: [0, 0, (angle * 180) / Math.PI],
      });
    }
    sleeves(rig, joints, DARK_STEEL, STEEL, 0x46566b);
    boots(rig, joints, DARK_STEEL, 0x6c7889);
    cloth(rig, joints, 0x2f66bd, { width: 0.72, wider: 0.24, length: 0.86, back: 0.36, up: 1.12 });
  },

  /** A short coat, wild hair, and a scarf with two long tails. */
  dps(rig, joints) {
    const { body, head } = joints;
    const ORANGE = ROLE_COLORS.dps;
    const HAIR = 0x5a2b1c;
    rig.add(body, tube(0.35, 0.28, 0.56, 9), ORANGE, { at: [0, 0.86, 0], shade: 0.3 });
    rig.add(body, box(0.05, 0.5, 0.24), 0x3b2f33, { at: [0.315, 0.86, 0], turn: [0, 0, -6] });
    rig.add(body, tube(0.29, 0.43, 0.28, 8), 0xd9741a, { at: [0, 0.45, 0], shade: 0.35 });
    rig.add(body, tube(0.305, 0.31, 0.1, 9), LEATHER, { at: [0, 0.6, 0] });
    rig.add(body, box(0.05, 0.12, 0.14), BRASS, { at: [0.3, 0.6, 0] });
    rig.add(body, new TorusGeometry(0.35, 0.04, 5, 16), LEATHER, { at: [0, 0.88, 0], turn: [48, 90, 0], scale: [1, 1, 1] });
    rig.add(body, dome(0.24), STEEL, { at: [0, 1.0, 0.43], turn: [20, 0, 0], scale: [1, 0.85, 1] });
    rig.add(body, dome(0.2), DARK_STEEL, { at: [0, 0.93, 0.5], turn: [26, 0, 0] });
    rig.add(head, ball(0.28), SKIN, { at: [0.02, 0.22, 0], smooth: true });
    eyes(rig, head, 0.285, 0.24);
    rig.add(head, new SphereGeometry(0.31, 9, 6, 0, Math.PI * 2, 0, 1.75), HAIR, { at: [-0.03, 0.25, 0], turn: [0, 0, 20] });
    rig.add(head, hoop(0.295, 0.03), 0xfff1dc, { at: [0, 0.33, 0], turn: [0, 0, 8] });
    const spikes: [up: number, round: number, long: number][] = [
      [80, 0, 0.3], [48, 180, 0.42], [58, 125, 0.36], [58, -125, 0.36], [20, 180, 0.34], [18, 138, 0.3],
      [18, -138, 0.3], [52, 60, 0.26], [52, -60, 0.26], [38, 0, 0.22],
    ];
    for (const [up, round, long] of spikes) {
      const [a, b] = [(up * Math.PI) / 180, (round * Math.PI) / 180];
      const out = 0.24 + long * 0.32;
      rig.add(head, spike(0.12, long).rotateZ(a - Math.PI / 2).rotateY(-b), HAIR, {
        at: [Math.cos(a) * Math.cos(b) * out - 0.03, 0.25 + Math.sin(a) * out, Math.cos(a) * Math.sin(b) * out],
      });
    }
    rig.add(body, hoop(0.21, 0.09), 0xe5431b, { at: [0, 1.17, 0] });
    rig.add(body, box(0.16, 0.14, 0.2), 0xe5431b, { at: [-0.25, 1.15, 0] });
    sleeves(rig, joints, SKIN, LEATHER, SKIN);
    boots(rig, joints, 0x3d4252, 0x553724);
    for (const aside of [-0.12, 0.12]) {
      cloth(rig, joints, 0xe5431b, { width: 0.15, wider: 0.07, length: 0.92, back: 0.29, up: 1.13, aside });
    }
  },

  /** A pointed hood, a long cloak and a quiver. */
  subDps(rig, joints) {
    const { body, head } = joints;
    const PURPLE = ROLE_COLORS.subDps;
    rig.add(body, tube(0.31, 0.27, 0.56, 9), 0x574536, { at: [0, 0.86, 0], shade: 0.3 });
    rig.add(body, tube(0.28, 0.4, 0.26, 8), 0x7d50bd, { at: [0, 0.46, 0], shade: 0.35 });
    rig.add(body, tube(0.29, 0.295, 0.09, 9), LEATHER, { at: [0, 0.6, 0] });
    rig.add(body, tube(0.19, 0.47, 0.34, 9), PURPLE, { at: [0, 1.06, 0], shade: 0.25 });
    rig.add(body, hoop(0.46, 0.025), 0xe6d6ff, { at: [0, 0.9, 0] });
    // It hangs outside of the cloak.
    const quiver = { turn: [24, 0, -10] as [number, number, number] };
    rig.add(body, tube(0.115, 0.09, 0.58, 8), LEATHER, { at: [-0.42, 0.98, 0.1], ...quiver, shade: 0.2 });
    rig.add(body, tube(0.125, 0.125, 0.06, 8), BRASS, { at: [-0.46, 1.23, 0.21], ...quiver });
    for (const [x, z] of [[-0.5, 0.2], [-0.45, 0.28], [-0.52, 0.29], [-0.44, 0.2]] as const) {
      rig.add(body, box(0.03, 0.26, 0.09), 0xf6ecff, { at: [x, 1.38, z + 0.05], ...quiver });
      rig.add(body, box(0.09, 0.26, 0.03), 0xc39bff, { at: [x, 1.38, z + 0.05], ...quiver });
    }
    rig.add(head, ball(0.25), SKIN, { at: [0.09, 0.2, 0], smooth: true });
    eyes(rig, head, 0.33, 0.22);
    rig.add(head, new SphereGeometry(0.345, 9, 7, 0, Math.PI * 2, 0, 2.2), PURPLE, { at: [-0.05, 0.22, 0], turn: [0, 0, 62], shade: 0.1 });
    rig.add(head, spike(0.24, 0.46, 7), PURPLE, { at: [-0.27, 0.46, 0], turn: [0, 0, 52] });
    rig.add(head, new TorusGeometry(0.29, 0.05, 5, 14), 0x7a48c2, { at: [0.1, 0.22, 0], turn: [0, 90, 8] });
    rig.add(head, spike(0.07, 0.5, 4), 0xf6ecff, { at: [-0.2, 0.55, 0.24], turn: [22, 0, 58], scale: [1, 1, 0.35] });
    sleeves(rig, joints, 0x7d50bd, LEATHER, SKIN);
    boots(rig, joints, 0x3a3245, 0x4c3426);
    cloth(rig, joints, 0x7442bd, { width: 0.66, wider: 0.32, length: 0.92, back: 0.3, up: 1.1 });
  },

  /** A long white robe, long hair and a ring of light behind the head. */
  healer(rig, joints) {
    const { body, head, legs } = joints;
    const TEAL = ROLE_COLORS.healer;
    const WHITE = 0xf4f1e8;
    const HAIR = 0xf3dca0;
    rig.add(body, tube(0.24, 0.5, 0.78, 10), WHITE, { at: [0, 0.48, 0], shade: 0.3 });
    rig.add(body, tube(0.47, 0.51, 0.12, 10), TEAL, { at: [0, 0.14, 0] });
    rig.add(body, tube(0.31, 0.25, 0.4, 10), WHITE, { at: [0, 0.98, 0] });
    rig.add(body, tube(0.265, 0.275, 0.13, 10), TEAL, { at: [0, 0.79, 0] });
    rig.add(body, box(0.05, 0.62, 0.13), 0x17826f, { at: [0.355, 0.48, 0], turn: [0, 0, 17] });
    rig.add(body, tube(0.17, 0.4, 0.26, 10), TEAL, { at: [0, 1.09, 0], shade: 0.15 });
    rig.add(body, hoop(0.39, 0.028), BRASS, { at: [0, 0.97, 0] });
    rig.add(head, ball(0.27), SKIN, { at: [0.03, 0.21, 0], smooth: true });
    eyes(rig, head, 0.285, 0.22);
    rig.add(head, new SphereGeometry(0.315, 10, 7, 0, Math.PI * 2, 0, 1.8), HAIR, { at: [-0.03, 0.24, 0], turn: [0, 0, 24] });
    rig.add(head, tube(0.2, 0.13, 0.62, 7), HAIR, { at: [-0.25, -0.05, 0], turn: [0, 0, -9], scale: [0.7, 1, 1.25], shade: 0.25 });
    rig.add(head, hoop(0.15, 0.035, 10), TEAL, { at: [-0.285, -0.18, 0], scale: [0.8, 1, 1.25] });
    for (const side of [-1, 1]) {
      rig.add(head, tube(0.06, 0.03, 0.34, 5), HAIR, { at: [0.12, 0.08, 0.27 * side], turn: [0, 0, -4] });
    }
    rig.add(head, new TorusGeometry(0.4, 0.03, 5, 26), 0xeafff6, { at: [-0.2, 0.34, 0], turn: [0, 90, 0], glint: 0.6 });
    for (const leg of legs) rig.add(leg, box(0.26, 0.1, 0.16), LEATHER, { at: [0.05, -0.47, 0] });
    sleeves(rig, joints, WHITE, WHITE, SKIN, 0.06);
    cloth(rig, joints, 0x1b9780, { width: 0.5, wider: 0.2, length: 0.66, back: 0.32, up: 1.06 });
  },
};
