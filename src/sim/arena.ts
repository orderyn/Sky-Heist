import { tuning } from '../tuning';

const ROOT3 = Math.sqrt(3);

export interface Point {
  x: number;
  z: number;
}

export interface Tile extends Point {
  q: number;
  r: number;
}

export interface IslandShape {
  /** The first ring that has tiles. Ring 0 is the single tile in the middle. */
  firstRing: number;
  lastRing: number;
  /** Radius of the solid middle that nobody can walk through, or 0 for none. */
  core: number;
}

/** Directions to the six neighbours of a tile, in grid coordinates. */
const NEIGHBOURS = [
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
  [1, -1],
] as const;

/** Outward directions of a tile's six flat sides. */
const SIDES: Point[] = [0, 1, 2, 3, 4, 5].map((i) => ({
  x: Math.cos((i * Math.PI) / 3),
  z: Math.sin((i * Math.PI) / 3),
}));

export function gridToWorld(q: number, r: number): Point {
  const { width } = tuning.tile;
  return { x: width * (q + r / 2), z: (width * r * ROOT3) / 2 };
}

export function worldToGrid(x: number, z: number): { q: number; r: number } {
  const { width } = tuning.tile;
  const r = z / ((width * ROOT3) / 2);
  const q = x / width - r / 2;
  const s = -q - r;
  let roundQ = Math.round(q);
  let roundR = Math.round(r);
  const roundS = Math.round(s);
  // The three rounded values must sum to zero, so rebuild the least accurate one.
  const errorQ = Math.abs(roundQ - q);
  const errorR = Math.abs(roundR - r);
  const errorS = Math.abs(roundS - s);
  if (errorQ > errorR && errorQ > errorS) roundQ = -roundR - roundS;
  else if (errorR > errorS) roundR = -roundQ - roundS;
  return { q: roundQ, r: roundR };
}

/** Where the player in each seat starts: near the edge, side by side and two tiles apart. */
export function startingPlace(seat: number): Point {
  const ring = tuning.island.lastRing - 1;
  const places = [[ring, 0], [ring - 2, 2], [ring, -2], [ring - 4, 4]] as const;
  const [q, r] = places[seat % places.length]!;
  return gridToWorld(q, r);
}

const key = (q: number, r: number) => `${q},${r}`;

/** The floating island. All tiles are at height 0. */
export class Arena {
  private readonly core: number;
  private readonly standing = new Map<string, Tile>();

  constructor({ firstRing, lastRing, core }: IslandShape) {
    this.core = core;
    for (let q = -lastRing; q <= lastRing; q++) {
      for (let r = -lastRing; r <= lastRing; r++) {
        const ring = Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
        if (ring < firstRing || ring > lastRing) continue;
        this.standing.set(key(q, r), { q, r, ...gridToWorld(q, r) });
      }
    }
  }

  get tiles(): Tile[] {
    return [...this.standing.values()];
  }

  tileAt(x: number, z: number): Tile | undefined {
    const { q, r } = worldToGrid(x, z);
    return this.standing.get(key(q, r));
  }

  /**
   * Keeps a body out of the solid middle, so that it slides along the side.
   * Moves `position` out until it is `clearance` away and removes any
   * `velocity` heading in.
   */
  pushOutOfCore(position: Point, velocity: Point, clearance: number): void {
    const closest = this.core + clearance;
    const distance = Math.hypot(position.x, position.z);
    if (this.core === 0 || distance >= closest) return;
    const out =
      distance > 0 ? { x: position.x / distance, z: position.z / distance } : { x: 1, z: 0 };
    position.x = out.x * closest;
    position.z = out.z * closest;
    stopAgainst(out, velocity);
  }

  /** The same for a body that is below the tiles, against the sides of the tiles. */
  pushOutOfTiles(position: Point, velocity: Point, clearance: number): void {
    // A second pass settles the inner corner between two tiles.
    for (let pass = 0; pass < 2; pass++) {
      const { q, r } = worldToGrid(position.x, position.z);
      for (const [dq, dr] of [[0, 0] as const, ...NEIGHBOURS]) {
        const tile = this.standing.get(key(q + dq, r + dr));
        if (!tile) continue;
        let nearest = SIDES[0]!;
        let distance = -Infinity;
        for (const side of SIDES) {
          const d = (position.x - tile.x) * side.x + (position.z - tile.z) * side.z;
          if (d > distance) {
            distance = d;
            nearest = side;
          }
        }
        const overlap = tuning.tile.width / 2 + clearance - distance;
        if (overlap <= 0) continue;
        position.x += nearest.x * overlap;
        position.z += nearest.z * overlap;
        stopAgainst(nearest, velocity);
      }
    }
  }
}

/** The island in the design doc, with the Warden in the middle. */
export const createArena = () => new Arena({ ...tuning.island, core: tuning.warden.radius });

/** Removes the part of `velocity` that heads into a surface facing `out`. */
function stopAgainst(out: Point, velocity: Point): void {
  const inward = velocity.x * out.x + velocity.z * out.z;
  if (inward >= 0) return;
  velocity.x -= out.x * inward;
  velocity.z -= out.z * inward;
}
