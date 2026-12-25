import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  type ColorRepresentation,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  NormalBlending,
  Points,
  ShaderMaterial,
  Vector3,
} from 'three';
import { mix } from '../math';

/** A handful of particles that start together. A pair of numbers is a range to choose from. */
export interface Puff {
  at: Vector3;
  count: number;
  color: ColorRepresentation;
  /** How far from `at` they start, in metres. */
  spread?: number;
  /** Where they all go, in metres a second, and how much each adds to that in a direction of its own. */
  push?: Vector3;
  scatter?: number;
  /** How wide they are at first and in the end, in metres. */
  size: [from: number, to: number];
  /** How many seconds they last. */
  life: [least: number, most: number];
  /** What pulls them down, in metres a second squared, and how quickly the air stops them, per second. */
  gravity?: number;
  drag?: number;
  alpha?: number;
}

/** What is known about each particle: 16 numbers in a row. */
const PARTS = { start: 3, push: 3, color: 3, birth: 1, life: 1, sizes: 2, pull: 2, alpha: 1 } as const;
const ROW = 16;

/** Lots of small round things. Where they are is worked out on the graphics card, so they cost next to nothing. */
export class Particles {
  readonly points: Points<BufferGeometry, ShaderMaterial>;
  private readonly rows: InterleavedBuffer;
  private readonly time = { value: 0 };
  private readonly scale = { value: 1 };
  private next = 0;
  /** From where all places count. */
  readonly origin = new Vector3();
  /** How much of everything to show, for a simpler picture. */
  portion = 1;

  /** Those that `glow` add their light to what is behind them. The others look like dust in the light of `haze`. */
  constructor(
    private readonly most: number,
    glow: boolean,
    haze: Color,
  ) {
    this.rows = new InterleavedBuffer(new Float32Array(most * ROW), ROW);
    const geometry = new BufferGeometry();
    let offset = 0;
    for (const [name, size] of Object.entries(PARTS)) {
      geometry.setAttribute(name, new InterleavedBufferAttribute(this.rows, size, offset));
      offset += size;
    }
    // Points without a position are not drawn at all.
    geometry.setAttribute('position', geometry.getAttribute('start'));
    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: glow ? AdditiveBlending : NormalBlending,
      uniforms: { time: this.time, scale: this.scale, haze: { value: haze } },
      vertexShader: `attribute vec3 start, push, color;
        attribute float birth, life, alpha;
        attribute vec2 sizes, pull;
        uniform float time, scale;
        varying vec4 vColor;
        void main() {
          float age = time - birth;
          float portion = age / max(life, 0.001);
          if (portion < 0.0 || portion >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
          // The air slows it down, and in the end it only drifts or falls.
          float slowed = pull.y > 0.0 ? (1.0 - exp(-pull.y * age)) / pull.y : age;
          vec3 at = start + push * slowed;
          at.y -= 0.5 * pull.x * age * age;
          vec4 seen = viewMatrix * vec4(at, 1.0);
          gl_Position = projectionMatrix * seen;
          float size = mix(sizes.x, sizes.y, 1.0 - (1.0 - portion) * (1.0 - portion));
          gl_PointSize = max(1.5, size * scale / max(0.3, -seen.z));
          // It counts as closer than it is, or the ground would cut it off in a straight line.
          vec4 closer = projectionMatrix * vec4(seen.xy, min(-0.2, seen.z + 0.6 * size), 1.0);
          gl_Position.z = closer.z / closer.w * gl_Position.w;
          float fade = ${glow ? '1.0 - portion * portion' : 'min(portion * 8.0, 1.0) * (1.0 - portion)'};
          vColor = vec4(color, alpha * fade);
        }`,
      fragmentShader: glow
        ? `varying vec4 vColor;
          void main() {
            float far = length(gl_PointCoord - 0.5) * 2.0;
            float light = pow(max(0.0, 1.0 - far), 1.7);
            // White hot in the middle.
            gl_FragColor = vec4(mix(vColor.rgb, vec3(1.0), 0.75 * smoothstep(0.55, 0.05, far)), light * vColor.a);
            #include <colorspace_fragment>
          }`
        : `varying vec4 vColor;
          uniform vec3 haze;
          void main() {
            vec2 at = gl_PointCoord - 0.5;
            float far = length(at) * 2.0;
            // Lit from above.
            vec3 color = mix(vColor.rgb, haze, 0.28) * (1.08 - 0.45 * gl_PointCoord.y);
            gl_FragColor = vec4(color, smoothstep(1.0, 0.45, far) * vColor.a);
            #include <colorspace_fragment>
          }`,
    });
    this.points = new Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = glow ? 7 : 6;
  }

  add({ at: from, count, color, spread = 0, push, scatter = 0, size, life, gravity = 0, drag = 0, alpha = 1 }: Puff): void {
    const { array } = this.rows;
    const at = from.clone().add(this.origin);
    // A single one is a flash, which is always there.
    if (count > 1) count = Math.ceil(count * this.portion);
    const paint = new Color(color);
    const way = new Vector3();
    for (let i = 0; i < count; i++) {
      const row = this.next * ROW;
      this.next = (this.next + 1) % this.most;
      way.randomDirection().multiplyScalar(spread * Math.random());
      array.set([at.x + way.x, at.y + way.y, at.z + way.z], row);
      way.randomDirection().multiplyScalar(scatter * (0.4 + 0.6 * Math.random()));
      if (push) way.add(push);
      array.set([way.x, way.y, way.z, paint.r, paint.g, paint.b, this.time.value], row + 3);
      const bigger = 0.75 + 0.5 * Math.random();
      const lasts = mix(life[0], life[1], Math.random());
      array.set([lasts, size[0] * bigger, size[1] * bigger, gravity, drag, alpha], row + 10);
      this.rows.addUpdateRange(row, ROW);
    }
    if (count > 0) this.rows.needsUpdate = true;
  }

  /** `scale` is how many pixels something 1 m wide takes up from 1 m away. */
  update(scale: number, elapsed: number): void {
    this.time.value += elapsed;
    this.scale.value = scale;
  }
}
