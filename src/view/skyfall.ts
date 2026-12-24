import {
  CircleGeometry,
  ConeGeometry,
  DodecahedronGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
} from 'three';
import { clamp01, mix } from '../math';
import { gridToWorld } from '../sim/arena';
import { STEP, tuning } from '../tuning';
import type { Picture } from './scene';
import { add, flat } from './shapes';

const RADIUS = 2.7;
/** It falls this fast, in metres a second, and comes into view this long before it lands. */
const SPEED = 42;
const IN_VIEW = 1.6;

/** The rock that comes down on an island, and its shadow, which grows until then. */
export class Skyfall {
  readonly group = new Group();
  private readonly rock = new Group();
  private readonly shadow = new Mesh(
    new CircleGeometry(RADIUS * 1.25, 40).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({ color: 0x1d0f0c, transparent: true, depthWrite: false }),
  );

  constructor() {
    add(this.rock, new DodecahedronGeometry(RADIUS, 0), flat(0x5e594f));
    const heat = new MeshBasicMaterial({ color: 0xffb27a, transparent: true, opacity: 0.4, depthWrite: false });
    const trail = new Mesh(new ConeGeometry(RADIUS * 0.95, 15, 14, 1, true).translate(0, 7.6, 0), heat);
    this.rock.add(trail);
    this.shadow.renderOrder = 2;
    this.group.add(this.rock, this.shadow);
  }

  draw({ strikes, me: { time } }: Picture): void {
    const strike = strikes.find(({ kind, startsAt, landsAt }) => kind === 'skyfall' && startsAt <= time && time < landsAt);
    this.group.visible = strike !== undefined;
    if (!strike) return;
    const { x, z } = gridToWorld(strike.q, strike.r);
    this.group.position.set(x, 0, z);
    const left = (strike.landsAt - time) * STEP;
    this.rock.visible = left < IN_VIEW;
    this.rock.position.y = RADIUS * 0.6 + left * SPEED;
    this.rock.children[0]!.rotation.set(time * 0.05, time * 0.03, 0);
    const near = 1 - clamp01(left / tuning.warden.skyfall.warning);
    this.shadow.position.y = 0.025;
    this.shadow.scale.setScalar(mix(0.25, 1, near));
    this.shadow.material.opacity = mix(0.3, 0.62, near);
  }
}
