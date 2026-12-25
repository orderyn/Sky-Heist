import {
  CircleGeometry,
  ConeGeometry,
  DodecahedronGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  Vector3,
} from 'three';
import { clamp01, mix } from '../math';
import { gridToWorld } from '../sim/arena';
import type { Strike } from '../sim/warden';
import { STEP, tuning } from '../tuning';
import { add, flat } from './shapes';

/** How big the rock of a Skyfall and a small one are, in metres from the middle. */
export const ROCKS = { skyfall: 2.7, meteor: 1.05 } as const;
/** It falls this fast, in metres a second, and comes into view this long before it lands. */
const SPEED = 42;
const IN_VIEW = 1.6;

/** A rock that comes down from the sky, and its shadow, which grows until then. */
export class FallingRock {
  readonly group = new Group();
  private readonly rock = new Group();
  private readonly shadow: Mesh<CircleGeometry, MeshBasicMaterial>;
  readonly radius: number;

  constructor(private readonly kind: keyof typeof ROCKS) {
    const radius = (this.radius = ROCKS[kind]);
    this.shadow = new Mesh(
      new CircleGeometry(radius * 1.25, 40).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: 0x1d0f0c, transparent: true, depthWrite: false }),
    );
    add(this.rock, new DodecahedronGeometry(radius, 0), flat(0x6b5346));
    // Glowing air around it, which fades out toward the top.
    const long = radius * 6.3;
    const heat = new ConeGeometry(radius * 1.12, long, 14, 6, true).translate(0, long * 0.41, 0);
    const heights = heat.getAttribute('position');
    const colors = Array.from({ length: heights.count }, (_, i) => {
      const up = clamp01(heights.getY(i) / long + 0.09);
      return [1, mix(0.75, 0.25, up), mix(0.4, 0.05, up), 0.75 * (1 - up) ** 1.5];
    });
    heat.setAttribute('color', new Float32BufferAttribute(colors.flat(), 4));
    const paint = new MeshBasicMaterial({ vertexColors: true, transparent: true, side: DoubleSide, depthWrite: false });
    this.rock.add(new Mesh(heat, paint));
    this.shadow.renderOrder = 2;
    this.group.add(this.rock, this.shadow);
  }

  /** Where the rock is right now, if it is in view. */
  get rockAt(): Vector3 | undefined {
    if (!this.group.visible || !this.rock.visible) return undefined;
    return this.rock.position.clone().add(this.group.position);
  }

  /** `strike` is the one it is for, if there is one. */
  draw(strike: Strike | undefined, time: number): void {
    this.group.visible = strike !== undefined && strike.startsAt <= time && time < strike.landsAt;
    if (!strike || !this.group.visible) return;
    const { x, z } = gridToWorld(strike.q, strike.r);
    this.group.position.set(x, 0, z);
    const left = (strike.landsAt - time) * STEP;
    this.rock.visible = left < IN_VIEW;
    this.rock.position.y = this.radius * 0.6 + left * SPEED;
    this.rock.children[0]!.rotation.set(time * 0.05, time * 0.03, 0);
    const near = 1 - clamp01(left / tuning.warden[this.kind].warning);
    this.shadow.position.y = 0.025;
    this.shadow.scale.setScalar(mix(0.25, 1, near));
    this.shadow.material.opacity = mix(0.3, 0.62, near);
  }
}
