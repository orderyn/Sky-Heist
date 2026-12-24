import {
  BufferGeometry,
  Color,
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
import { swipeReaches, type Warden } from '../sim/warden';
import { steps, tuning } from '../tuning';
import { clamp01, mix } from './shapes';

const GOLD = 0xffd23c;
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

  draw(radius: number, width: number, opacity: number): void {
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

  draw(warden: Warden, at: { x: number; y: number; z: number }, time: number): void {
    const { warning } = tuning.warden;
    const { cue, window } = tuning.parry;
    const coming = warden.attacks
      .filter(({ result, landsAt }) => !result && landsAt - time <= steps(warning))
      .filter(({ target }) => target.health > 0)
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
      const opacity = attack.kind === 'swipe' && !swipeReaches(attack.target) ? 0.2 : 1;
      strongest = Math.max(strongest, opacity);
      const radius = mix(FEET, FAR, portion);
      line.draw(radius, 0.2, opacity);
      edge.draw(radius, 0.34, opacity * 0.4);
      line.mesh.material.color.set(left <= steps(window) ? 0xffffff : GOLD);
    });
    this.feet.mesh.visible = strongest > 0;
    this.feet.draw(FEET, 0.09, strongest * 0.95);
  }
}

/** A gold ring that bursts outward from a successful parry. */
export class ParryBurst {
  readonly band = new Band(GOLD, 5);
  private age = Infinity;

  start(at: { x: number; y: number; z: number }): void {
    this.age = 0;
    this.band.mesh.position.set(at.x, at.y + 0.9, at.z);
  }

  update(elapsed: number): void {
    this.age += elapsed;
    const portion = this.age / 0.32;
    this.band.mesh.visible = portion < 1;
    if (portion < 1) {
      const eased = 1 - (1 - portion) ** 3;
      this.band.draw(mix(0.6, 3.4, eased), mix(0.5, 0.05, eased), 1 - portion);
    }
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

const CHIPS = 120;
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
