import {
  type BufferGeometry,
  type Material,
  Mesh,
  MeshLambertMaterial,
  type Object3D,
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
