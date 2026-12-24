import {
  type Bone,
  BoxGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Group,
  type Line3,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp01, mix, slowDown, smooth } from '../math';
import type { Figure } from '../online/teammate';
import { scatter } from '../random';
import { type Cell, gridToWorld, PILLARS, type Stone, stoneRadius } from '../sim/arena';
import { radians, STEP } from '../tuning';
import { gapTo } from './camera';
import { Cracks } from './cracks';
import { stretchBetween } from './limbs';
import type { Picture } from './scene';
import { Rig, Sculpture } from './sculpt';
import { add, FadingStone, leaveNote, NOTHING, ROCK } from './shapes';

/** The color of everything that protects the Warden. */
export const WARD = 0xe3ecff;
/** How high the hand lifts whoever it holds, in metres. */
export const HELD_UP = 1;

/** How long a stone takes to come up and to go back down, in seconds. */
const RISE_TIME = 0.4;
const GRAB_TIME = 0.2;
const SINK_TIME = 0.6;
/** A hand that has caught nobody stays up this long. */
const MISSES_FOR = 0.6;

/** A pillar is too high to jump over. */
const HEIGHT = 3.8;
const TIP = 4.25;
/** How much of it is below the ground, so that no gap shows as it comes up. */
const ROOTS = 0.6;
/** Something this close to the line of sight, or to the camera, hides the player. */
const ROOM = 0.3;
const ROOM_AT_CAMERA = 1.9;

/** Each crack as points on the side: metres up, and degrees round. The same five are on three sides. */
const PILLAR_CRACKS: [up: number, round: number][][] = [
  [[3.2, 8], [2.7, -6], [2.3, 7], [1.7, -2]],
  [[1.9, 26], [1.5, 38], [1.1, 29], [0.5, 37]],
  [[3.4, 54], [2.9, 43], [2.5, 55], [1.9, 47]],
  [[1.5, 70], [1.2, 83], [0.9, 72], [0.3, 80]],
  [[3.3, 88], [2.7, 100], [2.1, 89], [1.5, 97]],
];
const HAND_CRACKS: [up: number, round: number][][] = [
  [[0.75, 5], [0.55, -9], [0.4, 6], [0.1, -3]],
  [[0.7, 30], [0.5, 40], [0.3, 29], [0.05, 37]],
  [[0.8, 58], [0.6, 48], [0.4, 60], [0.15, 52]],
  [[0.7, 72], [0.5, 84], [0.35, 74], [0.05, 82]],
  [[0.75, 98], [0.6, 108], [0.35, 97], [0.1, 106]],
];

/** Puts cracks around something, `out` metres from its middle at each height and angle. */
const cracksAround = (paths: typeof PILLAR_CRACKS, out: (up: number, round: number) => number) =>
  new Cracks(
    paths.map((path) =>
      [0, 120, 240].map((side) =>
        path.map(([up, round]) => {
          const angle = radians(round + side);
          return new Vector3(Math.cos(angle), 0, Math.sin(angle)).multiplyScalar(out(up, round)).setY(up);
        }),
      ),
    ),
    NOTHING,
  );

/** Whether something round that stands `height` metres high comes between the player and the camera. */
function hides(sight: Line3, { x, z }: Vector3, radius: number, height: number): boolean {
  return [0.15, 0.4, 0.65, 0.9].some((portion) => {
    const point = new Vector3(x, portion * height, z);
    return gapTo(sight, point) < radius + ROOM || sight.start.distanceTo(point) < ROOM_AT_CAMERA;
  });
}

/** One of the three pillars, with the beam from it that keeps up the Warden's shield. */
class Pillar {
  readonly group = new Group();
  /** The stone that it shows. */
  id: number | undefined;
  readonly stone = new FadingStone(NOTHING);
  /** Everything that comes up out of the ground. */
  private readonly column = new Group();
  private readonly light = new MeshBasicMaterial({ color: WARD, transparent: true });
  private readonly beam: Mesh;
  private readonly rubble: Mesh;
  private readonly cracks: Cracks;

  constructor({ q, r }: Cell, seed: number) {
    const { group, column, stone, light } = this;
    const { x, z } = gridToWorld(q, r);
    group.position.set(x, 0, z);
    group.add(column);
    leaveNote(light, NOTHING);

    const radius = stoneRadius('pillar');
    const widthAt = (up: number) => radius * mix(1, 0.84, up / HEIGHT);
    const drum = (from: number, to: number, wider = 0) =>
      new CylinderGeometry(widthAt(to) + wider, widthAt(from) + wider, to - from, 6).translate(0, (from + to) / 2, 0);
    const shape = new Sculpture().add(drum(-ROOTS, HEIGHT), ROCK.light, { shade: 0.3 });
    // A foot with a step, a collar and a cap that has seen better days.
    shape.add(drum(-0.1, 0.22, 0.24), ROCK.dark, { rough: 0.03 });
    shape.add(drum(0.2, 0.42, 0.12), ROCK.medium);
    shape.add(drum(HEIGHT - 0.52, HEIGHT - 0.34, 0.08), ROCK.dark);
    shape.add(drum(HEIGHT - 0.24, HEIGHT + 0.04, 0.2), ROCK.medium, { rough: 0.04, moss: ROCK.moss });
    for (let i = 0; i < 6; i++) {
      const angle = radians(60 * i);
      const out = widthAt(HEIGHT) + 0.02;
      const tall = i % 3 === 0 ? 0.5 : 0.3;
      shape.add(new BoxGeometry(0.26, tall, 0.34), ROCK.medium, {
        at: [Math.sin(angle) * out, HEIGHT + tall / 2 - 0.06, Math.cos(angle) * out],
        turn: [0, 60 * i + 90, 0],
        rough: 0.05,
        moss: ROCK.moss,
      });
    }
    add(column, shape.build(), stone.material);
    const tip = new OctahedronGeometry(0.34).scale(1, 1.4, 1).translate(0, TIP + 0.15, 0);
    const bands = [0.55, HEIGHT - 0.6].map((up) => drum(up, up + 0.1, 0.03).toNonIndexed());
    // A sign on each side, above where the cracks begin.
    const signs = [0, 1, 2].map((i) => {
      const out = widthAt(3) * Math.cos(radians(30)) + 0.01;
      return new BoxGeometry(0.1, 0.42, 0.05).toNonIndexed().translate(0, 2.95, out).rotateY(radians(120 * i + 30));
    });
    add(column, mergeGeometries([tip, ...bands, ...signs]), light).castShadow = false;

    // The flat sides lie farther in than the corners between them.
    const side = Math.cos(radians(30));
    this.cracks = cracksAround(PILLAR_CRACKS, (up, round) => {
      const off = (((round + 30) % 60) + 60) % 60 - 30;
      return ((widthAt(up) * side) / Math.cos(radians(off))) * 1.005;
    });
    column.add(this.cracks.mesh);

    const distance = Math.hypot(x, z);
    this.beam = new Mesh(new CylinderGeometry(0.05, 0.05, 1, 6), light);
    const end = new Vector3(-x, 0, -z).multiplyScalar((distance - 3.1) / distance).setY(TIP + 0.8);
    stretchBetween(this.beam, new Vector3(0, TIP, 0), end);
    group.add(this.beam);

    const random = scatter(seed);
    const lumps = new Sculpture();
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      const size = 0.22 + random() * 0.28;
      const lump = i % 2 ? new DodecahedronGeometry(size, 0) : new BoxGeometry(size * 1.5, size, size * 1.2);
      lumps.add(lump, i % 3 ? ROCK.medium : ROCK.light, {
        at: [Math.cos(angle) * 0.62, size * 0.4, Math.sin(angle) * 0.62],
        turn: [random() * 40, random() * 180, random() * 40],
        rough: 0.05,
      });
    }
    this.rubble = add(group, lumps.build(), stone.material);
    this.rubble.scale.setScalar(0);
  }

  draw(shown: Stone | undefined, time: number, sight: Line3, elapsed: number): void {
    const { group, column, beam, rubble, light, stone } = this;
    this.id = shown?.id;
    const goneAt = shown?.goneAt ?? Infinity;
    const isBroken = shown?.health === 0 && goneAt <= time;
    const up = shown && !isBroken ? slowDown(clamp01(((time - shown.risesAt) * STEP) / RISE_TIME)) : 0;
    const down = smooth(clamp01(((time - goneAt) * STEP) / SINK_TIME));
    const rise = up * (1 - down);

    // What is left of a broken one lies there until it grows back or the others are broken too.
    const size = mix(rubble.scale.x, isBroken ? 1 : 0, 1 - Math.exp(-14 * elapsed));
    rubble.scale.setScalar(size);
    rubble.visible = size > 0.02;
    column.visible = rise > 0;
    beam.visible = rise === 1;
    group.visible = column.visible || rubble.visible;
    if (!group.visible) return;

    column.position.y = -(TIP + ROOTS) * (1 - rise);
    stone.color(rise > 0 && hides(sight, group.position, stoneRadius('pillar'), HEIGHT), elapsed);
    light.opacity = stone.opacity * (0.8 + 0.2 * Math.sin(time * 0.14));
    this.cracks.show(shown?.cracks ?? 0, stone.opacity, elapsed);
  }
}

/** Angles of the four fingers and the thumb around the palm. */
const FINGERS = [-54, -18, 18, 54, 180];
const PALM = 0.78;
/** How far a finger leans out, and how far its tip bends in from there, open and closed. */
const OPEN = { lean: 44, bend: -6 };
const CLOSED = { lean: 13, bend: 64 };

/** The stone hand that comes up under a player. */
class Hand {
  readonly group = new Group();
  id: number | undefined;
  readonly stone = new FadingStone(NOTHING);
  private readonly fingers: { base: Bone; tip: Bone }[];
  private readonly cracks: Cracks;

  constructor() {
    const { group, stone } = this;
    const rig = new Rig();
    const arm = rig.bone(group);
    rig.add(arm, new CylinderGeometry(0.56, 0.78, 2.4, 7), ROCK.medium, { at: [0, PALM - 1.2, 0], shade: 0.35 });
    rig.add(arm, new DodecahedronGeometry(0.76, 0), ROCK.light, { at: [0, PALM, 0], scale: [1, 0.36, 1] });
    for (let i = 0; i < 9; i++) {
      const angle = radians(40 * i);
      rig.add(arm, new DodecahedronGeometry(i % 2 ? 0.24 : 0.32, 0), ROCK.dark, {
        at: [Math.cos(angle) * 0.95, 0.04, Math.sin(angle) * 0.95],
        turn: [i * 31, i * 57, 0],
      });
    }
    this.fingers = FINGERS.map((degrees) => {
      const angle = radians(degrees);
      const base = rig.bone(group, Math.cos(angle) * 0.56, PALM, Math.sin(angle) * 0.56);
      base.rotation.y = -angle;
      rig.add(base, new CylinderGeometry(0.17, 0.24, 0.95, 6), ROCK.light, { at: [0, 0.42, 0], shade: 0.3 });
      rig.add(base, new DodecahedronGeometry(0.22, 0), ROCK.medium, { at: [0, 0.86, 0] });
      const tip = rig.bone(base, 0, 0.86, 0);
      rig.add(tip, new CylinderGeometry(0.1, 0.18, 0.8, 6), ROCK.light, { at: [0, 0.36, 0] });
      rig.add(tip, new BoxGeometry(0.12, 0.22, 0.17), ROCK.dark, { at: [0.08, 0.68, 0] });
      return { base, tip };
    });
    group.add(rig.build(stone.material));
    this.cracks = cracksAround(HAND_CRACKS, (up) => mix(0.78, 0.56, (up - PALM + 2.4) / 2.4) * 1.02);
    group.add(this.cracks.mesh);
    group.visible = false;
  }

  /** `cell` is where it comes up. Without a `shown` stone, it has caught nobody. */
  draw(cell: Cell | undefined, shown: Stone | undefined, comesAt: number, me: Figure, sight: Line3, elapsed: number): void {
    const { group, fingers, stone } = this;
    const { time } = me;
    this.id = shown?.id;
    const since = (time - comesAt) * STEP;
    const goneFor = shown ? (time - (shown.goneAt ?? Infinity)) * STEP : since - MISSES_FOR;
    const isBroken = shown?.health === 0 && goneFor >= 0;
    const rise = slowDown(clamp01(since / GRAB_TIME)) * (1 - smooth(clamp01(goneFor / SINK_TIME)));
    group.visible = cell !== undefined && rise > 0 && !isBroken;
    if (!cell || !group.visible) return;

    const { x, z } = gridToWorld(cell.q, cell.r);
    group.position.set(x, -(2.8 + PALM) * (1 - rise), z);
    // The fingers point to the Warden.
    group.rotation.y = -Math.atan2(-z, -x);
    // It lets go of whoever it held, and squeezes until then.
    const opened = shown ? clamp01(goneFor / 0.2) : 0;
    const squeeze = 0.05 * Math.sin(time * 0.16);
    const grip = smooth(clamp01((since - 0.1) / GRAB_TIME)) * (1 - opened) - (shown ? Math.max(0, squeeze) : 0);
    for (const { base, tip } of fingers) {
      base.rotation.z = -radians(mix(OPEN.lean, CLOSED.lean, grip));
      tip.rotation.z = radians(mix(OPEN.bend, CLOSED.bend, grip));
    }
    // Whoever it holds has to see that, although it is right in front of the camera.
    const isInTheWay = me.state.heldLeft === 0 && hides(sight, group.position, stoneRadius('hand'), 2);
    stone.color(isInTheWay, elapsed);
    this.cracks.show(shown?.cracks ?? 0, stone.opacity, elapsed);
  }
}

/** The pillars and the hand that the Warden raises out of the ground. */
export class Stones {
  readonly group = new Group();
  private readonly pillars = PILLARS.map((cell, i) => new Pillar(cell, i + 3));
  private readonly hand = new Hand();

  constructor() {
    this.group.add(...this.pillars.map(({ group }) => group), this.hand.group);
  }

  /** Whitens one of them for a moment. */
  showHurt(id: number): void {
    [...this.pillars, this.hand].find((one) => one.id === id)?.stone.showHurt();
  }

  /** Whatever stands in `sight`, the line from the camera to the player, fades. */
  draw({ arena: { stones }, strikes, me }: Picture, sight: Line3, elapsed: number): void {
    const { time } = me;
    PILLARS.forEach(({ q, r }, i) => {
      const shown = stones.filter((stone) => stone.kind === 'pillar' && stone.q === q && stone.r === r).at(-1);
      this.pillars[i]!.draw(shown, time, sight, elapsed);
    });
    // Everyone sees it come, and hears a moment later whether it has caught anybody.
    const strike = strikes.filter(({ kind, landsAt }) => kind === 'grasp' && landsAt <= time).at(-1);
    const caught = stones.filter(({ kind }) => kind === 'hand').at(-1);
    const comesAt = caught?.risesAt ?? strike?.landsAt ?? Infinity;
    this.hand.draw(caught ?? strike, caught, comesAt, me, sight, elapsed);
  }
}
