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
  Quaternion,
  TetrahedronGeometry,
  Vector3,
} from 'three';
import { clamp01, mix, type Place } from '../math';
import type { Figure } from '../online/teammate';
import type { Point } from '../sim/arena';
import { canBeStopped } from '../sim/combat';
import type { Circle } from '../sim/fight';
import { roleIn } from '../sim/roles';
import { type Attack, hits, type StrikeKind } from '../sim/warden';
import { STEP, steps, tuning } from '../tuning';

export const GOLD = 0xffd23c;
const SEGMENTS = 64;

/** A flat ring on the ground whose line stays the same width at any size. */
class Band {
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

  /** `attacks` are the ones on this player. */
  draw(attacks: Attack[], { at, time, seat }: Figure): void {
    const { warning } = tuning.warden;
    const { cue } = tuning.parry;
    const { parryWindow } = tuning.roles[roleIn(seat)];
    // The red tiles are warning enough of a Slam that goes past the player, and of a Shockmark.
    const isWorthARing = (attack: Attack) =>
      canBeStopped(attack) && (attack.kind !== 'slam' || hits(attack, at));
    const coming = attacks
      .filter(({ result, landsAt }) => !result && landsAt - time <= steps(warning))
      .filter(isWorthARing)
      .sort((a, b) => a.landsAt - b.landsAt);

    this.group.position.set(at.x, Math.max(0, at.y) + 0.05, at.z);
    let strongest = 0;
    this.closing.forEach(({ line, edge }, index) => {
      const attack = coming[index];
      line.mesh.visible = edge.mesh.visible = attack !== undefined;
      if (!attack) return;
      const left = attack.landsAt - time;
      const portion = clamp01((left - steps(cue)) / steps(warning - cue));
      // A swipe that can no longer reach the player leaves only a faint ring.
      const opacity = hits(attack, at) ? 1 : 0.2;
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

/** Shows how a big attack hits the ground. */
export class Shocks {
  readonly group = new Group();
  private readonly slam = new Wave(0xfff0d8, 6.4, 0.5, 1.5);
  /** One for each player's Shockmark. */
  private readonly marks = Array.from({ length: 4 }, () => ({
    wave: new Wave(0xffb3a6, 3.6, 0.4, 0.8),
    flare: new Flare(),
  }));
  private next = 0;

  constructor() {
    this.group.add(this.slam.mesh);
    for (const { wave, flare } of this.marks) this.group.add(wave.mesh, flare.mesh);
  }

  start(kind: StrikeKind, { x, z }: Point): void {
    const at = { x, y: ON_GROUND, z };
    if (kind === 'slam') return this.slam.start(at);
    const mark = this.marks[this.next]!;
    this.next = (this.next + 1) % this.marks.length;
    mark.wave.start(at);
    mark.flare.start(at);
  }

  update(elapsed: number): void {
    this.slam.update(elapsed);
    for (const { wave, flare } of this.marks) {
      wave.update(elapsed);
      flare.update(elapsed);
    }
  }
}

const HEALING = 0x7dffa8;
/** Lies just above the tiles, and above the circles that were drawn before it. */
const ON_GROUND = 0.045;

/** The healers' circles on the ground. */
export class Circles {
  readonly group = new Group();
  private readonly shown: { edge: Band; wave: Band; ground: Mesh<CircleGeometry, MeshBasicMaterial> }[] = [];

  draw(circles: Circle[], time: number): void {
    while (this.shown.length < circles.length) this.shown.push(this.add());
    const { radius, duration } = tuning.mend;
    this.shown.forEach(({ edge, wave, ground }, index) => {
      const circle = circles[index];
      edge.mesh.visible = wave.mesh.visible = ground.visible = circle !== undefined;
      if (!circle) return;
      const left = (circle.endsAt - time) * STEP;
      const grown = 1 - (1 - clamp01((duration - left) / 0.25)) ** 3;
      const strength = clamp01(left / 0.6);
      for (const { position } of [edge.mesh, wave.mesh, ground]) {
        position.set(circle.x, ON_GROUND, circle.z);
      }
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

  draw(spot: Point | undefined): void {
    this.band.mesh.visible = spot !== undefined;
    if (!spot) return;
    this.band.mesh.position.set(spot.x, ON_GROUND, spot.z);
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
