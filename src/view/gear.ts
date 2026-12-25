import {
  type Bone,
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  OctahedronGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { clamp01, mix, smooth, speedUp } from '../math';
import type { Figure } from '../online/teammate';
import type { Role } from '../sim/roles';
import { radians } from '../tuning';
import { stretchBetween } from './limbs';
import type { Rig } from './sculpt';

/**
 * How something is held: where, in metres ahead of the player, up and to their
 * right, and turned by degrees to the left, with its front up, and over to the right.
 */
interface Hold {
  ahead: number;
  up: number;
  aside: number;
  turn: number;
  raise: number;
  roll: number;
}

/** What someone does with what they hold. */
export interface Doing {
  /** Whether they are at the start of a special skill. */
  casting: boolean;
  parrying: boolean;
  stuck: boolean;
  shielding: boolean;
  frenzied: boolean;
  sinceAttack: number;
  sinceSkill: number;
  sinceSecond: number;
  elapsed: number;
}

export const doingOf = (figure: Figure, elapsed: number): Doing => {
  const { state, sinceAttack, sinceSkill, sinceSecond } = figure;
  const { castLeft, parryLeft, stuckLeft, bulwarkLeft, frenzyLeft } = state;
  return {
    casting: castLeft > 0,
    parrying: parryLeft > 0,
    stuck: stuckLeft > 0,
    shielding: bulwarkLeft > 0,
    frenzied: frenzyLeft > 0,
    sinceAttack,
    sinceSkill,
    sinceSecond,
    elapsed,
  };
};

/** The weapon that shows which role someone plays. */
export interface Gear {
  /** What the left and the right hand hold on to. A hand that is free hangs down. */
  readonly grips: [Object3D | undefined, Object3D | undefined];
  pose(doing: Doing): void;
  /** Call when an attack begins. */
  attack?(): void;
  /** Where arrows and orbs start, in the world. */
  muzzle(): Vector3;
}

/** One thing that is held in some way and moves smoothly to the next. */
class Held {
  readonly bone: Bone;

  constructor(
    rig: Rig,
    parent: Object3D,
    private readonly hold: Hold,
  ) {
    this.bone = rig.bone(parent);
    this.bone.rotation.order = 'YZX';
    this.place(hold);
  }

  /** A place on it where a hand goes. */
  grip(x: number, y: number, z = 0): Object3D {
    const grip = new Object3D();
    grip.position.set(x, y, z);
    this.bone.add(grip);
    return grip;
  }

  /** Moves it toward a hold. A higher `rate` is faster. */
  move(to: Hold, rate: number, elapsed: number): void {
    const portion = 1 - Math.exp(-rate * elapsed);
    const { hold } = this;
    for (const key of Object.keys(hold) as (keyof Hold)[]) hold[key] = mix(hold[key], to[key], portion);
    this.place(hold);
  }

  /** Puts it in a hold at once. */
  set(to: Hold): void {
    this.place(Object.assign(this.hold, to));
  }

  private place({ ahead, up, aside, turn, raise, roll }: Hold): void {
    this.bone.position.set(ahead, up, aside);
    this.bone.rotation.set(radians(roll), radians(turn), radians(raise));
  }
}

const hold = (ahead: number, up: number, aside: number, turn = 0, raise = 0, roll = 0): Hold => ({
  ahead,
  up,
  aside,
  turn,
  raise,
  roll,
});

const between = (from: Hold, to: Hold, portion: number): Hold =>
  Object.fromEntries(
    (Object.keys(from) as (keyof Hold)[]).map((key) => [key, mix(from[key], to[key], portion)]),
  ) as unknown as Hold;

/** How quickly things move to where they belong, and into a parry. */
const CALM = 15;
const QUICK = 45;

const WOOD = 0x80552f;
const STEEL = 0xd5dee8;
const BRASS = 0xd9b45c;

/** A thrown shield is back after this time, in seconds. Half of it is the way there. */
export const THROW_TIME = 0.56;

/** A tall six-sided shield, and a flanged mace. */
function shieldAndMace(rig: Rig, body: Bone): Gear {
  const CARRIED = hold(0.55, 1, 0.42, -14);
  const GUARDING = hold(0.8, 1.2, 0.02);
  const LOWERED = hold(0.5, 0.62, 0.55, -30, -18);
  const PUSHED = hold(1.45, 1.12, 0.05);
  const RAISED = hold(0.85, 1.1, 0);
  const OFFERED = hold(0.12, 1.62, 0.5, 0, 70);
  const MACE = hold(0.24, 1.0, -0.56, 0, -14);
  const MACE_UP = hold(0.1, 1.75, -0.45, 0, 8);
  const BLUE = 0x2b5ca8;

  const shield = new Held(rig, body, { ...CARRIED });
  const plate = (radius: number, depth: number, sides = 6) =>
    new CylinderGeometry(radius * 0.96, radius, depth, sides).rotateX(Math.PI / 2).rotateY(Math.PI / 2);
  const tall: [number, number, number] = [1, 1.2, 0.95];
  rig.add(shield.bone, plate(0.74, 0.1), BLUE, { scale: tall });
  rig.add(shield.bone, plate(0.62, 0.15), STEEL, { scale: tall, glint: 1 });
  rig.add(shield.bone, plate(0.36, 0.19), BLUE, { scale: tall });
  // A star in its middle, and a rib on every corner.
  rig.add(shield.bone, new OctahedronGeometry(0.2, 0), 0xeaf3ff, { at: [0.1, 0, 0], scale: [0.7, 1.5, 1], glint: 1 });
  for (let i = 0; i < 6; i++) {
    const angle = radians(30 + i * 60);
    const [up, aside] = [Math.sin(angle) * 0.62 * 1.2, Math.cos(angle) * 0.62 * 0.95];
    rig.add(shield.bone, new DodecahedronGeometry(0.075, 0), BRASS, { at: [0.07, up, aside] });
  }
  // The inside, which the player sees the most of.
  rig.add(shield.bone, new BoxGeometry(0.06, 1.2, 0.1), 0x6b4630, { at: [-0.07, 0, 0] });
  rig.add(shield.bone, new BoxGeometry(0.06, 0.1, 1), 0x6b4630, { at: [-0.07, 0, 0] });

  const mace = new Held(rig, body, { ...MACE });
  rig.add(mace.bone, new CylinderGeometry(0.045, 0.05, 0.95, 7), WOOD);
  rig.add(mace.bone, new CylinderGeometry(0.075, 0.075, 0.07, 7), BRASS, { at: [0, -0.46, 0] });
  rig.add(mace.bone, new CylinderGeometry(0.1, 0.1, 0.34, 7), STEEL, { at: [0, 0.56, 0] });
  for (let i = 0; i < 6; i++) {
    const angle = radians(i * 60);
    rig.add(mace.bone, new BoxGeometry(0.17, 0.27, 0.045), STEEL, {
      at: [Math.cos(angle) * 0.14, 0.56, Math.sin(angle) * 0.14],
      turn: [0, -i * 60, 0],
    });
  }
  rig.add(mace.bone, new ConeGeometry(0.08, 0.16, 6), STEEL, { at: [0, 0.8, 0] });

  return {
    grips: [mace.grip(0, -0.24), shield.grip(-0.12, 0)],
    pose({ casting, parrying, stuck, shielding, sinceAttack, sinceSecond, elapsed }) {
      mace.move(casting ? MACE_UP : MACE, casting ? 12 : CALM, elapsed);
      // It is in the air. A shot shows where.
      shield.bone.scale.setScalar(sinceSecond < THROW_TIME ? 0.001 : 1);
      if (casting) shield.move(OFFERED, 12, elapsed);
      else if (parrying) shield.move(GUARDING, QUICK, elapsed);
      else if (stuck) shield.move(LOWERED, CALM, elapsed);
      else if (shielding) shield.move(RAISED, 25, elapsed);
      else if (sinceAttack < 0.1) shield.set(between(CARRIED, PUSHED, smooth(sinceAttack / 0.1)));
      else if (sinceAttack > 0.18) shield.move(CARRIED, CALM, elapsed);
    },
    muzzle: () => shield.bone.getWorldPosition(new Vector3()),
  };
}

const SWING_TIME = 0.17;
/** The blade waits at the end of a swing this long before it goes back. */
const SWING_HOLD = 0.14;
const SMASH_TIME = 0.13;
const SMASH_HOLD = 0.3;
/** Breaker comes down from the right by this angle, so that its arc shows from behind. */
export const SMASH_TILT = radians(38);
const SHOULDER = 1.15;

/** The big blade of the DPS, along +x from its handle on, with its flat side up. */
export function addBlade(rig: Rig, bone: Bone): void {
  const GUARD = 0x47506a;
  // Everything lies along +x, with the flat of the blade facing up.
  const along = (shape: CylinderGeometry) => shape.rotateZ(-Math.PI / 2);
  rig.add(bone, new CylinderGeometry(0.045, 0.045, 0.52, 7).rotateZ(Math.PI / 2), 0x5a3524, { at: [0.55, 0, 0] });
  rig.add(bone, new DodecahedronGeometry(0.09, 0), BRASS, { at: [0.28, 0, 0] });
  rig.add(bone, new BoxGeometry(0.13, 0.13, 0.4), GUARD, { at: [0.85, 0, 0] });
  for (const side of [-1, 1]) {
    const horn = new ConeGeometry(0.075, 0.3, 5).rotateX((Math.PI / 2) * side);
    rig.add(bone, horn, BRASS, { at: [0.88, 0, 0.32 * side], turn: [0, -24 * side, 0] });
  }
  rig.add(bone, new OctahedronGeometry(0.11, 0), 0xff7a2a, { at: [0.88, 0.05, 0], glint: 1 });
  const flat: [number, number, number] = [1, 0.32, 1];
  rig.add(bone, along(new CylinderGeometry(0.2, 0.17, 1.1, 4)), STEEL, { at: [1.45, 0, 0], scale: flat, glint: 1 });
  rig.add(bone, along(new ConeGeometry(0.2, 0.46, 4)), STEEL, { at: [2.23, 0, 0], scale: flat, glint: 1 });
  rig.add(bone, new BoxGeometry(0.95, 0.1, 0.055), 0x9fb0c6, { at: [1.4, 0, 0] });
}

/** One big blade. */
export class Blade implements Gear {
  private static readonly CARRIED = hold(0, 1, 0, -48, 52);
  private static readonly GUARDING = hold(0, 1, 0, 62, 38);
  private static readonly LOWERED = hold(0, 1, 0, -30, -24);
  private static readonly LIFTED = hold(0.12, 1.15, 0, 0, 89);

  readonly grips: Gear['grips'];
  /** Tilts everything around the shoulder. */
  private readonly swinging: Bone;
  private readonly held: Held;
  /** Swings go left and right in turn: 1 for a swing that ends on the left. */
  swingTo: 1 | -1 = -1;

  constructor(rig: Rig, body: Bone) {
    this.swinging = rig.bone(body);
    this.held = new Held(rig, this.swinging, { ...Blade.CARRIED });
    addBlade(rig, this.held.bone);
    this.grips = [this.held.grip(0.42, 0), this.held.grip(0.68, 0)];
  }

  attack(): void {
    this.swingTo = this.swingTo === 1 ? -1 : 1;
  }

  pose({ casting, parrying, stuck, sinceAttack, sinceSkill, elapsed }: Doing): void {
    const { held, swingTo, swinging } = this;
    const smashing = !casting && !parrying && !stuck && sinceSkill < SMASH_TIME + SMASH_HOLD;
    const tilt = smashing ? SMASH_TILT : 0;
    swinging.rotation.x = tilt;
    swinging.position.set(0, SHOULDER * (1 - Math.cos(tilt)), -SHOULDER * Math.sin(tilt));
    if (casting) held.move(Blade.LIFTED, 12, elapsed);
    else if (parrying) held.move(Blade.GUARDING, QUICK, elapsed);
    else if (stuck) held.move(Blade.LOWERED, CALM, elapsed);
    else if (smashing) {
      const raise = mix(140, -12, speedUp(clamp01(sinceSkill / SMASH_TIME)));
      held.set(hold(0.25, SHOULDER, 0, 0, raise, 90));
    } else if (sinceAttack < SWING_TIME + SWING_HOLD) {
      const along = smooth(clamp01(sinceAttack / SWING_TIME));
      held.set(hold(0, 1, 0, swingTo * mix(-115, 95, along), 4));
    } else held.move(Blade.CARRIED, CALM, elapsed);
  }

  muzzle(): Vector3 {
    return this.held.bone.getWorldPosition(new Vector3());
  }
}

/** A tall bow with an arrow on it. */
function bow(rig: Rig, body: Bone): Gear {
  const CARRIED = hold(0.42, 0.98, 0.42, -18, -24, -28);
  // It is turned a little, because from straight behind it would be a thin line.
  const AIMING = hold(0.5, 1.28, 0.42, 32, 0, -16);
  const LIFTED = hold(0.16, 1.68, 0.36, 60, 16, 0);
  const GUARDING = hold(0.55, 1.15, 0, 78, 0, 24);
  const LOWERED = hold(0.4, 0.75, 0.45, -30, -40, -20);
  /** How long after a shot the archer still aims. */
  const AIMS_FOR = 0.9;
  const SIZE = 0.78;
  const OPENING = Math.PI * 0.92;

  const held = new Held(rig, body, { ...CARRIED });
  const limb = (thick: number, opening: number) =>
    new TorusGeometry(SIZE, thick, 6, 20, opening).rotateZ(-opening / 2);
  // It stands out flat rather than round, so that it reads as a bow from far off.
  const narrow: [number, number, number] = [0.78, 1, 1];
  const at: [number, number, number] = [-SIZE * 0.78 + 0.02, 0, 0];
  rig.add(held.bone, limb(0.052, OPENING), 0xa06f3f, { at, scale: narrow, glint: 0.9 });
  rig.add(held.bone, limb(0.075, OPENING * 0.42), 0x7d50bd, { at, scale: narrow });
  rig.add(held.bone, new CylinderGeometry(0.085, 0.085, 0.26, 7), 0x3b2a1c);

  const tips = [1, -1].map((side) => {
    const angle = (OPENING / 2) * side;
    return new Vector3(at[0] + Math.cos(angle) * SIZE * 0.78, Math.sin(angle) * SIZE, 0);
  });
  for (const tip of tips) {
    const point = new ConeGeometry(0.06, 0.24, 5).rotateZ(tip.y > 0 ? 0.5 : Math.PI - 0.5);
    rig.add(held.bone, point, BRASS, { at: [tip.x + 0.01, tip.y * 1.07, 0] });
  }
  const strings = tips.map(() => {
    const string = rig.bone(held.bone);
    rig.add(string, new CylinderGeometry(0.014, 0.014, 1, 4), 0xf2ead8);
    return string;
  });
  const arrow = rig.bone(held.bone);
  rig.add(arrow, new CylinderGeometry(0.022, 0.022, 1, 5).rotateZ(Math.PI / 2), WOOD, { at: [0.5, 0, 0] });
  rig.add(arrow, new ConeGeometry(0.06, 0.18, 5).rotateZ(-Math.PI / 2), STEEL, { at: [1.06, 0, 0] });
  const nock = new Object3D();
  held.bone.add(nock);
  const grips: Gear['grips'] = [undefined, held.grip(0, 0)];

  return {
    grips,
    pose({ casting, parrying, stuck, sinceAttack, sinceSkill, sinceSecond, elapsed }) {
      const shot = Math.min(sinceAttack, sinceSkill, sinceSecond);
      const aims = shot < AIMS_FOR;
      if (casting) held.move(LIFTED, 12, elapsed);
      else if (parrying) held.move(GUARDING, QUICK, elapsed);
      else if (stuck) held.move(LOWERED, CALM, elapsed);
      else held.move(aims ? AIMING : CARRIED, aims ? 40 : 8, elapsed);

      // The string snaps back with the shot, and is drawn again for the next one.
      const drawn = aims && !parrying ? smooth(clamp01((shot - 0.12) / 0.28)) : 0;
      nock.position.set(tips[0]!.x - 0.62 * drawn, 0, 0);
      strings.forEach((string, i) => stretchBetween(string, tips[i]!, nock.position));
      arrow.scale.setScalar(drawn > 0 ? 1 : 0);
      arrow.position.copy(nock.position);
      grips[0] = aims && !parrying ? nock : undefined;
    },
    muzzle: () => held.bone.getWorldPosition(new Vector3()),
  };
}

/** A long staff with a crystal of light at its end. */
function staff(rig: Rig, body: Bone): Gear {
  const CARRIED = hold(0.34, 0.98, 0.5);
  const THROWN = hold(0.7, 1.15, 0.34, 0, -58);
  const GUARDING = hold(0.62, 1.15, 0, 0, 0, 74);
  const LOWERED = hold(0.4, 0.8, 0.5, 0, -30, 30);
  const LIFTED = hold(0.5, 1.6, 0.3);
  const OFFERED = hold(0.12, 1.75, 0.34);
  const TOP = 1.12;

  const held = new Held(rig, body, { ...CARRIED });
  rig.add(held.bone, new CylinderGeometry(0.055, 0.045, 1.9, 7), 0x9a6a3a, { at: [0, -0.03, 0], glint: 0.8 });
  rig.add(held.bone, new CylinderGeometry(0.075, 0.075, 0.22, 7), 0x1b9780, { at: [0, 0.04, 0] });
  rig.add(held.bone, new CylinderGeometry(0.095, 0.05, 0.12, 7), BRASS, { at: [0, 0.86, 0] });
  // Two horns that reach around the light.
  for (const side of [-1, 1]) {
    const horn = new TorusGeometry(0.24, 0.036, 5, 10, Math.PI * 0.82).rotateZ(-Math.PI / 2).rotateY(side > 0 ? -Math.PI / 2 : Math.PI / 2);
    rig.add(held.bone, horn, BRASS, { at: [0, TOP, 0] });
  }
  const light = new Mesh(
    new OctahedronGeometry(0.17, 0).scale(1, 1.45, 1),
    new MeshBasicMaterial({ color: 0xd9fff2, transparent: true }),
  );
  light.position.y = TOP;
  held.bone.add(light);

  return {
    grips: [undefined, held.grip(0, 0.04)],
    pose({ casting, parrying, stuck, sinceAttack, sinceSkill, sinceSecond, elapsed }) {
      const sinceCast = Math.min(sinceSkill, sinceSecond);
      if (casting) held.move(OFFERED, 12, elapsed);
      else if (parrying) held.move(GUARDING, QUICK, elapsed);
      else if (stuck) held.move(LOWERED, CALM, elapsed);
      else if (sinceCast < 0.5) held.move(LIFTED, 22, elapsed);
      else if (sinceAttack < 0.12) held.set(between(CARRIED, THROWN, smooth(sinceAttack / 0.12)));
      else held.move(CARRIED, 12, elapsed);
      // The light leaves with the orb and grows back.
      const size = casting ? 2.4 : sinceCast < 0.5 ? 1.9 : mix(0.35, 1, clamp01(sinceAttack / 0.4));
      light.scale.setScalar(size);
      light.rotation.y += 2.4 * elapsed;
    },
    muzzle: () => light.getWorldPosition(new Vector3()),
  };
}

/** Puts the weapon of a role into the hands of a figure. The parts with a `glint` light up in a parry. */
export function gearFor(role: Role, rig: Rig, body: Bone): Gear {
  switch (role) {
    case 'tank':
      return shieldAndMace(rig, body);
    case 'dps':
      return new Blade(rig, body);
    case 'subDps':
      return bow(rig, body);
    case 'healer':
      return staff(rig, body);
  }
}
