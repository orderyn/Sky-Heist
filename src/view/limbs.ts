import { type Mesh, type Object3D, Vector3 } from 'three';

const UP = new Vector3(0, 1, 0);

/** Stretches something that is 1 m high, with its middle at 0, between two points. */
export function stretchBetween(thing: Mesh | Object3D, from: Vector3, to: Vector3): void {
  const along = to.clone().sub(from);
  thing.position.copy(from).addScaledVector(along, 0.5);
  thing.scale.y = Math.max(1e-3, along.length());
  thing.quaternion.setFromUnitVectors(UP, along.normalize());
}

/**
 * Bends an arm of two bones so that it reaches from a shoulder to a hand. The
 * elbow points toward `aside`. A hand past arm's length stretches the arm.
 * Returns where the elbow is.
 */
export function bendArm(
  upper: Object3D,
  lower: Object3D,
  shoulder: Vector3,
  hand: Vector3,
  bone: number,
  aside: Vector3,
): Vector3 {
  const along = hand.clone().sub(shoulder);
  const half = along.length() / 2;
  along.normalize();
  const out = aside.clone().projectOnPlane(along).normalize();
  const elbow = shoulder
    .clone()
    .addScaledVector(along, half)
    .addScaledVector(out, Math.sqrt(Math.max(0, bone * bone - half * half)));
  stretchBetween(upper, shoulder, elbow);
  stretchBetween(lower, elbow, hand);
  return elbow;
}
