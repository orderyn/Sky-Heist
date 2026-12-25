import { clamp01, mix, smooth } from '../math';
import { scatter } from '../random';
import { radians, tuning } from '../tuning';
import { apart, createArena, type Point } from './arena';
import { type Boss, BOSSES } from './bosses';

/**
 * The land between the fights: one big floating island with a village in its
 * middle, and an arena for each boss past its edge, at the end of a bridge. It
 * is the same for everyone, because it is worked out from fixed numbers.
 *
 * Everything here is in the world's own coordinates, which start at the
 * village. A fight has its own, which start at its boss.
 */

const TAU = Math.PI * 2;
/** Where the bosses are, seen from the village, in degrees. */
const WAYS: Record<Boss, number> = { warden: 180, ember: 60, storm: -60 };

/** How far the land goes, from the village, in a direction. */
export function coastAt(angle: number): number {
  const wide = 146 + 26 * Math.cos(angle + TAU / 6) + 15 * Math.cos(angle - TAU / 6);
  return wide + 5 * Math.sin(5 * angle + 1) + 3 * Math.sin(9 * angle + 2) + 1.6 * Math.sin(17 * angle);
}

/** How far it is from a place to the edge of the land. Less than 0 is past it. */
export const inland = (x: number, z: number) => coastAt(Math.atan2(z, x)) - Math.hypot(x, z);

export interface Site extends Point {
  boss: Boss;
  /** The way from the village, as an angle from +x toward +z, and the same as a direction. */
  angle: number;
  way: Point;
  /** Where its bridge leaves the land. */
  gate: Point;
  /** The bridge starts and ends this far from the village. */
  from: number;
  to: number;
}

const BRIDGE = { length: 11, overlap: 3 };
/** Half as wide as a bridge, in metres. */
export const BRIDGE_HALF = 2.1;
/** How far the ground of an arena goes at least, in every direction, in metres. */
export const ARENA_RADIUS = tuning.island.lastRing * tuning.tile.width * Math.cos(Math.PI / 6);

/** Where each boss waits. */
export const SITES = Object.fromEntries(
  BOSSES.map((boss): [Boss, Site] => {
    const angle = radians(WAYS[boss]);
    const way = { x: Math.cos(angle), z: Math.sin(angle) };
    const coast = coastAt(angle);
    const middle = coast + BRIDGE.length + ARENA_RADIUS;
    const at = (far: number) => ({ x: way.x * far, z: way.z * far });
    const ends = { from: coast - BRIDGE.overlap, to: coast + BRIDGE.length + 1.5 };
    return [boss, { boss, angle, way, gate: at(coast - 12), ...at(middle), ...ends }];
  }),
) as Record<Boss, Site>;

/** The other way round: from the world to the arena of a boss, and back. */
export const toArena = (boss: Boss, { x, z }: Point): Point => ({ x: x - SITES[boss].x, z: z - SITES[boss].z });
export const toWorld = (boss: Boss, { x, z }: Point): Point => ({ x: x + SITES[boss].x, z: z + SITES[boss].z });

/** Whether someone is close enough to a boss to start a fight from where they are, in the coordinates of its arena. */
export const isInArena = ({ x, z }: Point) => Math.hypot(x, z) < ARENA_RADIUS;

/** Whoever stands this close to a boss can challenge it. */
export const CHALLENGE_WITHIN = ARENA_RADIUS + BRIDGE.length + 14;

/** The boss that somebody in this place can challenge. */
export const bossNear = (place: Point): Boss | undefined =>
  BOSSES.find((boss) => apart(place, SITES[boss]) < CHALLENGE_WITHIN);

/* The ground */

export const LAKE = { x: Math.cos(radians(120)) * 74, z: Math.sin(radians(120)) * 74, radius: 19 };
/** The river runs from the lake over the edge of the land. */
export const RIVER: Point[] = [118, 113, 117, 112].map((degrees, i) => {
  const far = 74 + i * 28;
  return { x: Math.cos(radians(degrees)) * far, z: Math.sin(radians(degrees)) * far };
});
/** How high the water stands. */
export const WATER = -0.4;
const RIVER_HALF = 3.6;

/** Places that stand out, on level ground of their own. */
export const LANDMARKS = {
  village: { x: 0, z: 0, radius: 40, height: 0 },
  mill: { x: 46, z: -22, radius: 8, height: 3.2 },
  castle: { x: 104, z: 10, radius: 19, height: 11 },
  temple: { x: Math.cos(radians(238)) * 88, z: Math.sin(radians(238)) * 88, radius: 14, height: 5 },
} as const;

/** The roads from the village to the bridges. They wind a little. */
export const ROADS: Record<Boss, Point[]> = Object.fromEntries(
  BOSSES.map((boss, i) => {
    const { way, from } = SITES[boss];
    const COUNT = 26;
    const road = Array.from({ length: COUNT + 1 }, (_, step) => {
      const portion = step / COUNT;
      const far = mix(7, from + 1, portion);
      const aside = Math.sin(portion * Math.PI) * Math.sin(portion * 7 + i * 2) * 9;
      return { x: way.x * far - way.z * aside, z: way.z * far + way.x * aside };
    });
    return [boss, road];
  }),
) as Record<Boss, Point[]>;

/** How far a place is from a line of points. */
export function gapToLine({ x, z }: Point, line: readonly Point[]): number {
  let least = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    const [dx, dz] = [b.x - a.x, b.z - a.z];
    const along = clamp01(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz));
    least = Math.min(least, Math.hypot(x - a.x - dx * along, z - a.z - dz * along));
  }
  return least;
}
export const gapToRoad = (place: Point) => Math.min(...BOSSES.map((boss) => gapToLine(place, ROADS[boss])));
/** How far a place is from the nearest water. Less than 0 is in it. */
export const gapToWater = (place: Point) =>
  Math.min(gapToLake(place), gapToLine(place, RIVER) - RIVER_HALF);
function gapToLake(place: Point): number {
  const angle = Math.atan2(place.z - LAKE.z, place.x - LAKE.x);
  return apart(place, LAKE) - LAKE.radius - 2.6 * Math.sin(2 * angle + 1) - 1.7 * Math.sin(5 * angle);
}

/** Smooth hills and hollows, from 0 to 1, that are `size` metres across. */
export function rolling(x: number, z: number, size: number, seed: number): number {
  const [across, along] = [x / size, z / size];
  const [left, near] = [Math.floor(across), Math.floor(along)];
  const at = (i: number, j: number) => {
    const n = Math.sin((left + i) * 127.1 + (near + j) * 311.7 + seed * 74.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const [u, v] = [smooth(across - left), smooth(along - near)];
  return mix(mix(at(0, 0), at(1, 0), u), mix(at(0, 1), at(1, 1), u), v);
}

/** From 0 to 1 between two values. */
const rise = (from: number, to: number, value: number) => smooth(clamp01((value - from) / (to - from)));

function shapeOf(x: number, z: number): number {
  const place = { x, z };
  const hills = 0.62 * rolling(x, z, 46, 1) + 0.28 * rolling(x, z, 21, 2) + 0.1 * rolling(x, z, 9, 3);
  let height = 17 * Math.max(0, hills - 0.22) ** 1.25;
  height *= rise(4, 26, gapToRoad(place)) * rise(5, 34, inland(x, z));
  for (const { x: midX, z: midZ, radius, height: level } of Object.values(LANDMARKS)) {
    height = mix(level, height, rise(radius, radius + (level > 6 ? 30 : 22), Math.hypot(x - midX, z - midZ)));
  }
  const water = gapToWater(place);
  height = mix(0, height, rise(1.5, 20, water));
  return height - 1.15 * rise(1.6, -2.4, water);
}

/** The ground is a net of triangles, and people walk on just what is drawn. The points lie this far apart, in metres. */
export const NET = 2.5;
/** The net has this many points to each side of the village. */
export const NET_HALF = 74;
const WIDTH = 2 * NET_HALF + 1;
const HEIGHTS = new Float32Array(WIDTH * WIDTH);
for (let j = 0; j < WIDTH; j++) {
  for (let i = 0; i < WIDTH; i++) {
    const [x, z] = [(i - NET_HALF) * NET, (j - NET_HALF) * NET];
    HEIGHTS[j * WIDTH + i] = inland(x, z) > -2 * NET ? shapeOf(x, z) : 0;
  }
}
/** The height of a point of the net, counted from the village. */
export const heightOfPoint = (i: number, j: number) => HEIGHTS[(j + NET_HALF) * WIDTH + i + NET_HALF] ?? 0;

/** How high the land is at a place on it. */
export function landAt(x: number, z: number): number {
  const [i, j] = [Math.floor(x / NET), Math.floor(z / NET)];
  const [u, v] = [x / NET - i, z / NET - j];
  const [a, b, c, d] = [heightOfPoint(i, j), heightOfPoint(i + 1, j), heightOfPoint(i, j + 1), heightOfPoint(i + 1, j + 1)];
  // Each square is cut from its near right corner to its far left one.
  return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
}

const ARENA = createArena();

/** Whether a place is on the bridge to a boss. */
export function isOnBridge({ x, z }: Point, { way, from, to }: Site): boolean {
  const along = x * way.x + z * way.z;
  return along > from && along < to && Math.abs(x * way.z - z * way.x) < BRIDGE_HALF;
}

/** How high the ground is in a place, or nothing past the edge of everything. */
export function groundAt(x: number, z: number): number | undefined {
  if (inland(x, z) > 0) return landAt(x, z);
  for (const boss of BOSSES) {
    const site = SITES[boss];
    if (isOnBridge({ x, z }, site)) return 0;
    const local = toArena(boss, { x, z });
    if (Math.hypot(local.x, local.z) < ARENA_RADIUS + 6 && ARENA.tileAt(local.x, local.z)) return 0;
  }
  return undefined;
}

/* The camps of the small monsters */

export type MonsterKind = 'mossling' | 'slinger';

/** Half as wide as the clearing around a camp's fire, in metres. */
export const CLEARING = 7;

/**
 * Where the camps are, all of them well off the road to the Warden, and how
 * many of each kind live there, and of which level. They come in the order in
 * which somebody from the village gets to them.
 */
const PLACES: { x: number; z: number; mosslings: number; slingers: number; level: number }[] = [
  { x: -54, z: -25, mosslings: 4, slingers: 0, level: 1 },
  { x: -58, z: 26, mosslings: 3, slingers: 1, level: 1 },
  { x: -70, z: -46, mosslings: 3, slingers: 2, level: 2 },
  { x: -80, z: -18, mosslings: 4, slingers: 1, level: 2 },
  { x: -82, z: 33, mosslings: 4, slingers: 2, level: 3 },
  { x: -94, z: -48, mosslings: 3, slingers: 3, level: 4 },
  { x: -106, z: -25, mosslings: 5, slingers: 2, level: 5 },
  { x: -105, z: 25, mosslings: 4, slingers: 3, level: 6 },
];

/** Where one monster sits while nobody is near. Its number is its place in the list of all of them. */
export interface Post extends Point {
  id: number;
  camp: number;
  /** Its place in the camp. */
  place: number;
  kind: MonsterKind;
  level: number;
  /** Where it looks: at the fire. */
  heading: number;
}

export interface Camp extends Point {
  id: number;
  level: number;
  posts: Post[];
}

export const CAMPS: readonly Camp[] = (() => {
  let next = 0;
  return PLACES.map(({ x, z, mosslings, slingers, level }, id): Camp => {
    const count = mosslings + slingers;
    const posts = Array.from({ length: count }, (_, place): Post => {
      // The Slingers sit between the others, a little farther out.
      const isSlinger = place % 2 === 1 ? (place + 1) / 2 <= slingers : false;
      const angle = (place / count) * TAU + id * 1.7;
      const far = isSlinger ? 4.4 : 3;
      const at = { x: x + Math.cos(angle) * far, z: z + Math.sin(angle) * far };
      return { id: next++, camp: id, place, kind: isSlinger ? 'slinger' : 'mossling', level, heading: angle - Math.PI, ...at };
    });
    return { id, x, z, level, posts };
  });
})();
export const POSTS: readonly Post[] = CAMPS.flatMap(({ posts }) => posts);

/** Whether a monster can stand in a place. */
export const isDry = (place: Point) => inland(place.x, place.z) > 2 && gapToWater(place) > 0.8;

/* What stands on it */

/** The smith's place in the village, with an oven and an anvil in front of it. */
export const FORGE = (() => {
  const angle = radians(140);
  const at = (far: number) => ({ x: Math.cos(angle) * far, z: Math.sin(angle) * far });
  return { angle, oven: at(12.4), anvil: at(10.1) };
})();
/** Whoever stands this close to the anvil can work there, in metres. */
export const isAtForge = (place: Point) => apart(place, FORGE.anvil) < 3.4;

export type ThingKind = 'leaf' | 'pine' | 'rock' | 'house' | 'mill' | 'tower' | 'wall' | 'column' | 'well' | 'fence' | 'lamp' | 'forge' | 'anvil';

/** Something in the way. It is round, or a box with sides of `across` and `along`. */
export interface Thing extends Point {
  kind: ThingKind;
  /** Where it stands, and how far it reaches up from there. */
  y: number;
  height: number;
  /** For something round. */
  radius: number;
  /** For a box: half of each side, and how it is turned, from +x toward +z. */
  across?: number;
  along?: number;
  turn: number;
  /** A number from 0 to 1 that sets it apart from others of its kind. */
  look: number;
}

function furnish(): Thing[] {
  const random = scatter(20261225);
  const things: Thing[] = [];
  const add = (thing: Omit<Thing, 'y' | 'look' | 'turn'> & Partial<Thing>) => {
    const y = Math.max(-0.2, landAt(thing.x, thing.z));
    things.push({ y, turn: 0, look: random(), ...thing });
  };
  const box = (kind: ThingKind, at: Point, turn: number, across: number, along: number, height: number) =>
    add({ kind, ...at, turn, across, along, height, radius: Math.hypot(across, along) });

  // Houses in a ring around the well, with their doors toward it, and none on a road.
  add({ kind: 'well', x: 0, z: 0, radius: 1.5, height: 3 });
  const rings = [{ far: 18, count: 9 }, { far: 30, count: 12 }];
  for (const [ring, { far, count }] of rings.entries()) {
    for (let i = 0; i < count; i++) {
      const angle = ((i + 0.5 * ring + 0.25) / count) * TAU + (random() - 0.5) * 0.12;
      const out = far + (random() - 0.5) * 3;
      const at = { x: Math.cos(angle) * out, z: Math.sin(angle) * out };
      const [across, along] = [mix(2.3, 2.8, random()), mix(2.9, 3.9, random())];
      if (gapToRoad(at) < along + 2.4) continue;
      box('house', at, angle, across, along, 6);
    }
  }
  for (const boss of BOSSES) {
    const road = ROADS[boss];
    for (const [i, side] of [[3, 1], [6, -1], [10, 1], [15, -1], [20, 1], [25, -1], [25, 1]] as const) {
      const [a, b] = [road[i]!, road[i + 1]!];
      const length = apart(a, b);
      const [x, z] = [a.x - ((b.z - a.z) / length) * 2.7 * side, a.z + ((b.x - a.x) / length) * 2.7 * side];
      add({ kind: 'lamp', x, z, radius: 0.22, height: 3.2 });
    }
    // Low fences along the way out of the village, which anyone can jump over.
    for (const i of [7, 8, 9]) {
      for (const side of [1, -1]) {
        const [a, b] = [road[i]!, road[i + 1]!];
        const turn = Math.atan2(b.z - a.z, b.x - a.x);
        const at = { x: (a.x + b.x) / 2 - Math.sin(turn) * 4 * side, z: (a.z + b.z) / 2 + Math.cos(turn) * 4 * side };
        box('fence', at, turn, apart(a, b) / 2 - 0.4, 0.12, 1);
      }
    }
  }

  const { mill, castle, temple } = LANDMARKS;
  add({ kind: 'mill', x: mill.x, z: mill.z, radius: 3, height: 11, turn: Math.atan2(-mill.z, -mill.x) });
  // A keep with what is left of its walls: a six-sided ring with a gate toward the village.
  add({ kind: 'tower', x: castle.x + 4, z: castle.z, radius: 4.2, height: 17, look: 1 });
  const facing = Math.atan2(-castle.z, -castle.x);
  for (let i = 0; i < 6; i++) {
    const corner = facing + ((i + 0.5) / 6) * TAU;
    const at = { x: castle.x + Math.cos(corner) * 16, z: castle.z + Math.sin(corner) * 16 };
    add({ kind: 'tower', ...at, radius: 2, height: i % 3 === 1 ? 4 : 7.5, look: 0 });
    if (i === 5) continue;
    const middle = corner + TAU / 12;
    const far = 16 * Math.cos(TAU / 12);
    const wall = { x: castle.x + Math.cos(middle) * far, z: castle.z + Math.sin(middle) * far };
    box('wall', wall, middle + Math.PI / 2, 6.2, 0.7, i === 2 ? 1.1 : 4.2);
  }
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * TAU;
    const at = { x: temple.x + Math.cos(angle) * 9.5, z: temple.z + Math.sin(angle) * 9.5 };
    add({ kind: 'column', ...at, radius: 0.62, height: [5.4, 5.4, 1.1, 5.4, 3, 5.4, 5.4, 0.9, 4.2, 5.4, 2.2, 5.4][i]! });
  }

  const isFree = (at: Point, room: number) =>
    inland(at.x, at.z) > 4 + room &&
    gapToRoad(at) > 4 + room &&
    gapToWater(at) > 1 + room &&
    Object.entries(LANDMARKS).every(([name, mark]) => apart(at, mark) > mark.radius + room - (name === 'village' ? 3 : 0)) &&
    BOSSES.every((boss) => apart(at, SITES[boss].gate) > 9);
  const grown: Point[] = [];
  for (let tries = 0; tries < 5200 && grown.length < 560; tries++) {
    const [angle, far] = [random() * TAU, Math.sqrt(random()) * 178];
    const at = { x: Math.cos(angle) * far, z: Math.sin(angle) * far };
    // Woods here and meadows there.
    const wood = rolling(at.x, at.z, 34, 7);
    if (random() > (wood - 0.42) * 4 + 0.03) continue;
    if (!isFree(at, 0.8) || grown.some((one) => apart(one, at) < 3.4)) continue;
    grown.push(at);
    const isPine = rolling(at.x, at.z, 70, 9) > 0.52;
    const height = isPine ? mix(8, 14, random()) : mix(6, 9.5, random());
    add({ kind: isPine ? 'pine' : 'leaf', ...at, radius: 0.35 + height * 0.02, height, turn: random() * TAU });
  }
  for (let tries = 0, count = 0; tries < 900 && count < 80; tries++) {
    const [angle, far] = [random() * TAU, Math.sqrt(random()) * 178];
    const at = { x: Math.cos(angle) * far, z: Math.sin(angle) * far };
    const radius = mix(0.5, 1.9, random() ** 2);
    if (!isFree(at, radius) || grown.some((one) => apart(one, at) < radius + 1.2)) continue;
    count += 1;
    add({ kind: 'rock', ...at, radius, height: radius * 1.3, turn: random() * TAU });
  }
  // It was built last, so that everything else stayed where it was.
  add({ kind: 'forge', ...FORGE.oven, radius: 1.45, height: 4.6, turn: FORGE.angle });
  add({ kind: 'anvil', ...FORGE.anvil, radius: 0.5, height: 0.95, turn: FORGE.angle });
  // The monsters have cut down whatever grew in their camps.
  return things.filter((thing) => CAMPS.every((camp) => apart(camp, thing) > CLEARING + thing.radius));
}

export const THINGS: readonly Thing[] = furnish();

/** What is near a place, found by the square of the map it is in. */
const SQUARE = 8;
const squares = new Map<string, Thing[]>();
for (const thing of THINGS) {
  const reach = thing.radius + 1;
  for (let i = Math.floor((thing.x - reach) / SQUARE); i <= Math.floor((thing.x + reach) / SQUARE); i++) {
    for (let j = Math.floor((thing.z - reach) / SQUARE); j <= Math.floor((thing.z + reach) / SQUARE); j++) {
      const key = `${i},${j}`;
      squares.set(key, [...(squares.get(key) ?? []), thing]);
    }
  }
}
export const thingsNear = (x: number, z: number): readonly Thing[] =>
  squares.get(`${Math.floor(x / SQUARE)},${Math.floor(z / SQUARE)}`) ?? [];

/** The shortest way out of a thing for something round, or nothing if the two do not touch. */
export function wayOutOf(thing: Thing, { x, z }: Point, radius: number): Point | undefined {
  const [dx, dz] = [x - thing.x, z - thing.z];
  if (thing.across === undefined || thing.along === undefined) {
    const distance = Math.hypot(dx, dz);
    const deep = thing.radius + radius - distance;
    if (deep <= 0) return undefined;
    return distance > 0 ? { x: (dx / distance) * deep, z: (dz / distance) * deep } : { x: deep, z: 0 };
  }
  const [cos, sin] = [Math.cos(thing.turn), Math.sin(thing.turn)];
  const [u, v] = [dx * cos + dz * sin, dz * cos - dx * sin];
  const [nearU, nearV] = [
    Math.max(-thing.across, Math.min(thing.across, u)),
    Math.max(-thing.along, Math.min(thing.along, v)),
  ];
  let [outU, outV] = [u - nearU, v - nearV];
  const distance = Math.hypot(outU, outV);
  if (distance >= radius) return undefined;
  if (distance > 0) {
    const deep = (radius - distance) / distance;
    [outU, outV] = [outU * deep, outV * deep];
  } else {
    // Right inside it, so out through the nearest side.
    const [leftU, leftV] = [thing.across - Math.abs(u), thing.along - Math.abs(v)];
    [outU, outV] = leftU < leftV ? [(leftU + radius) * (Math.sign(u) || 1), 0] : [0, (leftV + radius) * (Math.sign(v) || 1)];
  }
  return { x: outU * cos - outV * sin, z: outU * sin + outV * cos };
}

/** Where the player in each seat comes into the world: around the well. */
export function villagePlace(seat: number): Point {
  const angle = radians(WAYS.warden + 45 * (seat - 1.5));
  return { x: Math.cos(angle) * 6, z: Math.sin(angle) * 6 };
}

/** The same at the bridge to a boss. */
export function gatePlace(boss: Boss, seat: number): Point {
  const { gate, way } = SITES[boss];
  const aside = (seat - 1.5) * 1.6;
  return { x: gate.x - way.z * aside, z: gate.z + way.x * aside };
}
