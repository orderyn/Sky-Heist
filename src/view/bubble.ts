import { EdgesGeometry, IcosahedronGeometry, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial } from 'three';
import { mix } from '../math';
import { tuning } from '../tuning';

const LIGHT = 0x9fe8ff;

/** The healer's Barrier around one player. */
export class Bubble {
  private readonly pane = new MeshBasicMaterial({ color: LIGHT, transparent: true, depthWrite: false });
  private readonly lines = new LineBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false });
  readonly mesh: Mesh;
  private up = 0;
  private flash = 0;
  private had = 0;

  constructor() {
    const shape = new IcosahedronGeometry(1, 1);
    this.mesh = new Mesh(shape, this.pane);
    this.mesh.add(new LineSegments(new EdgesGeometry(shape), this.lines));
    this.mesh.position.y = 0.95;
    this.mesh.renderOrder = 4;
    this.mesh.visible = false;
  }

  /** `guard` is how much damage it still takes. It lights up when that gets less, and gets thinner. */
  draw(guard: number, elapsed: number): void {
    if (guard !== this.had) this.flash = 1;
    this.had = guard;
    this.up = mix(this.up, guard > 0 ? 1 : 0, 1 - Math.exp(-14 * elapsed));
    this.flash *= Math.exp(-6 * elapsed);
    const { mesh, up, flash } = this;
    mesh.visible = up > 0.02;
    const strength = up * (0.45 + (0.55 * guard) / tuning.barrier.amount);
    const size = 0.75 + 0.25 * up + 0.12 * flash;
    mesh.scale.set(0.98 * size, 1.25 * size, 0.98 * size);
    mesh.rotation.y += 0.5 * elapsed;
    this.pane.opacity = 0.15 * strength + 0.35 * flash * up;
    this.lines.opacity = 0.32 * strength + 0.5 * flash * up;
  }
}
