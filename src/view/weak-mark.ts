import { type BufferGeometry, Group, Mesh, MeshBasicMaterial, RingGeometry, Shape, ShapeGeometry, type Vector3 } from 'three';
import { mix } from '../math';
import { radians } from '../tuning';

export const WEAK = 0xff6ad5;

/** A mark on whatever takes more damage right now. It closes in on the spot and always faces the viewer. */
export class WeakMark {
  readonly group = new Group();
  private readonly turning = new Group();
  private readonly paint = new MeshBasicMaterial({ color: WEAK, transparent: true, depthTest: false, depthWrite: false, fog: false });
  private up = 0;
  private time = 0;

  constructor() {
    const tooth = new Shape();
    tooth.moveTo(0.62, 0);
    tooth.lineTo(1.12, 0.24);
    tooth.lineTo(1.12, -0.24);
    const shapes: BufferGeometry[] = [new RingGeometry(0.88, 1, 40), new RingGeometry(0.1, 0.24, 16)];
    for (const shape of shapes) this.group.add(new Mesh(shape, this.paint));
    for (let i = 0; i < 4; i++) {
      this.turning.add(new Mesh(new ShapeGeometry(tooth).rotateZ(radians(45 + i * 90)), this.paint));
    }
    this.group.add(this.turning);
    this.group.traverse((one) => (one.renderOrder = 6));
    this.group.visible = false;
  }

  /** `at` is the spot, `size` how wide the mark is there, and `from` where it is seen from. */
  draw(at: Vector3 | undefined, size: number, from: Vector3, elapsed: number): void {
    this.time += elapsed;
    this.up = mix(this.up, at ? 1 : 0, 1 - Math.exp(-12 * elapsed));
    const { group, up } = this;
    group.visible = up > 0.03;
    if (at) group.position.copy(at);
    group.lookAt(from);
    group.scale.setScalar(size * (1.9 - 0.9 * up) * (1 + 0.05 * Math.sin(this.time * 7)));
    this.turning.rotation.z = this.time * 0.9;
    this.paint.opacity = 0.85 * up;
  }
}
