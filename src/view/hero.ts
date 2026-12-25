import {
  type Bone,
  Color,
  EqualStencilFunc,
  GreaterDepth,
  Group,
  IncrementStencilOp,
  type Line3,
  type Material,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  type SkinnedMesh,
  Vector3,
} from 'three';
import { clamp01, mix } from '../math';
import type { Figure } from '../online/teammate';
import { type Role, ROLES } from '../sim/roles';
import { STEP, tuning } from '../tuning';
import { Bubble } from './bubble';
import { Bulwark } from './bulwark';
import { gapTo } from './camera';
import { figureFor, type Joints, ROLE_COLORS } from './figures';
import { type Body, dressUp } from './body';
import { Clips, type People, unpack } from './clips';
import { Blade, type Doing, doingOf, type Gear, gearFor } from './gear';
import { bendArm } from './limbs';
import { Mover } from './mover';
import { paint, Rig, type Tints } from './sculpt';
import { leaveNote, NOTHING, WARDEN } from './shapes';
import { RARITY_GLOWS } from './gear-words';
import { HELD_UP } from './stones';
import { Trails } from './trails';

const GOLD = 0xffc21a;
const HURT = 0xff4030;
const FRENZY = 0xff4a10;
/** How much a better weapon shines. The gold of a parry is always far brighter. */
const SHINE = { normal: 0, magic: 0.7, rare: 0.5, unique: 0.8 };
/** Far brighter than any color on a screen, so that it glows. */
const BLAZE = new Color(FRENZY).multiplyScalar(4);
/** How solid someone looks who is in a menu or cut off, and someone who is in the way of the camera. */
const AWAY = 0.3;
const IN_THE_WAY = 0.14;
/** How fast someone turns over whom the hand has thrown, in radians a second. */
const TUMBLE = 8;
/** A figure needs this much room to itself in the picture, and this much around the camera. */
const ROOM = 0.8;
const ROOM_AT_CAMERA = 2.2;
/** Whoever begins a special skill floats this high, in metres. */
const FLOAT = 0.9;
/** How far to the side the shoulders are, how high, and how long half an arm is. */
const SHOULDER = { up: 1.03, aside: 0.4 };
const BONE = 0.31;
/** How far the legs go round for each metre. */
const STRIDE = 2;

/** How someone moves at the moment, in metres a second, seen from where they look. */
interface Motion {
  ahead: number;
  aside: number;
  doing: Doing;
  /** How far they have turned over since the hand threw them, in radians. */
  turned: number;
  elapsed: number;
}

/** Everything about someone on the screen but how their body looks and moves. */
export abstract class Fighter {
  readonly group = new Group();
  private trails: Trails | undefined;
  private readonly wall: Bulwark | undefined;
  private readonly bubble = new Bubble();
  private readonly tints: Tints;
  /** The color of the light around the edges of this figure. */
  private readonly rim: Color;
  private readonly materials = new Set<Material>();
  /** The outline that shows through the Warden. */
  private readonly outline: SkinnedMesh;

  private flash = 0;
  /** How far the hand has lifted them, in metres, and how far they have turned over since it threw them. */
  private lift = 0;
  private turned = 0;
  private opacity = 1;

  /** `rig` holds the finished body, whose bones hang in the group. `blade` leaves trails. */
  protected constructor(role: Role, rig: Rig, blade?: { readonly swingTo: 1 | -1 | 0 }) {
    const color = ROLE_COLORS[role];
    const { material, tints } = paint(color);
    tints.rim.value.multiplyScalar(0.75);
    this.rim = tints.rim.value.clone();
    tints.flashColor.value.set(HURT);
    this.tints = tints;
    const shape = rig.sculpture.build();
    this.group.add(...rig.tops, rig.dress(shape, material));
    this.group.traverse((part) => {
      if (part instanceof Mesh) this.materials.add(part.material);
    });
    for (const one of this.materials) {
      // Switching this on later would rebuild the shaders in the middle of a fight.
      one.transparent = true;
      leaveNote(one, NOTHING);
    }

    const behindWarden = new MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      depthFunc: GreaterDepth,
      stencilWrite: true,
      stencilRef: WARDEN,
      stencilFunc: EqualStencilFunc,
      // Each spot is drawn once, however many parts of the figure lie behind each other there.
      stencilZPass: IncrementStencilOp,
    });
    this.outline = rig.dress(shape, behindWarden);
    this.outline.castShadow = false;
    this.outline.renderOrder = 2;
    this.group.add(this.outline);

    if (blade) this.trails = new Trails(blade);
    if (role === 'tank') this.wall = new Bulwark();
    for (const extra of [this.trails, this.wall]) if (extra) this.group.add(extra.group);
    this.group.add(this.bubble.mesh);
  }

  /** Starts the movement of an attack. */
  abstract attack(): void;

  /** Where this figure's arrows and orbs start. */
  abstract muzzle(): Vector3;

  /** Moves the body. The rest is already in place. */
  protected abstract move(figure: Figure, motion: Motion): void;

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
    const { state, at, health, away, time } = figure;
    const { group, tints } = this;
    const held = state.heldLeft > 0;
    const casts = state.castLeft > 0;
    this.lift = mix(this.lift, held ? HELD_UP : casts ? FLOAT : 0, 1 - Math.exp(-(casts ? 5 : 16) * elapsed));
    this.turned = state.thrown ? (this.turned + TUMBLE * elapsed) % (2 * Math.PI) : 0;
    group.visible = state.respawnLeft === 0;
    group.position.set(at.x, at.y + this.lift, at.z);
    group.rotation.y = -Math.atan2(state.facing.z, state.facing.x);
    const solid = sight && this.isIn(sight) ? IN_THE_WAY : away ? AWAY : 1;
    this.opacity = mix(this.opacity, solid, 1 - Math.exp(-12 * elapsed));
    for (const material of this.materials) material.opacity = this.opacity;
    // Somebody who already shows through has no need of an outline.
    this.outline.visible = this.opacity > 0.9;

    const stuck = state.stuckLeft > 0;
    const { x: speedX, z: speedZ } = state.velocity;
    const { facing } = state;
    const ahead = speedX * facing.x + speedZ * facing.z;
    const aside = speedZ * facing.x - speedX * facing.z;
    const doing = doingOf(figure, elapsed);
    this.move(figure, { ahead, aside, doing, turned: this.turned, elapsed });
    this.trails?.draw(doing);
    this.wall?.draw(doing.shielding, figure.stats.bulwarkWidth, elapsed);
    this.bubble.draw(figure.guard, elapsed);

    this.flash *= Math.exp(-9 * elapsed);
    tints.flash.value = this.flash * 0.65;
    tints.gray.value = mix(tints.gray.value, stuck || health === 0 ? 0.85 : 0, 1 - Math.exp(-18 * elapsed));
    tints.rim.value.lerp(doing.frenzied ? BLAZE : this.rim, 1 - Math.exp(-10 * elapsed));
    tints.glint.value.set(doing.parrying ? GOLD : doing.frenzied ? FRENZY : 0);
    const { weapon } = figure.stats;
    if (doing.parrying || doing.frenzied || !weapon) return;
    const beat = 0.8 + 0.2 * Math.sin(time * STEP * 2.6 + figure.seat);
    tints.glint.value.set(RARITY_GLOWS[weapon]).multiplyScalar(SHINE[weapon] * beat);
  }

  private isIn(sight: Line3): boolean {
    return [0.3, 1, 1.7].some((height) => {
      const point = this.group.position.clone().add(new Vector3(0, height, 0));
      return gapTo(sight, point) < ROOM || sight.start.distanceTo(point) < ROOM_AT_CAMERA;
    });
  }
}

/** Moves cloth that hangs down someone's back. */
class Wind {
  /** How far each row is blown back and to the side, in radians. */
  private readonly blown: { back: number; aside: number }[];

  constructor(private readonly cape: Bone[]) {
    this.blown = cape.map(() => ({ back: 0, aside: 0 }));
  }

  /** Each row of the cape follows the one above it a moment later. */
  blow({ state, time }: Figure, ahead: number, aside: number, elapsed: number): void {
    const { cape } = this;
    const dash = state.dashLeft > 0 ? 0.35 : state.castLeft > 0 ? 0.9 : 0;
    const drop = state.grounded ? 0 : clamp01(-state.velocity.y / 14) * 0.8;
    const wind = 0.05 * Math.sin(time * STEP * 1.7);
    const target = { back: 0.05 + Math.max(-0.12, ahead * 0.034) + dash + drop + wind, aside: aside * 0.02 };
    this.blown.forEach((row, index) => {
      const portion = 1 - Math.exp(-(15 - index * 2.6) * elapsed);
      const flutter = 0.05 * index * Math.sin(time * STEP * 9 - index * 1.3) * clamp01(Math.abs(ahead) / 7);
      // The first row carries most of it, and the others bend on from there.
      const share = index === 0 ? 1 : 0.32;
      row.back = mix(row.back, target.back * share + flutter, portion);
      row.aside = mix(row.aside, target.aside * share, portion);
      cape[index]!.rotation.set(-row.aside, 0, -Math.min(1.35, row.back));
    });
  }
}

/** A figure made of simple shapes, which moves by rules. */
export class Hero extends Fighter {
  private readonly joints: Joints;
  private readonly gear: Gear;
  private strides = 0;
  private laidDown = 0;
  private readonly wind: Wind;

  constructor(role: Role) {
    const rig = new Rig();
    const body = rig.bone(new Object3D());
    const joints = figureFor(role, rig, body);
    const gear = gearFor(role, rig, body);
    rig.tops.push(body);
    super(role, rig, gear instanceof Blade ? gear : undefined);
    this.joints = joints;
    this.gear = gear;
    this.wind = new Wind(joints.cape);
  }

  attack(): void {
    this.gear.attack?.();
  }

  muzzle(): Vector3 {
    return this.gear.muzzle();
  }

  protected move(figure: Figure, { ahead, aside, doing, turned, elapsed }: Motion): void {
    const { state, health, time } = figure;
    const { joints } = this;
    const { body } = joints;
    const held = state.heldLeft > 0;
    const stuck = state.stuckLeft > 0;
    this.laidDown = mix(this.laidDown, health === 0 ? 1 : 0, 1 - Math.exp(-9 * elapsed));

    // Lean into the run, or right into a dash.
    const lean = state.dashLeft > 0 ? 0.028 : 0.02;
    this.strides += Math.hypot(ahead, aside) * elapsed * (state.grounded ? 1 : 0);
    const slump = stuck ? 0.42 : 0;
    const rate = 1 - Math.exp(-16 * elapsed);
    body.rotation.z = mix(body.rotation.z, -ahead * lean - slump - this.laidDown * 1.5, rate);
    // Whoever is held squirms to get free.
    body.rotation.x = mix(body.rotation.x, held ? 0.16 * Math.sin(time * 0.23) : aside * lean, rate);
    if (state.thrown) body.rotation.z = -turned;
    const breath = 0.012 * Math.sin(time * STEP * 2.4 + figure.seat);
    body.position.y = Math.abs(Math.sin(this.strides * STRIDE)) * 0.08 + this.laidDown * 0.25 + breath;

    this.moveLegs(figure, ahead, aside, rate);
    this.wind.blow(figure, ahead, aside, elapsed);
    joints.head.rotation.z = mix(joints.head.rotation.z, stuck ? -0.3 : 0.06, rate);
    this.gear.pose(doing);
    this.moveArms(doing.casting);
  }

  private moveLegs({ state, health, time }: Figure, ahead: number, aside: number, rate: number): void {
    const { legs } = this.joints;
    const pace = clamp01(Math.hypot(ahead, aside) / tuning.run.speed);
    const swing = Math.sin(this.strides * STRIDE) * pace;
    for (const [index, leg] of legs.entries()) {
      const side = index === 0 ? -1 : 1;
      let [forward, sideways] = [0, 0.05 * side];
      if (health === 0) forward = 0.1 * side;
      else if (state.heldLeft > 0) forward = 0.7 * Math.sin(time * 0.31 + index * 2.6);
      else if (state.dashLeft > 0) forward = side * 0.9;
      else if (state.castLeft > 0) forward = side === 1 ? 0.3 : -0.12;
      else if (!state.grounded) forward = side === 1 ? 0.75 : -0.45;
      else if (pace > 0) {
        const total = Math.hypot(ahead, aside);
        forward = side * swing * 0.95 * (ahead / total);
        sideways += side * swing * -0.5 * (aside / total);
      }
      leg.rotation.z = mix(leg.rotation.z, forward, rate);
      leg.rotation.x = mix(leg.rotation.x, sideways, rate);
    }
  }

  /** Puts both hands where the weapon is held, or lets an arm swing. */
  private moveArms(casting: boolean): void {
    const { body, arms } = this.joints;
    body.updateWorldMatrix(true, true);
    for (const [index, [upper, lower]] of arms.entries()) {
      const side = index === 0 ? -1 : 1;
      const shoulder = new Vector3(0, SHOULDER.up, SHOULDER.aside * side);
      const grip = this.gear.grips[index as 0 | 1];
      const swing = Math.sin(this.strides * STRIDE) * 0.22 * -side;
      const hand = grip
        ? body.worldToLocal(grip.getWorldPosition(new Vector3()))
        : casting
          ? new Vector3(0.18, 1.62, 0.44 * side)
          : new Vector3(0.1 + swing, 0.56 + Math.abs(swing) * 0.4, 0.5 * side);
      bendArm(upper, lower, shoulder, hand, BONE, new Vector3(-0.6, -0.6, 0.8 * side));
    }
  }
}

/** A person with a body of their own, who moves the way real people were recorded. */
export class Person extends Fighter {
  private readonly mover: Mover;
  private readonly body: Body;
  private readonly wind: Wind;

  constructor(role: Role, people: People, data: ArrayBuffer) {
    const rig = new Rig();
    const body = dressUp(rig, people, data);
    const mover = new Mover(new Clips(people, data), people.SKELETON);
    super(role, rig, {
      get swingTo() {
        return ([1, -1, 0] as const)[mover.step]!;
      },
    });
    this.mover = mover;
    this.body = body;
    this.wind = new Wind(body.cape);
  }

  attack(): void {
    this.mover.attack();
  }

  override showHurt(): void {
    super.showHurt();
    this.mover.flinch();
  }

  muzzle(): Vector3 {
    return this.body.weapon.getWorldPosition(new Vector3());
  }

  protected move(figure: Figure, { ahead, aside, turned, elapsed }: Motion): void {
    const { body } = this;
    body.take(this.mover.move(figure, ahead, aside, elapsed));
    body.lower(this.mover.lowered, elapsed);
    // Whoever is thrown turns over around their middle.
    body.tumble(turned);
    this.wind.blow(figure, ahead, aside, elapsed);
  }
}

/** One figure for each role, in the order of the seats. */
export const createHeroes = (): Fighter[] => ROLES.map((role) => new Hero(role));

/** The roles that have a body of their own so far. */
const PEOPLE: Role[] = ['dps'];

/** Loads the bodies and movements of the people, and gives each one with its seat. */
export async function loadPeople(): Promise<[seat: number, person: Person][]> {
  const people = await import('../assets/people');
  const data = unpack(people);
  return PEOPLE.map((role) => [ROLES.indexOf(role), new Person(role, people, data)]);
}
