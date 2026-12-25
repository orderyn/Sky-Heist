import { steps, tuning } from '../tuning';

const ROOT3 = Math.sqrt(3);

export interface Point {
  x: number;
  z: number;
}

/** A place in the grid, whether or not there is a tile. */
export interface Cell {
  q: number;
  r: number;
}

export interface Tile extends Cell, Point {
  /** How many tiles it is from the middle. */
  ring: number;
  /** Which of the three islands it is part of once the ground has split. The tiles between them have none. */
  island?: number;
}

/**
 * A patch of ground that falls away for a while. The tile in its middle gives
 * its place, and the times are steps on the fight's clock.
 */
export interface Hole extends Cell {
  id: number;
  fallsAt: number;
  growsAt: number;
}

/** A patch of ground that burns for a while. Its `id` is that of the big attack that lit it. */
export interface Fire extends Cell {
  id: number;
  startsAt: number;
  endsAt: number;
}

/** Ground that falls for good: everything from one `ring` on out, one of the three islands, or all the tiles between them. */
export interface Loss {
  ring?: number;
  island?: number;
  fallsAt: number;
}

/** Something that the Warden raises out of a tile, and that the team can break. */
export interface Stone extends Cell {
  id: number;
  kind: 'pillar' | 'hand';
  risesAt: number;
  health: number;
  cracks: number;
  /** The step on which it broke or went back into the ground. Until then it stands. */
  goneAt?: number;
  /** The seat of the player that a hand holds. */
  holds?: number;
}

export interface IslandShape {
  /** The first ring that has tiles. Ring 0 is the single tile in the middle. */
  firstRing: number;
  lastRing: number;
  /** Radius of the solid middle that nobody can walk through, or 0 for none. */
  core: number;
}

/** Directions to the six neighbours of a tile, in grid coordinates. Each is 60 degrees on from the one before it. */
export const NEIGHBOURS = [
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

/** How many metres it is from one place to another. */
export const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);

/** Whichever of these is closest to a place. */
export function nearest<T extends Point>(places: T[], to: Point): T | undefined {
  let best: T | undefined;
  for (const place of places) if (!best || apart(place, to) < apart(best, to)) best = place;
  return best;
}

/** How many tiles it is from one place in the grid to another. */
export const tilesApart = (a: Cell, b: Cell) =>
  Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r));

const MIDDLE: Cell = { q: 0, r: 0 };

export const ringOf = (cell: Cell) => tilesApart(cell, MIDDLE);

export function gridToWorld(q: number, r: number): Point {
  const { width } = tuning.tile;
  return { x: width * (q + r / 2), z: (width * r * ROOT3) / 2 };
}

export function worldToGrid(x: number, z: number): Cell {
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
  // Adding 0 leaves no negative zeros behind.
  return { q: roundQ + 0, r: roundR + 0 };
}

/** Where the player in each seat starts: near the edge, side by side and two tiles apart. */
export function startingPlace(seat: number): Point {
  const ring = tuning.island.lastRing - 2;
  const places = [[ring, 0], [ring - 2, 2], [ring, -2], [ring - 4, 4]] as const;
  const [q, r] = places[seat % places.length]!;
  return gridToWorld(q, r);
}

/** Whether a tile is part of the patch that falls away in a hole, or that burns. */
export const isInHole = (cell: Cell, hole: Cell) => tilesApart(cell, hole) <= tuning.patch.rings;

/** Whether a tile is part of the ground that falls for good. */
export const isPartOf = (tile: Tile, { ring, island }: Pick<Loss, 'ring' | 'island'>) =>
  ring === undefined ? island === tile.island : tile.ring >= ring;

/** The tile in the middle of each of the three islands. They lie at 0, 120 and 240 degrees. */
const { firstRing, lastRing } = tuning.island;
const HALFWAY = Math.ceil((firstRing + lastRing) / 2);
export const ISLANDS: readonly Cell[] = [
  { q: HALFWAY, r: 0 },
  { q: -HALFWAY, r: HALFWAY },
  { q: 0, r: -HALFWAY },
];

/** Which island a tile is part of once the ground has split along the three lines between them. */
export function islandOf({ q, r }: Cell): number | undefined {
  if (q > 0 && q + r > 0) return 0;
  if (q < 0 && r > 0) return 1;
  if (r < 0 && q + r < 0) return 2;
  return undefined;
}

/** The tiles that the pillars rise from, on the lines between the islands. */
export const PILLARS: readonly Cell[] = [
  { q: 0, r: 4 },
  { q: -4, r: 0 },
  { q: 4, r: -4 },
];

/** Whether a tile lies behind a pillar as seen from the Warden, in a straight line. */
export const isBehindPillar = (cell: Cell, { q, r }: Cell) =>
  cell.q * r === cell.r * q && cell.q * q + cell.r * r > 0 && ringOf(cell) > ringOf({ q, r });

export const isUp = ({ risesAt, goneAt }: Stone, time: number) =>
  risesAt <= time && goneAt === undefined;

/** Nobody who runs or dashes into the side of a tile gets this close to its middle, in metres. */
const DEEP_INSIDE = 0.5;
/** A stone that has just come up moves whoever stood there out of its way, this many metres a step for so long. */
const NUDGE = 0.15;
const NUDGED_FOR = steps(0.3);

/** The floating island. All tiles are at height 0. */
export class Arena {
  /** The patches that have fallen or are about to. */
  holes: Hole[] = [];
  /** The ground that has fallen for good or is about to. */
  losses: Loss[] = [];
  /** The patches that burn or are about to. */
  fires: Fire[] = [];
  /** The pillars and the hand, also for a moment after they are gone. */
  stones: Stone[] = [];
  /** The step on the fight's clock at which to look at the ground. */
  time = 0;

  /** Every tile of the island, also those that have fallen. */
  readonly tiles: readonly Tile[];

  private readonly core: number;
  private readonly lastRing: number;
  /** The same tiles, each at the index that belongs to its place. */
  private readonly places: (Tile | undefined)[] = [];

  constructor({ firstRing, lastRing, core }: IslandShape) {
    this.core = core;
    this.lastRing = lastRing;
    for (let q = -lastRing; q <= lastRing; q++) {
      for (let r = -lastRing; r <= lastRing; r++) {
        const ring = ringOf({ q, r });
        const isTile = ring >= firstRing && ring <= lastRing;
        const island = islandOf({ q, r });
        const tile = { q, r, ring, ...gridToWorld(q, r), ...(island !== undefined && { island }) };
        this.places.push(isTile ? tile : undefined);
      }
    }
    this.tiles = this.places.filter((tile) => tile !== undefined);
  }

  /** The tile under a point, unless it has fallen. */
  tileAt(x: number, z: number): Tile | undefined {
    const { q, r } = worldToGrid(x, z);
    return this.standing(q, r);
  }

  standing(q: number, r: number): Tile | undefined {
    const { lastRing, time } = this;
    if (Math.abs(q) > lastRing || Math.abs(r) > lastRing) return undefined;
    const tile = this.places[(q + lastRing) * (2 * lastRing + 1) + r + lastRing];
    if (!tile) return undefined;
    for (const loss of this.losses) {
      if (loss.fallsAt <= time && isPartOf(tile, loss)) return undefined;
    }
    for (const hole of this.holes) {
      if (hole.fallsAt <= time && time < hole.growsAt && isInHole(tile, hole)) return undefined;
    }
    return tile;
  }

  /** Whether a tile has fallen or is about to. */
  isFalling(tile: Tile): boolean {
    return (
      this.losses.some((loss) => isPartOf(tile, loss)) ||
      this.holes.some((hole) => this.time < hole.growsAt && isInHole(tile, hole))
    );
  }

  /** Whether a tile burns right now. */
  isBurning(cell: Cell): boolean {
    const { time } = this;
    return this.fires.some((fire) => fire.startsAt <= time && time < fire.endsAt && isInHole(cell, fire));
  }

  /** Whether an island has not fallen for good, however many holes it has. */
  hasIsland(island: number): boolean {
    return !this.losses.some((loss) => loss.island === island && loss.fallsAt <= this.time);
  }

  /** Whether any of the three islands is left. */
  get hasGround(): boolean {
    return ISLANDS.some((_, island) => this.hasIsland(island));
  }

  /** The pillars and the hand that stand right now. */
  get standingStones(): Stone[] {
    return this.stones.filter((stone) => isUp(stone, this.time));
  }

  /** Nothing can hurt the Warden while there is one. */
  get hasPillar(): boolean {
    return this.standingStones.some(({ kind }) => kind === 'pillar');
  }

  /** Whether a pillar covers a tile from the Warden's blast. */
  isCovered(cell: Cell): boolean {
    return this.standingStones.some(({ kind, q, r }) => kind === 'pillar' && isBehindPillar(cell, { q, r }));
  }

  /** The tiles right next to a place that have not fallen. */
  around({ q, r }: Cell): Tile[] {
    return NEIGHBOURS.flatMap(([dq, dr]) => this.standing(q + dq, r + dr) ?? []);
  }

  /**
   * Keeps a body out of the solid middle, so that it slides along the side.
   * Moves `position` out until it is `clearance` away and removes any
   * `velocity` heading in.
   */
  pushOutOfCore(position: Point, velocity: Point, clearance: number): void {
    if (this.core > 0) pushOut(position, velocity, { x: 0, z: 0 }, this.core + clearance);
  }

  /** The same for the pillars and the hand. */
  pushOutOfStones(position: Point, velocity: Point, clearance: number): void {
    for (const { kind, q, r, risesAt } of this.standingStones) {
      const most = this.time - risesAt < NUDGED_FOR ? NUDGE : Infinity;
      pushOut(position, velocity, gridToWorld(q, r), stoneRadius(kind) + clearance, most);
    }
  }

  /** The same for a body that is below the tiles, against the sides of the tiles. */
  pushOutOfTiles(position: Point, velocity: Point, clearance: number): void {
    // A second pass settles the inner corner between two tiles.
    for (let pass = 0; pass < 2; pass++) {
      const { q, r } = worldToGrid(position.x, position.z);
      for (const [dq, dr] of [[0, 0] as const, ...NEIGHBOURS]) {
        const tile = this.standing(q + dq, r + dr);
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
        // Ground that grows back above someone does not throw them aside.
        if (overlap <= 0 || distance < DEEP_INSIDE) continue;
        position.x += nearest.x * overlap;
        position.z += nearest.z * overlap;
        stopAgainst(nearest, velocity);
      }
    }
  }
}

/** The island in the design doc, with the Warden in the middle. */
export const createArena = () => new Arena({ ...tuning.island, core: tuning.warden.radius });

export const stoneRadius = (kind: Stone['kind']) =>
  (kind === 'pillar' ? tuning.warden.pillars : tuning.warden.grasp).radius;

/** Moves something out until it is `closest` away from the middle of something round, by no more than `most`. */
function pushOut(position: Point, velocity: Point, from: Point, closest: number, most = Infinity): void {
  const distance = apart(position, from);
  if (distance >= closest) return;
  const [x, z] = [position.x - from.x, position.z - from.z];
  const out = distance > 0 ? { x: x / distance, z: z / distance } : { x: 1, z: 0 };
  const push = Math.min(most, closest - distance);
  position.x += out.x * push;
  position.z += out.z * push;
  stopAgainst(out, velocity);
}

/** Removes the part of `velocity` that heads into a surface facing `out`. */
function stopAgainst(out: Point, velocity: Point): void {
  const inward = velocity.x * out.x + velocity.z * out.z;
  if (inward >= 0) return;
  velocity.x -= out.x * inward;
  velocity.z -= out.z * inward;
}
