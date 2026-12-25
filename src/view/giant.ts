import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  DodecahedronGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  type Line3,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp01, mix, slowDown, smooth, speedUp, turnBetween } from '../math';
import type { Figure } from '../online/teammate';
import { gridToWorld, type Point, worldToGrid } from '../sim/arena';
import type { Boss } from '../sim/bosses';
import { ROLES } from '../sim/roles';
import { type Attack, isBlowing, isRed, isReeling, type Strike, waveLeaves } from '../sim/warden';
import { radians, STEP, steps, tuning } from '../tuning';
import { gapTo } from './camera';
import { type ArmBones, buildColossus, CHEST, CHEST_SIZE, type Colossus, STONES, WAIST } from './colossus';
import { Cracks } from './cracks';
import { bendArm } from './limbs';
import type { Picture } from './scene';
import { add, fade, flat, leaveNote, WARDEN } from './shapes';

/**
 * How one arm and the upper body are held. The fist is placed by degrees out
 * to the arm's own side, metres from the middle, and metres up. `twist` brings
 * that shoulder forward and `lean` bends the body forward, both in degrees.
 */
interface Pose {
  angle: number;
  out: number;
  up: number;
  twist: number;
  lean: number;
}

/** A pose to reach at a time, in seconds from the moment the attack lands. */
interface Frame {
  at: number;
  pose: Pose;
  ease?: (portion: number) => number;
}

const REST: Pose = { angle: 61, out: 4.1, up: 1.5, twist: 0, lean: 0 };
const RAISED: Pose = { angle: 105, out: 5.2, up: 7.2, twist: -25, lean: -6 };
const HOLDING: Pose = { angle: 120, out: 3.4, up: 8.6, twist: -28, lean: -8 };
const THROWN: Pose = { angle: 25, out: 4.4, up: 7.4, twist: 22, lean: 10 };
const FOLLOWED: Pose = { angle: 5, out: 4.8, up: 3.4, twist: 30, lean: 16 };
/** The fist beside its head before a Slam, where everyone can see it. */
const LIFTED: Pose = { angle: 58, out: 4.2, up: 7.4, twist: -20, lean: -13 };
/** Both arms while the Warden reels. */
const SLUMPED: Pose = { angle: 46, out: 3.5, up: 0.95, twist: 0, lean: 17 };
/** Both arms before a blast: wide open, and then high above its head. */
const SPREAD: Pose = { angle: 100, out: 5, up: 5.4, twist: 0, lean: -5 };
const GATHERED: Pose = { angle: 66, out: 3, up: 8.6, twist: 0, lean: -9 };
/** Both arms as they strike the ground in front of it. */
const POUNDED: Pose = { angle: 30, out: 3.9, up: 0.8, twist: 0, lean: 15 };
/** Both arms while it calls down a Skyfall, and as they pull it down. */
const CALLING: Pose = { angle: 74, out: 3.3, up: 8.9, twist: 0, lean: -8 };
const PULLED: Pose = { angle: 36, out: 4.3, up: 2.4, twist: 0, lean: 12 };
/** The hand that a Grasp sends through the ground, before and after. */
const REACHING: Pose = { angle: 72, out: 3.8, up: 6.2, twist: -12, lean: -8 };
const BURIED: Pose = { angle: 58, out: 3.6, up: -0.3, twist: 16, lean: 26 };

/** Both arms while it takes a deep breath, and while it breathes fire. */
const INHALING: Pose = { angle: 112, out: 4.3, up: 3.6, twist: 0, lean: -11 };
const EXHALING: Pose = { angle: 124, out: 4.4, up: 1.9, twist: 0, lean: 13 };
/** Both arms while it sends out the wind. */
const PUSHING: Pose = { angle: 48, out: 4.9, up: 5, twist: 0, lean: 7 };

/** Length of the upper arm, and of the forearm. */
const BONE = 2.3;
/** How far to the side of a player the fist is when it touches them, in a swipe and in a Slam. */
const FIST_TO_PLAYER = 1.2;
const SLAM_TO_PLAYER = 1.5;
const COLLAPSE_TIME = 2.6;
const GOLD = 0xffd23c;
const WHITE = new Color(0xffffff);
/** What still glows on it while it reels, and once it is beaten. */
const DIM = new Color(0x3a352c);
/** Its head turns this far to either side, in radians. */
const NECK = 1;
/** The light from its eyes reaches this far, in metres. */
const GAZE = 6.5;
/** How quickly it goes limp and gets up again, per second. */
const SLUMP_RATE = 9;
const RISE_RATE = 6;
/** How long an arm takes to get from whatever it was doing into the next thing, in seconds. */
const CHANGE_TIME = 0.2;
/** The arms are busy with a blast this long before it comes, and with any big attack this long after. */
const BLAST_WIND_UP = 2.4;
const RECOVERY = 1.4;
/** It strikes the ground for a wave this long after it has begun to lift its arms. */
const POUND_WIND_UP = 0.9;
/** A swipe or a throw is over this long after it has landed. */
const ATTACK_ENDS = 0.85;
/** Fire comes out of its mouth for this long, in seconds. */
const FIRE_LASTS = 0.6;
const TANK = ROLES.indexOf('tank');
/** Each crack as points on the chest: metres up, and degrees round. The same five are on three sides of it. */
const CRACKS: [up: number, round: number][][] = [
  [[5.3, 20], [4.9, 11], [4.65, 18], [4.2, 12]],
  [[5.2, -17], [4.75, -10], [4.5, -19], [4.05, -15]],
  [[4.05, 5], [3.7, -4], [3.4, 5], [3.05, 0]],
  [[4.4, 38], [4, 31], [3.7, 38], [3.35, 30]],
  [[4.35, -39], [3.95, -31], [3.6, -37], [3.3, -29]],
];
/** Half the width of an arm in the picture. */
const ARM_ROOM = 1.15;
/** How many stars circle around its head while it reels, and how far out. */
const STARS = 7;
const STARS_OUT = 2.7;

interface Arm {
  /** The attacks it is for. The one that swipes also does the Slams. */
  kind: 'swipe' | 'rock';
  /** 1 for its right arm, on the +z side, and -1 for its left. */
  side: 1 | -1;
  shoulder: Vector3;
  bones: ArmBones;
  /** Where the current swipe or Slam is headed. It stays put once that has landed. */
  strike: { angle: number; out: number };
  /** How it is held right now. */
  pose: Pose;
  /** What it is busy with, for how long, and how it was held when that began. */
  task: string;
  since: number;
  from: Pose;
  /** How solid it is, because it fades while it hides the player. */
  opacity: number;
  /** Points along the arm, for telling whether it hides the player. */
  points: Vector3[];
}

/** An attack and the player it is aimed at, who may be drawn a little in the past. */
interface Aimed {
  attack: Attack;
  figure: Figure;
}

/** What an arm is busy with, and how it is held for that. */
interface Task {
  name: string;
  pose: Pose;
}

/** The figure of a boss, and the rock it throws. */
export class Giant {
  readonly group = new Group();
  private readonly body: Colossus;
  private readonly arms: Arm[];
  private readonly rock: Mesh;
  private readonly cracks: Cracks;
  /** Circle around its head while it reels. */
  private readonly stars = new Group();
  /** How limp it is, from 0 to 1. */
  private limp = 0;
  /** Which throw the rock belongs to, where it was let go, and where it was parried. */
  private thrown: { attack?: Attack; from?: Vector3; parriedAt?: Vector3 } = {};

  private readonly eyes = new MeshBasicMaterial({ transparent: true });
  private readonly gaze: Mesh<CylinderGeometry, MeshBasicMaterial>;
  private opacity = 1;
  private flash = 0;
  /** How wide open its mouth is, from 0 to 1. */
  private open = 0;
  /** Seconds since it was beaten. */
  private beatenFor = 0;

  constructor(boss: Boss) {
    const { group } = this;
    this.body = buildColossus(group, boss);
    const { torso, head, arms } = this.body;
    this.cracks = new Cracks(CRACKS.map(onChest), WARDEN);
    torso.add(this.cracks.mesh);

    const pair = [-0.38, 0.38].map((z) => new BoxGeometry(0.16, 0.22, 0.4).translate(0.82, 0.1, z));
    head.add(new Mesh(mergeGeometries(pair), this.eyes));
    leaveNote(this.eyes, WARDEN);
    this.gaze = new Mesh(gazeShape(), new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      side: DoubleSide,
      depthWrite: false,
    }));
    this.gaze.renderOrder = 4;
    group.add(this.gaze);

    this.arms = ([-1, 1] as const).map((side, index): Arm => ({
      kind: side === -1 ? 'swipe' : 'rock',
      side,
      shoulder: new Vector3(0.3, 5.4 - WAIST, 2.75 * side),
      bones: arms[index]!,
      strike: { angle: 0, out: 4 },
      pose: { ...REST },
      task: '',
      since: 0,
      from: REST,
      opacity: 1,
      points: [],
    }));

    this.rock = add(this.group, new DodecahedronGeometry(0.62, 0), flat(STONES[boss].dark));

    const gold = new MeshBasicMaterial({ color: GOLD });
    for (let i = 0; i < STARS; i++) {
      const star = new Mesh(new OctahedronGeometry(i % 2 ? 0.2 : 0.28, 0), gold);
      const angle = (i / STARS) * Math.PI * 2;
      star.position.set(Math.cos(angle) * STARS_OUT, 0, Math.sin(angle) * STARS_OUT);
      this.stars.add(star);
    }
    group.add(this.stars);
  }

  /** Whitens the stone for a moment. */
  showHurt(): void {
    this.flash = 1;
  }

  /** The middle of its head, and where the rock is that it holds or has thrown, if there is one. */
  get face(): Vector3 {
    return this.body.head.getWorldPosition(new Vector3());
  }

  /** Where fire comes from. */
  get mouth(): Vector3 {
    return this.body.head.localToWorld(new Vector3(1.1, -0.35, 0));
  }

  /** The gem in its chest. */
  get heart(): Vector3 {
    return this.body.torso.localToWorld(new Vector3(CHEST.x + 1.9, 4.92 - WAIST, 0));
  }

  get isReeling(): boolean {
    return this.limp > 0.6;
  }

  get rockAt(): Vector3 | undefined {
    return this.rock.visible ? this.rock.position.clone() : undefined;
  }

  /** The place of the fist that comes down in a Slam. */
  get fistAt(): Vector3 {
    return this.arms[0]!.points.at(-1)?.clone() ?? this.face;
  }

  /** A point on its chest, on the side that faces `toward`. */
  chest(toward: { x: number; z: number }): Vector3 {
    const distance = Math.hypot(toward.x, toward.z) || 1;
    return new Vector3((toward.x / distance) * 2.2, 4.2, (toward.z / distance) * 2.2);
  }

  /**
   * Poses the Warden. Each attack is shown at the moment at which its target is
   * drawn, so that a hit and a parry always meet. Whatever stands in `sight`,
   * the line from the camera to the player, fades.
   */
  pose(picture: Picture, sight: Line3, aura: Color, elapsed: number): void {
    const { attacks, me, team, heading, beaten, cracks } = picture;
    const { figure, torso, head, jaw } = this.body;
    const { gray } = this.body.tints;
    gray.value = mix(gray.value, picture.isStopped ? 0.8 : 0, 1 - Math.exp(-9 * elapsed));
    // It stays just as it was, until time goes on.
    if (picture.isStopped) return this.color(sight, elapsed);
    figure.rotation.y = -heading;
    const breath = Math.sin(me.time * STEP * 1.6);
    const reels = isReeling(picture, me.time) && !beaten;
    this.limp = mix(this.limp, reels ? 1 : 0, 1 - Math.exp(-(reels ? SLUMP_RATE : RISE_RATE) * elapsed));

    const aimed = attacks.flatMap((attack): Aimed[] => {
      const target = [me, ...team].find(({ seat }) => seat === attack.target);
      return target && target.time >= attack.startsAt ? [{ attack, figure: target }] : [];
    });
    const held = this.arms.map((arm) => {
      const latest = aimed.filter(({ attack }) => attack.kind === arm.kind).at(-1);
      const { name, pose } = this.taskOf(arm, latest, picture);
      if (name !== arm.task) Object.assign(arm, { task: name, since: 0, from: arm.pose });
      arm.since += elapsed;
      const awake = between(arm.from, pose, smooth(clamp01(arm.since / CHANGE_TIME)));
      arm.pose = between(awake, SLUMPED, this.limp);
      return { arm, latest, pose: arm.pose };
    });
    const bend = (part: 'twist' | 'lean') =>
      radians(held.reduce((sum, { arm, pose }) => {
        return sum + pose[part] * (part === 'twist' ? arm.side : 1);
      }, 0));

    this.beatenFor = beaten ? this.beatenFor + elapsed : 0;
    const sunk = speedUp(clamp01(this.beatenFor / COLLAPSE_TIME));
    this.light(aura, me.time, beaten);
    figure.position.set(sunk > 0 && sunk < 1 ? Math.sin(me.time * 1.9) * 0.08 : 0, -9.5 * sunk, 0);
    const sway = Math.sin(me.time * STEP * 2.8) * this.limp;
    torso.rotation.set(sway * 0.09, bend('twist'), -bend('lean') - sunk * 0.9);
    torso.position.y = WAIST + breath * 0.04;
    const watched = [me, ...team].find(({ seat }) => seat === picture.eyesOn);
    const turn = watched ? turnBetween(heading, Math.atan2(watched.at.z, watched.at.x)) : 0;
    const looking = 1 - Math.exp(-7 * elapsed);
    const aside = -Math.max(-NECK, Math.min(NECK, turn)) - torso.rotation.y * 0.8;
    // It keeps its face level while the body bends, and looks down at whoever it watches.
    const down = (watched ? -0.3 : -0.08) - torso.rotation.z * 0.45;
    head.rotation.set(sway * 0.12, mix(head.rotation.y, aside, looking), mix(head.rotation.z, down, looking) - 0.06 * this.limp);
    const roars = held.some(({ arm }) => arm.task.startsWith('change')) || (beaten && sunk < 1);
    const isBreathing = picture.strikes.some((strike) => breathes(strike, me.time));
    this.open = mix(this.open, roars || (isBreathing && !reels) ? 1 : 0.12 + this.limp * 0.5, 1 - Math.exp(-8 * elapsed));
    jaw.rotation.z = -0.55 * this.open;
    torso.updateMatrix();
    figure.updateMatrix();
    this.placeStars(me.time);

    for (const { arm, latest, pose } of held) {
      const fist = this.placeArm(arm, pose, breath * 0.06);
      if (arm.kind === 'rock') this.placeRock(latest, fist);
    }
    this.color(sight, elapsed);
    this.cracks.show(beaten ? 0 : cracks, this.opacity, elapsed, 0.4 * this.limp);
    this.pointGaze(beaten || this.limp > 0.5 ? undefined : watched, aura, me.time);
  }

  /** Lights up its eyes and the signs on it. They go out while it reels, and for good when it is beaten. */
  private light(aura: Color, time: number, beaten: boolean): void {
    const flicker = 0.35 + 0.25 * Math.sin(time * 0.7) * Math.sin(time * 0.23);
    const out = beaten ? 1 : this.limp * (1 - flicker);
    const { color } = this.body.runes.material as MeshBasicMaterial;
    const beat = 0.82 + 0.18 * Math.sin(time * STEP * 2.2);
    color.copy(aura).multiplyScalar(beat).lerp(DIM, out);
    this.eyes.color.copy(aura).lerp(WHITE, 0.55).lerp(DIM, out);
  }

  /** The light that falls from its eyes on whoever it is watching. */
  private pointGaze(watched: Figure | undefined, aura: Color, time: number): void {
    const { gaze } = this;
    const strength = watched ? this.opacity * (0.5 + 0.06 * Math.sin(time * 0.11)) : 0;
    gaze.material.opacity = strength;
    gaze.visible = strength > 0.02;
    if (!watched || !gaze.visible) return;
    gaze.material.color.copy(aura).lerp(WHITE, 0.25);
    const from = this.body.head.localToWorld(new Vector3(0.95, 0.1, 0));
    gaze.position.copy(from);
    gaze.lookAt(watched.at.x, watched.at.y + 1, watched.at.z);
  }

  /** Finds out what an arm is busy with. A swipe or a rock can start before it has recovered from a big attack. */
  private taskOf(arm: Arm, latest: Aimed | undefined, picture: Picture): Task {
    const { me: { time }, strikes, changesUntil, heading } = picture;
    const isNew = (landsAt: number) => (latest?.attack.startsAt ?? -Infinity) < landsAt;
    const isBusy = (landsAt: number) => (time - landsAt) * STEP < RECOVERY && isNew(landsAt);
    if (changesUntil > 0 && isBusy(changesUntil)) {
      return { name: `change ${changesUntil}`, pose: roar((time - changesUntil) * STEP, time) };
    }
    // It goes on swiping and throwing while the wind blows.
    const isFree = !latest || (time - latest.attack.landsAt) * STEP > ATTACK_ENDS;
    const strike = strikes.filter((one) => {
      return usesArm(arm, one.kind) && time >= startOf(one) && isBusy(momentOf(one)) && (one.kind !== 'gale' || isFree);
    }).at(-1);
    if (strike) return { name: `strike ${strike.id}`, pose: this.strikePose(arm, strike, picture) };
    if (latest) return { name: `attack ${latest.attack.id}`, pose: this.attackPose(arm, latest, heading) };
    return { name: 'rest', pose: REST };
  }

  private strikePose(arm: Arm, strike: Strike, picture: Picture): Pose {
    const { time } = picture.me;
    const at = (time - momentOf(strike)) * STEP;
    const { grasp, breath, gale } = tuning.warden;
    switch (strike.kind) {
      case 'slam':
        return this.slamPose(arm, strike, picture);
      case 'pillars':
        return sample(at, [
          { at: -BLAST_WIND_UP, pose: REST },
          { at: -1.5, pose: SPREAD },
          { at: -0.3, pose: strain(GATHERED, time) },
          { at: 0, pose: POUNDED, ease: speedUp },
          { at: 0.5, pose: POUNDED },
          { at: RECOVERY, pose: REST },
        ]);
      case 'grasp':
        return sample(at, [
          { at: -grasp.warning, pose: REST },
          { at: -0.5, pose: REACHING },
          { at: -0.2, pose: BURIED, ease: speedUp },
          { at: 0.4, pose: BURIED },
          { at: RECOVERY, pose: REST },
        ]);
      case 'skyfall':
      case 'meteor': {
        const { warning } = tuning.warden[strike.kind];
        return sample(at, [
          { at: -warning, pose: REST },
          { at: -warning + 0.9, pose: strain(CALLING, time) },
          { at: -0.4, pose: strain(CALLING, time) },
          { at: 0, pose: PULLED, ease: speedUp },
          { at: 0.4, pose: PULLED },
          { at: RECOVERY, pose: REST },
        ]);
      }
      case 'breath':
        return sample(at, [
          { at: -breath.warning, pose: REST },
          { at: -0.9, pose: INHALING },
          { at: -0.2, pose: strain({ ...INHALING, lean: INHALING.lean - 5 }, time) },
          { at: 0, pose: EXHALING, ease: speedUp },
          { at: FIRE_LASTS, pose: strain(EXHALING, time) },
          { at: RECOVERY, pose: REST },
        ]);
      case 'quake':
        return sample(at, [
          { at: -POUND_WIND_UP, pose: REST },
          { at: -0.3, pose: GATHERED },
          { at: 0, pose: POUNDED, ease: speedUp },
          { at: 0.35, pose: POUNDED },
          { at: RECOVERY, pose: REST },
        ]);
      case 'gale':
        return sample(at, [
          { at: -gale.warning, pose: REST },
          { at: -gale.blows - 0.5, pose: SPREAD },
          { at: -gale.blows, pose: strain(PUSHING, time), ease: speedUp },
          { at: 0, pose: strain(PUSHING, time) },
          { at: 0.8, pose: REST },
        ]);
      case 'mark':
        return REST;
    }
  }

  /** The fist goes up over the red tiles as they fill, and comes down when they are full. */
  private slamPose(arm: Arm, strike: Strike, { attacks, arena, me, team, heading }: Picture): Pose {
    const at = (me.time - strike.landsAt) * STEP;
    if (at < 0) {
      // It lands beside the tank if they stay to parry it, and in the middle otherwise.
      const tank = [me, ...team].find(({ seat, health }) => seat === TANK && health > 0)?.at;
      const stays = tank && isRed(worldToGrid(tank.x, tank.z), strike, arena);
      arm.strike = stays
        ? toward(arm, tank, heading, SLAM_TO_PLAYER)
        : toward(arm, gridToWorld(strike.q, strike.r), heading);
    }
    const { angle, out } = arm.strike;
    const lifted = { ...LIFTED, angle: angle * 0.6 + LIFTED.angle, up: LIFTED.up + Math.sin(me.time * 1.7) * 0.05 };
    const down: Pose = { angle, out, up: 0.95, twist: 26, lean: 34 };
    const onTank = attacks.find(({ id, target }) => id === strike.id && target === TANK);
    const { warning } = tuning.warden.slam;
    return sample(at, [
      { at: -warning, pose: REST },
      { at: -warning + 0.6, pose: lifted },
      { at: -0.2, pose: { ...lifted, lean: LIFTED.lean - 5 } },
      { at: 0, pose: down, ease: speedUp },
      ...(onTank?.result === 'parried'
        ? [{ at: 0.25, pose: { ...LIFTED, lean: -24 }, ease: slowDown }]
        : [{ at: 0.6, pose: down }]),
      { at: RECOVERY, pose: REST },
    ]);
  }

  private attackPose(arm: Arm, { attack, figure }: Aimed, heading: number): Pose {
    const at = (figure.time - attack.landsAt) * STEP;
    if (attack.kind === 'rock') {
      const release = -tuning.warden.warning;
      return sample(at, [
        { at: release - tuning.warden.rock.windUp, pose: REST },
        { at: release - 0.12, pose: HOLDING },
        { at: release, pose: THROWN, ease: speedUp },
        { at: release + 0.16, pose: FOLLOWED, ease: slowDown },
        { at: release + 0.8, pose: REST },
      ]);
    }

    if (at < 0) {
      const furthest = tuning.warden.radius + tuning.warden.swipe.reach;
      const { angle, out } = toward(arm, figure.at, heading, FIST_TO_PLAYER);
      arm.strike = { angle, out: Math.min(out, furthest) };
    }
    const { angle, out } = arm.strike;
    const strike: Pose = { angle, out, up: 1.1, twist: 30, lean: 20 };
    const after: Frame[] =
      attack.result === 'parried'
        ? [{ at: 0.18, pose: { ...RAISED, up: 6, twist: -32, lean: -14 }, ease: slowDown }]
        : [
            {
              at: 0.18,
              pose: { angle: angle - 65, out: out * 0.9, up: 1.7, twist: 45, lean: 16 },
              ease: slowDown,
            },
          ];
    return sample(at, [
      { at: -tuning.warden.warning, pose: REST },
      { at: -0.24, pose: RAISED },
      { at: 0, pose: strike, ease: speedUp },
      ...after,
      { at: ATTACK_ENDS, pose: REST },
    ]);
  }

  /** Bends the arm so that the fist is where the pose puts it. Returns that place, in the world. */
  private placeArm(arm: Arm, pose: Pose, sway: number): Vector3 {
    const angle = radians(pose.angle) * arm.side;
    const fist = new Vector3(
      Math.cos(angle) * pose.out,
      pose.up + sway,
      Math.sin(angle) * pose.out,
    );
    const { figure, torso } = this.body;
    const { bones } = arm;
    const shoulder = arm.shoulder.clone().applyMatrix4(torso.matrix);
    // The elbow points out and a little back.
    const elbow = bendArm(bones.upper, bones.lower, shoulder, fist, BONE, new Vector3(-0.4, 0.3, arm.side));
    bones.fist.position.copy(fist);
    bones.fist.quaternion.copy(bones.lower.quaternion);
    fist.applyMatrix4(figure.matrix);
    elbow.applyMatrix4(figure.matrix);
    arm.points = [elbow, elbow.clone().lerp(fist, 0.5), fist];
    return fist;
  }

  private placeStars(time: number): void {
    const { stars, body: { head } } = this;
    stars.visible = this.limp > 0.05;
    if (!stars.visible) return;
    head.getWorldPosition(stars.position);
    stars.rotation.y = time * STEP * 3.4;
    stars.scale.setScalar(this.limp);
    for (const star of stars.children) star.rotation.y = time * 0.11;
  }

  private placeRock(aimed: Aimed | undefined, hand: Vector3): void {
    const { rock } = this;
    rock.visible = false;
    if (!aimed) return;
    const { attack, figure } = aimed;
    const { time } = figure;
    if (this.thrown.attack !== attack) this.thrown = { attack };
    const { thrown } = this;

    const release = attack.landsAt - steps(tuning.warden.warning);
    const { x, y, z } = figure.at;
    const target = new Vector3(x, y + 1, z);
    if (time < attack.landsAt) {
      // It is called off when the fight ends first.
      rock.visible = attack.result !== 'avoided';
      if (time < release) {
        rock.position.copy(hand).y += 0.9;
      } else {
        thrown.from ??= rock.position.clone();
        const portion = (time - release) / (attack.landsAt - release);
        rock.position.lerpVectors(thrown.from, target, portion);
        rock.position.y += 6 * portion * (1 - portion);
      }
    } else if (attack.result === 'parried') {
      thrown.parriedAt ??= target.clone();
      const portion = (time - attack.landsAt) / steps(tuning.warden.rock.returnTime);
      rock.visible = portion < 1;
      rock.position.lerpVectors(thrown.parriedAt, this.chest(thrown.parriedAt), portion);
    }
    rock.rotation.set(time * 0.13, time * 0.09, 0);
  }

  private color(sight: Line3, elapsed: number): void {
    // Its body is too tall to see over, so there only the ground counts.
    const across = sight.clone();
    across.start.y = across.end.y = 0;
    const hides = gapTo(across, new Vector3()) < tuning.warden.radius - 0.1;
    this.opacity = this.eyes.opacity = fade(this.opacity, hides, elapsed);
    for (const arm of this.arms) {
      const reachesIn = arm.points.some((point) => gapTo(sight, point) < ARM_ROOM);
      arm.opacity = fade(arm.opacity, hides || reachesIn, elapsed);
    }
    const { solid, flash } = this.body.tints;
    solid.value.set(this.opacity, this.arms[0]!.opacity, this.arms[1]!.opacity);
    this.flash *= Math.exp(-14 * elapsed);
    flash.value = this.flash * 0.28;
  }
}

/** The step on which its body does what a big attack is about. It sends off a wave long before that arrives at the edge. */
const momentOf = ({ kind, landsAt }: Strike) => (kind === 'quake' ? waveLeaves(landsAt) : landsAt);

/** The step on which its arms start with a big attack. */
function startOf(strike: Strike): number {
  if (strike.kind === 'pillars') return strike.landsAt - steps(BLAST_WIND_UP);
  if (strike.kind === 'quake') return momentOf(strike) - steps(POUND_WIND_UP);
  return strike.startsAt;
}

/** Whether fire comes out of its mouth right now, or a wind. */
export function breathes({ kind, landsAt }: Strike, time: number): boolean {
  if (kind === 'gale') return isBlowing(landsAt, time);
  const at = (time - landsAt) * STEP;
  return kind === 'breath' && at > -0.12 && at < FIRE_LASTS;
}

/** Whether an arm takes part in a big attack. A Slam comes from the one that swipes, and a Grasp from the other. */
function usesArm({ kind }: Arm, strike: Strike['kind']): boolean {
  if (strike === 'slam') return kind === 'swipe';
  if (strike === 'grasp') return kind === 'rock';
  return strike !== 'mark';
}

/** An arm that is held with all its might trembles. */
const strain = (pose: Pose, time: number): Pose => ({ ...pose, up: pose.up + 0.07 * Math.sin(time * 1.9) });

/** Both arms while the ground changes. They come down again `at` 0, as that ends. */
const roar = (at: number, time: number): Pose =>
  sample(at, [
    { at: -tuning.phaseChange, pose: REST },
    { at: -tuning.phaseChange + 0.7, pose: strain(SPREAD, time) },
    { at: -1, pose: strain(SPREAD, time) },
    { at: -0.35, pose: GATHERED },
    { at: 0, pose: POUNDED, ease: speedUp },
    { at: 0.4, pose: POUNDED },
    { at: RECOVERY, pose: REST },
  ]);

/** Where a crack goes: three times around the chest, so that it is never out of sight. */
const onChest = (points: [up: number, round: number][]) =>
  [0, 120, 240].map((side) =>
    points.map(([up, round]) => {
      const angle = radians(round + side);
      const level = Math.sqrt(Math.max(0, 1 - ((up - CHEST.y) / CHEST_SIZE.y) ** 2));
      const [x, z] = [Math.cos(angle), Math.sin(angle)];
      // Just above the stone, whose flat faces lie a little inside the round shape.
      const out = (level / Math.hypot(x / CHEST_SIZE.x, z / CHEST_SIZE.z));
      return new Vector3(CHEST.x + x * out, up - WAIST, z * out);
    }),
  );

/** Where an arm has to reach for a place, or `aside` metres next to it on the arm's own side. */
function toward(arm: Arm, { x, z }: Point, heading: number, aside = 0): Arm['strike'] {
  const out = Math.hypot(x, z);
  const ahead = turnBetween(heading, Math.atan2(z, x)) * arm.side;
  return { angle: ((ahead + Math.asin(aside / out)) * 180) / Math.PI, out };
}

const between = (from: Pose, to: Pose, portion: number): Pose => ({
  angle: mix(from.angle, to.angle, portion),
  out: mix(from.out, to.out, portion),
  up: mix(from.up, to.up, portion),
  twist: mix(from.twist, to.twist, portion),
  lean: mix(from.lean, to.lean, portion),
});

/** Finds the pose at a time by easing between the frames on either side of it. */
function sample(at: number, frames: Frame[]): Pose {
  const next = frames.findIndex((frame) => at < frame.at);
  if (next === 0) return frames[0]!.pose;
  if (next === -1) return frames.at(-1)!.pose;
  const from = frames[next - 1]!;
  const to = frames[next]!;
  const portion = (to.ease ?? smooth)((at - from.at) / (to.at - from.at));
  return between(from.pose, to.pose, portion);
}

/** A beam that points along +z from both eyes and gets fainter on the way. */
function gazeShape(): CylinderGeometry {
  const shape = new CylinderGeometry(0.85, 0.3, GAZE, 12, 6, true).rotateX(Math.PI / 2).translate(0, 0, GAZE / 2);
  const place = shape.getAttribute('position');
  const colors = Array.from({ length: place.count }, (_, i) => [1, 1, 1, (1 - place.getZ(i) / GAZE) ** 1.6]);
  shape.setAttribute('color', new Float32BufferAttribute(colors.flat(), 4));
  return shape;
}
