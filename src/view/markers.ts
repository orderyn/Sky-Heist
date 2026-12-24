import {
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  Shape,
  ShapeGeometry,
} from 'three';
import type { Place } from '../math';
import { isFresh, type Ping, PING_LASTS, placeOf } from '../online/pings';
import type { Figure } from '../online/teammate';
import type { Arena } from '../sim/arena';
import { WARDEN } from '../sim/combat';
import type { Way } from '../sim/paths';
import { ROLES } from '../sim/roles';
import { STEP, tuning } from '../tuning';
import { Band } from './effects';
import { ROLE_COLORS } from './figures';

/** The color of ground that is safe. */
const SAFE = 0xd9ff8f;
/** How many arrows run from the player's feet, how far out, and how quickly. */
const ARROWS = 5;
const [FROM, TO] = [0.8, 6.5];
const SPEED = 3;
const ABOVE_GROUND = 0.14;

/** Arrows from the player's feet to the nearest place that is safe, and a ring around it. */
export class Guide {
  readonly group = new Group();
  private readonly arrows = Array.from({ length: ARROWS }, () => createArrow());
  private readonly way = new Group();
  private readonly ring = new Band(SAFE, 4);
  private age = 0;

  constructor() {
    this.way.add(...this.arrows.map(({ group }) => group));
    this.group.add(this.way, this.ring.mesh);
  }

  draw(at: Place, way: Way | undefined, elapsed: number): void {
    this.group.visible = way !== undefined && at.y > -0.5;
    if (!way) return;
    const { stop, end } = way;
    this.age += elapsed;
    const [x, z] = [stop.x - at.x, stop.z - at.z];
    const reach = Math.max(1.8, Math.min(TO, Math.hypot(x, z)));
    this.way.position.set(at.x, ABOVE_GROUND, at.z);
    this.way.rotation.y = -Math.atan2(z, x);
    this.arrows.forEach(({ group, light, dark }, index) => {
      const portion = ((this.age * SPEED) / (TO - FROM) + index / ARROWS) % 1;
      const ahead = FROM + (TO - FROM) * portion;
      group.visible = ahead <= reach;
      group.position.x = ahead;
      light.opacity = Math.min(1, 14 * portion, 5 * (1 - portion), 4 * (reach - ahead) + 0.3);
      dark.opacity = 0.6 * light.opacity;
    });
    const beat = 0.5 + 0.5 * Math.sin(this.age * 9);
    this.ring.mesh.position.set(end.x, ABOVE_GROUND, end.z);
    this.ring.draw((tuning.tile.width / 2) * (0.78 + 0.1 * beat), 0.16, 0.95);
  }
}

/** An arrow that lies on the ground and points along +x, with a dark edge that shows on any color. */
function createArrow() {
  const outline = (grow: number) => {
    const [tip, wing, thick] = [0.45 + grow, 0.62 + grow, 0.34 + grow * 2.6];
    const shape = new Shape();
    shape.moveTo(tip, 0).lineTo(tip - wing, wing).lineTo(tip - wing - thick, wing).lineTo(tip - thick, 0);
    shape.lineTo(tip - wing - thick, -wing).lineTo(tip - wing, -wing).closePath();
    return new ShapeGeometry(shape).rotateX(-Math.PI / 2);
  };
  const paint = (color: number) =>
    new MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: DoubleSide });
  const [light, dark] = [paint(SAFE), paint(0x16240f)];
  const [inner, outer] = [new Mesh(outline(0), light), new Mesh(outline(0.07), dark)];
  inner.position.y = 0.01;
  inner.renderOrder = 6;
  outer.renderOrder = 5;
  const group = new Group();
  group.add(outer, inner);
  return { group, light, dark };
}

/** A pillar of light in the color of whoever points something out. */
export class PingLights {
  readonly group = new Group();
  private readonly lights = ROLES.map((role) => {
    const ring = new Band(ROLE_COLORS[role], 5);
    const geometry = new CylinderGeometry(0.13, 0.13, 7, 10, 1, true).translate(0, 3.5, 0);
    const heights = geometry.getAttribute('position');
    // It fades out toward the top.
    const colors = Array.from({ length: heights.count }, (_, i) => [1, 1, 1, heights.getY(i) > 3 ? 0 : 1]);
    geometry.setAttribute('color', new Float32BufferAttribute(colors.flat(), 4));
    const beam = new Mesh(
      geometry,
      new MeshBasicMaterial({
        color: ROLE_COLORS[role],
        vertexColors: true,
        transparent: true,
        side: DoubleSide,
        depthWrite: false,
      }),
    );
    beam.renderOrder = 5;
    this.group.add(ring.mesh, beam);
    return { ring, beam };
  });

  draw(pings: { seat: number; ping: Ping }[], figures: Figure[], arena: Arena, time: number): void {
    this.lights.forEach(({ ring, beam }, seat) => {
      const ping = pings.find((one) => one.seat === seat)?.ping;
      const isShown = ping !== undefined && isFresh(ping, time) && ping.target !== WARDEN;
      ring.mesh.visible = beam.visible = isShown;
      if (!isShown) return;
      const { x, z } = placeOf(ping, figures, arena);
      const age = Math.max(0, (time - ping.time) * STEP);
      const left = Math.min(1, (PING_LASTS - age) * 2);
      ring.mesh.position.set(x, ABOVE_GROUND, z);
      beam.position.set(x, 0, z);
      beam.material.opacity = 0.75 * left;
      const beat = (age * 1.4) % 1;
      ring.draw(0.35 + 0.85 * beat, 0.18 * (1 - 0.6 * beat), left * (1 - beat * 0.8));
    });
  }
}
