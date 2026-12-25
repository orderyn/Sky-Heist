import {
  BackSide,
  BoxGeometry,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Points,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mix } from '../math';
import { scatter } from '../random';
import { radians } from '../tuning';
import type { Mood } from './mood';
import { Sculpture } from './sculpt';

/** Where the sun stands. */
export const SUN = new Vector3(16, 24, 13);
/** How fast the clouds go round, in radians a second. */
const DRIFT = 0.006;

const UP = new Vector3(0, 1, 0);

/** The dome of the sky is this big. It moves along with the camera, so nobody ever gets closer to it. */
const DOME = 700;

/** The sky, with islands and clouds all the way round the land. */
export class Sky {
  readonly group = new Group();
  private readonly heavens = new Group();
  private readonly dome: ShaderMaterial;
  private readonly cloud: ShaderMaterial;
  private readonly star: ShaderMaterial;
  private readonly clouds = new Group();
  private readonly puffs = { full: cloudShape(2), simple: cloudShape(1) };

  constructor(mood: Mood) {
    const random = scatter(11);
    const around = (index: number, count: number, near: number, far: number) => {
      const angle = ((index + random() * 0.7) / count) * Math.PI * 2;
      const distance = mix(near, far, random());
      return { x: Math.cos(angle) * distance, z: Math.sin(angle) * distance };
    };

    this.dome = new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      uniforms: {
        ...uniformsOf(mood, ['top', 'middle', 'horizon', 'below', 'glow']),
        sun: { value: SUN.clone().normalize() },
      },
      vertexShader: `varying vec3 vAt;
        void main() { vAt = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec3 vAt;
        uniform vec3 top, middle, horizon, below, glow, sun;
        void main() {
          vec3 at = normalize(vAt);
          vec3 above = mix(horizon, mix(middle, top, smoothstep(0.12, 0.75, at.y)), smoothstep(-0.02, 0.3, at.y));
          vec3 color = at.y > 0.0 ? above : mix(above, below, smoothstep(0.0, -0.4, at.y));
          float near = max(dot(at, sun), 0.0);
          color += glow * (0.9 * smoothstep(0.9985, 0.9992, near) + 0.35 * pow(near, 60.0) + 0.22 * pow(near, 7.0));
          gl_FragColor = vec4(color, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    const dome = new Mesh(new SphereGeometry(DOME, 24, 24), this.dome);
    // Last of all, so that only what still shows of it has to be worked out.
    dome.renderOrder = 100;
    this.heavens.add(dome);
    this.group.add(this.heavens);

    this.star = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { strength: { value: mood.stars } },
      vertexShader: `attribute float size; varying float vSize;
        void main() { vSize = size; gl_PointSize = 1.5 + 2.5 * size; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying float vSize; uniform float strength;
        void main() { float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(1.0, 0.95, 0.9, strength * (0.35 + 0.65 * vSize) * smoothstep(0.5, 0.1, d)); }`,
    });
    const stars = new BufferGeometry();
    const places = Array.from({ length: 260 }, () => {
      const [angle, up] = [random() * Math.PI * 2, 0.16 + 0.84 * random()];
      const out = Math.sqrt(1 - up * up);
      return [Math.cos(angle) * out, up, Math.sin(angle) * out].map((part) => part * DOME * 0.95);
    });
    stars.setAttribute('position', new Float32BufferAttribute(places.flat(), 3));
    stars.setAttribute('size', new Float32BufferAttribute(places.map(() => random() ** 3), 1));
    const points = new Points(stars, this.star);
    points.renderOrder = -1;
    this.heavens.add(points);

    const rock = new MeshLambertMaterial({ vertexColors: true });
    [ruinIsland(), pineIsland()].forEach((shape, kind) => {
      const COUNT = 8;
      const islands = new InstancedMesh(shape, rock, COUNT);
      for (let i = 0; i < COUNT; i++) {
        const { x, z } = around(i * 2 + kind, COUNT * 2, 265, 420);
        const size = mix(14, 30, random());
        const turn = new Quaternion().setFromAxisAngle(UP, random() * 6);
        const at = new Vector3(x, mix(-45, 60, random()), z);
        islands.setMatrixAt(i, new Matrix4().compose(at, turn, new Vector3(size, size, size)));
      }
      this.group.add(islands);
    });

    this.cloud = new ShaderMaterial({
      uniforms: uniformsOf(mood, ['cloudTop', 'cloudFoot', 'haze']),
      vertexShader: `varying float vUp, vFar;
        void main() {
          vec4 at = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vUp = normalize(mat3(instanceMatrix) * normal).y;
          vec4 seen = viewMatrix * at;
          vFar = smoothstep(120.0, 560.0, -seen.z);
          gl_Position = projectionMatrix * seen;
        }`,
      fragmentShader: `varying float vUp, vFar;
        uniform vec3 cloudTop, cloudFoot, haze;
        void main() {
          vec3 color = mix(cloudFoot, cloudTop, smoothstep(-0.5, 0.75, vUp));
          gl_FragColor = vec4(mix(color, haze, vFar * 0.75), 1.0);
          #include <colorspace_fragment>
        }`,
    });
    const LOW = 54;
    const puffs = new InstancedMesh(this.puffs.full, this.cloud, LOW + 14);
    for (let i = 0; i < LOW + 14; i++) {
      const isLow = i < LOW;
      const { x, z } = isLow ? around(i, LOW, 150, 430) : around(i - LOW, 14, 170, 460);
      const size = isLow ? mix(18, 42, random()) : mix(14, 30, random());
      const at = new Vector3(x, isLow ? mix(-120, -62, random()) : mix(75, 150, random()), z);
      const turn = new Quaternion().setFromAxisAngle(UP, random() * 6);
      puffs.setMatrixAt(i, new Matrix4().compose(at, turn, new Vector3(size * 1.3, size * 0.55, size)));
    }
    this.clouds.add(puffs);
    this.group.add(this.clouds);
  }

  simplify(isSimple: boolean): void {
    (this.clouds.children[0] as InstancedMesh).geometry = isSimple ? this.puffs.simple : this.puffs.full;
  }

  /** `eye` is where the camera is, as seen from the village. */
  draw({ stars }: Mood, eye: Vector3, elapsed: number): void {
    this.heavens.position.copy(eye);
    this.star.uniforms.strength!.value = stars;
    this.clouds.rotation.y += DRIFT * elapsed;
  }
}

/** Uniforms that follow a mood by themselves, because they are its own colors. */
const uniformsOf = (mood: Mood, names: (keyof Mood)[]) =>
  Object.fromEntries(names.map((name) => [name, { value: mood[name] }]));

/** Round lumps that lie next to each other on a flat foot. */
function cloudShape(detail: number): BufferGeometry {
  const lumps: [x: number, y: number, z: number, size: number][] = [
    [0, 0.1, 0, 0.62],
    [0.7, -0.02, 0.12, 0.44],
    [-0.72, 0, -0.1, 0.48],
    [0.22, -0.05, 0.52, 0.42],
    [-0.3, -0.03, -0.5, 0.4],
    [1.15, -0.12, -0.08, 0.26],
    [-1.18, -0.1, 0.14, 0.28],
  ];
  return mergeGeometries(
    lumps.map(([x, y, z, size]) => {
      const ball = new IcosahedronGeometry(size, detail).translate(x, y, z);
      const at = ball.getAttribute('position');
      for (let i = 0; i < at.count; i++) if (at.getY(i) < -0.2) at.setY(i, -0.2 + (at.getY(i) + 0.2) * 0.25);
      return ball;
    }),
  );
}

const GRASS = 0x86c678;
const EARTH = 0x8d7561;
const ROCK = 0x776a60;
const RUIN = 0xb9b2a4;

/** A lump of rock with grass on top, 1 m in radius. */
function islandShape(): Sculpture {
  return new Sculpture()
    .add(new CylinderGeometry(1, 0.94, 0.2, 9), GRASS, { at: [0, -0.08, 0], rough: 0.05 })
    .add(new CylinderGeometry(0.93, 0.62, 0.6, 9, 2), EARTH, { at: [0, -0.46, 0], rough: 0.08, shade: 0.2 })
    .add(new ConeGeometry(0.66, 1.25, 7, 3).rotateX(Math.PI), ROCK, { at: [0, -1.32, 0], rough: 0.09, shade: 0.35 })
    .add(new ConeGeometry(0.3, 0.8, 6, 2).rotateX(Math.PI), ROCK, { at: [0.42, -0.95, 0.24], rough: 0.05, shade: 0.35 });
}

/** One with what is left of a temple. */
function ruinIsland(): BufferGeometry {
  const shape = islandShape();
  const tall = [0.62, 0.62, 0.34, 0.5, 0.2];
  tall.forEach((height, i) => {
    const angle = radians(i * 72);
    const [x, z] = [Math.cos(angle) * 0.5, Math.sin(angle) * 0.5];
    shape.add(new CylinderGeometry(0.055, 0.065, height, 6), RUIN, { at: [x, height / 2, z], shade: 0.25 });
    shape.add(new BoxGeometry(0.17, 0.05, 0.17), RUIN, { at: [x, 0.03, z] });
  });
  // One stone still lies across the two tallest.
  const [a, b] = [radians(0), radians(72)];
  const middle: [number, number, number] = [(Math.cos(a) + Math.cos(b)) / 4, 0.66, (Math.sin(a) + Math.sin(b)) / 4];
  shape.add(new BoxGeometry(0.14, 0.09, 0.8), RUIN, { at: middle, turn: [0, 36, 0], moss: GRASS });
  shape.add(new BoxGeometry(0.2, 0.12, 0.34), RUIN, { at: [-0.05, 0.05, -0.05], turn: [8, 30, 12], moss: GRASS });
  return shape.build();
}

/** One with a few trees. */
function pineIsland(): BufferGeometry {
  const shape = islandShape();
  const trees: [x: number, z: number, size: number][] = [[0.1, 0.12, 1], [-0.42, 0.3, 0.72], [0.5, -0.34, 0.8], [-0.2, -0.5, 0.6]];
  for (const [x, z, size] of trees) {
    shape.add(new CylinderGeometry(0.04, 0.05, 0.2, 5), 0x6b4a35, { at: [x, 0.08 * size, z], scale: size });
    for (const [up, wide] of [[0.3, 0.24], [0.5, 0.18], [0.68, 0.12]] as const) {
      shape.add(new ConeGeometry(wide, 0.3, 7), 0x4f9a5c, { at: [x, up * size, z], scale: size, shade: 0.3, rough: 0.02 });
    }
  }
  return shape.add(new IcosahedronGeometry(0.13, 0), ROCK, { at: [0.35, 0.05, 0.4], moss: GRASS }).build();
}
