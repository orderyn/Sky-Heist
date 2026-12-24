import {
  BoxGeometry,
  CapsuleGeometry,
  Color,
  DoubleSide,
  Group,
  type Line3,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  RingGeometry,
  SphereGeometry,
  Vector3,
} from 'three';
import { clamp01, mix } from '../math';
import type { Figure } from '../online/teammate';
import type { Role } from '../sim/roles';
import { radians, tuning } from '../tuning';
import { gapTo } from './camera';
import { Blade, doingOf, type Gear, gearFor, SMASH_TILT } from './gear';
import { add, flat, leaveNote, NOTHING } from './shapes';
import { HELD_UP } from './stones';

export const ROLE_COLORS: Record<Role, number> = {
  tank: 0x3f7fd6,
  dps: 0xf08a24,
  subDps: 0x9460d8,
  healer: 0x1fa58c,
};
/** While stuck after a missed parry. */
const GRAY = new Color(0x7d7468);
const GOLD = 0xffc21a;
/** How solid someone looks who is in a menu or cut off, and someone who is in the way of the camera. */
const AWAY = 0.3;
const IN_THE_WAY = 0.14;
/** How fast someone turns over whom the hand has thrown, in radians a second. */
const TUMBLE = 8;
/** A figure needs this much room to itself in the picture, and this much around the camera. */
const ROOM = 0.8;
const ROOM_AT_CAMERA = 2.2;

const seeThrough = (color: number) =>
  new MeshBasicMaterial({ color, transparent: true, side: DoubleSide, depthWrite: false });

/** The figure for one role. */
export class Hero {
  readonly group = new Group();
  private readonly body = new Group();
  private readonly gear: Gear;
  private readonly trails: Trails | undefined;
  private readonly wall: BulwarkWall | undefined;
  private readonly color: Color;
  private readonly cloth: MeshLambertMaterial;
  private readonly shine = flat(0xd5dbe2);
  private readonly materials = new Set<Material>();

  private flash = 0;
  private strides = 0;
  private laidDown = 0;
  /** How far the hand has lifted them, in metres, and how far they have turned over since it threw them. */
  private lift = 0;
  private turned = 0;
  private opacity = 1;

  constructor(role: Role) {
    const color = ROLE_COLORS[role];
    this.color = new Color(color);
    this.cloth = new MeshLambertMaterial({ color });
    const { body, cloth, shine } = this;
    this.group.add(body);

    add(body, new CapsuleGeometry(0.38, 0.62, 6, 16), cloth, 0, 0.72, 0);
    add(body, new SphereGeometry(0.3, 18, 14), new MeshLambertMaterial({ color: 0xf0c9a4 }), 0, 1.42, 0);
    add(body, new SphereGeometry(0.33, 18, 12, 0, Math.PI * 2, 0, 1.5), cloth, 0, 1.45, 0);
    add(body, new BoxGeometry(0.1, 0.1, 0.36), flat(0x22303d), 0.27, 1.4, 0);
    for (const z of [-0.42, 0.42]) add(body, new SphereGeometry(0.17, 12, 10), cloth, 0, 1.08, z);

    this.gear = gearFor(role, shine);
    body.add(this.gear.group);
    body.traverse((part) => {
      if (part instanceof Mesh) this.materials.add(part.material);
    });
    for (const material of this.materials) {
      // Switching this on later would rebuild the shaders in the middle of a fight.
      material.transparent = true;
      leaveNote(material, NOTHING);
    }

    if (this.gear instanceof Blade) this.trails = new Trails(this.gear);
    if (role === 'tank') this.wall = new BulwarkWall();
    for (const extra of [this.trails, this.wall]) if (extra) this.group.add(extra.group);
  }

  /** Starts the movement of an attack. */
  attack(): void {
    this.gear.attack?.();
  }

  /** Where this figure's arrows and orbs start. */
  muzzle(): Vector3 {
    return this.gear.muzzle();
  }

  /** Reddens the figure for a moment. */
  showHurt(): void {
    this.flash = 1;
  }

  /** Lights up the Bulwark that took a hit. */
  showBlock(): void {
    this.wall?.showBlock();
  }

  /** `sight` is the line that this figure must not stand in, unless it is the player's own. */
  pose(figure: Figure, sight: Line3 | undefined, elapsed: number): void {
    const { state, at, health, away } = figure;
    const { group, body } = this;
    const held = state.heldLeft > 0;
    this.lift = mix(this.lift, held ? HELD_UP : 0, 1 - Math.exp(-16 * elapsed));
    this.turned = state.thrown ? (this.turned + TUMBLE * elapsed) % (2 * Math.PI) : 0;
    group.visible = state.respawnLeft === 0;
    group.position.set(at.x, at.y + this.lift, at.z);
    group.rotation.y = -Math.atan2(state.facing.z, state.facing.x);
    const solid = sight && this.isIn(sight) ? IN_THE_WAY : away ? AWAY : 1;
    this.opacity = mix(this.opacity, solid, 1 - Math.exp(-12 * elapsed));
    for (const material of this.materials) material.opacity = this.opacity;

    const stuck = state.stuckLeft > 0;
    this.laidDown = mix(this.laidDown, health === 0 ? 1 : 0, 1 - Math.exp(-9 * elapsed));

    // Lean into the run, or right into a dash.
    const { x: speedX, z: speedZ } = state.velocity;
    const { facing } = state;
    const lean = state.dashLeft > 0 ? 0.028 : 0.02;
    const ahead = (speedX * facing.x + speedZ * facing.z) * lean;
    const aside = (speedZ * facing.x - speedX * facing.z) * lean;
    this.strides += Math.hypot(speedX, speedZ) * elapsed * (state.grounded ? 1 : 0);
    const slump = stuck ? 0.42 : 0;
    const rate = 1 - Math.exp(-16 * elapsed);
    body.rotation.z = mix(body.rotation.z, -ahead - slump - this.laidDown * 1.5, rate);
    // Whoever is held squirms to get free.
    body.rotation.x = mix(body.rotation.x, held ? 0.16 * Math.sin(figure.time * 0.23) : aside, rate);
    if (state.thrown) body.rotation.z = -this.turned;
    body.position.y = Math.abs(Math.sin(this.strides * 1.5)) * 0.09 + this.laidDown * 0.25;

    const doing = doingOf(figure, elapsed);
    this.gear.pose(doing);
    this.trails?.draw(doing);
    this.wall?.draw(doing.shielding, elapsed);

    this.flash *= Math.exp(-9 * elapsed);
    this.cloth.emissive.setRGB(this.flash * 0.8, 0, 0);
    this.cloth.color.lerp(stuck ? GRAY : this.color, 1 - Math.exp(-18 * elapsed));
    this.shine.emissive.set(doing.parrying ? GOLD : 0);
  }

  private isIn(sight: Line3): boolean {
    return [0.3, 1, 1.7].some((height) => {
      const point = this.group.position.clone().add(new Vector3(0, height, 0));
      return gapTo(sight, point) < ROOM || sight.start.distanceTo(point) < ROOM_AT_CAMERA;
    });
  }
}

/** The arcs that a blade leaves in the air. */
class Trails {
  readonly group = new Group();
  private readonly swing: Mesh<RingGeometry, MeshBasicMaterial>;
  private readonly smash: Mesh<RingGeometry, MeshBasicMaterial>;

  constructor(private readonly blade: Blade) {
    const outer = tuning.roles.dps.reach + 0.35;
    this.swing = new Mesh(
      new RingGeometry(0.95, outer, 28, 1, radians(-80), radians(160)).rotateX(-Math.PI / 2),
      seeThrough(0xffffff),
    );
    this.swing.position.y = 1;
    this.smash = new Mesh(
      new RingGeometry(1.1, outer + 0.3, 28, 1, radians(-15), radians(125)),
      seeThrough(0xffc27a),
    );
    this.smash.position.set(0.25, 1.15, 0);
    this.smash.rotation.x = SMASH_TILT;
    this.group.add(this.swing, this.smash);
  }

  draw({ parrying, sinceAttack, sinceSkill }: ReturnType<typeof doingOf>): void {
    const { swing, smash } = this;
    const { swingTo } = this.blade;
    const smashed = 1 - clamp01(sinceSkill / 0.34);
    smash.visible = smashed > 0;
    smash.material.opacity = 0.8 * smashed;

    const fade = 1 - clamp01(sinceAttack / 0.24);
    swing.visible = fade > 0 && !parrying && !smash.visible;
    swing.material.opacity = 0.55 * fade;
    // The arc opens in the direction of the swing.
    swing.scale.z = swingTo;
    swing.rotation.y = swingTo * mix(-0.7, 0.25, clamp01(sinceAttack / 0.17));
  }
}

const WALL_HEIGHT = 2.5;
const WALL_COLOR = 0x8cc4ff;

/** The wide wall of light in front of a tank. It is as wide as what it shelters. */
class BulwarkWall {
  readonly group = new Group();
  private readonly pane: MeshBasicMaterial;
  private raised = 0;
  private flash = 0;

  constructor() {
    const { width, ahead } = tuning.bulwark;
    this.pane = seeThrough(WALL_COLOR);
    const pane = new Mesh(new PlaneGeometry(width, WALL_HEIGHT).rotateY(Math.PI / 2), this.pane);
    pane.position.y = WALL_HEIGHT / 2;
    this.group.add(pane);

    const edge = seeThrough(0xe4f2ff);
    edge.opacity = 0.85;
    const beam = (height: number, wide: number, y: number, z: number) => {
      const mesh = new Mesh(new BoxGeometry(0.06, height, wide), edge);
      mesh.position.set(0, y, z);
      this.group.add(mesh);
    };
    for (const y of [0.05, WALL_HEIGHT]) beam(0.08, width, y, 0);
    for (const side of [-0.5, -1 / 6, 1 / 6, 0.5]) beam(WALL_HEIGHT, 0.06, WALL_HEIGHT / 2, side * width);
    this.group.position.x = ahead;
  }

  showBlock(): void {
    this.flash = 1;
  }

  draw(up: boolean, elapsed: number): void {
    this.raised = mix(this.raised, up ? 1 : 0, 1 - Math.exp(-(up ? 26 : 16) * elapsed));
    this.flash *= Math.exp(-7 * elapsed);
    this.group.visible = this.raised > 0.02;
    this.group.scale.set(1, this.raised, 0.4 + 0.6 * this.raised);
    this.pane.opacity = 0.2 + 0.5 * this.flash;
  }
}
