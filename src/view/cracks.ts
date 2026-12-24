import { type BufferGeometry, Color, CylinderGeometry, Mesh, MeshBasicMaterial, type Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { stretchBetween } from './limbs';
import { leaveNote } from './shapes';

export const GLOW = 0xffb02e;
const WHITE = new Color(0xffffff);
const WIDTH = 0.075;

/** Glowing lines on something that can have cracks. They flash when there is a new one. */
export class Cracks {
  readonly mesh: Mesh<BufferGeometry, MeshBasicMaterial>;
  /** How much of the geometry belongs to each crack. */
  private readonly each: number;
  private count = 0;
  private spark = 0;

  /**
   * `paths` has a list for each crack with every line that shows it, from
   * point to point. Every crack takes the same number of points.
   */
  constructor(paths: Vector3[][][], note: number) {
    const geometry = mergeGeometries(paths.flat().map(lineAlong));
    this.each = geometry.index!.count / paths.length;
    this.mesh = new Mesh(geometry, new MeshBasicMaterial({ color: GLOW, transparent: true }));
    leaveNote(this.mesh.material, note);
  }

  /** `heat` whitens them, from 0 to 1. */
  show(count: number, opacity: number, elapsed: number, heat = 0): void {
    if (count > this.count) this.spark = 1;
    this.count = count;
    this.spark *= Math.exp(-6 * elapsed);
    const { mesh } = this;
    mesh.visible = count > 0;
    mesh.geometry.setDrawRange(0, count * this.each);
    mesh.material.opacity = opacity;
    mesh.material.color.set(GLOW).lerp(WHITE, Math.max(this.spark, heat));
  }
}

/** A thin line through some points, with a pointed end. */
function lineAlong(points: Vector3[]): BufferGeometry {
  const line = new Mesh();
  const pieces = points.slice(1).map((point, i) => {
    stretchBetween(line, points[i]!, point);
    line.updateMatrix();
    const end = i === points.length - 2 ? WIDTH / 2 : WIDTH;
    return new CylinderGeometry(end, WIDTH, 1, 5).applyMatrix4(line.matrix);
  });
  return mergeGeometries(pieces);
}
