import {
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type Object3D,
  Quaternion,
  TetrahedronGeometry,
  Vector3,
} from 'three';
import { clamp01, mix, type Place, slowDown, turnBetween } from '../math';
import type { Session } from '../online/session';
import type { Figure } from '../online/teammate';
import { type Arena, gridToWorld, type Point, stoneRadius } from '../sim/arena';
import { canParry, parryWindowOf } from '../sim/combat';
import type { Circle } from '../sim/fight';
import { blowReaches } from '../sim/hunt';
import { roleIn } from '../sim/roles';
import { type Attack, hits, type Strike, type StrikeKind, waveAt } from '../sim/warden';
import { STEP, steps, tuning } from '../tuning';

export const GOLD = 0xffd23c;
const SEGMENTS = 64;

/** A flat ring on the ground whose line stays the same width at any size. */
export class Band {
  readonly mesh: Mesh<BufferGeometry, MeshBasicMaterial>;

  constructor(color: number, order: number) {
    const geometry = new BufferGeometry();
    const corners = (SEGMENTS + 1) * 2;
    geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(corners * 3), 3));
    geometry.setIndex(
      Array.from({ length: SEGMENTS }, (_, i) => i * 2).flatMap((i) => [i, i + 1, i + 2, i + 2, i + 1, i + 3]),
    );
    this.mesh = new Mesh(
      geometry,
      new MeshBasicMaterial({ color, transparent: true, side: DoubleSide, depthWrite: false }),
    );
    this.mesh.renderOrder = order;
    this.mesh.frustumCulled = false;
  }

  /** `portion` is how much of the way round it goes. */
  draw(radius: number, width: number, opacity: number, portion = 1): void {
    this.mesh.geometry.setDrawRange(0, Math.round(SEGMENTS * portion) * 6);
    const position = this.mesh.geometry.getAttribute('position');
    for (let i = 0; i <= SEGMENTS; i++) {
      const angle = (i / SEGMENTS) * Math.PI * 2;
      const x = Math.cos(angle);
      const z = Math.sin(angle);
      position.setXYZ(i * 2, x * (radius - width / 2), 0, z * (radius - width / 2));
      position.setXYZ(i * 2 + 1, x * (radius + width / 2), 0, z * (radius + width / 2));
    }
    position.needsUpdate = true;
    this.mesh.material.opacity = opacity;
  }
}

/** Radius of the small ring at the player's feet, and of the closing ring when it appears. */
const FEET = 0.78;
const FAR = 3.1;

/** The red tiles are warning enough of a Slam that goes past a player at `at`, and of what no parry stops. */
export const isWorthARing = (attack: Attack, at: Place, arena: Arena) =>
  canParry(attack.kind) && (attack.kind !== 'slam' || hits(attack, at, arena));

/** An attack that this player can parry, whether it would reach them where they are, and how long it warns, in seconds. */
export interface Coming {
  attack: Attack;
  reaches: boolean;
  warning: number;
}

type Hunted = Pick<Session, 'me' | 'roams' | 'attacks' | 'beastAttacks' | 'beasts' | 'arena' | 'place'>;

/** Everything that is about to hit this player and could be parried, the first one first. */
export function comingAt({ me, roams, attacks, beastAttacks, beasts, arena, place }: Hunted): Coming[] {
  const mine = (roams ? beastAttacks : attacks).filter(({ target, result }) => target === me.seat && !result);
  const coming = mine.flatMap((attack): Coming[] => {
    const { warning } = tuning.warden;
    if (attack.by === undefined) return isWorthARing(attack, me.at, arena) ? [{ attack, reaches: hits(attack, me.at, arena), warning }] : [];
    const beast = beasts.find(({ id }) => id === attack.by);
    const reaches = beast !== undefined && blowReaches(beast.kind, beast, place);
    return [{ attack, reaches, warning: beast ? tuning.hunt[beast.kind].warning : warning }];
  });
  return coming.sort((a, b) => a.attack.landsAt - b.attack.landsAt);
}

/** The gold rings that warn of a hit. Press parry when the closing ring meets the small one. */
export class Warnings {
  readonly group = new Group();
  private readonly feet = new Band(GOLD, 4);
  /** Two hits can be on their way at once. */
  private readonly closing = [0, 1].map(() => ({
    line: new Band(GOLD, 4),
    edge: new Band(0x1c2a18, 3),
  }));

  constructor() {
    this.group.add(this.feet.mesh);
    for (const { line, edge } of this.closing) this.group.add(edge.mesh, line.mesh);
  }

  /** The group's place and turn put it on the ground. */
  draw(all: Coming[], { time, seat }: Figure, helped: boolean): void {
    const { cue } = tuning.parry;
    const parryWindow = parryWindowOf(roleIn(seat), helped);
    const coming = all.filter(({ attack, warning }) => attack.landsAt - time <= steps(warning));
    let strongest = 0;
    this.closing.forEach(({ line, edge }, index) => {
      line.mesh.visible = edge.mesh.visible = index < coming.length;
      if (index >= coming.length) return;
      const { attack, reaches, warning } = coming[index]!;
      const left = attack.landsAt - time;
      const portion = clamp01((left - steps(cue)) / steps(warning - cue));
      // A swipe that can no longer reach the player leaves only a faint ring.
      const opacity = reaches ? 1 : 0.2;
      strongest = Math.max(strongest, opacity);
      const radius = mix(FEET, FAR, portion);
      line.draw(radius, 0.2, opacity);
      edge.draw(radius, 0.34, opacity * 0.4);
      line.mesh.material.color.set(left <= steps(parryWindow) ? 0xffffff : GOLD);
    });
    this.feet.mesh.visible = strongest > 0;
    this.feet.draw(FEET, 0.09, strongest * 0.95);
  }
}

/** A ring that bursts outward once, such as from a parry. */
export class Wave {
  private readonly band: Band;
  private age = Infinity;

  /** It gets as far as `reach` metres in `time` seconds. */
  constructor(
    color: number,
    private readonly reach: number,
    private readonly time: number,
    private readonly width: number,
  ) {
    this.band = new Band(color, 5);
  }

  get mesh(): Mesh {
    return this.band.mesh;
  }

  start({ x, y, z }: Place): void {
    this.age = 0;
    this.mesh.position.set(x, y, z);
  }

  update(elapsed: number): void {
    this.age += elapsed;
    const portion = this.age / this.time;
    this.mesh.visible = portion < 1;
    if (portion >= 1) return;
    const eased = 1 - (1 - portion) ** 3;
    const { reach, width } = this;
    this.band.draw(mix(0.18 * reach, reach, eased), mix(width, 0.1 * width, eased), 1 - portion);
  }
}

/** Light that shoots up from the ground where a Shockmark lands. */
class Flare {
  readonly mesh: Mesh<BufferGeometry, MeshBasicMaterial>;
  private age = Infinity;

  constructor() {
    const reach = tuning.tile.width * (tuning.warden.mark.rings + 0.5);
    const geometry = new CylinderGeometry(reach, reach, 1, 6, 1, true).translate(0, 0.5, 0);
    // It fades out toward the top.
    const heights = geometry.getAttribute('position');
    const colors = Array.from({ length: heights.count }, (_, i) => [1, 1, 1, heights.getY(i) > 0.5 ? 0 : 1]);
    geometry.setAttribute('color', new Float32BufferAttribute(colors.flat(), 4));
    const material = new MeshBasicMaterial({
      color: 0xff5a44,
      vertexColors: true,
      transparent: true,
      side: DoubleSide,
      depthWrite: false,
    });
    this.mesh = new Mesh(geometry, material);
    this.mesh.renderOrder = 5;
  }

  start({ x, y, z }: Place): void {
    this.age = 0;
    this.mesh.position.set(x, y, z);
  }

  update(elapsed: number): void {
    this.age += elapsed;
    const portion = this.age / 0.45;
    this.mesh.visible = portion < 1;
    if (portion >= 1) return;
    this.mesh.scale.y = mix(0.8, 4.2, 1 - (1 - portion) ** 3);
    this.mesh.material.opacity = 0.85 * (1 - portion);
  }
}

/** The wall of light that runs out from the Warden over the whole island. Nothing of it gets past a pillar. */
class Blast {
  readonly mesh: Mesh<CylinderGeometry, MeshBasicMaterial>;
  private age = Infinity;
  /** The angles at which something stops it, how far to either side, and how far out that is. */
  private stops: { angle: number; aside: number; out: number }[] = [];

  constructor() {
    const geometry = new CylinderGeometry(1, 1, 1, 96, 1, true).translate(0, 0.5, 0);
    const { count } = geometry.getAttribute('position');
    geometry.setAttribute('color', new Float32BufferAttribute(new Float32Array(count * 4).fill(1), 4));
    const material = new MeshBasicMaterial({
      color: 0xffd9a8,
      vertexColors: true,
      transparent: true,
      side: DoubleSide,
      depthWrite: false,
    });
    this.mesh = new Mesh(geometry, material);
    this.mesh.renderOrder = 5;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  start(pillars: Point[]): void {
    this.age = 0;
    this.stops = pillars.map(({ x, z }) => {
      const out = Math.hypot(x, z);
      return { angle: Math.atan2(z, x), aside: Math.asin(stoneRadius('pillar') / out), out };
    });
  }

  update(elapsed: number): void {
    this.age += elapsed;
    const portion = this.age / 0.5;
    const { mesh, stops } = this;
    mesh.visible = portion < 1;
    if (portion >= 1) return;
    const radius = mix(2.6, 15, slowDown(portion));
    mesh.scale.set(radius, mix(1.4, 3.4, portion), radius);
    mesh.material.opacity = 0.9 * (1 - portion ** 2);
    const [places, colors] = [mesh.geometry.getAttribute('position'), mesh.geometry.getAttribute('color')];
    for (let i = 0; i < places.count; i++) {
      const angle = Math.atan2(places.getZ(i), places.getX(i));
      const isStopped = stops.some(
        (stop) => radius > stop.out && Math.abs(turnBetween(stop.angle, angle)) < stop.aside,
      );
      // It fades out toward the top.
      colors.setW(i, isStopped || places.getY(i) > 0.5 ? 0 : 1);
    }
    colors.needsUpdate = true;
  }
}

/** Shows how a big attack hits the ground. */
export class Shocks {
  readonly group = new Group();
  private readonly slam = new Wave(0xfff0d8, 6.4, 0.5, 1.5);
  private readonly skyfall = new Wave(0xfff0d8, 10, 0.8, 2.6);
  private readonly blast = new Blast();
  private readonly pound = new Wave(0xffffff, 5, 0.4, 1.2);
  /** One for each player's Shockmark. */
  private readonly marks = Array.from({ length: 4 }, () => ({
    wave: new Wave(0xffb3a6, 3.6, 0.4, 0.8),
    flare: new Flare(),
  }));
  private next = 0;

  constructor() {
    this.group.add(this.slam.mesh, this.skyfall.mesh, this.blast.mesh, this.pound.mesh);
    for (const { wave, flare } of this.marks) this.group.add(wave.mesh, flare.mesh);
  }

  start(kind: StrikeKind, { x, z }: Point, arena: Arena): void {
    const at = { x, y: ON_GROUND, z };
    switch (kind) {
      case 'slam':
        return this.slam.start(at);
      case 'skyfall':
        return this.skyfall.start(at);
      case 'pillars':
        return this.blast.start(arena.standingStones.map(({ q, r }) => gridToWorld(q, r)));
      case 'quake':
        return this.pound.start(at);
      case 'mark':
      case 'meteor': {
        const mark = this.marks[this.next]!;
        this.next = (this.next + 1) % this.marks.length;
        mark.wave.start(at);
        if (kind === 'mark') mark.flare.start(at);
      }
    }
  }

  update(elapsed: number): void {
    for (const one of [this.slam, this.skyfall, this.blast, this.pound]) one.update(elapsed);
    for (const { wave, flare } of this.marks) {
      wave.update(elapsed);
      flare.update(elapsed);
    }
  }
}

/** How high the waves are, in metres, and how many there can be at once. */
const WAVE_HEIGHT = 0.75;
const MOST_WAVES = 4;

/** The waves that run over the ground from the Warden to the edge. */
export class Ripples {
  readonly group = new Group();
  private readonly waves = Array.from({ length: MOST_WAVES }, () => {
    const shape = new CylinderGeometry(1, 1, WAVE_HEIGHT, 72, 1, true).translate(0, WAVE_HEIGHT / 2, 0);
    const heights = shape.getAttribute('position');
    const colors = Array.from({ length: heights.count }, (_, i) => [1, 1, 1, heights.getY(i) > 0 ? 0.25 : 1]);
    shape.setAttribute('color', new Float32BufferAttribute(colors.flat(), 4));
    const paint = { vertexColors: true, transparent: true, side: DoubleSide, depthWrite: false };
    const wall = new Mesh(shape, new MeshBasicMaterial(paint));
    wall.renderOrder = 5;
    wall.frustumCulled = false;
    return { wall, foot: new Band(0xffffff, 4) };
  });

  constructor() {
    for (const { wall, foot } of this.waves) {
      foot.mesh.position.y = ON_GROUND;
      this.group.add(wall, foot.mesh);
    }
  }

  /** Returns how far out each of them is, in metres. */
  draw(strikes: Strike[], time: number, aura: Color): number[] {
    const fars = strikes
      .filter(({ kind, landsAt }) => kind === 'quake' && time <= landsAt)
      .map(({ landsAt }) => waveAt(landsAt, time))
      .filter((far) => far > tuning.warden.radius)
      .slice(0, MOST_WAVES);
    this.waves.forEach(({ wall, foot }, index) => {
      const far = fars[index];
      wall.visible = foot.mesh.visible = far !== undefined;
      if (far === undefined) return;
      wall.scale.set(far, 1, far);
      wall.material.color.copy(aura);
      wall.material.opacity = 0.8;
      // The light on the ground trails behind the wave.
      foot.draw(Math.max(0.1, far - 0.35), 0.7, 0.75);
    });
    return fars;
  }
}

const HEALING = 0x7dffa8;
/** Puts something flat on the ground, which is not level everywhere. */
export type Lay = (thing: Object3D, at: Point) => void;
/** Lies just above the tiles, and above the circles that were drawn before it. */
export const ON_GROUND = 0.045;

/** The healers' circles on the ground. */
export class Circles {
  readonly group = new Group();
  private readonly shown: { edge: Band; wave: Band; ground: Mesh<CircleGeometry, MeshBasicMaterial> }[] = [];

  /** `lay` puts something on the ground there. */
  draw(circles: Circle[], time: number, lay: Lay): void {
    while (this.shown.length < circles.length) this.shown.push(this.add());
    const { radius, duration } = tuning.mend;
    this.shown.forEach(({ edge, wave, ground }, index) => {
      const circle = circles[index];
      edge.mesh.visible = wave.mesh.visible = ground.visible = circle !== undefined;
      if (!circle) return;
      const left = (circle.endsAt - time) * STEP;
      const grown = 1 - (1 - clamp01((duration - left) / 0.25)) ** 3;
      const strength = clamp01(left / 0.6);
      for (const part of [edge.mesh, wave.mesh, ground]) lay(part, circle);
      ground.scale.setScalar(Math.max(0.01, grown));
      ground.material.opacity = 0.32 * strength;
      edge.draw(radius * grown, 0.16, 0.95 * strength);
      const beat = (Math.max(0, left) * 0.9) % 1;
      wave.draw(radius * grown * (1 - beat), 0.1, 0.55 * beat * strength);
    });
  }

  private add() {
    const [edge, wave] = [new Band(HEALING, 3), new Band(0xffffff, 3)];
    const ground = new Mesh(
      new CircleGeometry(tuning.mend.radius, 48).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: HEALING, transparent: true, depthWrite: false }),
    );
    ground.renderOrder = 2;
    this.group.add(ground, edge.mesh, wave.mesh);
    return { edge, wave, ground };
  }
}

/** Shows a healer where their circle would go. */
export class Preview {
  readonly band = new Band(0xd8ffe6, 3);

  draw(spot: Point | undefined, lay: Lay): void {
    this.band.mesh.visible = spot !== undefined;
    if (!spot) return;
    lay(this.band.mesh, spot);
    this.band.draw(tuning.mend.radius, 0.09, 0.6);
  }
}

/** Rings around everyone who is down: how close a teammate has to be, and how far along they are. */
export class Revivals {
  readonly group = new Group();
  private readonly rings = Array.from({ length: 4 }, () => ({
    reach: new Band(0xffffff, 3),
    progress: new Band(HEALING, 4),
  }));

  constructor() {
    for (const { reach, progress } of this.rings) this.group.add(reach.mesh, progress.mesh);
  }

  draw(figures: Figure[]): void {
    const down = figures.filter(({ health, state }) => health === 0 && state.respawnLeft === 0);
    this.rings.forEach(({ reach, progress }, index) => {
      const figure = down[index];
      reach.mesh.visible = progress.mesh.visible = figure !== undefined;
      if (!figure) return;
      const { at, time, revival } = figure;
      for (const { position } of [reach.mesh, progress.mesh]) {
        position.set(at.x, Math.max(0, at.y) + ON_GROUND, at.z);
      }
      const pulse = 0.55 + 0.3 * Math.sin(time * STEP * 5);
      reach.draw(tuning.revive.reach, 0.12, revival > 0 ? 0.35 : pulse);
      progress.draw(tuning.revive.reach, 0.26, 1, revival);
    });
  }
}

interface Chip {
  at: Vector3;
  velocity: Vector3;
  spin: Vector3;
  size: number;
  life: number;
  left: number;
}

const CHIPS = 160;
const GRAVITY = 13;

/** Bits of stone and sparks that fly off when something is struck. */
export class Chips {
  readonly mesh = new InstancedMesh(new TetrahedronGeometry(1), new MeshLambertMaterial(), CHIPS);
  private readonly chips: (Chip | undefined)[] = Array.from({ length: CHIPS });
  private next = 0;

  constructor() {
    this.mesh.frustumCulled = false;
    const hidden = new Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < CHIPS; i++) this.mesh.setMatrixAt(i, hidden);
  }

  /** Throws chips from a point, mostly along `push`. */
  burst(at: Vector3, color: number, count: number, push: Vector3, size = 0.13): void {
    const any = () => Math.random() * 2 - 1;
    for (let i = 0; i < count; i++) {
      const life = 0.35 + Math.random() * 0.45;
      this.chips[this.next] = {
        at: at.clone().add(new Vector3(any(), any(), any()).multiplyScalar(0.25)),
        velocity: new Vector3(any(), any() + 0.6, any()).multiplyScalar(3.2).add(push),
        spin: new Vector3(any(), any(), any()).normalize(),
        size: size * (0.5 + Math.random()),
        life,
        left: life,
      };
      this.mesh.setColorAt(this.next, new Color(color));
      this.next = (this.next + 1) % CHIPS;
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(elapsed: number): void {
    const matrix = new Matrix4();
    const turn = new Quaternion();
    const scale = new Vector3();
    this.chips.forEach((chip, index) => {
      if (!chip) return;
      chip.left -= elapsed;
      chip.velocity.y -= GRAVITY * elapsed;
      chip.at.addScaledVector(chip.velocity, elapsed);
      turn.setFromAxisAngle(chip.spin, chip.left * 14);
      scale.setScalar(chip.size * clamp01((chip.left / chip.life) * 1.6));
      this.mesh.setMatrixAt(index, matrix.compose(chip.at, turn, scale));
      if (chip.left <= 0) this.chips[index] = undefined;
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
