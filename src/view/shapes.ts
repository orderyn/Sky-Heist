import {
  type BufferGeometry,
  Color,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  type Object3D,
  Quaternion,
  ReplaceStencilOp,
  Vector3,
} from 'three';
import { mix } from '../math';

export const flat = (color: number) => new MeshLambertMaterial({ color, flatShading: true });

/** Adds a mesh that casts and receives shadows. */
export function add(
  parent: Object3D,
  geometry: BufferGeometry,
  material: Material,
  x = 0,
  y = 0,
  z = 0,
): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

const UP = new Vector3(0, 1, 0);

/** Stretches a mesh that is 1 m high between two points. */
export function stretchBetween(mesh: Mesh, from: Vector3, to: Vector3): void {
  const along = to.clone().sub(from);
  mesh.position.copy(from).addScaledVector(along, 0.5);
  mesh.scale.y = along.length();
  mesh.quaternion.setFromUnitVectors(UP, along.normalize());
}

interface Copy {
  at: Vector3;
  scale: Vector3;
  color?: number;
}

/** Draws many copies of one shape in a single go, which keeps the frame rate up. */
export function copies(geometry: BufferGeometry, material: Material, list: Copy[]): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, list.length);
  list.forEach(({ at, scale, color }, index) => {
    mesh.setMatrixAt(index, new Matrix4().compose(at, new Quaternion(), scale));
    if (color !== undefined) mesh.setColorAt(index, new Color(color));
  });
  return mesh;
}

/** The notes on whose picture a pixel is part of: the Warden's, or nobody's that matters. */
export const WARDEN = 1;
export const NOTHING = 0;

/** Leaves a note on every pixel that a material covers, so that things behind the Warden can show through it. */
export function leaveNote(material: Material, note: number): void {
  material.stencilWrite = true;
  material.stencilRef = note;
  material.stencilZPass = ReplaceStencilOp;
}

/** How solid something is that hides the player. */
const IN_THE_WAY = 0.16;

/** The stone of the Warden and of what it raises out of the ground. It fades while it is in the way. */
export class FadingStone {
  readonly light = flat(0x8b857b);
  readonly medium = flat(0x79736a);
  readonly dark = flat(0x5e594f);
  readonly moss = flat(0x6f9a55);
  opacity = 1;
  private flash = 0;

  constructor(note: number) {
    for (const material of this.all) {
      // Switching this on later would rebuild the shaders in the middle of a fight.
      material.transparent = true;
      leaveNote(material, note);
    }
  }

  /** Whitens it for a moment. */
  showHurt(): void {
    this.flash = 1;
  }

  color(inTheWay: boolean, elapsed: number): void {
    this.opacity = mix(this.opacity, inTheWay ? IN_THE_WAY : 1, 1 - Math.exp(-12 * elapsed));
    this.flash *= Math.exp(-14 * elapsed);
    for (const material of this.all) {
      material.opacity = this.opacity;
      material.emissive.setScalar(this.flash * 0.22);
    }
  }

  private get all(): MeshLambertMaterial[] {
    return [this.light, this.medium, this.dark, this.moss];
  }
}
