import { type Camera, Color, type ColorRepresentation, Group, type Mesh, type MeshLambertMaterial, PlaneGeometry, Vector3 } from 'three';
import { clamp01, mix, smooth, speedUp } from '../math';
import type { Figure } from '../online/teammate';
import { scatter } from '../random';
import { roleIn } from '../sim/roles';
import { type Spell, type SpellKind, SPELLS } from '../sim/specials';
import { STEP, tuning } from '../tuning';
import { ROLE_COLORS } from './figures';
import type { Overlay } from './overlay';
import type { Spectacle } from './spectacle';
import {
  beam,
  blackBall,
  Chunks,
  clockFace,
  cloud,
  crater,
  disc,
  dome,
  flames,
  funnel,
  halo,
  HEATS,
  mountain,
  type Piece,
  portionOf,
  type Puff,
  put,
  runes,
  shockRing,
  skyCut,
  Slashes,
  spellTime,
  star,
  sunBall,
  swell,
} from './spell-parts';

const { cast, crimsonDomain, explosion, lifewind, singularity, skycleave, stoppedClock, worldbreaker, zenith } = tuning.specials;
const TURN = Math.PI * 2;
/** About as high as the chest of a boss. */
const CHEST = 4.5;

/** The sky that a spell brings with it. An Explosion has another one once it has gone off. */
export type SpellSky = SpellKind | 'inferno';

/** What the spells of one moment do to the whole picture. */
export interface Effect {
  sky: SpellSky | undefined;
  /** How much of that sky there is, how dark the edge of the picture is, and how strong the lines are that run to its middle, from 0 to 1. */
  tint: number;
  edge: number;
  edgeColor: Color;
  lines: number;
  /** How much further back the camera goes, from 0 to 1, because there is a lot to see. */
  grand: number;
}

/** One moment of one spell. */
interface Moment {
  /** Seconds since it began. */
  t: number;
  elapsed: number;
  /** Whether it has just got this far. */
  passes(moment: number): boolean;
  caster: Figure | undefined;
  figures: Figure[];
  /** Where the camera is, and the way from it to the boss, over the ground. */
  eye: Vector3;
  away: Vector3;
  spectacle: Spectacle;
  overlay: Overlay;
  shake(strength: number): void;
  effect: Effect;
}

/** How one spell looks. It counts from the feet of the boss. */
abstract class Show {
  readonly group = new Group();

  constructor(readonly kind: SpellKind) {
    this.group.visible = false;
  }

  /** Call for every frame until it is over. */
  abstract draw(moment: Moment): void;

  protected add<T extends Mesh>(part: T): T {
    this.group.add(part);
    return part;
  }

  /** Lets the spell take over the sky, the edge of the picture and the camera. */
  protected take({ effect }: Moment, strength: number, more: Partial<Pick<Effect, 'edge' | 'lines' | 'grand' | 'sky'>> & { color?: number } = {}): void {
    if (strength >= effect.tint) {
      effect.tint = strength;
      effect.sky = more.sky ?? this.kind;
      if (more.color !== undefined) effect.edgeColor.set(more.color);
    }
    effect.edge = Math.max(effect.edge, more.edge ?? 0.55 * strength);
    effect.lines = Math.max(effect.lines, more.lines ?? 0);
    effect.grand = Math.max(effect.grand, more.grand ?? strength);
  }

  /** The black frames, the light and the jolt of a huge blow. */
  protected hit({ overlay, shake }: Moment, at: Vector3, ink: ColorRepresentation, light: ColorRepresentation, strength: number, frames = 2): void {
    overlay.impact(at, ink, frames);
    overlay.flash(light, 0.55, 0.8);
    shake(strength);
  }
}

/** Rings of light that run out over the ground one after the other. */
class Rings {
  readonly parts: Piece[];

  constructor(count: number, color: ColorRepresentation, private readonly far: number, private readonly time = 0.9, private readonly gap = 0.16) {
    this.parts = Array.from({ length: count }, () => shockRing(color));
  }

  /** `since` is the time since the first began. */
  draw(since: number, height = 0.3): void {
    for (const [i, part] of this.parts.entries()) {
      const at = (since - i * this.gap) / this.time;
      const isOn = at > 0 && at < 1;
      put(part, 0, height + 0.05 * i, 0, this.far * (1 - (1 - clamp01(at)) ** 2.4));
      part.show(isOn ? (1 - at) * 1.3 : 0, { wide: 0.32 * (1 - clamp01(at)) + 0.05 });
    }
  }
}

/** Rocks that a blow sends flying. */
class Debris {
  private readonly rocks: Chunks;
  private readonly paths: { from: Vector3; push: Vector3; size: number; spin: number }[];

  constructor(count: number, color: number, glow: number, speed: number, high: number, size: number, seed: number) {
    const random = scatter(seed);
    this.rocks = new Chunks(count, color, glow);
    this.paths = Array.from({ length: count }, () => {
      const angle = random() * TURN;
      const out = speed * (0.35 + 0.65 * random());
      return {
        from: new Vector3(Math.cos(angle) * 2, 1 + 4 * random(), Math.sin(angle) * 2),
        push: new Vector3(Math.cos(angle) * out, high * (0.4 + 0.6 * random()), Math.sin(angle) * out),
        size: size * (0.35 + 0.65 * random() ** 2),
        spin: 3 + 8 * random(),
      };
    });
  }

  get mesh() {
    return this.rocks.mesh;
  }

  draw(since: number, lasts: number): void {
    this.rocks.draw(since > 0 && since < lasts, (i) => {
      const { from, push, size, spin } = this.paths[i]!;
      const at = from.clone().addScaledVector(push, since);
      at.y -= 11 * since ** 2;
      return { at, size: size * clamp01((lasts - since) * 2), turn: spin * since };
    });
  }
}

/** Round clouds that a blast throws out to all sides, low over the ground. */
function lowBlast(count: number, far: number, high: number, size: number, life: number, seed: number): Puff[] {
  const random = scatter(seed);
  return Array.from({ length: count }, (_, i) => {
    const angle = ((i + random()) / count) * TURN;
    const out = far * (0.55 + 0.45 * random());
    return {
      from: new Vector3(Math.cos(angle), 1.5, Math.sin(angle)),
      to: new Vector3(Math.cos(angle) * out, 0.6 + high * random(), Math.sin(angle) * out),
      size: [size * 0.3, size * (0.6 + 0.4 * random())],
      delay: 0.14 * random(),
      life: life * (0.7 + 0.3 * random()),
    };
  });
}

/** The stem and the cap of the cloud after a huge blast. */
function mushroom(tall: number, wide: number, size: number, life: number, seed: number): Puff[] {
  const random = scatter(seed);
  const around = (far: number, y: number): Vector3 => {
    const angle = random() * TURN;
    return new Vector3(Math.cos(angle) * far, y, Math.sin(angle) * far);
  };
  const stem = Array.from({ length: 12 }, (_, i): Puff => ({
    from: around(0.8, 2),
    to: around(1.6, (tall * 0.85 * (i + 1)) / 12),
    size: [size * 0.35, size * 0.62],
    delay: 0.05 + 0.02 * i,
    life: life * (0.75 + 0.2 * random()),
  }));
  const cap = Array.from({ length: 20 }, (): Puff => ({
    from: around(1, tall * 0.3),
    to: around(wide * Math.sqrt(random()), tall * (0.88 + 0.24 * random())),
    size: [size * 0.4, size * (0.75 + 0.35 * random())],
    delay: 0.12 + 0.2 * random(),
    life: life * (0.85 + 0.15 * random()),
  }));
  return [...stem, ...cap];
}

/** The tank tears a mountain out of the ground, and drops it on the boss. */
class Worldbreaker extends Show {
  private readonly circle = this.add(runes(0xffa53a, 14, 6, 0.5));
  private readonly high = this.add(runes(0xffc860, 9, 8, -0.7));
  private readonly glow = this.add(star(0xffb040, 1));
  private readonly rock = this.add(mountain());
  private readonly rising = new Chunks(90, 0x7d6c5d);
  private readonly rings = new Rings(3, 0xffc070, 27);
  private readonly dust = this.add(cloud([...lowBlast(34, 17, 4, 4.6, 2.3, 11), ...mushroom(13, 5, 3.6, 2, 12)], HEATS.dust));
  private readonly debris = new Debris(70, 0x7a6858, 0, 19, 17, 1.7, 13);
  private readonly cracks = this.add(crater(0xff7a1a));
  private readonly paths = pathsUp(this.rising.count, 5, 17, 14);

  constructor() {
    super('worldbreaker');
    this.group.add(this.rising.mesh, this.debris.mesh, ...this.rings.parts);
  }

  draw(moment: Moment): void {
    const { t, passes, spectacle, shake, elapsed } = moment;
    const { at } = worldbreaker;
    const HIGH = 17;
    const falls = at - 0.55;
    this.take(moment, swell(t, 0.3, 1.4, at + 0.6, at + 2), { color: 0x1a0c06, lines: swell(t, falls, at, at, at + 0.2) });
    put(this.circle, 0, 0.35, 0).show(swell(t, 0.3, 0.8, at, at + 0.7), { reveal: portionOf(t, 0.3, 1.5) });
    put(this.high, 0, HIGH - 5, 0).show(swell(t, 1.3, 1.8, falls, at), { reveal: portionOf(t, 1.3, 2.4) });

    const made = smooth(portionOf(t, 1.5, 3.4));
    const fall = speedUp(portionOf(t, falls, at));
    this.rock.visible = t > 1.5 && t < at;
    put(this.rock, 0, mix(HIGH + 0.4 * Math.sin(t * 2), 7, fall), 0, made).rotation.y = t * 0.35;
    (this.rock.material as MeshLambertMaterial).emissive.set(0xff5a10).multiplyScalar(0.12 + 0.35 * fall);
    put(this.glow, 0, HIGH, 0, 15 * swell(t, 1.2, 2.4, 3.2, 4)).show(swell(t, 1.2, 2, 2.8, 3.8) * 0.8);
    this.rising.draw(t > 0.8 && t < 3.6, (i) => {
      const { angle, far, delay, size } = this.paths[i]!;
      const up = speedUp(portionOf(t, 0.8 + delay * 1.2, 2.3 + delay * 1.2));
      const [turned, out] = [angle + up * 2.6, mix(far, 3, up)];
      return { at: new Vector3(Math.cos(turned) * out, up * (HIGH - 3), Math.sin(turned) * out), size: size * swell(up, 0, 0.08, 0.9, 1), turn: t * 3 + i };
    });
    if (t > 0.8 && t < 3) shake(0.05);
    if (t > 1 && t < falls) spectacle.gather(new Vector3(0, HIGH, 0), 0xffb860, portionOf(t, 1, 3), elapsed, 2.4);
    if (passes(at)) {
      this.hit(moment, new Vector3(0, 3, 0), 0xffb347, 0xffe0b0, 1.5);
      spectacle.fountain(new Vector3(0, 1.5, 0), 0xffa040, 130, 22);
    }
    const since = t - at;
    this.rings.draw(since);
    this.dust.show(since > 0 && since < 2.4 ? 1 : 0, { age: since });
    this.debris.draw(since, 2.2);
    put(this.cracks, 0, 0.32, 0, 15).show(swell(t, at, at + 0.05, at + 1.4, at + 2.4), { reveal: portionOf(t, at, at + 0.35) * 1.15 });
  }
}

/** Where rocks begin on their way up, and when. */
function pathsUp(count: number, near: number, far: number, seed: number) {
  const random = scatter(seed);
  return Array.from({ length: count }, () => ({
    angle: random() * TURN,
    far: mix(near, far, Math.sqrt(random())),
    delay: random(),
    size: 0.18 + 0.75 * random() ** 3,
  }));
}

/** Huge clocks stand still in the sky, and so does the boss. */
class StoppedClock extends Show {
  private readonly floor = this.add(clockFace(0x48b4ff, true));
  private readonly big = this.add(clockFace(0xffbe50));
  private readonly small = [this.add(clockFace(0xffbe50)), this.add(clockFace(0xffbe50)), this.add(clockFace(0x70c8ff))];
  private readonly circle = this.add(runes(0x6fd0ff, 19.5, 12, 0.12));
  private readonly rings = new Rings(3, 0x9fe4ff, 40, 1.1, 0.2);
  private readonly last = new Rings(2, 0xffe2a0, 32);
  private readonly motes = new Chunks(110, 0xffe6b0, 0xa07020);
  private readonly places = pathsUp(110, 4, 19, 21);

  constructor() {
    super('stoppedClock');
    this.group.add(...this.rings.parts, ...this.last.parts, this.motes.mesh);
  }

  draw(moment: Moment): void {
    const { t, passes, away } = moment;
    const { from, to } = stoppedClock;
    const shown = swell(t, 0.3, from, to, to + 0.5);
    this.take(moment, shown, { color: 0x04101e, edge: 0.5 * shown, grand: 0.75 * shown, lines: 0.5 * swell(t, from - 0.35, from, from, from + 0.3) });
    // They run faster and faster, stop dead, and race on in the end.
    const run = t < from ? 9 * t ** 2.2 : 9 * from ** 2.2 + 30 * Math.max(0, t - to) ** 1.5;
    const hands = { minutes: run + 0.9, hours: run / 12 + 5.1 };
    const break_ = 1 + 0.35 * portionOf(t, to, to + 0.5);
    put(this.floor, 0, 0.36, 0, 17 * break_).show(0.75 * shown, hands);
    put(this.circle, 0, 0.33, 0).show(0.55 * shown, { reveal: portionOf(t, 0.3, from) });
    const turn = Math.atan2(-away.x, -away.z);
    const aside = new Vector3(-away.z, 0, away.x);
    const hang = (part: Piece, back: number, side: number, up: number, size: number, lean: number) => {
      const at = away.clone().multiplyScalar(back).addScaledVector(aside, side);
      put(part, at.x, up, at.z, size * break_ * mix(1.5, 1, smooth(shown))).rotation.set(0, turn + lean, 0);
      part.show(0.85 * shown, hands);
    };
    hang(this.big, 17, 0, 14, 14, 0);
    hang(this.small[0]!, 15, -21, 12, 6.5, 0.5);
    hang(this.small[1]!, 15, 21, 15, 7.5, -0.5);
    hang(this.small[2]!, 24, 15, 27, 5, -0.2);
    // Everything that was in the air hangs there.
    this.motes.draw(shown > 0, (i) => {
      const { angle, far, delay, size } = this.places[i]!;
      const drop = 16 * Math.max(0, t - to) ** 2;
      return { at: new Vector3(Math.cos(angle) * far, 0.6 + delay * 11 - drop, Math.sin(angle) * far), size: 0.16 * (0.4 + size) * shown, turn: i + (t < from ? t * 4 : 0) };
    });
    this.rings.draw(t - from, 1.2);
    this.last.draw(t - to);
    if (passes(from)) this.hit(moment, new Vector3(0, CHEST, 0), 0x9fe4ff, 0xc8f0ff, 0.5, 3);
    if (passes(to)) {
      moment.overlay.flash(0xfff0c8, 0.4, 0.5);
      moment.shake(0.7);
      moment.spectacle.fountain(new Vector3(0, CHEST, 0), 0xffe09a, 90, 16);
    }
  }
}

/** A red dome closes over the boss, and everything in it is cut to pieces. */
class CrimsonDomain extends Show {
  private readonly dome = this.add(dome(0xff2038, 18.5));
  private readonly circle = this.add(runes(0xff2238, 17, 6, 0.6));
  private readonly tilted = [0, 1, 2].map((i) => this.add(runes(i === 1 ? 0xff6a40 : 0xff1c34, 7.5 + i * 1.6, 6 + i * 2, i % 2 ? -0.9 : 0.8)));
  private readonly sun = this.add(blackBall(0xff3020));
  private readonly corona = this.add(halo(0xff2a20));
  private readonly cuts = new Slashes(0xff4030);
  private readonly rings = new Rings(3, 0xff3040, 34);
  private readonly blast = this.add(cloud(lowBlast(26, 13, 7, 3.6, 1.5, 31), [0x2a0610, 0xa80c1c, 0xff3a2a, 0xffe0d0, 0xff8a7a]));

  constructor() {
    super('crimsonDomain');
    this.add(this.cuts.mesh);
    this.group.add(...this.rings.parts);
  }

  draw(moment: Moment): void {
    const { t, passes, away, spectacle, elapsed } = moment;
    const { from, to, every } = crimsonDomain;
    const shown = swell(t, 0.4, 1.7, to + 0.5, to + 1.7);
    this.take(moment, shown, { color: 0x1c0006, edge: 0.75 * shown, lines: 0.8 * swell(t, to - 0.3, to, to, to + 0.3) });
    const burst = portionOf(t, to, to + 1.4);
    this.dome.show(swell(t, 0.9, 1.4, to + 0.6, to + 1.4), { rise: smooth(portionOf(t, 0.9, from)), burst });
    put(this.circle, 0, 0.35, 0).show(swell(t, 0.4, 1, to, to + 0.8), { reveal: portionOf(t, 0.4, 1.6) });
    for (const [i, part] of this.tilted.entries()) {
      const on = swell(t, from - 0.5 + 0.15 * i, from + 0.15 * i, to - 0.15, to + 0.1);
      put(part, 0, CHEST + 0.5, 0, 0.5 + 0.5 * smooth(on)).rotation.set([0.5, -0.7, 1.25][i]!, t * 0.4 + i * 2, [0.3, 0.55, -0.4][i]!);
      part.show(0.75 * on);
    }
    const sky = away.clone().multiplyScalar(60);
    const size = 1 + 0.05 * Math.sin(t * 7);
    put(this.sun, sky.x, 33, sky.z, 8.6 * smooth(shown)).show(shown);
    put(this.corona, sky.x, 33, sky.z, 22 * size * smooth(shown)).show(1.2 * shown);

    this.cuts.mesh.show(t > from - 0.1 ? 1 : 0);
    const count = Math.round((to - from) / every);
    for (let i = 0; i < count; i++) if (passes(from + i * every)) this.cut(moment, 3, 15, 0.5);
    if (t > from && t < to) spectacle.gather(new Vector3(0, CHEST, 0), 0xff3a40, 0.5, elapsed, 1.8);
    if (passes(from)) moment.overlay.impact(new Vector3(0, CHEST, 0), 0xff2030, 2);
    if (passes(to)) {
      this.cut(moment, 14, 42, 1.3);
      this.hit(moment, new Vector3(0, CHEST, 0), 0xff2030, 0xffc8c0, 1.3, 3);
      spectacle.fountain(new Vector3(0, CHEST, 0), 0xff4a40, 140, 24);
    }
    this.rings.draw(t - to);
    this.blast.show(t > to && t < to + 1.6 ? 1 : 0, { age: t - to });
  }

  private cut({ shake, spectacle }: Moment, count: number, long: number, wide: number): void {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TURN;
      const axis = new Vector3(Math.cos(angle), (Math.random() - 0.5) * 1.5, Math.sin(angle)).normalize();
      const middle = new Vector3((Math.random() - 0.5) * 4, 1.5 + 6 * Math.random(), (Math.random() - 0.5) * 4);
      this.cuts.add(middle, axis.multiplyScalar(long * (0.7 + 0.6 * Math.random())), wide, 0.3 + 0.2 * Math.random());
      spectacle.sparks(middle.setLength(3).setY(1.5 + 5 * Math.random()), 0xff6a50, 5, new Vector3(0, 2, 0), 10);
    }
    shake(0.12);
  }
}

/** One cut that splits the sky from end to end. */
class Skycleave extends Show {
  private readonly cut = this.add(skyCut(0xffd890));
  private readonly spark = this.add(star(0xfff2d0, 2));
  private readonly flat = this.add(shockRing(0xffe0a0));
  private readonly rings = new Rings(2, 0xfff0c8, 60, 0.7, 0.12);
  private readonly echoes = new Slashes(0xffd080);
  private readonly debris = new Debris(44, 0x8a7c6c, 0x201000, 15, 14, 1.1, 41);
  private readonly blade = this.add(beam(0xffe6a8));

  constructor() {
    super('skycleave');
    this.add(this.echoes.mesh);
    this.group.add(...this.rings.parts, this.debris.mesh);
  }

  draw(moment: Moment): void {
    const { t, passes, caster, away } = moment;
    const { at } = skycleave;
    const dark = swell(t, 0.3, 1.3, at + 1, at + 2.4);
    const calm = swell(t, cast - 0.2, cast + 0.1, at - 0.05, at);
    this.take(moment, dark, { color: 0x03040c, edge: 0.6 * dark + 0.3 * calm, lines: swell(t, at, at + 0.02, at + 0.15, at + 0.6) });
    if (caster) {
      const { x, y, z } = caster.at;
      // The blade reaches up to the sky, and then there is only one small light.
      put(this.blade, x, y + 2.2, z).scale.set(0.5, 34 * smooth(portionOf(t, 0.4, 1.4)) + 0.01, 0.5);
      this.blade.show(1.4 * swell(t, 0.3, 1, cast, cast + 0.25));
      const blink = Math.sin(portionOf(t, cast, at) * Math.PI) ** 0.5;
      put(this.spark, x, y + 1.9, z, 3.4 * blink).show(blink);
    }
    const since = t - at;
    const open = 3.6 * smooth(portionOf(since, 0.12, 0.7)) * (1 - smooth(portionOf(since, 1.5, 2.3)));
    put(this.cut, 0, CHEST + 1.5, 0).show(swell(since, 0, 0.01, 1.7, 2.4) * 1.3, { open, sweep: portionOf(since, 0, 0.09) });
    put(this.flat, 0, CHEST, 0, 90 * portionOf(since, 0, 0.5)).show(since > 0 ? 1.4 * (1 - portionOf(since, 0, 0.5)) : 0, { wide: 0.5 });
    this.rings.draw(since);
    this.echoes.mesh.show(since > -0.1 ? 1 : 0);
    this.debris.draw(since, 2);
    if (passes(at)) {
      this.hit(moment, new Vector3(0, CHEST, 0), 0xffe2a0, 0xfff6dc, 1.2, 3);
      moment.spectacle.fountain(new Vector3(0, CHEST, 0), 0xffdc90, 120, 24);
    }
    for (const [i, later] of [0.3, 0.42, 0.54, 0.7].entries()) {
      if (!passes(at + later)) continue;
      const side = new Vector3(-away.z, 0, away.x);
      this.echoes.add(new Vector3(0, 2.5 + 1.8 * i, 0), side.multiplyScalar(40).setY((i % 2 ? 1 : -1) * 9), 0.9, 0.5);
      moment.shake(0.3);
    }
  }
}

/** A black hole opens over the boss and pulls everything up. */
class Singularity extends Show {
  private readonly circle = this.add(runes(0x9a40ff, 16, 8, 0.7));
  private readonly hole = this.add(blackBall(0x8040ff));
  private readonly ring = this.add(halo(0xb060ff));
  private readonly disc = this.add(disc(0x9a3cff));
  private readonly wind = this.add(funnel(0x8a3cff, 13, 3, 13, -2.4));
  private readonly glow = this.add(star(0xc890ff, 1.4));
  private readonly rocks = new Chunks(130, 0x6e6478, 0x1a0830);
  private readonly paths = pathsUp(130, 5, 19, 51);
  private readonly rings = new Rings(4, 0xb468ff, 36);
  private readonly blast = this.add(cloud([...lowBlast(24, 13, 6, 3.6, 1.6, 52), ...mushroom(16, 6, 3.8, 1.6, 53)], HEATS.void));

  constructor() {
    super('singularity');
    this.group.add(this.rocks.mesh, ...this.rings.parts);
  }

  draw(moment: Moment): void {
    const { t, passes, spectacle, elapsed, shake } = moment;
    const { from, to } = singularity;
    const HIGH = 11.5;
    const shown = swell(t, 0.4, from, to + 0.4, to + 1.6);
    this.take(moment, shown, { color: 0x0a0218, edge: 0.7 * shown, lines: 0.45 * swell(t, from, from + 0.4, to - 0.3, to) });
    put(this.circle, 0, 0.35, 0).show(swell(t, 0.4, 1, to, to + 0.5), { reveal: portionOf(t, 0.4, 1.5) });
    // It wobbles as it feeds, and in the end it falls into itself.
    const shut = speedUp(portionOf(t, to - 0.3, to));
    const size = smooth(portionOf(t, from - 0.3, from + 0.7)) * (1 + 0.05 * Math.sin(t * 9)) * (1 - 0.97 * shut);
    const isOpen = t > from - 0.3 && t < to;
    put(this.hole, 0, HIGH, 0, 3.4 * size).show(isOpen ? 1 : 0);
    put(this.ring, 0, HIGH, 0, 8.9 * size).show(isOpen ? 1.3 : 0);
    put(this.disc, 0, HIGH, 0, 14.5 * size).rotation.set(0.34, 0, 0.16);
    this.disc.show(isOpen ? 1.15 : 0);
    put(this.wind, 0, 0.5, 0).show(0.75 * swell(t, from, from + 0.8, to - 0.5, to));
    put(this.glow, 0, HIGH, 0, 7 + 24 * shut).show(swell(t, 0.8, from - 0.3, from - 0.2, from) + 1.6 * shut * (t < to + 0.12 ? 1 : 0));
    this.rocks.draw(t > from && t < to, (i) => {
      const { angle, far, delay, size: big } = this.paths[i]!;
      const gone = (t - from) * 0.55 - delay * 0.9;
      const up = Math.max(0, gone) % 1;
      const pull = up ** 1.8;
      const [turned, out] = [angle + pull * 5, mix(far, 2.6, up ** 1.2)];
      return { at: new Vector3(Math.cos(turned) * out, pull * HIGH, Math.sin(turned) * out), size: big * swell(up, 0, 0.1, 0.8, 1), turn: t * 4 + i };
    });
    if (isOpen && t > from) {
      spectacle.gather(new Vector3(0, HIGH, 0), 0xc080ff, 1, elapsed, 3.6);
      shake(0.05);
    }
    if (passes(from)) moment.overlay.impact(new Vector3(0, HIGH, 0), 0xb060ff, 2);
    if (passes(to)) {
      this.hit(moment, new Vector3(0, HIGH - 4, 0), 0xc070ff, 0xf0dcff, 1.4, 3);
      spectacle.fountain(new Vector3(0, HIGH - 5, 0), 0xb870ff, 150, 24);
    }
    this.rings.draw(t - to);
    this.blast.show(t > to && t < to + 1.7 ? 1 : 0, { age: t - to });
  }
}

/** Circles pile up into the sky, and then everything is fire. */
class Explosion extends Show {
  private readonly circle = this.add(runes(0xff5a20, 17, 6, 0.45));
  private readonly tower = [
    { up: 5, radius: 9.5, corners: 8 },
    { up: 9, radius: 7, corners: 6 },
    { up: 12.5, radius: 11, corners: 12 },
    { up: 15.5, radius: 6, corners: 6 },
    { up: 18.5, radius: 8.5, corners: 8 },
  ].map(({ up, radius, corners }, i) => ({ up, part: this.add(runes(i % 2 ? 0xffb040 : 0xff4a18, radius, corners, i % 2 ? -1.1 : 0.9)) }));
  private readonly ray = this.add(beam(0xffa040, false));
  private readonly seed = this.add(star(0xffc060, 1.6));
  private readonly blast = this.add(cloud([...lowBlast(40, 16, 7, 5.6, 2.9, 61), ...mushroom(23, 9, 5.6, 3.5, 62)], HEATS.fire));
  private readonly fire = this.add(flames(38, 15.5, 7, HEATS.fire, 63));
  private readonly cracks = this.add(crater(0xff5a10));
  private readonly rings = new Rings(4, 0xffb060, 42, 1);
  private readonly debris = new Debris(80, 0x3c2c2a, 0x601400, 22, 20, 1.3, 64);

  constructor() {
    super('explosion');
    this.group.add(...this.rings.parts, this.debris.mesh);
  }

  draw(moment: Moment): void {
    const { t, passes, spectacle, elapsed, shake } = moment;
    const { at, lasts } = explosion;
    const since = t - at;
    if (since < 0) {
      const shown = portionOf(t, 0.3, 1.6);
      this.take(moment, shown, { color: 0x10041c, edge: 0.7 * shown, lines: 0.7 * portionOf(t, at - 0.8, at) });
    } else {
      this.take(moment, swell(since, -1, 0, 1.6, 3.4), { sky: 'inferno', color: 0x2a0a04, edge: 0.4 * swell(since, -1, 0, 1.6, 3.4) });
    }
    const shut = speedUp(portionOf(t, at - 0.4, at));
    const isOn = t < at ? 1 : 0;
    put(this.circle, 0, 0.35, 0, 1 - 0.6 * shut).show(isOn * portionOf(t, 0.3, 0.8), { reveal: portionOf(t, 0.3, 1.4) });
    for (const [i, { up, part }] of this.tower.entries()) {
      const from = 0.9 + i * 0.36;
      const on = portionOf(t, from, from + 0.3);
      put(part, 0, mix(up, CHEST, shut), 0, (1.6 - 0.6 * smooth(on)) * (1 - 0.85 * shut)).show(isOn * on, { reveal: portionOf(t, from, from + 0.7) });
    }
    put(this.ray, 0, 0.3, 0).scale.set(1.1 + 1.6 * shut, 44, 1.1 + 1.6 * shut);
    this.ray.show(isOn * 1.1 * portionOf(t, at - 1.2, at - 0.6));
    put(this.seed, 0, CHEST + 1, 0, 3 + 7 * portionOf(t, 1.4, at - 0.4) + 14 * shut).show(isOn * portionOf(t, 1.4, 2.4));
    if (t > 1.2 && since < 0) {
      spectacle.gather(new Vector3(0, CHEST + 1, 0), 0xff9a40, portionOf(t, 1.2, at), elapsed, 2.8);
      shake(0.08 * portionOf(t, 1.5, at));
    }
    if (passes(at)) {
      this.hit(moment, new Vector3(0, CHEST, 0), 0xffa030, 0xfff4c0, 1.9, 3);
      spectacle.fountain(new Vector3(0, 3, 0), 0xffa040, 220, 28);
    }
    if (passes(at + 0.25)) shake(1);
    this.rings.draw(since);
    this.blast.show(since > 0 && since < 3.7 ? 1 : 0, { age: since });
    this.debris.draw(since, 2.6);
    put(this.fire, 0, 0.1, 0).show(swell(t, at + 0.15, at + 0.5, lasts - 1, lasts - 0.1));
    put(this.cracks, 0, 0.33, 0, 17).show(swell(t, at, at + 0.05, lasts - 1.4, lasts - 0.1), { reveal: 1.2 * portionOf(since, 0, 0.3) });
    if (since > 0 && since < 3) spectacle.embers(15, elapsed);
  }
}

/** The sun itself comes down. */
class Zenith extends Show {
  private readonly circle = this.add(runes(0xffc030, 16, 8, 0.4));
  private readonly high = this.add(runes(0xffd860, 13, 12, -0.5));
  private readonly sun = this.add(sunBall());
  private readonly rays = this.add(star(0xffa020, 1.7));
  private readonly blast = this.add(cloud([...lowBlast(34, 15, 6, 5, 2.4, 71), ...mushroom(15, 7, 4.4, 2.5, 72)], HEATS.gold));
  private readonly fire = this.add(flames(30, 14.5, 5, HEATS.gold, 73));
  private readonly cracks = this.add(crater(0xffb020));
  private readonly rings = new Rings(4, 0xffe080, 42, 1);
  private readonly blessings = Array.from({ length: 4 }, () => this.add(beam(0x9dffb8, false)));

  constructor() {
    super('zenith');
    this.group.add(...this.rings.parts);
  }

  draw(moment: Moment): void {
    const { t, passes, spectacle, elapsed, figures } = moment;
    const { at, lasts } = zenith;
    const HIGH = 17;
    const falls = at - 0.75;
    const shown = swell(t, 0.3, 1.6, at + 1, at + 2.8);
    this.take(moment, shown, { color: 0x2c1402, edge: 0.45 * shown, lines: 0.8 * swell(t, falls, at, at, at + 0.2) });
    put(this.circle, 0, 0.35, 0).show(swell(t, 0.4, 1, at, at + 0.4), { reveal: portionOf(t, 0.4, 1.6) });
    put(this.high, 0, HIGH + 1, 0).show(swell(t, 0.9, 1.5, falls, at), { reveal: portionOf(t, 0.9, 2) });
    const fall = speedUp(portionOf(t, falls, at));
    const size = smooth(portionOf(t, 1.2, 3)) * (1 + 0.02 * Math.sin(t * 11));
    const up = mix(HIGH, 5, fall);
    const isOn = t > 1.2 && t < at ? 1 : 0;
    put(this.sun, 0, up, 0, 6.6 * size).show(isOn);
    put(this.rays, 0, up, 0, 21 * size).show(isOn * 0.85);
    if (isOn && t < falls) spectacle.gather(new Vector3(0, HIGH, 0), 0xffd060, 0.8, elapsed, 3.4);
    if (passes(at)) {
      this.hit(moment, new Vector3(0, CHEST, 0), 0xffc040, 0xfffbe0, 1.6);
      spectacle.fountain(new Vector3(0, 3, 0), 0xffd050, 180, 25);
    }
    const since = t - at;
    this.rings.draw(since);
    this.blast.show(since > 0 && since < 2.7 ? 1 : 0, { age: since });
    put(this.fire, 0, 0.1, 0).show(swell(t, at + 0.15, at + 0.5, lasts - 1.2, lasts - 0.1));
    put(this.cracks, 0, 0.33, 0, 16).show(swell(t, at, at + 0.05, lasts - 1.4, lasts - 0.1), { reveal: 1.2 * portionOf(since, 0, 0.3) });
    // Its warmth reaches everyone.
    for (const [i, part] of this.blessings.entries()) shineOn(part, figures[i], swell(t, at, at + 0.3, at + 1, at + 2), moment);
  }
}

/** A tall light over one player. */
function shineOn(part: Piece, figure: Figure | undefined, strength: number, { spectacle, elapsed }: Moment): void {
  part.show(figure ? 0.55 * strength : 0);
  if (!figure || strength === 0) return;
  const { x, y, z } = figure.at;
  put(part, x, y, z).scale.set(0.9, 24, 0.9);
  spectacle.bless(figure.at, figure.seat, elapsed);
}

/** A warm storm of light and leaves, which mends everyone and everything. */
class Lifewind extends Show {
  private readonly circle = this.add(runes(0x4dffb0, 18, 12, 0.5));
  private readonly high = this.add(runes(0xb8ffd0, 12, 8, -0.6));
  private readonly winds = [this.add(funnel(0x40e8a0, 9, 24, 27, 2.6)), this.add(funnel(0xc8ffb0, 15, 19, 22, 1.7))];
  private readonly glow = this.add(star(0xc8ffd8, 1.5));
  private readonly rings = new Rings(4, 0x7dffc0, 26, 1.3, 0.5);
  private readonly leaves = [0x6be08a, 0xffb8d8, 0xffffff].map((color) => new Chunks(70, color, 0x203020, new PlaneGeometry(1, 0.5)));
  private readonly paths = pathsUp(210, 7, 19, 81);
  private readonly blessings = Array.from({ length: 4 }, () => this.add(beam(0xa8ffc0, false)));

  constructor() {
    super('lifewind');
    for (const { mesh } of this.leaves) {
      mesh.castShadow = false;
      (mesh.material as MeshLambertMaterial).side = 2;
      this.group.add(mesh);
    }
    this.group.add(...this.rings.parts);
  }

  draw(moment: Moment): void {
    const { t, passes, figures, spectacle } = moment;
    const { at, lasts } = lifewind;
    const shown = swell(t, 0.3, at, lasts - 1.8, lasts - 0.1);
    this.take(moment, shown, { color: 0x06281c, edge: 0.3 * shown, grand: 0.8 * shown });
    // Then it fades, or nobody would see the red tiles under it.
    put(this.circle, 0, 0.35, 0).show(shown * mix(1, 0.3, portionOf(t, at, at + 0.6)), { reveal: portionOf(t, 0.3, at) });
    put(this.high, 0, 22, 0).show(0.8 * shown, { reveal: portionOf(t, 0.7, at + 0.2) });
    const blows = swell(t, at - 0.5, at + 0.4, lasts - 1.8, lasts - 0.2);
    for (const [i, wind] of this.winds.entries()) put(wind, 0, 0, 0).show(blows * (i ? 0.45 : 0.6));
    put(this.glow, 0, 22, 0, 17 * smooth(shown)).show(0.9 * shown);
    for (const [part, leaves] of this.leaves.entries()) {
      leaves.draw(blows > 0, (i) => {
        const { angle, far, delay, size } = this.paths[part * 70 + i]!;
        const up = (t * 0.28 + delay) % 1;
        const turned = angle + t * 1.7 + up * 2;
        const out = far * (0.75 + 0.5 * up);
        return { at: new Vector3(Math.cos(turned) * out, 0.4 + up * 17, Math.sin(turned) * out), size: (0.25 + 0.3 * size) * blows * swell(up, 0, 0.1, 0.8, 1), turn: t * 4 + i * 2 };
      });
    }
    this.rings.draw(t - at);
    if (passes(at)) {
      moment.overlay.flash(0xd8ffe6, 0.7, 0.75);
      moment.shake(0.35);
      spectacle.fountain(new Vector3(0, 1, 0), 0x90ffc0, 160, 20);
    }
    for (const [i, part] of this.blessings.entries()) shineOn(part, figures[i], swell(t, at, at + 0.2, at + 0.7, at + 1.6), moment);
  }
}

/** The light around somebody who casts. */
class Aura {
  readonly group = new Group();
  private readonly circle: Piece;
  private readonly light: Piece;
  private readonly spark: Piece;

  constructor(private readonly color: ColorRepresentation) {
    this.circle = runes(color, 3.3, 6, 1.3);
    this.light = beam(color);
    this.spark = star(color, 1.3);
    this.group.add(this.circle, this.light, this.spark);
  }

  draw(t: number | undefined, figure: Figure | undefined, spectacle: Spectacle, elapsed: number): void {
    this.group.visible = t !== undefined && t < cast + 0.6 && figure !== undefined;
    if (!this.group.visible) return;
    const { x, y, z } = figure!.at;
    this.group.position.set(x, y, z);
    const on = swell(t!, 0, 0.25, cast, cast + 0.5);
    put(this.circle, 0, 0.12, 0, 0.6 + 0.4 * smooth(portionOf(t!, 0, 0.4))).show(on, { reveal: portionOf(t!, 0, 0.7) });
    put(this.light, 0, 0, 0).scale.set(0.8, 26, 0.8);
    this.light.show(0.4 * on);
    put(this.spark, 0, 3.6, 0, 1 + 2.4 * portionOf(t!, 0, cast)).show(on);
    if (t! < cast) spectacle.gather(new Vector3(x, y + 3.6, z), this.color, 0.4, elapsed, 0.9);
  }
}

const SHOWS: Record<SpellKind, new () => Show> = {
  worldbreaker: Worldbreaker,
  stoppedClock: StoppedClock,
  crimsonDomain: CrimsonDomain,
  skycleave: Skycleave,
  singularity: Singularity,
  explosion: Explosion,
  zenith: Zenith,
  lifewind: Lifewind,
};

/** Draws the special skills. */
export class SpecialEffects {
  readonly group = new Group();
  private readonly shows = SPELLS.map((kind) => new SHOWS[kind]());
  private readonly auras = [0, 1, 2, 3].map((seat) => new Aura(ROLE_COLORS[roleIn(seat)]));
  /** How far each spell was a frame ago, by its number. */
  private seen = new Map<number, number>();
  private readonly away = new Vector3(1, 0, 0);

  constructor(
    private readonly spectacle: Spectacle,
    private readonly overlay: Overlay,
    private readonly shake: (strength: number) => void,
  ) {
    this.group.add(...this.shows.map(({ group }) => group), ...this.auras.map(({ group }) => group));
  }

  /**
   * Call for every frame. `time` is the step that everyone sees. A spell goes
   * off around its own place, which `origin` gives.
   */
  draw(spells: Pick<Spell, 'id' | 'kind' | 'seat' | 'startsAt'>[], origin: (index: number) => Vector3, figures: Figure[], time: number, camera: Camera, elapsed: number): Effect {
    spellTime.value += elapsed;
    const effect: Effect = { sky: undefined, tint: 0, edge: 0, edgeColor: new Color(0), lines: 0, grand: 0 };
    const eye = camera.position;
    const [middle] = spells.map((_, index) => origin(index));
    this.overlay.origin.copy(middle ?? new Vector3());
    const away = new Vector3(this.overlay.origin.x - eye.x, 0, this.overlay.origin.z - eye.z);
    if (away.length() > 2) this.away.lerp(away.normalize(), 1 - Math.exp(-6 * elapsed)).normalize();

    const seen = new Map<number, number>();
    const ages = new Map<number, number>();
    for (const show of this.shows) show.group.visible = false;
    for (const [index, { id, kind, seat, startsAt }] of spells.entries()) {
      const t = (time - startsAt) * STEP;
      // Somebody who comes in the middle of it does not see what has already happened.
      const before = this.seen.get(id) ?? (t < 0.5 ? -1 : t);
      seen.set(id, Math.max(before, t));
      ages.set(seat, t);
      const show = this.shows.find((one) => one.kind === kind)!;
      show.group.visible = t >= 0 && t <= tuning.specials[kind].lasts;
      if (!show.group.visible) continue;
      // All that belongs to it counts from its middle.
      const from = origin(index);
      show.group.position.copy(from);
      this.spectacle.countFrom(from);
      this.overlay.origin.copy(from);
      const around = figures.map((figure): Figure => ({ ...figure, at: new Vector3(figure.at.x, figure.at.y, figure.at.z).sub(from) }));
      show.draw({
        ...{ t, elapsed, figures: around, eye: eye.clone().sub(from), effect },
        ...{ spectacle: this.spectacle, overlay: this.overlay, shake: this.shake },
        caster: around.find((one) => one.seat === seat),
        away: this.away.clone(),
        passes: (moment) => before < moment && t >= moment,
      });
    }
    this.spectacle.countFrom(new Vector3());
    this.seen = seen;
    for (const [seat, aura] of this.auras.entries()) aura.draw(ages.get(seat), figures.find((one) => one.seat === seat), this.spectacle, elapsed);
    return effect;
  }
}
