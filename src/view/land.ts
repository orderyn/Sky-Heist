import {
  BufferGeometry,
  CircleGeometry,
  Color,
  DataTexture,
  Float32BufferAttribute,
  FloatType,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  Mesh,
  MeshLambertMaterial,
  type Object3D,
  RedFormat,
  RGBAFormat,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp01, mix } from '../math';
import { scatter } from '../random';
import { apart, type Point } from '../sim/arena';
import {
  CAMPS,
  CLEARING,
  coastAt,
  gapToRoad,
  gapToWater,
  heightOfPoint,
  inland,
  LAKE,
  landAt,
  NET,
  NET_HALF,
  RIVER,
  rolling,
  WATER,
} from '../sim/world';

const TAU = Math.PI * 2;
/** The marks cover this much of the world to each side of the village, in metres, with this many pixels. */
const MARKS_REACH = NET * NET_HALF;
const MARKS_SIZE = 512;
/** How much of each gap the marks can tell, in metres. */
const ROAD_FAR = 10;
const WATER_FAR = 12;

/** Camps are trodden down like a road, which also keeps the grass out of them. */
const gapToCamp = (at: Point) => Math.max(0, Math.min(...CAMPS.map((camp) => apart(camp, at))) - (CLEARING - 2.8));

/** What the graphics card has to know of the land: how high it is, and where the roads and the water are. */
function landMaps() {
  const width = 2 * NET_HALF + 1;
  const heights = new Float32Array(width * width);
  for (let j = 0; j < width; j++) {
    for (let i = 0; i < width; i++) heights[j * width + i] = heightOfPoint(i - NET_HALF, j - NET_HALF);
  }
  const marks = new Uint8Array(MARKS_SIZE * MARKS_SIZE * 4);
  for (let j = 0; j < MARKS_SIZE; j++) {
    for (let i = 0; i < MARKS_SIZE; i++) {
      const at = { x: ((i + 0.5) / MARKS_SIZE - 0.5) * 2 * MARKS_REACH, z: ((j + 0.5) / MARKS_SIZE - 0.5) * 2 * MARKS_REACH };
      const isLand = inland(at.x, at.z) > -4;
      const road = isLand ? clamp01(Math.min(gapToRoad(at), gapToCamp(at)) / ROAD_FAR) : 1;
      const water = isLand ? clamp01(gapToWater(at) / WATER_FAR / 2 + 0.5) : 1;
      const wood = rolling(at.x, at.z, 34, 7);
      const spots = 0.6 * rolling(at.x, at.z, 11, 21) + 0.4 * rolling(at.x, at.z, 4.5, 22);
      marks.set([road, water, wood, spots].map((value) => Math.round(value * 255)), (j * MARKS_SIZE + i) * 4);
    }
  }
  const heightMap = new DataTexture(heights, width, width, RedFormat, FloatType);
  const markMap = new DataTexture(marks, MARKS_SIZE, MARKS_SIZE, RGBAFormat);
  markMap.minFilter = markMap.magFilter = LinearFilter;
  heightMap.needsUpdate = markMap.needsUpdate = true;
  return { heights: { value: heightMap }, marks: { value: markMap } };
}

const number = (value: number) => value.toFixed(4);

/** How the shaders read the maps. The colors are the same for the ground and for the grass on it. */
const READ_MARKS = `uniform sampler2D marks;
  vec4 marksAt(vec2 at) { return texture2D(marks, at / ${number(2 * MARKS_REACH)} + 0.5); }
  float roadGap(vec4 m) { return m.r * ${number(ROAD_FAR)}; }
  float waterGap(vec4 m) { return (m.g - 0.5) * ${number(2 * WATER_FAR)}; }
  vec3 meadow(vec4 m, float height) {
    vec3 green = mix(vec3(0.215, 0.52, 0.105), vec3(0.115, 0.37, 0.085), smoothstep(0.4, 0.62, m.b));
    green = mix(green, vec3(0.42, 0.6, 0.13), 0.55 * smoothstep(0.45, 0.8, m.a));
    return mix(green, vec3(0.5, 0.6, 0.2), 0.45 * smoothstep(4.0, 13.0, height));
  }`;
const READ_HEIGHTS = `uniform highp sampler2D heights;
  float pointOf(ivec2 at) { return texelFetch(heights, clamp(at + ${NET_HALF}, 0, ${2 * NET_HALF}), 0).r; }
  vec3 landOf(vec2 at) {
    vec2 square = at / ${number(NET)};
    ivec2 corner = ivec2(floor(square));
    vec2 f = fract(square);
    float a = pointOf(corner), b = pointOf(corner + ivec2(1, 0)), c = pointOf(corner + ivec2(0, 1)), d = pointOf(corner + ivec2(1, 1));
    vec2 slope = f.x + f.y <= 1.0 ? vec2(b - a, c - a) : vec2(d - c, d - b);
    float up = f.x + f.y <= 1.0 ? a + slope.x * f.x + slope.y * f.y : d - slope.x * (1.0 - f.x) - slope.y * (1.0 - f.y);
    return vec3(up, slope / ${number(NET)});
  }`;

/** The top of the land. Points past the coast are pulled back to it. */
function topShape(): BufferGeometry {
  const width = 2 * NET_HALF + 1;
  const places: number[] = [];
  const kept: boolean[] = [];
  for (let j = -NET_HALF; j <= NET_HALF; j++) {
    for (let i = -NET_HALF; i <= NET_HALF; i++) {
      let [x, z] = [i * NET, j * NET];
      const isIn = inland(x, z) > 0;
      kept.push(isIn);
      if (!isIn) {
        const angle = Math.atan2(z, x);
        const far = coastAt(angle);
        [x, z] = [Math.cos(angle) * far, Math.sin(angle) * far];
      }
      places.push(x, isIn ? heightOfPoint(i, j) : landAt(x, z), z);
    }
  }
  const faces: number[] = [];
  for (let j = 0; j < width - 1; j++) {
    for (let i = 0; i < width - 1; i++) {
      const [a, b, c, d] = [j * width + i, j * width + i + 1, (j + 1) * width + i, (j + 1) * width + i + 1] as const;
      if (![a, b, c, d].some((point) => kept[point])) continue;
      faces.push(a, c, b, b, c, d);
    }
  }
  const shape = new BufferGeometry();
  shape.setAttribute('position', new Float32BufferAttribute(places, 3));
  shape.setIndex(faces);
  shape.computeVertexNormals();
  return shape;
}

/** The rock under the land, which gets narrower on the way down. */
function cliffShape(): BufferGeometry {
  const AROUND = 260;
  const levels: [down: number, inward: number, rough: number, color: number][] = [
    [0.04, 0, 0, 0x7fbf58],
    [0.9, -0.004, 0.2, 0x7a9a4c],
    [1.1, 0.004, 0.2, 0xa58462],
    [5, 0.012, 1, 0x97765a],
    [12, 0.035, 2.2, 0x86705f],
    [22, 0.12, 4, 0x776a62],
    [36, 0.3, 6, 0x6a6162],
    [54, 0.55, 7, 0x5d575e],
    [76, 0.8, 6, 0x524f59],
    [98, 1, 0, 0x4a4954],
  ];
  const noise = (angle: number, level: number) =>
    rolling(Math.cos(angle) * 60 + 200, Math.sin(angle) * 60 + 90 * level, 7, 31) - 0.5 + (rolling(Math.cos(angle) * 60 + 200, Math.sin(angle) * 60 + 90 * level, 21, 32) - 0.5);
  const point = (step: number, level: number) => {
    const angle = (step / AROUND) * TAU;
    const [down, inward, rough] = levels[level]!;
    const coast = coastAt(angle);
    const far = coast * (1 - inward) + noise(angle, level) * rough * 2 + (level === 0 ? 0.12 : 0.05);
    const top = landAt(Math.cos(angle) * coast, Math.sin(angle) * coast);
    return [Math.cos(angle) * far, (level < 3 ? top : 0) - down - Math.abs(noise(angle, level + 40)) * rough, Math.sin(angle) * far];
  };
  const places: number[] = [];
  const colors: number[] = [];
  const paint = new Color();
  for (let level = 0; level < levels.length - 1; level++) {
    for (let step = 0; step < AROUND; step++) {
      const [a, b] = [point(step, level), point((step + 1) % AROUND, level)];
      const [c, d] = [point(step, level + 1), point((step + 1) % AROUND, level + 1)];
      const shade = 0.88 + 0.24 * rolling(step * 3.7, level * 11.3, 1.9, 33);
      for (const triangle of [[a, b, c], [b, d, c]]) {
        places.push(...triangle.flat());
        paint.set(levels[level]![3]).multiplyScalar(shade);
        for (let i = 0; i < 3; i++) colors.push(paint.r, paint.g, paint.b);
      }
    }
  }
  const shape = new BufferGeometry();
  shape.setAttribute('position', new Float32BufferAttribute(places, 3));
  shape.setAttribute('color', new Float32BufferAttribute(colors, 3));
  shape.computeVertexNormals();
  return shape;
}

/** The lake, the river, and where it falls over the edge. `flow` runs from 0 to 1 and beyond along the water. */
function waterShape(): BufferGeometry {
  const lake = new CircleGeometry(LAKE.radius + 6, 40).rotateX(-Math.PI / 2).translate(LAKE.x, WATER, LAKE.z);
  lake.deleteAttribute('uv');
  lake.setAttribute('flow', new Float32BufferAttribute(new Float32Array(lake.getAttribute('position').count * 2), 2));
  const HALF = 5.4;
  const places: number[] = [];
  const flows: number[] = [];
  const faces: number[] = [];
  // Down the river to the coast, then over the edge.
  const [from, to] = [RIVER.at(-2)!, RIVER.at(-1)!];
  const line: { x: number; y: number; z: number; half: number }[] = [];
  for (const [i, start] of RIVER.slice(0, -1).entries()) {
    const end = RIVER[i + 1]!;
    for (let step = 0; step < 8; step++) {
      const at = { x: mix(start.x, end.x, step / 8), z: mix(start.z, end.z, step / 8) };
      if (inland(at.x, at.z) > 0.2) line.push({ ...at, y: WATER, half: HALF });
    }
  }
  const way = { x: to.x - from.x, z: to.z - from.z };
  const length = Math.hypot(way.x, way.z);
  const lip = { ...line.at(-1)! };
  while (inland(lip.x, lip.z) > -0.3) {
    lip.x += (way.x / length) * 0.2;
    lip.z += (way.z / length) * 0.2;
  }
  line.push({ ...lip, half: 4 });
  for (const [out, down, half] of [[0.7, 0.5, 3.8], [1.4, 2.5, 3.7], [2, 7, 3.8], [2.5, 16, 4.2], [2.8, 32, 4.8], [3, 60, 5.6]] as const) {
    line.push({ x: lip.x + (way.x / length) * out, y: WATER - down, z: lip.z + (way.z / length) * out, half });
  }
  let along = 0;
  for (const [i, { x, y, z, half }] of line.entries()) {
    const [last, next] = [line[Math.max(0, i - 1)]!, line[Math.min(line.length - 1, i + 1)]!];
    const turn = Math.atan2(next.z - last.z, next.x - last.x);
    if (i > 0) along += Math.hypot(x - last.x, y - last.y, z - last.z);
    for (const side of [-1, 1]) {
      places.push(x - Math.sin(turn) * half * side, y, z + Math.cos(turn) * half * side);
      flows.push(along + 0.01, side);
    }
    if (i > 0) faces.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
  }
  const river = new BufferGeometry();
  river.setAttribute('position', new Float32BufferAttribute(places, 3));
  river.setAttribute('flow', new Float32BufferAttribute(flows, 2));
  river.setIndex(faces);
  river.computeVertexNormals();
  return mergeGeometries([lake, river]);
}

/** What gives a material the fog of the scene. */
const fogged = (uniforms: ShaderMaterial['uniforms']) => ({ ...UniformsUtils.clone(UniformsLib.fog), ...uniforms });

/** Blades that stand in an endless field: every tuft jumps ahead as soon as the player leaves it behind. */
function field(count: number, across: number, tuft: BufferGeometry, seed: number): InstancedBufferGeometry {
  const random = scatter(seed);
  const shape = new InstancedBufferGeometry();
  for (const [name, attribute] of Object.entries(tuft.attributes)) shape.setAttribute(name, attribute);
  shape.instanceCount = count;
  // More of them close to the middle would jump, so they are spread evenly.
  const spots = Array.from({ length: count }, () => [random() * across, random() * across, random(), random()]);
  shape.setAttribute('spot', new InstancedBufferAttribute(new Float32Array(spots.flat()), 4));
  return shape;
}

function tuftShape(blades: number, tall: number): BufferGeometry {
  const random = scatter(91);
  const places: number[] = [];
  const shades: number[] = [];
  for (let i = 0; i < blades; i++) {
    const [angle, out] = [random() * TAU, 0.2 * random()];
    const [x, z] = [Math.cos(angle) * out, Math.sin(angle) * out];
    const [turn, height, lean] = [random() * TAU, tall * mix(0.55, 1.1, random()), 0.16 * random()];
    const [dx, dz] = [Math.cos(turn) * 0.036, Math.sin(turn) * 0.036];
    places.push(x - dx, 0, z - dz, x + dx, 0, z + dz, x + dz * lean * 30, height, z - dx * lean * 30);
    shades.push(0, 0, 1);
  }
  const shape = new BufferGeometry();
  shape.setAttribute('position', new Float32BufferAttribute(places, 3));
  shape.setAttribute('normal', new Float32BufferAttribute(places.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  shape.setAttribute('shade', new Float32BufferAttribute(shades, 1));
  return shape;
}

/** A stem with a flat blossom. `shade` is 2 on the petals and 3 in their middle. */
function flowerShape(): BufferGeometry {
  const places: number[] = [];
  const shades: number[] = [];
  const TALL = 0.42;
  places.push(-0.012, 0, 0, 0.012, 0, 0, 0, TALL, 0);
  shades.push(0, 0, 0.6);
  for (let i = 0; i < 5; i++) {
    const [a, b] = [(i / 5) * TAU, ((i + 0.86) / 5) * TAU];
    places.push(0, TALL, 0, Math.cos(a) * 0.12, TALL + 0.05, Math.sin(a) * 0.12, Math.cos(b) * 0.12, TALL + 0.05, Math.sin(b) * 0.12);
    shades.push(3, 2, 2);
  }
  const shape = new BufferGeometry();
  shape.setAttribute('position', new Float32BufferAttribute(places, 3));
  shape.setAttribute('normal', new Float32BufferAttribute(places.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  shape.setAttribute('shade', new Float32BufferAttribute(shades, 1));
  return shape;
}

/** `few` is for a simpler picture. */
const GRASS = { count: 26000, few: 10000, across: 62 };
const FLOWERS = { count: 4200, few: 2000, across: 76 };

/** The land between the arenas, without what stands on it. It is in the world's own coordinates. */
export class Land {
  readonly group = new Group();
  private readonly time = { value: 0 };
  private readonly fields: { shape: InstancedBufferGeometry; count: number; few: number }[] = [];
  /** Where the grass grows around. */
  private readonly eye = { value: [0, 0] };

  constructor() {
    const maps = landMaps();
    const top = new Mesh(topShape(), this.groundPaint(maps));
    top.receiveShadow = true;
    const cliff = new Mesh(cliffShape(), new MeshLambertMaterial({ vertexColors: true }));
    const water = new Mesh(waterShape(), this.waterPaint(maps));
    water.renderOrder = 1;
    const tufts = field(GRASS.count, GRASS.across, tuftShape(6, 0.42), 61);
    const blossoms = field(FLOWERS.count, FLOWERS.across, flowerShape(), 67);
    this.fields.push({ shape: tufts, ...GRASS }, { shape: blossoms, ...FLOWERS });
    const grass = new Mesh(tufts, this.fieldPaint(maps, GRASS.across, false));
    const flowers = new Mesh(blossoms, this.fieldPaint(maps, FLOWERS.across, true));
    for (const mesh of [grass, flowers]) {
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
    }
    this.group.add(top, cliff, water, grass, flowers);
    for (const mesh of this.group.children as Object3D[]) mesh.matrixAutoUpdate = false;
  }

  simplify(isSimple: boolean): void {
    for (const { shape, count, few } of this.fields) shape.instanceCount = isSimple ? few : count;
  }

  /** `eye` is where the player is in the world. */
  draw({ x, z }: Point, elapsed: number): void {
    this.time.value += elapsed;
    this.eye.value = [x, z];
  }

  private groundPaint(maps: ReturnType<typeof landMaps>): MeshLambertMaterial {
    const material = new MeshLambertMaterial();
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { marks: maps.marks });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vAt; varying float vSteep;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position; vSteep = 1.0 - normal.y;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vAt; varying float vSteep;\n${READ_MARKS}`)
        .replace(
          '#include <color_fragment>',
          `vec4 m = marksAt(vAt.xz);
          vec3 paint = meadow(m, vAt.y);
          float ragged = (m.a - 0.5) * 1.5;
          paint = mix(paint, vec3(0.33, 0.27, 0.2), smoothstep(0.2, 0.36, vSteep + 0.08 * ragged));
          // Trodden earth, lighter in the middle, with two ruts.
          float road = roadGap(m) + ragged * 0.7;
          vec3 earth = mix(vec3(0.55, 0.39, 0.22), vec3(0.42, 0.28, 0.15), smoothstep(0.3, 1.9, road));
          earth *= 1.0 - 0.13 * smoothstep(0.22, 0.0, abs(roadGap(m) - 0.75));
          paint = mix(earth, paint, smoothstep(1.7, 2.15, road));
          // Stones around the well.
          float middle = length(vAt.xz);
          vec2 cell = vec2(atan(vAt.z, vAt.x) * floor(middle / 0.75) * 1.25, middle / 0.75);
          vec2 edge = abs(fract(cell) - 0.5);
          float number = fract(sin(dot(floor(cell), vec2(12.98, 78.23))) * 43758.5);
          vec3 stone = mix(vec3(0.42, 0.4, 0.36), vec3(0.58, 0.55, 0.48), number) * (1.0 - 0.45 * smoothstep(0.38, 0.47, max(edge.x, edge.y)));
          paint = mix(stone, paint, smoothstep(9.0, 9.6, middle + ragged));
          float shore = waterGap(m) + ragged * 0.6;
          paint = mix(vec3(0.72, 0.6, 0.38), paint, smoothstep(0.9, 2.0, shore));
          paint = mix(vec3(0.16, 0.3, 0.3), paint, smoothstep(-1.6, 0.4, shore));
          diffuseColor.rgb = paint;`,
        );
    };
    return material;
  }

  private fieldPaint(maps: ReturnType<typeof landMaps>, across: number, blooms: boolean): MeshLambertMaterial {
    const material = new MeshLambertMaterial({ side: 2 });
    const { time, eye } = this;
    material.customProgramCacheKey = () => `field ${blooms}`;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, maps, { time, eye });
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec4 spot; attribute float shade;
          uniform float time; uniform vec2 eye;
          varying vec3 vPaint;
          ${READ_MARKS}
          ${READ_HEIGHTS}
          vec2 rootOf() { return eye + mod(spot.xy - eye, ${number(across)}) - ${number(across / 2)}; }`,
        )
        .replace(
          '#include <beginnormal_vertex>',
          `vec2 root = rootOf();
          vec3 land = landOf(root);
          vec3 objectNormal = normalize(vec3(-land.y, 1.0, -land.z));`,
        )
        .replace(
          '#include <begin_vertex>',
          `vec4 m = marksAt(root);
          float gone = length(root - eye) / ${number(across / 2)};
          float size = 1.0 - smoothstep(0.7, 1.0, gone);
          size *= step(2.0, roadGap(m) + (m.a - 0.5) * 1.5) * step(1.4, waterGap(m)) * step(10.0, length(root)) * step(length(land.yz), 0.72);
          size *= step(0.004, abs(land.x) + abs(land.y) + abs(land.z) + step(length(root), 118.0));
          ${blooms ? 'size *= step(0.5 + 0.35 * spot.w, m.a) * (0.8 + 0.5 * spot.z);' : 'size *= (0.55 + 0.75 * spot.z) * mix(0.75, 1.25, m.a);'}
          float turn = spot.w * 6.2832;
          vec3 blade = position * size;
          blade.xz = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * blade.xz;
          float gust = sin(time * 1.5 + root.x * 0.22 + root.y * 0.17) + 0.5 * sin(time * 3.1 + root.x * 0.7);
          blade.xz += vec2(0.16, 0.09) * gust * position.y * size;
          vec3 transformed = vec3(root.x, land.x - 0.02, root.y) + blade;
          vec3 base = meadow(m, land.x);
          vPaint = mix(base * 0.92, base * 1.45 + vec3(0.03, 0.05, 0.0), min(shade, 1.0));
          ${
            blooms
              ? `vec3 petals = spot.z < 0.34 ? vec3(0.9, 0.07, 0.06) : spot.z < 0.6 ? vec3(0.12, 0.2, 0.95) : spot.z < 0.82 ? vec3(1.0, 0.95, 0.9) : vec3(1.0, 0.62, 0.05);
          if (shade > 1.5) vPaint = shade > 2.5 ? vec3(1.0, 0.8, 0.2) : petals;`
              : ''
          }`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vPaint;')
        .replace('#include <color_fragment>', 'diffuseColor.rgb = vPaint;')
        // Both sides are lit like the ground, so that nothing flickers.
        .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;');
    };
    return material;
  }

  private waterPaint(maps: ReturnType<typeof landMaps>): ShaderMaterial {
    return new ShaderMaterial({
      transparent: true,
      fog: true,
      side: 2,
      uniforms: { ...fogged({}), marks: maps.marks, time: this.time },
      vertexShader: `attribute vec2 flow; varying vec2 vFlow; varying vec3 vAt;
        #include <fog_pars_vertex>
        void main() {
          vFlow = flow; vAt = position;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `varying vec2 vFlow; varying vec3 vAt; uniform float time;
        #include <common>
        #include <fog_pars_fragment>
        ${READ_MARKS}
        float cells(vec2 at) {
          vec2 whole = floor(at), part = fract(at); float least = 1.0, second = 1.0;
          for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
            vec2 cell = vec2(float(i), float(j));
            vec2 n = fract(sin(vec2(dot(whole + cell, vec2(127.1, 311.7)), dot(whole + cell, vec2(269.5, 183.3)))) * 43758.5);
            float far = length(cell + 0.5 + 0.38 * sin(time * 0.8 + 6.28 * n) - part);
            if (far < least) { second = least; least = far; } else second = min(second, far);
          }
          return second - least;
        }
        void main() {
          float gap = waterGap(marksAt(vAt.xz));
          bool falls = vAt.y < ${number(WATER - 0.2)};
          bool runs = vFlow.x > 0.0;
          vec2 at = runs ? vec2(vFlow.x * 0.35 - time * (falls ? 5.5 : 0.9), vFlow.y * 2.2) : vAt.xz * 0.42;
          float net = cells(at);
          float foam = smoothstep(0.075, 0.02, net) * (runs ? 0.5 : 0.3);
          vec3 color = mix(vec3(0.1, 0.5, 0.68), vec3(0.02, 0.25, 0.5), smoothstep(0.0, -7.0, gap));
          if (falls) {
            float streak = smoothstep(0.35, 0.8, sin(vFlow.y * 21.0 + sin(vFlow.x * 0.15 - time * 4.0) * 2.0) * 0.5 + 0.5);
            color = mix(vec3(0.3, 0.68, 0.85), vec3(0.95), 0.3 + 0.6 * streak);
          } else {
            color = mix(color, vec3(0.9, 1.0, 1.0), foam);
            // White along the shore.
            float shore = smoothstep(-1.9, -1.0, gap + 0.3 * sin(time * 1.4 + vAt.x * 0.8 + vAt.z * 0.6));
            color = mix(color, vec3(0.92, 1.0, 1.0), 0.75 * shore);
          }
          float thin = falls ? smoothstep(${number(WATER - 60)}, ${number(WATER - 20)}, vAt.y) * smoothstep(1.0, 0.75, abs(vFlow.y)) : 0.92 * smoothstep(0.1, -1.1, gap);
          gl_FragColor = vec4(color, thin);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
  }
}
