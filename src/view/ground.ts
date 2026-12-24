import {
  CircleGeometry,
  Color,
  CylinderGeometry,
  EqualStencilFunc,
  GreaterDepth,
  Group,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from 'three';
import { clamp01, mix } from '../math';
import { scatter } from '../random';
import {
  type Cell,
  createArena,
  type Hole,
  isInHole,
  NEIGHBOURS,
  ringOf,
  type Tile,
  tilesApart,
} from '../sim/arena';
import { roleIn } from '../sim/roles';
import { isRed, type Strike } from '../sim/warden';
import { radians, STEP, tuning } from '../tuning';
import { ROLE_COLORS } from './hero';
import type { Picture } from './scene';
import { add, copies, flat, WARDEN } from './shapes';

const GRASS = [0x7cc46b, 0x74bc63, 0x86cc75];
/** Bare ground next to the Warden. */
const WORN = 0xa9ad92;
const EARTH = [0x8d7561, 0x7b6655];
const TILE_THICKNESS = 0.7;
/** From the middle of a tile to its corners. */
const CORNER = tuning.tile.width / Math.sqrt(3);

/** The red of tiles that are about to be hit, and of those that will also fall. The darker one fills them up until the hit. */
const RED = { hit: [0xff9a8a, 0xff6e5c], falls: [0xff5f50, 0xcf2215] } as const;
/** Ground that has been hit and is about to fall. */
const BROKEN = 0xa0553f;
/** How quickly tiles turn red, and back, in seconds. */
const TURN_RED = 0.1;
const TURN_BACK = 0.3;
/** Ground that grows back starts to come up this long before it is whole, from this far below. */
const GROW_TIME = 0.55;
const GROWS_FROM = 2;
/** Tiles that fall farther than this are out of sight. */
const OUT_OF_SIGHT = 45;
/** The outline of a Slam. A Shockmark has the color of the player it follows. */
const SLAM_RIM = 0xffffff;
const MOST_RIMS = 200;
const RIM_WIDTH = 0.15;

/** What stays the same about the look of one tile. */
interface Look {
  tile: Tile;
  color: Color;
  /** The lump of earth under it, as seen from the tile. */
  earth: Matrix4;
  /** How it tumbles when it falls. */
  spin: Vector3;
}

/** The island. Its tiles turn red, shake, fall away and grow back. */
export class Ground {
  readonly group = new Group();
  private readonly looks: Look[];
  private readonly tops: InstancedMesh;
  private readonly earth: InstancedMesh;
  /** Grow over the red tiles, and cover them at the moment of the hit. */
  private readonly fills: InstancedMesh;
  /** Lines around the red tiles, and the same lines where the Warden hides them. */
  private readonly rims: InstancedMesh;
  private readonly hiddenRims: InstancedMesh;
  /** How far each tile is below its place, in metres. */
  private readonly sunk: number[];
  private isStill = false;

  constructor() {
    const random = scatter(5);
    const { tiles } = createArena();
    this.sunk = tiles.map(() => 0);
    const any = () => random() * 2 - 1;
    this.looks = tiles.map((tile) => {
      const ring = ringOf(tile);
      const grass = GRASS[(((tile.q - tile.r) % 3) + 3) % 3]!;
      const depth = 1.6 + (tuning.island.lastRing - ring) * 0.9 + random() * 1.4;
      return {
        tile,
        color: new Color(ring === tuning.island.firstRing ? WORN : grass),
        earth: new Matrix4()
          .makeScale(1, depth, 1)
          .setPosition(0, -TILE_THICKNESS - depth / 2, 0),
        spin: new Vector3(any(), 0, any()).multiplyScalar(0.9),
      };
    });

    const inPlace = { at: new Vector3(), scale: new Vector3(1, 1, 1) };
    const tops = new CylinderGeometry(CORNER * 0.965, CORNER * 0.9, TILE_THICKNESS, 6);
    this.tops = copies(
      tops.translate(0, -TILE_THICKNESS / 2, 0),
      flat(0xffffff),
      tiles.map(() => ({ ...inPlace, color: 0xffffff })),
    );
    this.tops.receiveShadow = true;
    this.earth = copies(
      new CylinderGeometry(CORNER * 0.93, CORNER * 0.55, 1, 6),
      flat(0xffffff),
      tiles.map(() => ({ ...inPlace, color: EARTH[random() > 0.5 ? 0 : 1]! })),
    );

    this.fills = copies(
      new CircleGeometry(CORNER * 0.965, 6, Math.PI / 6).rotateX(-Math.PI / 2),
      flat(0xffffff),
      tiles.map(() => ({ ...inPlace, color: 0xffffff })),
    );
    this.fills.receiveShadow = true;
    const line = new PlaneGeometry(CORNER * 0.98, RIM_WIDTH).rotateX(-Math.PI / 2);
    const rims = Array.from({ length: MOST_RIMS }, () => ({ ...inPlace, color: 0xffffff }));
    this.rims = copies(line, new MeshBasicMaterial({ transparent: true, depthWrite: false }), rims);
    const behindWarden = new MeshBasicMaterial({
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      depthFunc: GreaterDepth,
      stencilWrite: true,
      stencilRef: WARDEN,
      stencilFunc: EqualStencilFunc,
    });
    this.hiddenRims = copies(line, behindWarden, rims);
    this.hiddenRims.instanceMatrix = this.rims.instanceMatrix;
    this.hiddenRims.instanceColor = this.rims.instanceColor;
    this.rims.renderOrder = 1;
    this.hiddenRims.renderOrder = 2;
    for (const mesh of [this.fills, this.rims, this.hiddenRims]) {
      // They are somewhere else in every frame.
      mesh.frustumCulled = false;
      mesh.count = 0;
    }
    this.group.add(this.tops, this.earth, this.fills, this.rims, this.hiddenRims);

    // The stone floor under the Warden and the island's deep middle, which nobody falls into.
    add(this.group, new CylinderGeometry(3.1, 3.1, TILE_THICKNESS, 12), flat(WORN), 0, -0.37, 0);
    add(this.group, new CylinderGeometry(3, 1.2, 10, 9), flat(EARTH[1]!), 0, -5.7, 0);
  }

  draw({ strikes, holes, me: { time } }: Picture, elapsed: number): void {
    const red = strikes.filter(({ startsAt, landsAt }) => {
      return time >= startsAt && (time - landsAt) * STEP < TURN_BACK;
    });
    const isStill = red.length === 0 && holes.length === 0 && this.sunk.every((far) => far === 0);
    if (isStill && this.isStill) return;
    this.isStill = isStill;

    let filled = 0;
    const place = new Matrix4();
    for (const [index, { tile, earth }] of this.looks.entries()) {
      const over = holes.filter((hole) => isInHole(tile, hole) && time < hole.growsAt);
      this.place(place, index, over, time, elapsed);
      this.tops.setMatrixAt(index, place);
      this.earth.setMatrixAt(index, new Matrix4().multiplyMatrices(place, earth));

      const onTile = red.filter((strike) => isRed(tile, strike.kind, strike));
      const { color, fill, portion } = this.color(index, onTile, over, time);
      this.tops.setColorAt(index, color);
      if (portion <= 0 || this.sunk[index]! > 0) continue;
      this.fills.setMatrixAt(filled, new Matrix4().makeScale(portion, 1, portion).setPosition(tile.x, 0.015, tile.z));
      this.fills.setColorAt(filled, fill);
      filled += 1;
    }
    this.fills.count = filled;
    this.drawRims(red.filter(({ landsAt }) => time < landsAt));
    for (const mesh of [this.tops, this.earth, this.fills, this.rims]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
  }

  /** Works out where a tile is. `over` are the holes that it belongs to. */
  private place(to: Matrix4, index: number, over: Hole[], time: number, elapsed: number): void {
    const { tile, spin } = this.looks[index]!;
    const at = new Vector3(tile.x, 0, tile.z);
    const turn = new Quaternion();
    let size = 1;

    const open = over.filter(({ fallsAt }) => fallsAt <= time);
    if (open.length > 0) {
      const fallsFor = (time - Math.min(...open.map(({ fallsAt }) => fallsAt))) * STEP;
      const left = (Math.max(...open.map(({ growsAt }) => growsAt)) - time) * STEP;
      const grown = clamp01(1 - left / GROW_TIME);
      const isGrowing = grown > 0;
      this.sunk[index] = isGrowing ? GROWS_FROM * (1 - grown) ** 2 : 11 * fallsFor ** 2;
      size = isGrowing ? mix(0.3, 1, grown) : this.sunk[index]! < OUT_OF_SIGHT ? 1 : 0;
      if (!isGrowing) turn.setFromAxisAngle(spin.clone().normalize(), spin.length() * fallsFor * 2);
    } else {
      // Mend brings it back all at once.
      const rest = Math.min(this.sunk[index]!, GROWS_FROM) * Math.exp(-13 * elapsed);
      this.sunk[index] = rest < 0.01 ? 0 : rest;
      if (over.length > 0) {
        const left = (Math.min(...over.map(({ fallsAt }) => fallsAt)) - time) * STEP;
        const strength = mix(1, 0.35, clamp01(left / 1.2));
        const shiver = (speed: number) => Math.sin(time * speed + index * 2.4) * strength;
        at.y = shiver(1.9) * 0.05 - 0.06 * strength;
        turn.setFromAxisAngle(new Vector3(shiver(1.3), 0, shiver(1.6)).normalize(), 0.035 * strength);
      }
    }
    at.y -= this.sunk[index]!;
    to.compose(at, turn, new Vector3(size, size, size));
  }

  /** The color of a tile, and how much of it the red has filled up. */
  private color(index: number, red: Strike[], over: Hole[], time: number) {
    const color = this.looks[index]!.color.clone();
    const { tile } = this.looks[index]!;
    if (over.some(({ fallsAt }) => time < fallsAt)) color.lerp(new Color(BROKEN), 0.85);
    const fill = new Color();
    let portion = 0;
    for (const strike of red) {
      const { startsAt, landsAt } = strike;
      const falls = tilesApart(tile, strike) <= tuning.patch.rings;
      const [light, dark] = falls ? RED.falls : RED.hit;
      const fade = clamp01(1 - ((time - landsAt) * STEP) / TURN_BACK);
      const strength = clamp01(((time - startsAt) * STEP) / TURN_RED) * fade;
      color.lerp(new Color(time < landsAt ? light : dark), strength);
      const filled = time < landsAt ? (time - startsAt) / (landsAt - startsAt) : 0;
      if (filled <= portion) continue;
      portion = filled;
      fill.set(dark);
    }
    return { color, fill, portion };
  }

  /** Draws a line around the tiles of every big attack that is on its way. */
  private drawRims(strikes: Strike[]): void {
    let count = 0;
    const color = new Color();
    const matrix = new Matrix4();
    for (const strike of strikes) {
      const { follows } = strike;
      color.set(follows === undefined ? SLAM_RIM : ROLE_COLORS[roleIn(follows)]);
      const isInside = (cell: Cell) =>
        isRed(cell, strike.kind, strike) &&
        this.looks.some(({ tile }, index) => tilesApart(tile, cell) === 0 && this.sunk[index] === 0);
      for (const { tile } of this.looks.filter((look) => isInside(look.tile))) {
        for (const [side, [dq, dr]] of NEIGHBOURS.entries()) {
          if (count === MOST_RIMS || isInside({ q: tile.q + dq, r: tile.r + dr })) continue;
          const angle = radians(60 * side);
          const out = tuning.tile.width / 2 - RIM_WIDTH / 2;
          matrix.makeRotationY(Math.PI / 2 - angle);
          matrix.setPosition(tile.x + Math.cos(angle) * out, 0.03, tile.z + Math.sin(angle) * out);
          this.rims.setMatrixAt(count, matrix);
          this.rims.setColorAt(count, color);
          count += 1;
        }
      }
    }
    this.rims.count = this.hiddenRims.count = count;
  }
}
