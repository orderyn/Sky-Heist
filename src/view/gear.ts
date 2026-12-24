import {
  BoxGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  type MeshLambertMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { clamp01, mix, smooth } from '../math';
import type { Figure } from '../online/teammate';
import type { Role } from '../sim/roles';
import { radians } from '../tuning';
import { add, flat, stretchBetween } from './shapes';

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
  parrying: boolean;
  stuck: boolean;
  shielding: boolean;
  sinceAttack: number;
  sinceSkill: number;
  elapsed: number;
}

export const doingOf = (figure: Figure, elapsed: number): Doing => {
  const { state, sinceAttack, sinceSkill } = figure;
  const { parryLeft, stuckLeft, bulwarkLeft } = state;
  return {
    parrying: parryLeft > 0,
    stuck: stuckLeft > 0,
    shielding: bulwarkLeft > 0,
    sinceAttack,
    sinceSkill,
    elapsed,
  };
};

/** The weapon that shows which role someone plays. */
export interface Gear {
  readonly group: Group;
  pose(doing: Doing): void;
  /** Call when an attack begins. */
  attack?(): void;
  /** Where arrows and orbs start, in the world. */
  muzzle(): Vector3;
}

/** One thing that is held in some way and moves smoothly to the next. */
class Held {
  readonly group = new Group();

  constructor(private readonly hold: Hold) {
    this.group.rotation.order = 'YZX';
    this.place(hold);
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
    this.group.position.set(ahead, up, aside);
    this.group.rotation.set(radians(roll), radians(turn), radians(raise));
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

const speedUp = (t: number) => t * t;
/** How quickly things move to where they belong, and into a parry. */
const CALM = 15;
const QUICK = 45;

const wood = () => flat(0x80552f);

/** A tall six-sided shield, and a mace. */
function shieldAndMace(shine: MeshLambertMaterial): Gear {
  const CARRIED = hold(0.55, 1, 0.42, -14);
  const GUARDING = hold(0.8, 1.2, 0.02);
  const LOWERED = hold(0.5, 0.62, 0.55, -30, -18);
  const PUSHED = hold(1.45, 1.12, 0.05);
  const RAISED = hold(0.85, 1.1, 0);

  const group = new Group();
  const shield = new Held({ ...CARRIED });
  const plate = (radius: number, depth: number) =>
    new CylinderGeometry(radius, radius, depth, 6).rotateX(Math.PI / 2).rotateY(Math.PI / 2);
  const rim = add(shield.group, plate(0.74, 0.1), flat(0x2b5ca8));
  const face = add(shield.group, plate(0.6, 0.14), shine);
  for (const part of [rim, face]) part.scale.set(1, 1.15, 0.95);
  add(shield.group, new DodecahedronGeometry(0.17, 0), flat(0x2b5ca8), 0.1, 0, 0);

  const mace = new Held(hold(0.2, 1.2, -0.58));
  add(mace.group, new CylinderGeometry(0.05, 0.05, 0.9, 8), wood());
  add(mace.group, new DodecahedronGeometry(0.2, 0), flat(0xd5dbe2), 0, 0.5, 0);
  group.add(shield.group, mace.group);

  return {
    group,
    pose({ parrying, stuck, shielding, sinceAttack, elapsed }) {
      if (parrying) shield.move(GUARDING, QUICK, elapsed);
      else if (stuck) shield.move(LOWERED, CALM, elapsed);
      else if (shielding) shield.move(RAISED, 25, elapsed);
      else if (sinceAttack < 0.1) shield.set(between(CARRIED, PUSHED, smooth(sinceAttack / 0.1)));
      else if (sinceAttack > 0.18) shield.move(CARRIED, CALM, elapsed);
    },
    muzzle: () => shield.group.getWorldPosition(new Vector3()),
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

/** One big blade. */
export class Blade implements Gear {
  private static readonly CARRIED = hold(0, 1, 0, -48, 52);
  private static readonly GUARDING = hold(0, 1, 0, 62, 38);
  private static readonly LOWERED = hold(0, 1, 0, -30, -24);

  readonly group = new Group();
  private readonly held = new Held({ ...Blade.CARRIED });
  /** Swings go left and right in turn: 1 for a swing that ends on the left. */
  swingTo: 1 | -1 = -1;

  constructor(shine: MeshLambertMaterial) {
    const { group } = this.held;
    this.group.add(group);
    const grip = wood();
    add(group, new BoxGeometry(0.42, 0.1, 0.1), grip, 0.6);
    add(group, new BoxGeometry(0.1, 0.14, 0.56), grip, 0.83);
    add(group, new BoxGeometry(1.35, 0.08, 0.32), shine, 1.55);
  }

  attack(): void {
    this.swingTo = this.swingTo === 1 ? -1 : 1;
  }

  pose({ parrying, stuck, sinceAttack, sinceSkill, elapsed }: Doing): void {
    const { held, swingTo, group } = this;
    const smashing = !parrying && !stuck && sinceSkill < SMASH_TIME + SMASH_HOLD;
    // Tilts everything around the shoulder.
    const tilt = smashing ? SMASH_TILT : 0;
    group.rotation.x = tilt;
    group.position.set(0, SHOULDER * (1 - Math.cos(tilt)), -SHOULDER * Math.sin(tilt));
    if (parrying) held.move(Blade.GUARDING, QUICK, elapsed);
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
    return this.held.group.getWorldPosition(new Vector3());
  }
}

/** A tall bow with an arrow on it. */
function bow(shine: MeshLambertMaterial): Gear {
  const CARRIED = hold(0.42, 0.98, 0.42, -18, -24, -28);
  // It is turned a little, because from straight behind it would be a thin line.
  const AIMING = hold(0.5, 1.28, 0.42, 32, 0, -16);
  const GUARDING = hold(0.55, 1.15, 0, 78, 0, 24);
  const LOWERED = hold(0.4, 0.75, 0.45, -30, -40, -20);
  /** How long after a shot the archer still aims. */
  const AIMS_FOR = 0.9;
  const SIZE = 0.78;
  const OPENING = Math.PI * 0.92;

  const group = new Group();
  const held = new Held({ ...CARRIED });
  group.add(held.group);
  shine.color.set(0x9a6a3a);
  const limb = new TorusGeometry(SIZE, 0.055, 8, 22, OPENING).rotateZ(-OPENING / 2);
  // It stands out flat rather than round, so that it reads as a bow from far off.
  add(held.group, limb, shine, -SIZE + 0.18).scale.x = 0.78;
  add(held.group, new CylinderGeometry(0.075, 0.075, 0.26, 8), flat(0x3b2a1c), 0);

  const thread = flat(0xf2ead8);
  const tips = [1, -1].map((side) => {
    const angle = (OPENING / 2) * side;
    return new Vector3(-SIZE + 0.18 + Math.cos(angle) * SIZE * 0.78, Math.sin(angle) * SIZE, 0);
  });
  const strings = tips.map(() => {
    const string = add(held.group, new CylinderGeometry(0.014, 0.014, 1, 5), thread);
    string.castShadow = false;
    return string;
  });
  const arrow = new Group();
  held.group.add(arrow);
  add(arrow, new CylinderGeometry(0.022, 0.022, 1, 6).rotateZ(Math.PI / 2), wood(), 0.5);
  add(arrow, new CylinderGeometry(0, 0.06, 0.16, 6).rotateZ(-Math.PI / 2), flat(0xd5dbe2), 1.05);

  return {
    group,
    pose({ parrying, stuck, sinceAttack, sinceSkill, elapsed }) {
      const shot = Math.min(sinceAttack, sinceSkill);
      const aims = shot < AIMS_FOR;
      if (parrying) held.move(GUARDING, QUICK, elapsed);
      else if (stuck) held.move(LOWERED, CALM, elapsed);
      else held.move(aims ? AIMING : CARRIED, aims ? 40 : 8, elapsed);

      // The string snaps back with the shot, and is drawn again for the next one.
      const drawn = aims && !parrying ? smooth(clamp01((shot - 0.12) / 0.28)) : 0;
      const nock = new Vector3(tips[0]!.x - 0.62 * drawn, 0, 0);
      strings.forEach((string, i) => stretchBetween(string, tips[i]!, nock));
      arrow.visible = drawn > 0;
      arrow.position.copy(nock);
    },
    muzzle: () => held.group.getWorldPosition(new Vector3()),
  };
}

/** A long staff with a ball of light at its end. */
function staff(shine: MeshLambertMaterial): Gear {
  const CARRIED = hold(0.34, 0.98, 0.5);
  const THROWN = hold(0.7, 1.15, 0.34, 0, -58);
  const GUARDING = hold(0.62, 1.15, 0, 0, 0, 74);
  const LOWERED = hold(0.4, 0.8, 0.5, 0, -30, 30);
  const LIFTED = hold(0.5, 1.6, 0.3);

  const group = new Group();
  const held = new Held({ ...CARRIED });
  group.add(held.group);
  shine.color.set(0x9a6a3a);
  add(held.group, new CylinderGeometry(0.05, 0.05, 1.9, 8), shine);
  add(held.group, new TorusGeometry(0.2, 0.035, 8, 20), flat(0xe3c063), 0, 1.08);
  const light = new Mesh(
    new SphereGeometry(0.16, 16, 12),
    new MeshBasicMaterial({ color: 0xd9fff2 }),
  );
  light.position.y = 1.08;
  held.group.add(light);

  return {
    group,
    pose({ parrying, stuck, sinceAttack, sinceSkill, elapsed }) {
      if (parrying) held.move(GUARDING, QUICK, elapsed);
      else if (stuck) held.move(LOWERED, CALM, elapsed);
      else if (sinceSkill < 0.5) held.move(LIFTED, 22, elapsed);
      else if (sinceAttack < 0.12) held.set(between(CARRIED, THROWN, smooth(sinceAttack / 0.12)));
      else held.move(CARRIED, 12, elapsed);
      // The light leaves with the orb and grows back.
      const size = sinceSkill < 0.5 ? 1.9 : mix(0.35, 1, clamp01(sinceAttack / 0.4));
      light.scale.setScalar(size);
    },
    muzzle: () => light.getWorldPosition(new Vector3()),
  };
}

/** `shine` is for the part that turns gold in a parry. */
export function gearFor(role: Role, shine: MeshLambertMaterial): Gear {
  switch (role) {
    case 'tank':
      return shieldAndMace(shine);
    case 'dps':
      return new Blade(shine);
    case 'subDps':
      return bow(shine);
    case 'healer':
      return staff(shine);
  }
}
