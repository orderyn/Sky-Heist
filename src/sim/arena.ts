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

export interface Island extends Point {
  /** Rings of tiles around the middle one. */
  rings: number;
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

const key = (q: number, r: number) => `${q},${r}`;

/** The islands. All tiles are at height 0. */
export class Arena {
  readonly islands: Island[] = [];
  private readonly standing = new Map<string, Tile>();

  constructor(islands: { q: number; r: number; rings: number }[]) {
    for (const { q, r, rings } of islands) {
      this.islands.push({ ...gridToWorld(q, r), rings });
      for (let dq = -rings; dq <= rings; dq++) {
        for (let dr = -rings; dr <= rings; dr++) {
          if (Math.abs(dq + dr) > rings) continue;
          const tile = { q: q + dq, r: r + dr };
          this.standing.set(key(tile.q, tile.r), { ...tile, ...gridToWorld(tile.q, tile.r) });
        }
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
   * Keeps a body that is below the tiles from passing through their sides.
   * Moves `position` out until it is `clearance` away and removes any
   * `velocity` heading into the side.
   */
  pushOut(position: Point, velocity: Point, clearance: number): void {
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
        const inward = velocity.x * nearest.x + velocity.z * nearest.z;
        if (inward < 0) {
          velocity.x -= nearest.x * inward;
          velocity.z -= nearest.z * inward;
        }
      }
    }
  }
}
