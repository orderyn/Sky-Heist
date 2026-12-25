import {
  type BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
} from 'three';
import { clamp01, mix } from '../math';
import { radians, tuning } from '../tuning';
import { type Blade, type Doing, SMASH_TILT } from './gear';

/** The color of a swing, and of one in a Frenzy. */
const CALM = 0xfff0d6;
const FRENZY = 0xff6a2c;

/** An arc that is bright where the blade is now, and gone where it began. `to` is the end with the blade. */
function arc(inner: number, outer: number, start: number, length: number, to: 0 | 1): BufferGeometry {
  const geometry = new RingGeometry(inner, outer, 28, 3, radians(start), radians(length));
  const place = geometry.getAttribute('position');
  const colors: number[] = [];
  for (let i = 0; i < place.count; i++) {
    const [x, y] = [place.getX(i), place.getY(i)];
    const angle = Math.atan2(y, x) - radians(start);
    const along = clamp01((angle < -0.01 ? angle + 2 * Math.PI : angle) / radians(length));
    const across = (Math.hypot(x, y) - inner) / (outer - inner);
    const lead = to === 1 ? along : 1 - along;
    colors.push(1, 1, 1, lead ** 1.4 * (0.25 + 0.75 * across ** 2));
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 4));
  return geometry;
}

const glow = (color: number) =>
  new MeshBasicMaterial({ color, vertexColors: true, transparent: true, side: DoubleSide, depthWrite: false });

/** The arcs that a blade leaves in the air. */
export class Trails {
  readonly group = new Group();
  private readonly swing: Mesh<BufferGeometry, MeshBasicMaterial>;
  private readonly smash: Mesh<BufferGeometry, MeshBasicMaterial>;

  constructor(private readonly blade: Blade) {
    const outer = tuning.roles.dps.reach + 0.55;
    this.swing = new Mesh(arc(0.8, outer, -85, 170, 1).rotateX(-Math.PI / 2), glow(CALM));
    this.swing.position.y = 1;
    this.smash = new Mesh(arc(0.9, outer + 0.35, -18, 140, 0), glow(0xffa640));
    this.smash.position.set(0.25, 1.15, 0);
    this.smash.rotation.x = SMASH_TILT;
    for (const mesh of [this.swing, this.smash]) mesh.renderOrder = 4;
    this.group.add(this.swing, this.smash);
  }

  draw({ parrying, frenzied, sinceAttack, sinceSkill }: Doing): void {
    const { swing, smash } = this;
    const { swingTo } = this.blade;
    const smashed = 1 - clamp01(sinceSkill / 0.4);
    smash.visible = smashed > 0;
    smash.material.opacity = smashed;

    const fading = 1 - clamp01(sinceAttack / 0.26);
    swing.visible = fading > 0 && !parrying && !smash.visible;
    swing.material.opacity = 0.85 * fading;
    swing.material.color.set(frenzied ? FRENZY : CALM);
    // The arc opens in the direction of the swing.
    swing.scale.z = swingTo;
    swing.rotation.y = swingTo * mix(-0.7, 0.25, clamp01(sinceAttack / 0.17));
  }
}
