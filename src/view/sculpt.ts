import {
  Bone,
  type BufferGeometry,
  Color,
  type ColorRepresentation,
  Euler,
  Float32BufferAttribute,
  type Material,
  Matrix4,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type Object3D,
  Quaternion,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp01 } from '../math';
import { radians } from '../tuning';

type Triple = [x: number, y: number, z: number];

/** How a piece goes into a sculpture. */
export interface Placing {
  at?: Triple;
  /** Degrees around each axis. */
  turn?: Triple;
  scale?: number | Triple;
  /** Keeps round shapes round. All others have flat sides. */
  smooth?: boolean;
  /** How much darker it is at its foot than at its top, from 0 to 1. */
  shade?: number;
  /** Moves every corner by up to this many metres, so that it looks like broken stone. */
  rough?: number;
  /** Covers the sides that face up, once everything is in place. */
  moss?: ColorRepresentation;
  /** How much of the light that a material's `glint` gives falls on this piece, from 0 to 1. */
  glint?: number;
  /** A number of its own for a material that treats some pieces differently. */
  part?: number;
}

/** The same number between -1 and 1 for the same place, so that corners that touch stay together. */
function noiseAt(x: number, y: number, z: number, seed: number): number {
  const wave = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 53.3) * 43758.5453;
  return (wave - Math.floor(wave)) * 2 - 1;
}

const whole = (value: number) => Math.round(value * 500) / 500;

/** Builds one shape out of many that each have a color, so that they can be drawn in a single go. */
export class Sculpture {
  private readonly pieces: BufferGeometry[] = [];

  /** `bone` is the number of the bone that it moves with, in a sculpture that has some. */
  add(shape: BufferGeometry, color: ColorRepresentation, placing: Placing = {}, bone = 0): this {
    const { at = [0, 0, 0], turn = [0, 0, 0], scale = 1, smooth = false, shade = 0, rough = 0 } = placing;
    const { moss, glint = 0, part = 0 } = placing;
    const piece = shape.index ? shape.toNonIndexed() : shape.clone();
    for (const name of Object.keys(piece.attributes)) {
      if (name !== 'position' && name !== 'normal') piece.deleteAttribute(name);
    }
    const place = piece.getAttribute('position');
    const { count } = place;

    const seed = this.pieces.length + 1;
    if (rough > 0) {
      for (let i = 0; i < count; i++) {
        const [x, y, z] = [place.getX(i), place.getY(i), place.getZ(i)].map(whole) as Triple;
        const off = (axis: number) => noiseAt(x, y, z, seed * 3 + axis) * rough;
        place.setXYZ(i, place.getX(i) + off(0), place.getY(i) + off(1), place.getZ(i) + off(2));
      }
    }
    const size = typeof scale === 'number' ? new Vector3(scale, scale, scale) : new Vector3(...scale);
    const angles = new Euler(...(turn.map(radians) as Triple));
    piece.applyMatrix4(new Matrix4().compose(new Vector3(...at), new Quaternion().setFromEuler(angles), size));
    if (!smooth) piece.computeVertexNormals();

    piece.computeBoundingBox();
    const { min, max } = piece.boundingBox!;
    const normal = piece.getAttribute('normal');
    const base = new Color(color);
    const cover = moss === undefined ? undefined : new Color(moss);
    const colors: number[] = [];
    const paint = new Color();
    for (let i = 0; i < count; i++) {
      const up = max.y > min.y ? (place.getY(i) - min.y) / (max.y - min.y) : 1;
      const corner = i - (i % 3);
      const ragged = 0.12 * noiseAt(place.getX(corner), place.getY(corner), place.getZ(corner), seed);
      // No two faces of a rough piece have quite the same color.
      paint.copy(base).multiplyScalar((1 - shade * (1 - clamp01(up))) * (rough > 0 ? 1 + ragged : 1));
      if (cover && normal.getY(i) > 0.72 + ragged) paint.copy(cover).multiplyScalar(1 + ragged);
      colors.push(paint.r, paint.g, paint.b);
    }
    piece.setAttribute('color', new Float32BufferAttribute(colors, 3));
    piece.setAttribute('extra', new Float32BufferAttribute(repeat([glint, part], count), 2));
    piece.setAttribute('skinIndex', new Uint16BufferAttribute(repeat([bone, 0, 0, 0], count), 4));
    piece.setAttribute('skinWeight', new Float32BufferAttribute(repeat([1, 0, 0, 0], count), 4));
    this.pieces.push(piece);
    return this;
  }

  /** Adds a finished piece, which has to have all the attributes of the others. */
  addReady(piece: BufferGeometry): this {
    this.pieces.push(piece);
    return this;
  }

  build(): BufferGeometry {
    return mergeGeometries(this.pieces);
  }
}

const repeat = (values: number[], times: number) => Array.from({ length: times }, () => values).flat();

/** A sculpture whose parts can move. It is still drawn in a single go. */
export class Rig {
  readonly bones: Bone[] = [];
  /** The parts that no other part holds. */
  readonly tops: Object3D[] = [];
  readonly sculpture = new Sculpture();
  /** For the bones whose pieces are not placed as seen from there: how to get from those pieces to the bone. */
  readonly rests = new Map<Bone, Matrix4>();
  private skeleton: Skeleton | undefined;

  /** Adds a part that can move, at a place in its parent. */
  bone(parent: Object3D, x = 0, y = 0, z = 0): Bone {
    const bone = new Bone();
    bone.position.set(x, y, z);
    parent.add(bone);
    this.bones.push(bone);
    return bone;
  }

  /** Adds a piece to a bone, placed as seen from there. */
  add(bone: Object3D, shape: BufferGeometry, color: ColorRepresentation, placing?: Placing): this {
    this.sculpture.add(shape, color, placing, this.numberOf(bone));
    return this;
  }

  numberOf(bone: Object3D): number {
    return this.bones.indexOf(bone as Bone);
  }

  build(material: Material): SkinnedMesh {
    return this.dress(this.sculpture.build(), material);
  }

  /** Makes a mesh that moves along with the bones out of a shape that was built for them. */
  dress(shape: BufferGeometry, material: Material): SkinnedMesh {
    const mesh = new SkinnedMesh(shape, material);
    // Most pieces were placed as seen from their own bone.
    this.skeleton ??= new Skeleton(this.bones, this.bones.map((bone) => this.rests.get(bone) ?? new Matrix4()));
    mesh.bind(this.skeleton, new Matrix4());
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  }
}

/** What can change about a sculpture's paint while it is shown. */
export interface Tints {
  /** Light along the edges that turn away from the camera, which sets a figure off from the ground. */
  rim: { value: Color };
  /** Light on the pieces that have a `glint`. */
  glint: { value: Color };
  /** Turns everything gray, and everything into the color of `flash`, from 0 to 1. */
  gray: { value: number };
  flash: { value: number };
  flashColor: { value: Color };
  /** How solid the pieces with the part numbers 0 to 2 are. */
  solid: { value: Vector3 };
}

const SOLID = 'diffuseColor.a *= vExtra.y < 0.5 ? solid.x : vExtra.y < 1.5 ? solid.y : solid.z;';

/** Hands the `extra` numbers of a sculpture on to the pixels. */
const passOn = (vertexShader: string) =>
  vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec2 extra;\nvarying vec2 vExtra;')
    .replace('#include <color_vertex>', '#include <color_vertex>\nvExtra = extra;');

/** Paint that shines by itself, for the parts of a sculpture that share their `solid` with others. */
export function glowing(solid: Tints['solid']): MeshBasicMaterial {
  const material = new MeshBasicMaterial({ vertexColors: true, transparent: true });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.solid = solid;
    shader.vertexShader = passOn(shader.vertexShader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vExtra;\nuniform vec3 solid;')
      .replace('#include <color_fragment>', `#include <color_fragment>\n${SOLID}`);
  };
  return material;
}

/** The paint for sculptures. */
export function paint(rim: ColorRepresentation = 0): { material: MeshLambertMaterial; tints: Tints } {
  const tints: Tints = {
    rim: { value: new Color(rim) },
    glint: { value: new Color(0) },
    gray: { value: 0 },
    flash: { value: 0 },
    flashColor: { value: new Color(0xffffff) },
    solid: { value: new Vector3(1, 1, 1) },
  };
  const material = new MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, tints);
    shader.vertexShader = passOn(shader.vertexShader);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vExtra;
        uniform vec3 rim, glint, flashColor, solid;
        uniform float gray, flash;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        ${SOLID}
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1)) * 0.8 + 0.03), gray);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float turned = 1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0);
        totalEmissiveRadiance += rim * turned * turned * turned + glint * vExtra.x;`,
      )
      .replace(
        '#include <opaque_fragment>',
        'outgoingLight = mix(outgoingLight, flashColor, flash);\n#include <opaque_fragment>',
      );
  };
  return { material, tints };
}
