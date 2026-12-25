import { type ColorRepresentation, Group, Vector3 } from 'three';
import { clamp01, type Place } from '../math';
import type { Point } from '../sim/arena';
import type { Circle } from '../sim/fight';
import type { Boss } from '../sim/bosses';
import { radians, tuning } from '../tuning';
import { lessMotion } from './camera';
import type { Mood } from './mood';
import type { Move } from './moves';
import { Particles } from './particles';

const DUST = 0xb9a88e;
const EARTH = 0x8f735e;
const FIRE = 0xff7a28;
const RAGE = 0xff3c0a;
const EMBER = 0xffa24a;
const GOLD = 0xffc63a;
const HEALING = 0x6dffa0;
/** What drifts through the air in each phase, such as seeds, the sparks of a storm, or embers. */
const DRIFTING: Record<Boss, { color: number; each: number; size: number; rise: number; alpha: number; wind?: number }[]> = {
  warden: [
    { color: 0xfff6d0, each: 5, size: 0.09, rise: 0.25, alpha: 0.75 },
    { color: 0xc9a2ff, each: 9, size: 0.11, rise: 0.7, alpha: 0.9 },
    { color: 0xff8a3c, each: 24, size: 0.13, rise: 1.6, alpha: 1 },
  ],
  ember: [
    { color: 0xffb05a, each: 14, size: 0.1, rise: 0.9, alpha: 0.9 },
    { color: 0xff8a3c, each: 26, size: 0.12, rise: 1.3, alpha: 1 },
    { color: 0xff6424, each: 44, size: 0.14, rise: 1.9, alpha: 1 },
  ],
  storm: [
    { color: 0xeafcff, each: 12, size: 0.08, rise: 0.1, alpha: 0.7, wind: 3 },
    { color: 0xbfe0ff, each: 30, size: 0.08, rise: -1.2, alpha: 0.8, wind: 5 },
    { color: 0xc9b4ff, each: 34, size: 0.1, rise: -0.8, alpha: 0.95, wind: 4 },
  ],
};
const AFTER_WINNING = { color: 0xffd76a, each: 40, size: 0.16, rise: 1.9, alpha: 1, wind: 0.5 };

const vector = ({ x, y, z }: Place) => new Vector3(x, y, z);
const upward = (speed: number) => new Vector3(0, speed, 0);

/** Light, sparks, dust and fire. */
export class Spectacle {
  readonly group = new Group();
  private readonly glow: Particles;
  private readonly dust: Particles;
  /** What is left over from the last frame of things that come at a steady pace. */
  private readonly due = new Map<string, number>();

  constructor(mood: Mood) {
    this.glow = new Particles(3600, true, mood.haze);
    this.dust = new Particles(1200, false, mood.haze);
    this.group.add(this.dust.points, this.glow.points);
  }

  /** From now on, all places count from here. */
  countFrom(origin: Vector3): void {
    this.glow.origin.copy(origin);
    this.dust.origin.copy(origin);
  }

  simplify(isSimple: boolean): void {
    this.glow.portion = this.dust.portion = isSimple ? 0.5 : 1;
  }

  update(scale: number, elapsed: number): void {
    this.glow.update(scale, elapsed);
    this.dust.update(scale, elapsed);
  }

  /** How many of something to make now that comes `each` second. */
  private count(name: string, each: number, elapsed: number): number {
    const sum = (this.due.get(name) ?? 0) + each * elapsed;
    this.due.set(name, sum % 1);
    return Math.floor(sum);
  }

  /** A short light, `size` metres wide. */
  flash(at: Vector3, color: ColorRepresentation, size: number, life = 0.16): void {
    const alpha = lessMotion.matches ? 0.35 : 0.9;
    this.glow.add({ at, count: 1, color, size: [size * 0.6, size], life: [life, life], alpha });
  }

  /** Sparks that fly off something that was struck, mostly along `push`. */
  sparks(at: Vector3, color: ColorRepresentation, count: number, push: Vector3, speed = 5): void {
    this.glow.add({ at, count, color, push, scatter: speed, size: [0.2, 0.03], life: [0.2, 0.55], gravity: 12, drag: 1.5 });
  }

  /** A weapon strikes stone, or a shield of light. */
  strike(at: Vector3, color: ColorRepresentation, push: Vector3, strength: number): void {
    this.flash(at, color, 0.8 + strength);
    this.sparks(at, color, Math.round(5 + 9 * strength), push, 3 + 3 * strength);
  }

  parry(at: Vector3): void {
    this.flash(at, 0xfff0b8, 3.4, 0.22);
    this.sparks(at, GOLD, 26, upward(1.5), 8);
    this.glow.add({ at, count: 10, color: GOLD, scatter: 2.4, size: [0.34, 0.05], life: [0.4, 0.8], drag: 2 });
  }

  breaker(at: Vector3, push: Vector3, cracks: number): void {
    this.flash(at, 0xffd08a, 3 + cracks * 0.8, 0.26);
    this.sparks(at, EMBER, 18 + cracks * 12, push, 8 + cracks);
    this.dust.add({ at, count: 6 + cracks * 2, color: DUST, push, scatter: 2.5, size: [0.5, 1.7], life: [0.4, 0.9], drag: 3, alpha: 0.6 });
  }

  hurt(at: Vector3): void {
    this.sparks(at, 0xff5540, 12, upward(2), 4.5);
    this.flash(at, 0xff6048, 1.6);
  }

  /** Dust and light from somebody's feet. */
  move({ figure: { at, state }, kind }: Move, color: ColorRepresentation): void {
    const feet = new Vector3(at.x, at.y + 0.12, at.z);
    const back = new Vector3(-state.velocity.x, 0, -state.velocity.z);
    if (kind === 'stepped') {
      this.dust.add({ at: feet, count: 1, color: DUST, push: back.multiplyScalar(0.12).setY(0.5), scatter: 0.3, size: [0.16, 0.5], life: [0.3, 0.5], drag: 2, alpha: 0.42 });
      return;
    }
    const count = kind === 'jumped' ? 5 : 9;
    const push = kind === 'dashed' ? back.multiplyScalar(0.2).setY(0.6) : upward(0.5);
    this.ring(feet, count, 0.2, kind === 'jumped' ? 1.4 : 2.2, [0.25, 0.85], DUST, 0.5, push);
    if (kind === 'dashed') this.flash(feet.setY(at.y + 0.9), color, 2, 0.2);
  }

  /** Light that somebody leaves behind while they dash. */
  streak({ x, y, z }: Place, color: ColorRepresentation, elapsed: number, seat: number): void {
    const count = this.count(`dash ${seat}`, 110, elapsed);
    this.glow.add({ at: new Vector3(x, y + 0.85, z), count, color, spread: 0.55, scatter: 0.5, size: [0.42, 0.04], life: [0.2, 0.42], alpha: 0.8 });
  }

  /** A Frenzy begins. */
  enrage({ x, y, z }: Place): void {
    const at = new Vector3(x, y + 1, z);
    this.flash(at, FIRE, 3.2, 0.3);
    this.sparks(at, FIRE, 30, upward(5), 6);
  }

  /** Fire around somebody in a Frenzy. */
  rage({ x, y, z }: Place, elapsed: number, seat: number): void {
    // Flames that lick up all around, not inside, where nobody would see them.
    for (let i = this.count(`rage ${seat}`, 110, elapsed); i > 0; i--) {
      const angle = Math.random() * Math.PI * 2;
      const at = new Vector3(x + 0.55 * Math.cos(angle), y + 0.15 + 0.9 * Math.random(), z + 0.55 * Math.sin(angle));
      this.glow.add({ at, count: 1, color: RAGE, push: upward(2.8), scatter: 0.4, size: [0.62, 0.2], life: [0.3, 0.6] });
    }
  }

  /** Dust that runs outward over the ground. */
  ring(
    at: Vector3,
    count: number,
    radius: number,
    speed: number,
    size: [number, number],
    color: ColorRepresentation = DUST,
    alpha = 0.6,
    push = upward(0.6),
  ): void {
    for (let i = 0; i < count; i++) {
      const angle = ((i + Math.random()) / count) * Math.PI * 2;
      const out = new Vector3(Math.cos(angle), 0, Math.sin(angle));
      const from = at.clone().addScaledVector(out, radius);
      const way = out.multiplyScalar(speed * (0.7 + 0.6 * Math.random())).add(push);
      this.dust.add({ at: from, count: 1, color, push: way, scatter: 0.4, size, life: [0.5, 1.1], drag: 2.6, alpha });
    }
  }

  slam({ x, z }: Point): void {
    const at = new Vector3(x, 0.25, z);
    this.flash(at.clone().setY(1), 0xffe2b8, 7, 0.24);
    this.ring(at, 26, 1.2, 12, [0.9, 2.8], DUST, 0.75, upward(1.2));
    this.ring(at, 12, 0.6, 4, [1, 3], EARTH, 0.7, upward(3));
    this.sparks(at.setY(0.6), EMBER, 34, upward(6), 9);
  }

  mark({ x, z }: Point): void {
    const at = new Vector3(x, 0.3, z);
    this.flash(at.clone().setY(1.2), 0xff6a4a, 5, 0.3);
    this.glow.add({ at, count: 26, color: 0xff5a3a, spread: 1.6, push: upward(7), scatter: 2, size: [0.45, 0.05], life: [0.4, 0.9], drag: 1.6 });
    this.ring(at, 12, 0.8, 6, [0.6, 1.9]);
  }

  /** A pillar or the hand comes out of the ground, or breaks. */
  rise({ x, z }: Point): void {
    this.ring(new Vector3(x, 0.15, z), 14, 0.7, 3.4, [0.6, 1.9], EARTH, 0.7, upward(1.4));
  }

  crumble({ x, z }: Point, height: number): void {
    const at = new Vector3(x, height, z);
    this.flash(at, 0xffd9a0, 4, 0.2);
    this.dust.add({ at, count: 16, color: DUST, spread: height * 0.7, scatter: 3, size: [0.8, 2.6], life: [0.5, 1.2], drag: 2.4, alpha: 0.65 });
    this.sparks(at, EMBER, 22, upward(3), 7);
  }

  /** The Warden gathers light in its chest before it lets go. `portion` runs up to 1. */
  gather(at: Vector3, color: ColorRepresentation, portion: number, elapsed: number, wide = 1): void {
    const count = this.count(`gather ${color}`, 30 + 130 * portion, elapsed);
    for (let i = 0; i < count; i++) {
      const way = new Vector3().randomDirection();
      const from = at.clone().addScaledVector(way, wide * (3 + 3 * Math.random()));
      const push = way.multiplyScalar(-(from.distanceTo(at) / 0.5));
      this.glow.add({ at: from, count: 1, color, push, size: [0.14 * wide, 0.4 * wide], life: [0.42, 0.5] });
    }
    const lights = this.count(`gathered ${color}`, 24, elapsed);
    if (lights > 0) this.flash(at, color, wide * (1.2 + 5 * portion ** 2), 0.12);
  }

  /** Sparks from a huge blow, which fly high and rain down. */
  fountain(at: Vector3, color: ColorRepresentation, count: number, speed: number): void {
    this.glow.add({ at, count, color, spread: 2, push: upward(speed * 0.4), scatter: speed, size: [0.75, 0.08], life: [0.8, 2.6], gravity: 9, drag: 0.9 });
    this.flash(at, color, 30, 0.45);
  }

  /** Embers that rise from burning ground, up to `far` metres from the middle. */
  embers(far: number, elapsed: number): void {
    for (let i = this.count('embers', 90, elapsed); i > 0; i--) {
      const [angle, out] = [Math.random() * Math.PI * 2, far * Math.sqrt(Math.random())];
      const at = new Vector3(Math.cos(angle) * out, 0.4, Math.sin(angle) * out);
      this.glow.add({ at, count: 1, color: EMBER, push: upward(5), scatter: 1.4, size: [0.26, 0.04], life: [0.8, 2] });
    }
  }

  /** Green light that rises around somebody who is healed. */
  bless({ x, y, z }: Place, seat: number, elapsed: number): void {
    const count = this.count(`bless ${seat}`, 60, elapsed);
    this.glow.add({ at: new Vector3(x, y + 0.4, z), count, color: HEALING, spread: 1.1, push: upward(3.4), scatter: 0.4, size: [0.34, 0.05], life: [0.5, 1.1] });
  }

  blast(at: Vector3, color: ColorRepresentation): void {
    this.flash(at, 0xfff0d0, 18, 0.35);
    this.glow.add({ at, count: 70, color, scatter: 17, size: [0.6, 0.08], life: [0.4, 1], drag: 1.6 });
    this.ring(new Vector3(0, 0.3, 0), 30, 3, 15, [1, 3.2]);
  }

  /** The rock from the sky, on its way down. */
  burn(at: Vector3, radius: number, elapsed: number): void {
    const portion = radius / 2.7;
    const count = this.count('burn', 190 * portion, elapsed);
    this.glow.add({ at, count, color: FIRE, spread: radius * 1.05, push: upward(9), scatter: 2.5, size: [2.6 * portion, 0.3], life: [0.25, 0.6], alpha: 0.75 });
    this.dust.add({ at: at.clone().setY(at.y + radius), count: this.count('smoke', 46 * portion, elapsed), color: 0x4a3c3a, spread: radius * 0.6, push: upward(2), scatter: 1, size: [1.6 * portion, 4.2 * portion], life: [0.5, 1.1], alpha: 0.5 });
  }

  skyfall({ x, z }: Point): void {
    const at = new Vector3(x, 1, z);
    this.flash(at, 0xffe0b0, 24, 0.4);
    this.ring(at.clone().setY(0.4), 34, 2.4, 15, [1.6, 4.6], DUST, 0.8, upward(2));
    this.ring(at.clone().setY(0.6), 16, 1.2, 5, [1.8, 5], 0x6a5148, 0.75, upward(6));
    this.sparks(at, FIRE, 90, upward(9), 14);
    this.glow.add({ at, count: 40, color: EMBER, spread: 2.5, push: upward(5), scatter: 5, size: [0.4, 0.08], life: [1, 2.4], drag: 1.2, gravity: 1 });
  }

  /** A small burning rock hits the ground. */
  meteor({ x, z }: Point): void {
    const at = new Vector3(x, 0.5, z);
    this.flash(at.clone().setY(1), 0xffd8a0, 7, 0.26);
    this.ring(at.clone().setY(0.25), 14, 0.7, 7, [0.7, 2.2], DUST, 0.7, upward(1.4));
    this.sparks(at, FIRE, 24, upward(6), 8);
  }

  /** Fire out of the mouth of the Ember King, over everything within reach of its breath. */
  breathe(from: Vector3, heading: number, elapsed: number): void {
    const { arc } = tuning.warden.breath;
    const TIME = 0.42;
    for (let i = this.count('breath', 300, elapsed); i > 0; i--) {
      const angle = heading + radians(arc) * (2 * Math.random() - 1);
      const far = 3 + 10 * Math.sqrt(Math.random());
      const to = new Vector3(Math.cos(angle) * far, 0.3 + 1.2 * Math.random(), Math.sin(angle) * far);
      const push = to.sub(from).divideScalar(TIME);
      const color = Math.random() < 0.35 ? EMBER : FIRE;
      this.glow.add({ at: from, count: 1, color, push, scatter: 0.8, size: [0.35, 2.7], life: [TIME * 0.8, TIME * 1.25], alpha: 0.32 });
    }
  }

  /** Flames over ground that burns. */
  flames(places: Point[], elapsed: number): void {
    for (let i = this.count('flames', 11 * places.length, elapsed); i > 0; i--) {
      const { x, z } = places[Math.floor(Math.random() * places.length)]!;
      const at = new Vector3(x + 1.7 * (Math.random() - 0.5), 0.1, z + 1.7 * (Math.random() - 0.5));
      this.glow.add({ at, count: 1, color: FIRE, push: upward(1.7), scatter: 0.3, size: [0.75, 0.12], life: [0.4, 0.9], alpha: 0.85 });
    }
  }

  /** The fire of a camp, and the smoke over it, which shows from far away. */
  campfire({ x, y, z }: Place, name: string, isClose: boolean, elapsed: number): void {
    const smoke = this.count(`smoke ${name}`, 3.2, elapsed);
    this.dust.add({ at: new Vector3(x, y + 1.6, z), count: smoke, color: 0x8f8a86, spread: 0.3, push: new Vector3(0.5, 2.6, 0.3), scatter: 0.35, size: [0.8, 4.6], life: [5, 8], alpha: 0.4 });
    if (!isClose) return;
    const flames = this.count(`fire ${name}`, 46, elapsed);
    this.glow.add({ at: new Vector3(x, y + 0.35, z), count: flames, color: FIRE, spread: 0.34, push: upward(2.1), scatter: 0.35, size: [0.72, 0.1], life: [0.35, 0.8], alpha: 0.8 });
    const sparks = this.count(`sparks ${name}`, 5, elapsed);
    this.glow.add({ at: new Vector3(x, y + 0.9, z), count: sparks, color: EMBER, spread: 0.3, push: upward(3), scatter: 0.9, size: [0.1, 0.03], life: [0.7, 1.6] });
  }

  /** A small monster bursts into leaves and light. */
  pop({ x, y, z }: Place, color: ColorRepresentation): void {
    const at = new Vector3(x, y, z);
    this.flash(at, 0xfff2c0, 3, 0.2);
    this.glow.add({ at, count: 22, color, spread: 0.4, push: upward(2.4), scatter: 3.4, size: [0.36, 0.05], life: [0.4, 0.9], drag: 1.6 });
    this.ring(at.clone().setY(y - 0.35), 8, 0.4, 3, [0.4, 1.4]);
  }

  /** Dust along a wave that has got this far. */
  tremble(far: number, elapsed: number): void {
    for (let i = this.count('wave', 26 * far, elapsed); i > 0; i--) {
      const angle = Math.random() * Math.PI * 2;
      const at = new Vector3(Math.cos(angle) * far, 0.2, Math.sin(angle) * far);
      this.dust.add({ at, count: 1, color: DUST, push: upward(1.6), scatter: 0.6, size: [0.3, 1], life: [0.25, 0.55], drag: 2, alpha: 0.5 });
    }
  }

  /** Streaks of wind that blow from the Warden to all sides. */
  blow(elapsed: number): void {
    for (let i = this.count('wind', 80, elapsed); i > 0; i--) {
      const angle = Math.random() * Math.PI * 2;
      const way = new Vector3(Math.cos(angle), 0, Math.sin(angle));
      const from = way.clone().multiplyScalar(2.6 + 8 * Math.random()).setY(0.3 + 2.4 * Math.random());
      // It curls a little, which makes it look like a storm.
      const push = way.multiplyScalar(15).add(new Vector3(-Math.sin(angle), 0, Math.cos(angle)).multiplyScalar(5));
      // Many small dots in a row make a streak.
      for (let dot = 0; dot < 14; dot++) {
        const at = from.clone().addScaledVector(push, 0.0045 * dot);
        const size: [number, number] = [0.08 + 0.005 * dot, 0.08 + 0.005 * dot];
        this.dust.add({ at, count: 1, color: 0xffffff, push, scatter: 0, size, life: [0.5, 0.5], alpha: 0.8 });
      }
    }
  }

  /** The ground breaks off at these places. */
  breakOff(places: Point[]): void {
    for (const { x, z } of places) {
      this.dust.add({ at: new Vector3(x, -0.1, z), count: 2, color: EARTH, spread: 0.9, scatter: 0.9, push: upward(0.8), size: [0.6, 2], life: [0.5, 1.3], drag: 2, alpha: 0.6 });
    }
  }

  /** Its rock trails dust as it flies. */
  trail(at: Vector3, elapsed: number): void {
    const count = this.count('rock', 60, elapsed);
    this.dust.add({ at, count, color: DUST, spread: 0.35, scatter: 0.5, size: [0.5, 0.95], life: [0.25, 0.5], alpha: 0.5 });
  }

  /** Green light rises out of the healers' circles. */
  mend(circles: Circle[], height: (at: Point) => number, elapsed: number): void {
    const count = this.count('mend', 34 * circles.length, elapsed);
    for (let i = 0; i < count; i++) {
      const { x, z } = circles[i % circles.length]!;
      const [angle, out] = [Math.random() * Math.PI * 2, tuning.mend.radius * Math.sqrt(Math.random())];
      const spot = { x: x + Math.cos(angle) * out, z: z + Math.sin(angle) * out };
      const at = new Vector3(spot.x, height(spot) + 0.1, spot.z);
      this.glow.add({ at, count: 1, color: HEALING, push: upward(1.3), scatter: 0.25, size: [0.24, 0.05], life: [0.7, 1.4] });
    }
  }

  /** Light that spreads from a healer who protects everyone. */
  protect({ x, y, z }: Place): void {
    const at = new Vector3(x, y + 1.9, z);
    this.flash(at, 0x9fe8ff, 4, 0.35);
    this.glow.add({ at, count: 40, color: 0x9fe8ff, scatter: 7, size: [0.4, 0.05], life: [0.4, 0.9], drag: 2 });
  }

  revive({ x, y, z }: Place): void {
    const at = new Vector3(x, y + 0.3, z);
    this.flash(at.clone().setY(y + 1), HEALING, 4.5, 0.4);
    this.glow.add({ at, count: 44, color: HEALING, spread: 0.7, push: upward(4), scatter: 1, size: [0.36, 0.05], life: [0.5, 1.3], drag: 1.2 });
  }

  /** The Warden changes: light bursts out of it. */
  change(at: Vector3, aura: ColorRepresentation): void {
    this.flash(at, aura, 16, 0.7);
    this.glow.add({ at, count: 110, color: aura, spread: 1.4, scatter: 13, size: [0.6, 0.06], life: [0.7, 1.8], drag: 1.5 });
    this.ring(new Vector3(0, 0.3, 0), 30, 3, 13, [1.2, 3.4], DUST, 0.7, upward(1.5));
  }

  won(at: Vector3): void {
    this.flash(at, 0xffe9b0, 26, 0.9);
    for (const [color, speed] of [[GOLD, 16], [0xffffff, 10], [0x8fe8ff, 13]] as const) {
      this.glow.add({ at, count: 80, color, spread: 1, scatter: speed, push: upward(4), size: [0.55, 0.08], life: [1, 2.8], drag: 1.3, gravity: 1.5 });
    }
    this.ring(new Vector3(0, 0.4, 0), 36, 2.5, 13, [1.4, 4], DUST, 0.8, upward(2));
  }

  /** What drifts through the air around the player. */
  drift({ x, y, z }: Place, boss: Boss, phase: number, beaten: boolean, elapsed: number): void {
    const { color, each, size, rise, alpha, wind = 0.5 } = beaten ? AFTER_WINNING : DRIFTING[boss][phase]!;
    const count = this.count('drift', each, elapsed);
    const at = vector({ x: x * 0.6, y: Math.max(y, 0) + 2, z: z * 0.6 });
    this.glow.add({ at, count, color, spread: 11, push: new Vector3(wind, rise, wind * 0.6), scatter: 0.35, size: [size, size * 0.5], life: [2.5, 5], alpha });
  }

  /** The weak spots glow brighter while it reels. */
  steam(at: Vector3, color: ColorRepresentation, strength: number, elapsed: number): void {
    const count = this.count('steam', 40 * clamp01(strength), elapsed);
    this.glow.add({ at, count, color, spread: 2, push: upward(2), scatter: 0.8, size: [0.3, 0.05], life: [0.5, 1.1] });
  }
}
