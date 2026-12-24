import {
  BoxGeometry,
  type BufferGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Float32BufferAttribute,
  type IUniform,
  MeshLambertMaterial,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { scatter } from '../random';
import { radians, tuning } from '../tuning';
import { Sculpture } from './sculpt';

/** From the middle of a tile to its corners. */
export const CORNER = tuning.tile.width / Math.sqrt(3);
/** The grass is thin, so that the brown earth under it shows in every gap in the ground. */
export const TILE_THICKNESS = 0.16;

/** What is not needed for something that has no bones. */
function plain(shape: BufferGeometry): BufferGeometry {
  for (const name of ['extra', 'skinIndex', 'skinWeight']) shape.deleteAttribute(name);
  return shape;
}

/** The top of a tile, in shades of white, because each tile brings a color of its own. */
export function tileShape(): BufferGeometry {
  // A little lighter in the middle, which rounds it off.
  const top = new CircleGeometry(CORNER * 0.92, 6, Math.PI / 6).rotateX(-Math.PI / 2).toNonIndexed();
  top.deleteAttribute('uv');
  const place = top.getAttribute('position');
  const shades = Array.from({ length: place.count }, (_, i) => {
    const shade = Math.hypot(place.getX(i), place.getZ(i)) < 0.1 ? 1.06 : 0.94;
    return [shade, shade, shade];
  });
  top.setAttribute('color', new Float32BufferAttribute(shades.flat(), 3));

  const sides = new Sculpture();
  // Grass that hangs over the edge.
  const edge = new CylinderGeometry(CORNER * 0.92, CORNER * 0.975, 0.05, 6, 1, true);
  sides.add(edge, 0xf4f4f4, { at: [0, -0.025, 0] });
  sides.add(new CylinderGeometry(CORNER * 0.975, CORNER * 0.95, 0.11, 6, 1, true), 0xd2d2d2, { at: [0, -0.105, 0] });
  const random = scatter(29);
  for (let side = 0; side < 6; side++) {
    const turn = 60 * side + 30;
    for (const along of [-0.42, -0.14, 0.14, 0.42]) {
      const long = 0.16 + random() * 0.3;
      const [x, z] = [Math.sin(radians(turn)), Math.cos(radians(turn))];
      const out = CORNER * 0.86 * Math.cos(radians(0));
      sides.add(new ConeGeometry(0.17, long, 3).rotateX(Math.PI), 0xcfcfcf, {
        at: [x * out + z * along, -0.15 - long / 2, z * out - x * along],
        turn: [0, turn, 0],
        scale: [1, 1, 0.4],
      });
    }
  }
  return mergeGeometries([top, plain(sides.build())]);
}

/** The earth under a tile, 1 m deep, with its layers. */
export function earthShape(): BufferGeometry {
  const layer = (from: number, to: number, top: number, bottom: number) =>
    new CylinderGeometry(CORNER * top, CORNER * bottom, to - from, 6, 1).translate(0, (from + to) / 2, 0);
  return plain(
    new Sculpture()
      .add(layer(0.32, 0.5, 0.93, 0.9), 0xf6ead8, { rough: 0.03 })
      .add(layer(0.05, 0.33, 0.86, 0.84), 0xd8c8b8, { rough: 0.05, turn: [0, 6, 0] })
      .add(layer(-0.22, 0.06, 0.8, 0.7), 0xb4a69c, { rough: 0.06, turn: [0, -7, 0] })
      .add(layer(-0.5, -0.21, 0.66, 0.34), 0x8e8488, { rough: 0.06, turn: [0, 9, 0] })
      .build(),
  );
}

/** Blades of grass all over a tile, except in its middle. They take on the color of the tile. */
export function grassShape(): BufferGeometry {
  const random = scatter(17);
  const blades = Array.from({ length: 15 }, () => {
    const angle = random() * Math.PI * 2;
    const out = CORNER * (0.25 + 0.58 * random());
    return Array.from({ length: 3 }, () => {
      const tall = 0.13 + 0.15 * random();
      const blade = new ConeGeometry(0.03, tall, 3, 1, true).translate(0, tall / 2, 0);
      blade.rotateX((random() - 0.5) * 0.9).rotateZ((random() - 0.5) * 0.9).rotateY(random() * 6);
      return blade.translate(Math.cos(angle) * out + (random() - 0.5) * 0.1, 0, Math.sin(angle) * out + (random() - 0.5) * 0.1);
    });
  }).flat();
  const shape = mergeGeometries(blades);
  const place = shape.getAttribute('position');
  const shades = Array.from({ length: place.count }, (_, i) => {
    const shade = 0.86 + Math.min(1, place.getY(i) / 0.2) * 0.42;
    return [shade, shade * 1.03, shade * 0.9];
  });
  shape.setAttribute('color', new Float32BufferAttribute(shades.flat(), 3));
  // Light falls on it as on the ground, so that it does not flicker.
  const normal = shape.getAttribute('normal');
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, 1, 0);
  return shape;
}

/** Paint for grass that sways. `time` is in seconds. */
export function grassPaint(time: IUniform<number>): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.time = time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float time;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float gust = sin(time * 1.6 + instanceMatrix[3].x * 0.5 + instanceMatrix[3].z * 0.32 + position.x * 1.5);
        transformed.xz += vec2(0.3, 0.16) * gust * position.y;`,
      );
  };
  return material;
}

/** A few flowers, some pebbles, or a low bush. */
export function decorShapes(): BufferGeometry[] {
  const random = scatter(41);
  const spot = (near: number, far: number): [number, number, number] => {
    const [angle, out] = [random() * Math.PI * 2, CORNER * (near + (far - near) * random())];
    return [Math.cos(angle) * out, 0, Math.sin(angle) * out];
  };
  const flowers = (petals: number, heart: number) => {
    const shape = new Sculpture();
    for (let i = 0; i < 6; i++) {
      const [x, , z] = spot(0.35, 0.8);
      const tall = 0.14 + 0.09 * random();
      shape.add(new CylinderGeometry(0.01, 0.014, tall, 3), 0x5d9a4a, { at: [x, tall / 2, z] });
      const tilt = random() * 30;
      shape.add(new CylinderGeometry(0.075, 0.03, 0.03, 5), petals, { at: [x, tall, z], turn: [tilt, 0, tilt] });
      shape.add(new DodecahedronGeometry(0.026, 0), heart, { at: [x, tall + 0.02, z] });
    }
    return shape;
  };
  const pebbles = new Sculpture();
  for (let i = 0; i < 7; i++) {
    const [x, , z] = spot(0.2, 0.82);
    const size = 0.05 + 0.08 * random();
    pebbles.add(new DodecahedronGeometry(size, 0), i % 2 ? 0xa8a296 : 0x8d877b, {
      at: [x, size * 0.3, z],
      scale: [1.3, 0.7, 1],
      turn: [0, random() * 180, 0],
    });
  }
  const ruins = new Sculpture()
    .add(new BoxGeometry(0.62, 0.09, 0.42), 0xb1aa9b, { at: [0.35, 0, 0.4], turn: [3, 24, -4], moss: 0x7cc46b })
    .add(new BoxGeometry(0.34, 0.1, 0.36), 0xa09888, { at: [-0.45, 0, -0.32], turn: [-5, 62, 3] })
    .add(new BoxGeometry(0.2, 0.08, 0.24), 0xb1aa9b, { at: [-0.1, 0, 0.62], turn: [2, 10, 5] });
  return [flowers(0xffffff, 0xffc93c), flowers(0xffb3d1, 0xfff0a8), pebbles, ruins].map((shape) => plain(shape.build()));
}

/** The stone floor under the Warden, and the deep middle of the island, which nobody falls into. */
export function middleShape(stone: number, earth: number): BufferGeometry {
  const shape = new Sculpture()
    .add(new CylinderGeometry(3.1, 3.1, TILE_THICKNESS, 12), stone, { at: [0, -0.02 - TILE_THICKNESS / 2, 0] })
    .add(new CylinderGeometry(3, 2.5, 4, 9, 2), earth, { at: [0, -2 - TILE_THICKNESS, 0], rough: 0.2, shade: 0.25 })
    .add(new CylinderGeometry(2.55, 0.5, 8, 9, 3), new Color(earth).multiplyScalar(0.72).getHex(), {
      at: [0, -7.9 - TILE_THICKNESS, 0],
      rough: 0.25,
      shade: 0.4,
    });
  return plain(shape.build());
}
