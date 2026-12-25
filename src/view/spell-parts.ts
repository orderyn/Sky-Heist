import {
  type BufferGeometry,
  Color,
  type ColorRepresentation,
  ConeGeometry,
  CustomBlending,
  CylinderGeometry,
  DodecahedronGeometry,
  DoubleSide,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  type IUniform,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  type Object3D,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import { clamp01, mix } from '../math';
import { scatter } from '../random';

/** Runs for every part, in seconds. */
export const spellTime: IUniform<number> = { value: 0 };

const NOISE = `
  float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.103, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float layers(vec3 p) { return noise(p) * 0.55 + noise(p * 2.1 + 7.0) * 0.3 + noise(p * 4.3 + 3.0) * 0.15; }`;
/** Whatever is right in front of the camera has holes, so that a player always sees what they are doing. */
const NEAR = `
  bool isTooNear(float far) {
    float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    return grain > smoothstep(6.0, 15.0, far) * 1.02 + 0.03;
  }`;
const PLAIN = `varying vec2 vUv; varying vec3 vAt; varying float vFar;
  void main() { vUv = uv; vAt = position; vec4 seen = modelViewMatrix * vec4(position, 1.0); vFar = -seen.z; gl_Position = projectionMatrix * seen; }`;
const HEAD = `varying vec2 vUv; varying vec3 vAt; varying float vFar; uniform float time, strength; uniform vec3 color;`;

const COVER = '#include <colorspace_fragment>';
/** Light also hides some of what is behind it. Otherwise it would turn white over bright ground, whatever its color. */
const COVERS = 'gl_FragColor.a = 0.8 * clamp(max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b)), 0.0, 1.0);';

type Uniforms = Record<string, IUniform>;

interface Paint {
  fragment: string;
  vertex?: string;
  uniforms?: Uniforms;
  color?: ColorRepresentation;
  solid?: boolean;
  /** Shows through everything else. */
  over?: boolean;
}

function shader({ fragment, vertex = PLAIN, uniforms = {}, color = 0xffffff, solid = false, over = false }: Paint): ShaderMaterial {
  return new ShaderMaterial({
    side: DoubleSide,
    transparent: !solid,
    depthWrite: solid,
    depthTest: !over,
    forceSinglePass: true,
    ...(!solid && { blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor }),
    uniforms: { time: spellTime, strength: { value: 0 }, color: { value: new Color(color) }, ...uniforms },
    vertexShader: vertex,
    fragmentShader: solid ? fragment : fragment.replace(COVER, `${COVER}\n${COVERS}`),
  });
}

/** One part of a spell. It is not drawn while its strength is 0. */
export class Piece<Shape extends BufferGeometry = BufferGeometry> extends Mesh<Shape, ShaderMaterial> {
  constructor(shape: Shape, paint: Paint, order = 8) {
    super(shape, shader(paint));
    this.renderOrder = order;
    this.frustumCulled = false;
    this.visible = false;
  }

  /** Shows it with this strength, and sets any other numbers it has. */
  show(strength: number, values: Record<string, number> = {}): this {
    this.visible = strength > 0.003;
    const { uniforms } = this.material;
    uniforms.strength!.value = strength;
    for (const [name, value] of Object.entries(values)) uniforms[name]!.value = value;
    return this;
  }
}

/** A flat circle full of signs that turn. `reveal` draws it from nothing to whole. */
export function runes(color: ColorRepresentation, radius: number, corners = 6, turn = 0.35): Piece {
  const shape = new PlaneGeometry(2 * radius, 2 * radius).rotateX(-Math.PI / 2);
  return new Piece(shape, {
    color,
    uniforms: { reveal: { value: 1 }, corners: { value: corners }, turn: { value: turn } },
    fragment: `${HEAD} uniform float reveal, corners, turn;
      const float TAU = 6.2831853;
      float line(float gap, float wide) { float soft = fwidth(gap) * 1.2; return 1.0 - smoothstep(wide, wide + soft, abs(gap)); }
      float cell(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
      float sided(vec2 p, float n, float spin) { float a = atan(p.y, p.x) + spin; float part = TAU / n; return length(p) * cos(mod(a, part) - part / 2.0) / cos(part / 2.0); }
      float signs(float r, float a, float from, float to, float count, float spin) {
        float along = fract((a + spin) / TAU) * count;
        float up = (r - from) / (to - from);
        if (up < 0.0 || up > 1.0) return 0.0;
        vec2 at = vec2(fract(along) * 7.0 - 1.0, up * 5.0);
        if (at.x < 0.0 || at.x > 5.0) return 0.0;
        vec2 bit = floor(vec2(at.x < 2.5 ? at.x : 5.0 - at.x, at.y));
        float on = step(0.45, cell(bit + floor(along) * 7.0));
        vec2 in_ = abs(fract(at) - 0.5);
        return on * (1.0 - smoothstep(0.38, 0.5, max(in_.x, in_.y)));
      }
      void main() {
        vec2 p = (vUv - 0.5) * 2.0; float r = length(p); float a = atan(p.y, p.x);
        if (r > 1.0) discard;
        float spin = time * turn;
        float v = line(r - 0.965, 0.008) + line(r - 0.925, 0.003) + line(r - 0.79, 0.005) + line(r - 0.45, 0.005) + line(r - 0.41, 0.0025) + 0.6 * line(r - 0.2, 0.004);
        v += signs(r, a, 0.815, 0.9, floor(corners * 6.0), spin);
        v += 0.8 * signs(r, a, 0.47, 0.53, floor(corners * 4.0), -spin * 1.5);
        float half_ = corners >= 6.0 ? corners / 2.0 : corners;
        v += line(sided(p, half_, spin * 0.6) - 0.785, 0.005);
        v += line(sided(p, half_, spin * 0.6 + TAU / half_ / 2.0) - 0.785, 0.005);
        v += line(sided(p, half_, -spin) - 0.405, 0.004);
        // A small ring in each corner.
        float part = TAU / corners; float turned = a + spin * 0.6 + part * 0.0;
        float near = mod(turned + part / 2.0, part) - part / 2.0;
        vec2 local = vec2(cos(near), sin(near)) * r - vec2(0.66, 0.0);
        v += line(length(local) - 0.09, 0.005) + line(length(local) - 0.045, 0.003);
        v = min(v, 1.0);
        float halo = 0.3 * exp(-abs(r - 0.95) * 16.0) + 0.16 * exp(-abs(r - 0.43) * 14.0) + 0.05;
        float portion = fract(a / TAU + 0.25);
        float shown = 1.0 - smoothstep(reveal, reveal + 0.02, portion);
        float head = smoothstep(0.05, 0.0, abs(portion - reveal)) * step(reveal, 0.99) * step(0.4, r);
        float light = (v + halo) * shown + head;
        gl_FragColor = vec4(mix(color, vec3(1.0), 0.12 * v) * light * strength, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

/** From smoke to white heat. */
export type Heat = [smoke: number, deep: number, middle: number, hot: number, vein: number];
export const HEATS = {
  fire: [0x3a1a1c, 0xd63a0c, 0xff8a14, 0xfff0a8, 0xffe45a],
  gold: [0xb87428, 0xf08a10, 0xffc22e, 0xffffe0, 0xfffbd0],
  dust: [0x4a3b33, 0x7a6350, 0xa58a6c, 0xffd9a0, 0xff9a3a],
  void: [0x140a28, 0x4a14a8, 0x9a3cff, 0xf6e4ff, 0xe7a8ff],
} as const satisfies Record<string, Heat>;

export interface Puff {
  from: Vector3;
  to: Vector3;
  size: [from: number, to: number];
  delay: number;
  life: number;
}

/** A blast made of round clouds, in a few flat tones like a drawing. `age` is in seconds. */
export function cloud(puffs: Puff[], heat: Heat): Piece<InstancedBufferGeometry> {
  const ball = new IcosahedronGeometry(1, 5);
  const shape = new InstancedBufferGeometry();
  shape.setAttribute('position', ball.getAttribute('position'));
  shape.instanceCount = puffs.length;
  const give = (name: string, size: number, read: (puff: Puff, index: number) => number[]) =>
    shape.setAttribute(name, new InstancedBufferAttribute(new Float32Array(puffs.flatMap(read)), size));
  give('begins', 3, ({ from }) => from.toArray());
  give('ends', 3, ({ to }) => to.toArray());
  give('sizes', 2, ({ size }) => size);
  give('when', 3, ({ delay, life }, i) => [delay, life, i * 3.7]);
  const [smoke, deep, middle, hot, vein] = heat.map((color) => ({ value: new Color(color) }));
  return new Piece(shape, {
    solid: true,
    uniforms: { age: { value: 0 }, smoke: smoke!, deep: deep!, middle: middle!, hot: hot!, vein: vein! },
    vertex: `attribute vec3 begins, ends, when; attribute vec2 sizes; uniform float age;
      varying vec3 vPlace, vNormal; varying float vK, vFar; ${NOISE}
      void main() {
        float k = (age - when.x) / when.y; vK = clamp(k, 0.0, 1.0);
        float e = 1.0 - pow(1.0 - vK, 4.0);
        vPlace = position * 1.7 + when.z + vec3(0.0, -age * 0.7, 0.0);
        float lump = noise(vPlace) * 0.7 + noise(vPlace * 2.3) * 0.3;
        float size = mix(sizes.x, sizes.y, e) * (0.62 + 0.62 * lump);
        vNormal = normalize(position + 0.55 * (vec3(noise(vPlace + 11.0), noise(vPlace + 23.0), noise(vPlace + 37.0)) - 0.5));
        vec4 seen = modelViewMatrix * vec4(mix(begins, ends, e) + position * size, 1.0);
        vFar = -seen.z;
        gl_Position = k <= 0.0 || k >= 1.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * seen;
      }`,
    fragment: `varying vec3 vPlace, vNormal; varying float vK, vFar; uniform float time, strength;
      uniform vec3 smoke, deep, middle, hot, vein; ${NOISE} ${NEAR}
      void main() {
        if (isTooNear(vFar)) discard;
        float n = layers(vPlace * 1.5);
        if (n < smoothstep(0.45, 1.0, vK) * 0.85 + 0.02) discard;
        float lit = 0.5 + 0.5 * vNormal.y;
        // Hotter underneath, where the fire is.
        float heat = 1.12 - vK * 1.5 + (n - 0.5) * 1.1 - 0.42 * lit;
        vec3 paint = mix(smoke, smoke * 1.9 + 0.02, step(0.62, lit + (n - 0.5) * 0.6));
        paint = mix(paint, deep, smoothstep(0.2, 0.235, heat));
        paint = mix(paint, middle, smoothstep(0.46, 0.495, heat));
        paint = mix(paint, hot, smoothstep(0.78, 0.82, heat));
        float thread = abs(noise(vPlace * 2.6 + 4.0) - 0.5);
        paint = mix(paint, vein, (1.0 - smoothstep(0.018, 0.04, thread)) * smoothstep(0.02, 0.35, heat));
        gl_FragColor = vec4(paint, 1.0);
        #include <colorspace_fragment>
      }`,
  }, 0);
}

/** Tall flames in a ring, which always face the camera. */
export function flames(count: number, radius: number, tall: number, heat: Heat, seed: number): Piece<InstancedBufferGeometry> {
  const random = scatter(seed);
  const plane = new PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const shape = new InstancedBufferGeometry();
  shape.index = plane.index;
  for (const name of ['position', 'uv']) shape.setAttribute(name, plane.getAttribute(name));
  shape.instanceCount = count;
  const spots = Array.from({ length: count }, (_, i) => {
    const angle = ((i + random() * 0.8) / count) * Math.PI * 2;
    const far = radius * (0.88 + 0.24 * random());
    return [Math.cos(angle) * far, Math.sin(angle) * far, tall * (0.55 + 0.6 * random()), random() * 10];
  });
  shape.setAttribute('spot', new InstancedBufferAttribute(new Float32Array(spots.flat()), 4));
  const [, deep, middle, hot] = heat.map((color) => ({ value: new Color(color) }));
  return new Piece(shape, {
    solid: true,
    uniforms: { deep: deep!, middle: middle!, hot: hot! },
    vertex: `attribute vec4 spot; uniform float strength; varying vec2 vUv; varying float vSeed, vFar;
      void main() {
        vUv = uv; vSeed = spot.w;
        vec4 foot = modelViewMatrix * vec4(spot.x, 0.0, spot.y, 1.0);
        vec3 up = normalize((modelViewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        float tall = spot.z * strength;
        vec3 seen = foot.xyz + up * position.y * tall + vec3(1.0, 0.0, 0.0) * position.x * spot.z * 0.5 * min(1.0, strength * 1.5);
        vFar = -seen.z; gl_Position = projectionMatrix * vec4(seen, 1.0);
      }`,
    fragment: `varying vec2 vUv; varying float vSeed, vFar; uniform float time; uniform vec3 deep, middle, hot; ${NOISE} ${NEAR}
      void main() {
        if (isTooNear(vFar)) discard;
        vec2 p = vec2(vUv.x - 0.5, vUv.y);
        float n = layers(vec3(p.x * 4.0, p.y * 3.0 - time * 2.6, vSeed + time * 0.4));
        p.x += (n - 0.5) * 0.42 * p.y + 0.05 * sin(time * 5.0 + vSeed + p.y * 6.0) * p.y;
        float wide = 0.44 * pow(1.0 - p.y, 0.75) * (0.55 + 0.9 * smoothstep(0.0, 0.25, p.y));
        float inside = 1.0 - abs(p.x) / max(wide, 0.001) - max(0.0, p.y - 0.35) * (1.0 - n) * 1.6;
        if (inside < 0.05) discard;
        vec3 paint = mix(deep, middle, smoothstep(0.3, 0.34, inside));
        paint = mix(paint, hot, smoothstep(0.62, 0.66, inside + (0.4 - p.y) * 0.3));
        gl_FragColor = vec4(paint, 1.0);
        #include <colorspace_fragment>
      }`,
  }, 0);
}

/** A ring of light that runs over the ground. Scale it to its radius. */
export const shockRing = (color: ColorRepresentation) =>
  new Piece(new PlaneGeometry(2, 2).rotateX(-Math.PI / 2), {
    color,
    uniforms: { wide: { value: 0.2 } },
    fragment: `${HEAD} uniform float wide; ${NOISE}
      void main() {
        vec2 p = (vUv - 0.5) * 2.0; float r = length(p);
        float n = noise(vec3(normalize(p) * 9.0, time * 2.0));
        float band = smoothstep(1.0 - wide * (0.6 + 0.8 * n), 1.0, r) * step(r, 1.0);
        float edge = smoothstep(0.95, 0.985, r) * step(r, 1.0);
        gl_FragColor = vec4(mix(color, vec3(1.0), 0.5 * edge) * (0.6 * band * band + edge) * strength, 1.0);
        #include <colorspace_fragment>
      }`,
  });

/** A beam of light with streaks that run along it. Its foot is at 0, and it is 1 m tall and 1 m in radius. */
export const beam = (color: ColorRepresentation, up = true) =>
  new Piece(new CylinderGeometry(1, 1, 1, 28, 1, true).translate(0, 0.5, 0), {
    color,
    uniforms: { way: { value: up ? 1 : -1 } },
    vertex: `varying vec2 vUv; varying float vEdge, vFar;
      void main() {
        vUv = uv; vec4 seen = modelViewMatrix * vec4(position, 1.0); vFar = -seen.z;
        vEdge = abs(normalize((modelViewMatrix * vec4(position.x, 0.0, position.z, 0.0)).xyz).z);
        gl_Position = projectionMatrix * seen;
      }`,
    fragment: `varying vec2 vUv; varying float vEdge, vFar; uniform float time, strength, way; uniform vec3 color; ${NOISE}
      void main() {
        float streak = noise(vec3(vUv.x * 40.0, vUv.y * 5.0 - time * 7.0 * way, 2.0));
        float core = pow(vEdge, 2.4);
        float light = core * (0.55 + 0.9 * streak) * smoothstep(1.0, 0.75, vUv.y) * smoothstep(3.0, 9.0, vFar);
        gl_FragColor = vec4(mix(color, vec3(1.0), 0.3 * core * core) * light * strength, 1.0);
        #include <colorspace_fragment>
      }`,
  });

/** Light around a point, with rays. It always faces the camera, and is 1 m wide in each direction. */
export const star = (color: ColorRepresentation, rays = 1) =>
  new Piece(new PlaneGeometry(2, 2), {
    color,
    uniforms: { rays: { value: rays } },
    vertex: `varying vec2 vUv;
      void main() {
        vUv = uv; vec4 seen = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float size = length(modelMatrix[0].xyz); seen.xy += position.xy * size; gl_Position = projectionMatrix * seen;
      }`,
    fragment: `varying vec2 vUv; uniform float time, strength, rays; uniform vec3 color; ${NOISE}
      void main() {
        vec2 p = (vUv - 0.5) * 2.0; float r = length(p); float a = atan(p.y, p.x);
        float fall = max(0.0, 1.0 - r);
        float ray = pow(noise(vec3(cos(a) * 5.0, sin(a) * 5.0, time * 1.2)), 3.0) * rays;
        float cross_ = max(0.0, 1.0 - abs(p.x) * 40.0 * (0.2 + r)) + max(0.0, 1.0 - abs(p.y) * 40.0 * (0.2 + r));
        float light = pow(fall, 3.0) + 1.6 * ray * fall * fall + 0.5 * cross_ * fall * rays;
        float heart = smoothstep(0.16, 0.05, r);
        gl_FragColor = vec4((mix(color, vec3(1.0), clamp(heart + light * 0.3, 0.0, 1.0)) * light + heart) * strength, 1.0);
        #include <colorspace_fragment>
      }`,
  }, 9);

/** A ball of fire with a net of bright cells. 1 m in radius. */
export const sunBall = () =>
  new Piece(new SphereGeometry(1, 48, 32), {
    solid: true,
    vertex: `varying vec3 vPlace, vN; varying float vFar;
      void main() { vPlace = position; vN = normalize(normalMatrix * normal); vec4 seen = modelViewMatrix * vec4(position, 1.0); vFar = -seen.z; gl_Position = projectionMatrix * seen; }`,
    fragment: `varying vec3 vPlace, vN; varying float vFar; uniform float time, strength; ${NOISE} ${NEAR}
      void main() {
        if (isTooNear(vFar)) discard;
        vec3 p = vPlace * 3.2 + vec3(time * 0.25, -time * 0.4, 0.0);
        float n = layers(p + layers(p * 0.7 + time * 0.3) * 1.6);
        float thread = abs(noise(p * 1.8) - 0.5);
        vec3 paint = mix(vec3(0.95, 0.2, 0.01), vec3(1.0, 0.45, 0.03), smoothstep(0.38, 0.42, n));
        paint = mix(paint, vec3(1.0, 0.75, 0.16), smoothstep(0.52, 0.56, n));
        paint = mix(paint, vec3(1.0, 0.98, 0.75), max(smoothstep(0.68, 0.72, n), 1.0 - smoothstep(0.02, 0.05, thread)));
        paint = mix(paint, vec3(1.0, 0.9, 0.5), pow(1.0 - abs(vN.z), 2.5));
        gl_FragColor = vec4(paint, 1.0);
        #include <colorspace_fragment>
      }`,
  }, 0);

/** A ball that swallows all light but some at its rim. */
export const blackBall = (rim: ColorRepresentation) =>
  new Piece(new SphereGeometry(1, 40, 28), {
    solid: true,
    uniforms: { rim: { value: new Color(rim) } },
    vertex: `varying vec3 vN; void main() { vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragment: `varying vec3 vN; uniform vec3 rim;
      void main() {
        float edge = pow(1.0 - abs(vN.z), 5.0); gl_FragColor = vec4(rim * edge, 1.0);
        #include <colorspace_fragment>
      }`,
  }, 0);

/** What a black hole pulls in: a flat disc that spins. 1 m in radius. */
export const disc = (color: ColorRepresentation) =>
  new Piece(new PlaneGeometry(2, 2).rotateX(-Math.PI / 2), {
    color,
    fragment: `${HEAD} ${NOISE}
      void main() {
        vec2 p = (vUv - 0.5) * 2.0; float r = length(p); if (r > 1.0 || r < 0.2) discard;
        float a = atan(p.y, p.x); float swirl = a + 3.2 * log(r) + time * (1.1 + 0.9 / r);
        float n = layers(vec3(cos(swirl) * 2.6, sin(swirl) * 2.6, r * 9.0 - time * 0.6));
        float band = smoothstep(0.2, 0.34, r) * smoothstep(1.0, 0.45, r);
        float light = band * (0.25 + 2.3 * pow(n, 2.2));
        gl_FragColor = vec4(mix(color, vec3(1.0, 0.92, 1.0), smoothstep(0.6, 0.27, r) * (0.4 + n)) * light * strength * 1.7, 1.0);
        #include <colorspace_fragment>
      }`,
  }, 9);

/** The ring of light around something black. It faces the camera. */
export const halo = (color: ColorRepresentation) =>
  new Piece(new PlaneGeometry(2, 2), {
    color,
    vertex: `varying vec2 vUv;
      void main() { vUv = uv; vec4 seen = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0); seen.xy += position.xy * length(modelMatrix[0].xyz); gl_Position = projectionMatrix * seen; }`,
    fragment: `varying vec2 vUv; uniform float time, strength; uniform vec3 color;
      void main() {
        float r = length((vUv - 0.5) * 2.0);
        float light = exp(-abs(r - 0.4) * 60.0) * 1.6 + 0.55 * exp(-max(0.0, r - 0.4) * 9.0) * step(0.39, r) * smoothstep(1.0, 0.6, r);
        gl_FragColor = vec4(mix(color, vec3(1.0), exp(-abs(r - 0.4) * 34.0)) * light * strength, 1.0);
        #include <colorspace_fragment>
      }`,
  }, 9);

/** Cuts through the air. Each is a thin bright blade that faces the camera and is gone in a moment. */
export class Slashes {
  readonly mesh: Piece<InstancedBufferGeometry>;
  private next = 0;
  private static readonly MOST = 48;

  constructor(color: ColorRepresentation) {
    const plane = new PlaneGeometry(1, 1);
    const shape = new InstancedBufferGeometry();
    shape.index = plane.index;
    for (const name of ['position', 'uv']) shape.setAttribute(name, plane.getAttribute(name));
    shape.instanceCount = Slashes.MOST;
    for (const [name, size] of [['middle', 3], ['axis', 3], ['cut', 3]] as const) {
      shape.setAttribute(name, new InstancedBufferAttribute(new Float32Array(Slashes.MOST * size).fill(-99), size));
    }
    this.mesh = new Piece(shape, {
      color,
      vertex: `attribute vec3 middle, axis, cut; uniform float time; varying vec2 vUv; varying float vAge;
        void main() {
          vUv = uv; vAge = (time - cut.x) / cut.z;
          vec3 at = (modelViewMatrix * vec4(middle, 1.0)).xyz;
          vec3 along = (modelViewMatrix * vec4(axis, 0.0)).xyz;
          vec3 side = normalize(cross(along, at));
          vec3 seen = at + along * position.x + side * position.y * cut.y * (1.0 - 0.6 * vAge);
          gl_Position = vAge < 0.0 || vAge > 1.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * vec4(seen, 1.0);
        }`,
      fragment: `varying vec2 vUv; varying float vAge; uniform float strength; uniform vec3 color;
        void main() {
          float shown = smoothstep(vUv.x - 0.12, vUv.x, vAge * 6.0);
          float wide = pow(sin(3.14159 * clamp(vUv.x, 0.0, 1.0)), 0.8);
          float far = abs(vUv.y - 0.5) * 2.0 / max(wide, 0.001);
          float core = 1.0 - smoothstep(0.1, 0.26, far);
          float light = max(0.0, 1.0 - far);
          gl_FragColor = vec4((color * light * light * 1.5 + core) * shown * strength * (1.0 - vAge * vAge), 1.0);
          #include <colorspace_fragment>
        }`,
    }, 10);
  }

  add(middle: Vector3, axis: Vector3, wide: number, lasts = 0.4): void {
    const { geometry } = this.mesh;
    const values = { middle: middle.toArray(), axis: axis.toArray(), cut: [spellTime.value, wide, lasts] };
    for (const [name, value] of Object.entries(values)) {
      const attribute = geometry.getAttribute(name) as InstancedBufferAttribute;
      attribute.array.set(value, this.next * 3);
      attribute.needsUpdate = true;
    }
    this.next = (this.next + 1) % Slashes.MOST;
  }
}

/** A dome of glass plates around everything. `rise` lets it grow from the ground, and `burst` breaks it, each from 0 to 1. */
export function dome(color: ColorRepresentation, radius: number): Piece {
  const shape = new IcosahedronGeometry(radius, 5);
  const place = shape.getAttribute('position');
  const middles: number[] = [];
  const corners: number[] = [];
  for (let i = 0; i < place.count; i += 3) {
    const middle = [0, 1, 2].map((axis) => (place.getComponent(i, axis) + place.getComponent(i + 1, axis) + place.getComponent(i + 2, axis)) / 3);
    for (let j = 0; j < 3; j++) {
      middles.push(...middle);
      corners.push(...[0, 1, 2].map((k) => Number(k === j)));
    }
  }
  shape.setAttribute('middle', new Float32BufferAttribute(middles, 3));
  shape.setAttribute('corner', new Float32BufferAttribute(corners, 3));
  return new Piece(shape, {
    color,
    uniforms: { rise: { value: 0 }, burst: { value: 0 } },
    vertex: `attribute vec3 middle, corner; uniform float burst; varying vec3 vCorner, vAt; varying float vSeed, vFar, vFace;
      void main() {
        vCorner = corner; vAt = middle; vSeed = fract(sin(dot(middle, vec3(12.9, 78.2, 37.7))) * 43758.5);
        vec3 from = position - middle; float turn = burst * (3.0 + 7.0 * vSeed); vec3 axis = normalize(vec3(vSeed - 0.5, 0.7, fract(vSeed * 7.0) - 0.5));
        from = from * cos(turn) + cross(axis, from) * sin(turn) + axis * dot(axis, from) * (1.0 - cos(turn));
        vec3 at = middle + from * (1.0 - 0.5 * burst) + normalize(middle) * burst * (3.0 + 9.0 * vSeed) - vec3(0.0, burst * burst * 13.0, 0.0);
        vec4 seen = modelViewMatrix * vec4(at, 1.0); vFar = -seen.z;
        vFace = abs(dot(normalize(seen.xyz), normalize((modelViewMatrix * vec4(normalize(middle), 0.0)).xyz)));
        gl_Position = projectionMatrix * seen;
      }`,
    fragment: `varying vec3 vCorner, vAt; varying float vSeed, vFar, vFace; uniform float time, strength, rise, burst; uniform vec3 color;
      void main() {
        float up = vAt.y / ${radius.toFixed(1)};
        if (up < -0.1 || up > rise * 1.1) discard;
        float edge = 1.0 - smoothstep(0.0, 0.05, min(vCorner.x, min(vCorner.y, vCorner.z)));
        float blink = pow(0.5 + 0.5 * sin(time * 2.2 + vSeed * 40.0), 8.0);
        float head = smoothstep(0.12, 0.0, abs(up - rise * 1.1)) * step(rise, 0.99);
        float light = edge * 0.42 + 0.03 + 0.2 * blink + 0.35 * pow(1.0 - vFace, 3.0) + head;
        gl_FragColor = vec4(mix(color, vec3(1.0), 0.06 * edge + 0.5 * head) * light * strength * (1.0 - burst) * smoothstep(2.0, 7.0, vFar), 1.0);
        #include <colorspace_fragment>
      }`,
  }, 7);
}

/** The face of a clock, 1 m in radius. `minutes` and `hours` are the angles of its hands. */
export const clockFace = (color: ColorRepresentation, flat = false) => {
  const shape = new PlaneGeometry(2, 2);
  return new Piece(flat ? shape.rotateX(-Math.PI / 2) : shape, {
    color,
    uniforms: { minutes: { value: 0 }, hours: { value: 0 } },
    fragment: `${HEAD} uniform float minutes, hours;
      const float TAU = 6.2831853;
      float line(float gap, float wide) { float soft = fwidth(gap) * 1.3; return 1.0 - smoothstep(wide, wide + soft, abs(gap)); }
      float hand(vec2 p, float angle, float long_, float wide) {
        vec2 way = vec2(sin(angle), cos(angle)); float along = dot(p, way); float aside = abs(dot(p, vec2(way.y, -way.x)));
        float taper = wide * (1.0 - 0.75 * along / long_) * (along > long_ * 0.72 ? 1.0 + 9.0 * (long_ - along) : 1.0);
        return (1.0 - smoothstep(taper, taper + 0.008, aside)) * step(-0.12, along) * step(along, long_);
      }
      float bar(vec2 p, vec2 at, vec2 half_) { vec2 d = abs(p - at) - half_; return 1.0 - smoothstep(0.0, 0.008, max(d.x, d.y)); }
      void main() {
        vec2 p = (vUv - 0.5) * 2.0; float r = length(p); if (r > 1.0) discard;
        float a = atan(p.x, p.y);
        float v = line(r - 0.97, 0.012) + line(r - 0.92, 0.004) + line(r - 0.62, 0.005) + line(r - 0.3, 0.004);
        float tick = abs(fract(a / TAU * 60.0 + 0.5) - 0.5) / 60.0 * TAU * r;
        v += (1.0 - smoothstep(0.004, 0.01, tick)) * step(0.86, r) * step(r, 0.92);
        // Strokes for the hours, one more for each.
        float hour = floor(a / TAU * 12.0 + 0.5); float turned = a - hour / 12.0 * TAU;
        vec2 local = vec2(sin(turned), cos(turned)) * r - vec2(0.0, 0.75);
        float strokes = 1.0 + mod(hour + 12.0, 3.0);
        for (float i = 0.0; i < 3.0; i++) if (i < strokes) v += bar(local, vec2((i - (strokes - 1.0) / 2.0) * 0.045, 0.0), vec2(0.011, 0.075));
        v += bar(local, vec2(0.0, 0.085), vec2(0.075, 0.007)) + bar(local, vec2(0.0, -0.085), vec2(0.075, 0.007));
        // Wheels behind the hands.
        float teeth = r + 0.012 * sign(sin(a * 24.0 + time * 0.8)); v += 0.6 * line(teeth - 0.5, 0.007);
        v += hand(p, minutes, 0.84, 0.03) + hand(p, hours, 0.56, 0.042) + (1.0 - smoothstep(0.05, 0.06, r));
        v = min(v, 1.0);
        float light = v + 0.09 + 0.3 * exp(-abs(r - 0.95) * 20.0);
        gl_FragColor = vec4(mix(color, vec3(1.0), 0.15 * v) * light * strength, 1.0);
        #include <colorspace_fragment>
      }`,
  });
};

/** A funnel of wind that gets wider on the way up. It is `tall` metres high. */
export function funnel(color: ColorRepresentation, foot: number, top: number, tall: number, spin: number): Piece {
  const shape = new CylinderGeometry(1, 1, 1, 56, 24, true).translate(0, 0.5, 0);
  const place = shape.getAttribute('position');
  for (let i = 0; i < place.count; i++) {
    const up = place.getY(i);
    const wide = mix(foot, top, up ** 1.6);
    place.setXYZ(i, place.getX(i) * wide, up * tall, place.getZ(i) * wide);
  }
  return new Piece(shape, {
    color,
    uniforms: { spin: { value: spin } },
    fragment: `${HEAD} uniform float spin; ${NOISE}
      void main() {
        float a = vUv.x * 6.2831853 + vUv.y * 3.4 - time * spin;
        float n = layers(vec3(cos(a) * 2.2, sin(a) * 2.2, vUv.y * 7.0 - time * 1.4));
        float streak = smoothstep(0.52, 0.6, n) * 0.55 + smoothstep(0.66, 0.7, n) * 0.6 + 0.05;
        float ends = smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.55, vUv.y);
        gl_FragColor = vec4(mix(color, vec3(1.0), 0.35 * smoothstep(0.62, 0.72, n)) * streak * ends * strength * smoothstep(3.0, 13.0, vFar), 1.0);
        #include <colorspace_fragment>
      }`,
  }, 7);
}

/** Cracks in the ground with something glowing in them, 1 m in radius. */
export const crater = (color: ColorRepresentation) =>
  new Piece(new PlaneGeometry(2, 2).rotateX(-Math.PI / 2), {
    color,
    uniforms: { reveal: { value: 1 } },
    fragment: `${HEAD} uniform float reveal;
      vec2 toss(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5); }
      void main() {
        vec2 p = (vUv - 0.5) * 2.0; float r = length(p); vec2 q = p * (5.0 + 3.0 * (1.0 - r)); vec2 cell = floor(q), at = fract(q);
        float one = 8.0, two = 8.0;
        for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
          vec2 n = vec2(float(i), float(j)); float far = length(n + toss(cell + n) - at);
          if (far < one) { two = one; one = far; } else two = min(two, far);
        }
        float gap = two - one; float open = 0.16 * (1.0 - r) + 0.01;
        float light = (1.0 - smoothstep(open * 0.35, open, gap)) + 0.35 * exp(-gap * 7.0) * (1.0 - r);
        float shown = smoothstep(reveal, reveal - 0.15, r) * smoothstep(1.0, 0.7, r);
        gl_FragColor = vec4(mix(color, vec3(1.0, 0.95, 0.7), (1.0 - smoothstep(0.0, open * 0.4, gap)) * 0.8) * light * shown * strength, 1.0);
        #include <colorspace_fragment>
      }`,
  });

/** A bright band across the whole view, which opens into a dark sky full of stars. `open` is half as tall as the gap, in metres. */
export const skyCut = (color: ColorRepresentation) =>
  new Piece(new PlaneGeometry(1, 1), {
    color,
    uniforms: { open: { value: 0 }, sweep: { value: 0 } },
    vertex: `uniform float open; varying vec2 vUv; varying float vHalf;
      void main() {
        vUv = uv; vec4 middle = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vHalf = open + 3.0; float lean = 0.09; vec2 at = vec2(position.x * 260.0, position.y * 2.0 * vHalf);
        middle.xy += mat2(cos(lean), sin(lean), -sin(lean), cos(lean)) * at;
        gl_Position = projectionMatrix * middle;
      }`,
    fragment: `varying vec2 vUv; varying float vHalf; uniform float time, strength, sweep, open; uniform vec3 color; ${NOISE}
      void main() {
        float shown = smoothstep(vUv.x - 0.08, vUv.x, sweep * 1.08);
        float up = abs(vUv.y - 0.5) * 2.0; float taper = pow(sin(3.14159 * vUv.x), 0.5);
        float gap = abs(up * vHalf - open * taper);
        float rim = (exp(-gap * 6.0) * 1.6 + exp(-gap * 1.5) * 0.45) * smoothstep(1.0, 0.7, up);
        float inside = step(up * vHalf, open * taper);
        gl_FragColor = vec4((mix(color, vec3(1.0), clamp(rim - 0.6, 0.0, 1.0)) * rim + inside * color * 0.12) * shown * strength * taper, 1.0);
        #include <colorspace_fragment>
      }`,
  }, 10);

/** Pieces of rock, or of anything else, that each find their own way. */
export class Chunks {
  readonly mesh: InstancedMesh;

  constructor(readonly count: number, color: number, glow = 0, shape: BufferGeometry = new DodecahedronGeometry(1, 0)) {
    this.mesh = new InstancedMesh(shape, new MeshLambertMaterial({ color, emissive: glow, flatShading: true }), count);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** `place` says where each is, how big, and how far it has turned. A size of 0 hides it. */
  draw(shown: boolean, place: (index: number) => { at: Vector3; size: number | Vector3; turn: number }): void {
    this.mesh.visible = shown;
    if (!shown) return;
    const axis = new Vector3();
    for (let i = 0; i < this.count; i++) {
      const { at, size, turn } = place(i);
      axis.set(Math.sin(i * 7.1), Math.cos(i * 3.3), Math.sin(i * 1.7)).normalize();
      const scale = typeof size === 'number' ? new Vector3(size, size, size) : size;
      this.mesh.setMatrixAt(i, new Matrix4().compose(at, new Quaternion().setFromAxisAngle(axis, turn), scale));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** A mountain torn out of the ground, with its tip down. */
export function mountain(): Mesh {
  const shape = new ConeGeometry(7, 13, 11, 6);
  const place = shape.getAttribute('position');
  for (let i = 0; i < place.count; i++) {
    const [x, y, z] = [place.getX(i), place.getY(i), place.getZ(i)];
    const rough = (seed: number) => Math.sin(x * 1.7 + y * 2.3 + z * 3.1 + seed * 5) * 0.75;
    place.setXYZ(i, x + rough(1), y + rough(2), z + rough(3));
  }
  const flat = shape.rotateX(Math.PI).toNonIndexed();
  flat.computeVertexNormals();
  const colors: number[] = [];
  const paint = new Color();
  for (let i = 0; i < flat.getAttribute('position').count; i++) {
    const corner = i - (i % 3);
    const up = flat.getAttribute('position').getY(corner);
    paint.set(up > 5.2 ? 0x6fae4e : corner % 2 ? 0x7d6c5d : 0x6a5b50);
    colors.push(paint.r, paint.g, paint.b);
  }
  flat.setAttribute('color', new Float32BufferAttribute(colors, 3));
  const mesh = new Mesh(flat, new MeshLambertMaterial({ vertexColors: true, flatShading: true, emissive: 0x000000 }));
  mesh.castShadow = true;
  mesh.visible = false;
  return mesh;
}

/** From 0 to 1 and back, over four moments. */
export const swell = (at: number, from: number, full: number, until: number, gone: number) =>
  Math.min(clamp01((at - from) / (full - from)), clamp01((gone - at) / (gone - until)));

/** How far something is on its way between two moments, from 0 to 1. */
export const portionOf = (at: number, from: number, to: number) => clamp01((at - from) / (to - from));

/** Puts a part somewhere, at some size. */
export function put<T extends Object3D>(part: T, x: number, y: number, z: number, size = 1): T {
  part.position.set(x, y, z);
  part.scale.setScalar(Math.max(0.0001, size));
  return part;
}
