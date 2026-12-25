import {
  BoxGeometry,
  type BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { mix } from '../math';
import { scatter } from '../random';
import { type Boss, BOSSES } from '../sim/bosses';
import { BRIDGE_HALF, SITES, type Thing, type ThingKind, THINGS } from '../sim/world';
import { radians } from '../tuning';
import { Sculpture } from './sculpt';

const WOOD = 0x7a5236;
const DARK_WOOD = 0x553723;
const PLASTER = 0xf1e4c6;
const BRICK = 0xb1573d;
const STONE = 0xa9a294;
const DARK_STONE = 0x857e74;
const MARBLE = 0xe0d6bf;
const MOSS = 0x7fbf58;
const GLASS = 0xffd97a;
const UP = new Vector3(0, 1, 0);

/** Trees are drawn in squares of this size, so that those behind the camera cost nothing. */
const SQUARE = 48;

/** Without what only sculptures with bones need. */
export function plain(shape: Sculpture): BufferGeometry {
  const built = shape.build();
  for (const name of ['extra', 'skinIndex', 'skinWeight']) built.deleteAttribute(name);
  return built;
}

/** Rounds the light on a crown of leaves off, as if it were one ball, and paints it darker toward its foot. */
function puff(shape: BufferGeometry, middle: Vector3, low: number, high: number): BufferGeometry {
  const [place, normal, color] = ['position', 'normal', 'color'].map((name) => shape.getAttribute(name)!);
  const at = new Vector3();
  const own = new Vector3();
  for (let i = 0; i < place!.count; i++) {
    at.fromBufferAttribute(place!, i);
    if (at.y < low) continue;
    own.fromBufferAttribute(normal!, i);
    const out = at.clone().sub(middle).normalize().multiplyScalar(0.75).addScaledVector(own, 0.6).normalize();
    normal!.setXYZ(i, out.x, out.y, out.z);
    const shade = mix(0.62, 1.2, Math.min(1, (at.y - low) / (high - low))) * (0.92 + 0.16 * Math.max(0, own.y));
    color!.setXYZ(i, color!.getX(i) * shade, color!.getY(i) * shade, color!.getZ(i) * shade);
  }
  return shape;
}

/** Trees are 1 m tall here, and each is scaled to its own height. */
function leafTree(seed: number, isSimple = false): BufferGeometry {
  const random = scatter(seed);
  const shape = new Sculpture()
    .add(new CylinderGeometry(0.028, 0.05, 0.5, 6), DARK_WOOD, { at: [0, 0.22, 0], shade: 0.2 })
    .add(new CylinderGeometry(0.012, 0.022, 0.26, 5), DARK_WOOD, { at: [0.07, 0.45, 0.02], turn: [0, 0, -38] })
    .add(new CylinderGeometry(0.012, 0.022, 0.24, 5), DARK_WOOD, { at: [-0.06, 0.42, -0.03], turn: [20, 0, 36] });
  const blob = (x: number, y: number, z: number, size: number) =>
    shape.add(new IcosahedronGeometry(size, (size > 0.2 ? 2 : 1) - Number(isSimple)), 0xffffff, { at: [x, y, z], scale: [1, 0.86, 1], smooth: true, rough: 0.012 });
  blob(0, 0.68, 0, 0.25);
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2 + random();
    blob(Math.cos(angle) * 0.2, 0.55 + 0.16 * random(), Math.sin(angle) * 0.2, 0.14 + 0.05 * random());
  }
  blob(0.05, 0.85, -0.04, 0.15);
  return puff(plain(shape), new Vector3(0, 0.6, 0), 0.4, 0.95);
}

function pineTree(seed: number, isSimple = false): BufferGeometry {
  const random = scatter(seed);
  const shape = new Sculpture().add(new CylinderGeometry(0.018, 0.035, 0.3, 6), DARK_WOOD, { at: [0, 0.12, 0] });
  const LAYERS = isSimple ? 4 : 6;
  for (let i = 0; i < LAYERS; i++) {
    const portion = i / (LAYERS - 1);
    const wide = mix(0.235, 0.075, portion);
    shape.add(new ConeGeometry(wide, mix(isSimple ? 0.34 : 0.26, 0.2, portion), isSimple ? 6 : 9, 1), 0xffffff, {
      at: [(random() - 0.5) * 0.012, mix(0.27, 0.9, portion), 0],
      turn: [(random() - 0.5) * 5, random() * 60, 0],
      rough: 0.012,
      shade: 0.42,
    });
  }
  return plain(shape);
}

function house(roof: number): BufferGeometry {
  const [X, Z] = [2.55, 3.4];
  const shape = new Sculpture()
    .add(new BoxGeometry(2 * X + 0.16, 0.6, 2 * Z + 0.16), STONE, { at: [0, 0.1, 0], shade: 0.3 })
    .add(new BoxGeometry(2 * X, 2.7, 2 * Z), PLASTER, { at: [0, 1.65, 0], shade: 0.12 });
  // The gables: a prism whose ridge runs along z.
  const gable = new CylinderGeometry(X * 1.155, X * 1.155, 2 * Z - 0.02, 3, 1).rotateX(-Math.PI / 2);
  shape.add(gable, PLASTER, { at: [0, 3 + 0.577 * X - 0.03, 0], scale: [1, 1, 1] });
  const beam = (x: number, y: number, z: number, wide: number, tall: number, deep: number, turn = 0) =>
    shape.add(new BoxGeometry(wide, tall, deep), DARK_WOOD, { at: [x, y, z], turn: [0, 0, turn] });
  for (const side of [1, -1]) {
    for (const z of [-Z, -Z / 3, Z / 3, Z]) beam(side * X, 1.65, z, 0.16, 2.75, 0.18);
    for (const y of [0.45, 1.7, 2.98]) shape.add(new BoxGeometry(0.15, 0.17, 2 * Z + 0.1), DARK_WOOD, { at: [side * X, y, 0] });
    for (const x of [-X, 0, X]) beam(x, 1.65, side * Z, 0.18, 2.75, 0.16);
    for (const y of [0.45, 1.7, 2.98]) beam(0, y, side * Z, 2 * X, 0.17, 0.15);
    for (const x of [-1, 1]) beam(x * X * 0.5, 2.35, side * Z, 0.13, 1.7, 0.14, x * 42);
    beam(0, 4, side * Z, 0.17, 2, 0.14);
    // Windows with a light in them.
    for (const z of [-Z * 0.66, Z * 0.66]) {
      shape.add(new BoxGeometry(0.12, 0.85, 0.85), DARK_WOOD, { at: [side * (X + 0.02), 2.3, z] });
      shape.add(new BoxGeometry(0.14, 0.66, 0.3), GLASS, { at: [side * (X + 0.03), 2.3, z - 0.18] });
      shape.add(new BoxGeometry(0.14, 0.66, 0.3), GLASS, { at: [side * (X + 0.03), 2.3, z + 0.18] });
      shape.add(new BoxGeometry(0.3, 0.2, 0.95), WOOD, { at: [side * (X + 0.12), 1.8, z] });
      shape.add(new IcosahedronGeometry(0.17, 0), 0xe65a6a, { at: [side * (X + 0.15), 1.98, z + 0.22] });
      shape.add(new IcosahedronGeometry(0.16, 0), 0xffd35c, { at: [side * (X + 0.15), 1.97, z - 0.2] });
    }
    // The roof reaches over the walls, and has rows of tiles.
    const steep = Math.atan2(X * 1.732, X);
    const long = X / Math.cos(steep) + 0.62;
    const ROWS = 7;
    for (let row = 0; row < ROWS; row++) {
      const along = ((row + 0.5) / ROWS) * long;
      const [x, y] = [side * Math.cos(steep) * along, 3 + X * 1.732 + 0.12 - Math.sin(steep) * along];
      shape.add(new BoxGeometry(long / ROWS + 0.12, 0.16, 2 * Z + 0.9), roof, {
        at: [x, y, 0],
        turn: [0, 0, side * (-60 + 5)],
        shade: 0.18,
        rough: 0.03,
      });
    }
  }
  shape.add(new CylinderGeometry(0.14, 0.14, 2 * Z + 1, 6).rotateX(Math.PI / 2), new Color(roof).multiplyScalar(0.8), { at: [0, 3 + X * 1.732 + 0.2, 0] });
  // The door looks at the well, which is toward -x.
  shape
    .add(new BoxGeometry(0.2, 2.05, 1.15), DARK_WOOD, { at: [-X - 0.02, 1.3, 0] })
    .add(new BoxGeometry(0.22, 1.85, 0.92), 0x8e5a34, { at: [-X - 0.05, 1.25, 0], shade: 0.15 })
    .add(new SphereGeometry(0.06, 6, 5), 0xffd070, { at: [-X - 0.19, 1.25, 0.3] })
    .add(new BoxGeometry(0.9, 0.2, 1.5), STONE, { at: [-X - 0.5, 0.05, 0] })
    // A brick chimney.
    .add(new BoxGeometry(0.8, 3.4, 0.8), BRICK, { at: [X * 0.5, 5.6, Z * 0.52], rough: 0.02, shade: 0.2 })
    .add(new BoxGeometry(1, 0.24, 1), 0x8d4632, { at: [X * 0.5, 7.35, Z * 0.52] });
  return plain(shape);
}

function millTower(): BufferGeometry {
  const shape = new Sculpture()
    .add(new CylinderGeometry(3.15, 3.3, 1.2, 12), STONE, { at: [0, 0.3, 0], rough: 0.06, shade: 0.25 })
    .add(new CylinderGeometry(2.05, 2.95, 8.2, 12), 0xf6ecd4, { at: [0, 4.9, 0], shade: 0.16 })
    .add(new CylinderGeometry(2.35, 2.2, 0.5, 12), DARK_WOOD, { at: [0, 8.9, 0] })
    .add(new ConeGeometry(2.75, 2.6, 12), 0xb8482f, { at: [0, 10.4, 0], shade: 0.25, rough: 0.05 })
    .add(new BoxGeometry(0.24, 2.3, 1.4), DARK_WOOD, { at: [2.75, 1.5, 0], turn: [0, 0, 6] })
    .add(new CylinderGeometry(0.22, 0.22, 1.7, 8).rotateZ(Math.PI / 2), DARK_WOOD, { at: [2.6, 8.4, 0] });
  for (const [angle, y] of [[70, 4.4], [-75, 5.6], [180, 5]] as const) {
    const out = 2.95 - (y - 0.8) * 0.11;
    shape.add(new BoxGeometry(0.2, 0.95, 0.75), GLASS, { at: [Math.cos(radians(angle)) * out, y, -Math.sin(radians(angle)) * out], turn: [0, angle, 0] });
  }
  return plain(shape);
}

/** Four arms with cloth on them, in the plane across x. */
function millSails(): BufferGeometry {
  const shape = new Sculpture().add(new SphereGeometry(0.42, 8, 6), DARK_WOOD);
  for (let i = 0; i < 4; i++) {
    const angle = 90 * i;
    const [cos, sin] = [Math.cos(radians(angle)), Math.sin(radians(angle))];
    const at = (out: number, aside: number): [number, number, number] => [0, cos * out - sin * aside, sin * out + cos * aside];
    shape.add(new BoxGeometry(0.16, 6.4, 0.2), DARK_WOOD, { at: at(3.2, 0), turn: [angle, 0, 0] });
    shape.add(new BoxGeometry(0.06, 4.7, 1.25), 0xfff4dc, { at: at(3.8, 0.72), turn: [angle, 0, 0], shade: 0.1 });
    for (const out of [1.6, 2.7, 3.8, 4.9, 6]) shape.add(new BoxGeometry(0.1, 0.09, 1.4), WOOD, { at: at(out, 0.7), turn: [angle, 0, 0] });
  }
  return plain(shape);
}

/** A round tower, 1 m in radius and 1 m tall, or a whole keep. */
function tower(isKeep: boolean): BufferGeometry {
  const [radius, height] = isKeep ? [4.2, 17] : [2, 7.5];
  const shape = new Sculpture()
    .add(new CylinderGeometry(radius * 1.06, radius * 1.14, 1.4, 12), DARK_STONE, { at: [0, 0.4, 0], rough: 0.1 })
    .add(new CylinderGeometry(radius * 0.93, radius, height - 1, 12, isKeep ? 7 : 3), STONE, { at: [0, height / 2, 0], rough: 0.09, shade: 0.22, moss: MOSS })
    .add(new CylinderGeometry(radius * 1.12, radius * 0.93, 0.9, 12), DARK_STONE, { at: [0, height - 0.6, 0] })
    .add(new CylinderGeometry(radius * 1.12, radius * 1.12, 0.35, 12), STONE, { at: [0, height, 0], moss: MOSS });
  const teeth = isKeep ? 12 : 8;
  for (let i = 0; i < teeth; i++) {
    const angle = (360 / teeth) * i;
    const [x, z] = [Math.cos(radians(angle)) * radius, Math.sin(radians(angle)) * radius];
    shape.add(new BoxGeometry(0.5, 0.95, (radius * 3.4) / teeth), STONE, { at: [x, height + 0.6, z], turn: [0, -angle, 0], rough: 0.05 });
  }
  if (!isKeep) return plain(shape);
  shape
    .add(new CylinderGeometry(3, 3.1, 3.2, 10), STONE, { at: [0, height + 1.7, 0], rough: 0.06 })
    .add(new ConeGeometry(4, 5.4, 10), 0x3f6fae, { at: [0, height + 5.9, 0], shade: 0.3, rough: 0.06 })
    .add(new CylinderGeometry(0.07, 0.07, 3.4, 5), DARK_WOOD, { at: [0, height + 9.6, 0] })
    .add(new BoxGeometry(1.9, 1, 0.06), 0xffc63a, { at: [0.98, height + 10.6, 0] })
    .add(new BoxGeometry(0.5, 3.4, 2.4), DARK_WOOD, { at: [-4.05, 2, 0] });
  for (const [angle, y] of [[40, 6], [150, 8.5], [-60, 10], [200, 12.5], [80, 13]] as const) {
    shape.add(new BoxGeometry(0.4, 1.3, 0.5), GLASS, { at: [Math.cos(radians(angle)) * 4, y, -Math.sin(radians(angle)) * 4], turn: [0, angle, 0] });
  }
  return plain(shape);
}

/** A piece of a wall that is 12.4 m long and as tall as it has to be. */
function wall(height: number): BufferGeometry {
  const shape = new Sculpture()
    .add(new BoxGeometry(12.4, height, 1.3, 9, 3, 1), STONE, { at: [0, height / 2 - 0.2, 0], rough: height > 2 ? 0.09 : 0.22, shade: 0.28, moss: MOSS });
  if (height > 2) for (let i = 0; i < 8; i++) shape.add(new BoxGeometry(0.8, 0.7, 1.3), STONE, { at: [-5.5 + i * 1.57, height + 0.12, 0], rough: 0.05 });
  return plain(shape);
}

function column(height: number): BufferGeometry {
  const isWhole = height > 5;
  const shape = new Sculpture()
    .add(new BoxGeometry(1.5, 0.35, 1.5), MARBLE, { at: [0, 0.05, 0], rough: 0.03 })
    .add(new CylinderGeometry(0.46, 0.56, height - (isWhole ? 0.6 : 0), 10, 4), MARBLE, { at: [0, height / 2, 0], rough: 0.035, shade: 0.2, ...(!isWhole && { moss: MOSS }) });
  if (isWhole) {
    shape
      .add(new CylinderGeometry(0.72, 0.48, 0.4, 10), MARBLE, { at: [0, height - 0.45, 0] })
      .add(new BoxGeometry(1.5, 0.3, 1.5), MARBLE, { at: [0, height - 0.1, 0], moss: MOSS, rough: 0.04 });
  } else {
    // The rest of it lies beside it.
    shape.add(new CylinderGeometry(0.45, 0.5, 1.7, 10).rotateZ(Math.PI / 2), MARBLE, { at: [1.3, 0.35, 1], turn: [0, 40, 0], rough: 0.05, moss: MOSS });
  }
  return plain(shape);
}

function well(): BufferGeometry {
  const shape = new Sculpture()
    .add(new CylinderGeometry(1.5, 1.6, 1, 14, 1, true), STONE, { at: [0, 0.45, 0], rough: 0.05, shade: 0.2 })
    .add(new TorusGeometry(1.4, 0.2, 6, 16).rotateX(Math.PI / 2), DARK_STONE, { at: [0, 0.98, 0] })
    .add(new CylinderGeometry(1.35, 1.35, 0.1, 14), 0x2f86b8, { at: [0, 0.62, 0] })
    .add(new ConeGeometry(2, 1.2, 4), 0xb8482f, { at: [0, 3.5, 0], turn: [0, 45, 0], shade: 0.2 })
    .add(new CylinderGeometry(0.08, 0.08, 2.6, 6).rotateX(Math.PI / 2), DARK_WOOD, { at: [0, 2.45, 0] })
    .add(new CylinderGeometry(0.2, 0.16, 0.36, 8), WOOD, { at: [0, 1.7, 0.2] })
    .add(new CylinderGeometry(0.02, 0.02, 0.7, 4), 0xc9b48a, { at: [0, 2.15, 0.2] });
  for (const z of [1.25, -1.25]) shape.add(new BoxGeometry(0.2, 3, 0.2), DARK_WOOD, { at: [0, 1.7, z] });
  return plain(shape);
}

/** An oven with a chimney, and a roof on two posts over the place in front of it, which is toward -x. */
function forge(): BufferGeometry {
  const COAL = 0x2b2422;
  const FIRE = 0xff9a2e;
  const shape = new Sculpture()
    .add(new BoxGeometry(2, 1.5, 2.3), DARK_STONE, { at: [0.2, 0.65, 0], rough: 0.07, shade: 0.3 })
    .add(new BoxGeometry(1.7, 1, 1.9), STONE, { at: [0.3, 1.8, 0], rough: 0.07 })
    .add(new BoxGeometry(0.95, 2.9, 1), BRICK, { at: [0.6, 3.5, 0], rough: 0.03, shade: 0.2 })
    .add(new BoxGeometry(1.2, 0.24, 1.25), DARK_STONE, { at: [0.6, 5, 0] })
    // The fire in it.
    .add(new BoxGeometry(0.2, 0.85, 1.25), COAL, { at: [-0.76, 1.15, 0] })
    .add(new BoxGeometry(0.16, 0.42, 1.05), FIRE, { at: [-0.82, 0.95, 0] })
    .add(new IcosahedronGeometry(0.2, 0), 0xffd860, { at: [-0.84, 1.14, 0.18] })
    .add(new IcosahedronGeometry(0.17, 0), 0xffc040, { at: [-0.84, 1.1, -0.26] })
    .add(new BoxGeometry(3.4, 0.14, 3.6), 0x9e3f3a, { at: [-1.3, 3.15, 0], turn: [0, 0, 11], rough: 0.05, shade: 0.2 })
    // Tongs and a hammer hang on the side.
    .add(new BoxGeometry(0.06, 0.7, 0.07), WOOD, { at: [-0.4, 1.9, 1.02], turn: [0, 0, 6] })
    .add(new BoxGeometry(0.34, 0.16, 0.16), 0x5b6470, { at: [-0.44, 2.24, 1.04] })
    // A barrel with water.
    .add(new CylinderGeometry(0.4, 0.36, 0.9, 10), WOOD, { at: [-0.7, 0.42, 1.75], shade: 0.2 })
    .add(new CylinderGeometry(0.35, 0.35, 0.05, 10), 0x3f9fd0, { at: [-0.7, 0.86, 1.75] });
  for (const z of [-1.55, 1.55]) shape.add(new BoxGeometry(0.18, 3, 0.18), DARK_WOOD, { at: [-2.75, 1.4, z] });
  return plain(shape);
}

function anvil(): BufferGeometry {
  const IRON = 0x4c5560;
  return plain(
    new Sculpture()
      .add(new CylinderGeometry(0.4, 0.46, 0.5, 10), WOOD, { at: [0, 0.22, 0], rough: 0.02, shade: 0.25 })
      .add(new BoxGeometry(0.36, 0.2, 0.5), IRON, { at: [0, 0.56, 0] })
      .add(new BoxGeometry(0.4, 0.2, 0.86), 0x6a7582, { at: [0, 0.78, 0] })
      .add(new ConeGeometry(0.14, 0.42, 6).rotateX(Math.PI / 2), 0x6a7582, { at: [0, 0.8, 0.62] })
      // Something is on it that still glows.
      .add(new BoxGeometry(0.1, 0.05, 0.62), 0xff9340, { at: [0, 0.91, -0.08], turn: [0, 20, 0] }),
  );
}

/** 1 m to each side, which gets stretched. */
function fence(): BufferGeometry {
  const shape = new Sculpture();
  for (const x of [-0.94, 0, 0.94]) shape.add(new BoxGeometry(0.06, 1.15, 0.17), DARK_WOOD, { at: [x, 0.5, 0], rough: 0.01 });
  for (const y of [0.42, 0.82]) shape.add(new BoxGeometry(2.05, 0.13, 0.08), WOOD, { at: [0, y, 0.05], rough: 0.02 });
  return plain(shape);
}

function lamp(): BufferGeometry {
  return plain(
    new Sculpture()
      .add(new CylinderGeometry(0.2, 0.28, 0.4, 6), DARK_STONE, { at: [0, 0.12, 0] })
      .add(new CylinderGeometry(0.06, 0.09, 2.7, 6), DARK_WOOD, { at: [0, 1.5, 0] })
      .add(new BoxGeometry(0.4, 0.5, 0.4), 0xffe08a, { at: [0, 3, 0] })
      .add(new ConeGeometry(0.42, 0.34, 4), DARK_WOOD, { at: [0, 3.42, 0], turn: [0, 45, 0] })
      .add(new BoxGeometry(0.46, 0.08, 0.46), DARK_WOOD, { at: [0, 2.74, 0] }),
  );
}

const boulder = () =>
  plain(
    new Sculpture()
      .add(new DodecahedronGeometry(1, 1), 0x9d958a, { at: [0, 0.28, 0], scale: [1, 0.82, 0.92], rough: 0.16, shade: 0.3, moss: MOSS })
      .add(new DodecahedronGeometry(0.42, 0), 0x8f877c, { at: [0.85, 0.05, 0.35], rough: 0.08, moss: MOSS }),
  );

/** Planks with ropes along both sides, from the land to an arena. It runs along +x. */
function bridge(length: number): BufferGeometry {
  const random = scatter(77);
  const shape = new Sculpture();
  const PLANK = 0.62;
  for (let x = PLANK / 2; x < length; x += PLANK) {
    shape.add(new BoxGeometry(PLANK * 0.9, 0.14, 2 * BRIDGE_HALF + 0.1), random() > 0.5 ? 0x9a6b45 : 0x8a5d3a, {
      at: [x, -0.05, (random() - 0.5) * 0.12],
      turn: [0, (random() - 0.5) * 3, 0],
      rough: 0.015,
    });
  }
  for (const side of [1, -1]) {
    const z = side * BRIDGE_HALF;
    shape.add(new BoxGeometry(length, 0.22, 0.24), DARK_WOOD, { at: [length / 2, -0.22, z * 0.8] });
    const POSTS = 5;
    for (let i = 0; i <= POSTS; i++) {
      const x = 0.4 + ((length - 0.8) * i) / POSTS;
      shape.add(new CylinderGeometry(0.1, 0.12, 1.35, 6), DARK_WOOD, { at: [x, 0.5, z] });
      if (i === POSTS) continue;
      const wide = (length - 0.8) / POSTS;
      for (const [part, turn, down] of [[0.25, -9, 0.12], [0.75, 9, 0.12]] as const) {
        shape.add(new BoxGeometry(wide * 0.52, 0.06, 0.06), 0xd2bc8c, { at: [x + wide * part, 1.05 - down, z], turn: [0, 0, turn] });
      }
    }
  }
  return plain(shape);
}

/** Everything that stands on the land, in the world's own coordinates. */
export class Things {
  readonly group = new Group();
  private readonly sails: Mesh;
  private readonly bridges = new Map<Boss, Mesh>();
  private readonly time = { value: 0 };
  private readonly trees: { mesh: InstancedMesh; shape: BufferGeometry; simple: BufferGeometry }[] = [];

  constructor() {
    const solid = new MeshLambertMaterial({ vertexColors: true });
    const leaves = this.leafPaint();
    const of = (kind: ThingKind) => THINGS.filter((thing) => thing.kind === kind);

    const greens = { leaf: [0x64b83c, 0x4ea336, 0x86c443, 0x3f9440], pine: [0x2f7a45, 0x276b41, 0x3d8a4a, 0x2b6f52] };
    for (const [kind, make, seeds] of [['leaf', leafTree, [3, 8]], ['pine', pineTree, [5, 9]]] as const) {
      const shapes = seeds.map((seed) => ({ shape: make(seed), simple: make(seed, true) }));
      const squares = new Map<string, Thing[]>();
      for (const [i, tree] of of(kind).entries()) {
        const key = `${Math.floor(tree.x / SQUARE)},${Math.floor(tree.z / SQUARE)},${i % 2}`;
        squares.set(key, [...(squares.get(key) ?? []), tree]);
      }
      for (const [key, trees] of squares) {
        const size = ({ height, look }: Thing) => new Vector3(height * (0.88 + 0.24 * look), height, height * (0.88 + 0.24 * look));
        const paint = ({ look }: Thing) => greens[kind][Math.floor(look * 97) % 4]!;
        const { shape, simple } = shapes[key.endsWith('1') ? 1 : 0]!;
        this.trees.push({ mesh: this.put(shape, leaves, trees, size, paint)!, shape, simple });
      }
    }
    const roofs = [0xc4492f, 0xb35a2c, 0x9e3f3a].map(house);
    for (const [i, shape] of roofs.entries()) {
      const mine = of('house').filter(({ look }) => Math.floor(look * 30) % 3 === i);
      this.put(shape, solid, mine, ({ across, along }) => new Vector3(across! / 2.55, 0.94 + 0.03 * across!, along! / 3.4));
    }
    const same = () => new Vector3(1, 1, 1);
    this.put(boulder(), solid, of('rock'), ({ radius }) => new Vector3(radius, radius, radius));
    this.put(millTower(), solid, of('mill'), same);
    this.put(well(), solid, of('well'), same);
    this.put(forge(), solid, of('forge'), same);
    this.put(anvil(), solid, of('anvil'), same);
    this.put(lamp(), solid, of('lamp'), same);
    this.put(fence(), solid, of('fence'), ({ across }) => new Vector3(across!, 1, 1));
    for (const isKeep of [true, false]) {
      const mine = of('tower').filter(({ look }) => (look === 1) === isKeep);
      this.put(tower(isKeep), solid, mine, ({ height }) => new Vector3(1, height / (isKeep ? 17 : 7.5), 1));
    }
    for (const height of [...new Set(of('wall').map((one) => one.height))]) {
      this.put(wall(height), solid, of('wall').filter((one) => one.height === height), same);
    }
    for (const height of [...new Set(of('column').map((one) => one.height))]) {
      this.put(column(height), solid, of('column').filter((one) => one.height === height), same);
    }

    const [mill] = of('mill');
    this.sails = new Mesh(millSails(), solid);
    this.sails.castShadow = true;
    const [cos, sin] = [Math.cos(mill!.turn), Math.sin(mill!.turn)];
    this.sails.position.set(mill!.x + cos * 3.5, mill!.y + 8.4, mill!.z + sin * 3.5);
    this.sails.rotation.order = 'YXZ';
    this.sails.rotation.y = -mill!.turn;
    this.group.add(this.sails);

    for (const boss of BOSSES) {
      const { angle, way, from, to } = SITES[boss];
      const mesh = new Mesh(bridge(to - from), solid);
      mesh.position.set(way.x * from, 0, way.z * from);
      mesh.rotation.y = -angle;
      mesh.castShadow = mesh.receiveShadow = true;
      this.bridges.set(boss, mesh);
      this.group.add(mesh);
    }
  }

  simplify(isSimple: boolean): void {
    for (const { mesh, shape, simple } of this.trees) mesh.geometry = isSimple ? simple : shape;
  }

  /** There is no bridge to a boss who is `fought`. */
  draw(fought: Boss | undefined, elapsed: number): void {
    this.time.value += elapsed;
    this.sails.rotation.x += 0.55 * elapsed;
    for (const [boss, bridge] of this.bridges) bridge.visible = boss !== fought;
  }

  /** Draws all of these with one shape. */
  private put(shape: BufferGeometry, material: Material, things: Thing[], sizeOf: (thing: Thing) => Vector3, colorOf?: (thing: Thing) => number): InstancedMesh | undefined {
    if (things.length === 0) return undefined;
    const mesh = new InstancedMesh(shape, material, things.length);
    for (const [index, thing] of things.entries()) {
      const turn = new Quaternion().setFromAxisAngle(UP, -thing.turn);
      mesh.setMatrixAt(index, new Matrix4().compose(new Vector3(thing.x, thing.y, thing.z), turn, sizeOf(thing)));
      if (colorOf) mesh.setColorAt(index, new Color(colorOf(thing)).multiplyScalar(0.9 + 0.2 * thing.look));
    }
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    this.group.add(mesh);
    return mesh;
  }

  /** Leaves sway, and make room where they are right in front of the camera. The color of each tree is only for its leaves. */
  private leafPaint(): MeshLambertMaterial {
    const material = new MeshLambertMaterial({ vertexColors: true });
    const { time } = this;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.time = time;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float time;')
        .replace('#include <color_vertex>', '#include <color_vertex>\nif (color.g < color.r) vColor.rgb = color.rgb;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float sway = sin(time * 1.1 + instanceMatrix[3].x * 0.4 + instanceMatrix[3].z * 0.3) + 0.4 * sin(time * 2.7 + position.x * 9.0 + position.y * 7.0);
          transformed.xz += vec2(0.016, 0.01) * sway * position.y * position.y;`,
        );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float close = length(vViewPosition);
        float aside = length(vViewPosition.xy) / close;
        float solid = smoothstep(1.6, 3.2, close) * max(smoothstep(0.2, 0.42, aside), smoothstep(6.5, 8.5, close));
        float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        if (grain >= solid) discard;`,
      );
    };
    return material;
  }
}
