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
  type Vector3,
} from 'three';
import { mix } from '../math';
import { paint, type Tints } from './sculpt';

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

/** The colors of the Warden, and of what it raises out of the ground. */
export const ROCK = { light: 0x9a9285, medium: 0x857d72, dark: 0x5f5950, moss: 0x6fa04f } as const;

/** The stone of the Warden and of what it raises out of the ground. It fades while it is in the way. */
export class FadingStone {
  readonly material: MeshLambertMaterial;
  opacity = 1;
  private readonly tints: Tints;
  private flash = 0;

  constructor(note: number) {
    const { material, tints } = paint(0x2a3540);
    // Switching this on later would rebuild the shaders in the middle of a fight.
    material.transparent = true;
    leaveNote(material, note);
    this.material = material;
    this.tints = tints;
  }

  /** Whitens it for a moment. */
  showHurt(): void {
    this.flash = 1;
  }

  color(inTheWay: boolean, elapsed: number): void {
    this.opacity = fade(this.opacity, inTheWay, elapsed);
    this.flash *= Math.exp(-14 * elapsed);
    this.material.opacity = this.opacity;
    this.tints.flash.value = this.flash * 0.3;
  }
}

/** Moves toward how solid something should be that is or is not in the way. */
export const fade = (opacity: number, inTheWay: boolean, elapsed: number) =>
  mix(opacity, inTheWay ? IN_THE_WAY : 1, 1 - Math.exp(-12 * elapsed));
