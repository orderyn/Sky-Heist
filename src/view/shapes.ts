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
