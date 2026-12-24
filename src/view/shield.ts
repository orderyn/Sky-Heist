import {
  EdgesGeometry,
  Group,
  IcosahedronGeometry,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  Vector3,
} from 'three';
import { mix } from '../math';
import type { Point } from '../sim/arena';
import { STEP } from '../tuning';
import type { Picture } from './scene';
import { WARD } from './stones';

/** Half its size each way. It is narrower down where the players are, so nobody stands in it. */
const SIZE = new Vector3(3.4, 4.9, 3.4);
const MIDDLE = 4.2;

/** The barrier around the Warden while nothing can hurt it. */
export class Shield {
  readonly group = new Group();
  private readonly pane = new MeshBasicMaterial({ color: WARD, transparent: true, depthWrite: false });
  private readonly lines = new LineBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false });
  private up = 0;
  private flash = 0;

  constructor() {
    const shape = new IcosahedronGeometry(1, 2);
    const dome = new Mesh(shape, this.pane);
    const net = new LineSegments(new EdgesGeometry(shape), this.lines);
    dome.renderOrder = 6;
    net.renderOrder = 7;
    this.group.add(dome, net);
    this.group.scale.copy(SIZE);
    this.group.position.y = MIDDLE;
  }

  /** Lights it up for a moment, because something has struck it in vain. */
  showHit(): void {
    this.flash = 1;
  }

  /** The place that something strikes that comes from `from`. */
  side({ x, z }: Point): Vector3 {
    return new Vector3(x, 0, z).setLength(SIZE.x).setY(MIDDLE);
  }

  draw({ isShielded, beaten, me: { time } }: Picture, elapsed: number): void {
    this.up = mix(this.up, isShielded && !beaten ? 1 : 0, 1 - Math.exp(-9 * elapsed));
    this.flash *= Math.exp(-8 * elapsed);
    this.group.visible = this.up > 0.02;
    this.pane.opacity = this.up * (0.12 + 0.04 * Math.sin(time * STEP * 2.6) + 0.3 * this.flash);
    this.lines.opacity = this.up * (0.32 + 0.5 * this.flash);
  }
}
