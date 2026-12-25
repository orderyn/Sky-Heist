import {
  CircleGeometry,
  Color,
  EqualStencilFunc,
  GreaterDepth,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  Quaternion,
  Shape,
  ShapeGeometry,
  Vector3,
} from 'three';
import { clamp01, mix } from '../math';
import type { Figure } from '../online/teammate';
import { scatter } from '../random';
import {
  type Arena,
  type Cell,
  createArena,
  type Fire,
  gridToWorld,
  isInHole,
  isPartOf,
  NEIGHBOURS,
  ringOf,
  type Tile,
  tilesApart,
} from '../sim/arena';
import type { Boss } from '../sim/bosses';
import { roleIn } from '../sim/roles';
import { isRed, type Strike } from '../sim/warden';
import { radians, STEP, tuning } from '../tuning';
import { standsOn } from './danger';
import { ROLE_COLORS } from './figures';
import type { Picture } from './scene';
import { copies, flat, WARDEN } from './shapes';
import {
  CORNER,
  decorShapes,
  earthShape,
  grassPaint,
  grassShape,
  middleShape,
  TILE_THICKNESS,
  tileShape,
} from './tiles';

/** Where the Ember King stands, the grass has dried up, and around the Storm Herald it is cold. */
const GRASS: Record<Boss, [number, number, number]> = {
  warden: [0x78c262, 0x6fb95c, 0x84cb6c],
  ember: [0xb9a95c, 0xae9a54, 0xc4b56a],
  storm: [0x6fae98, 0x66a38e, 0x7bbaa4],
};
/** Bare ground next to the Warden. */
const WORN = 0xb3ae98;
const EARTH = [0xa08268, 0x8f735e];
/** Every so many tiles have flowers, pebbles or old stones on them. */
const DECOR_EVERY = 1.7;

/** The red of tiles that are about to be hit, and of those that will also fall. The darker one fills them up until the hit. */
const RED = { hit: [0xff9a8a, 0xff6e5c], falls: [0xff5f50, 0xcf2215] } as const;
/** Ground that has been hit and is about to fall. */
const BROKEN = 0xa0553f;
/** Ground that burns, which flickers between these two. */
const BURNT = new Color(0x4a2418);
const GLOWING = new Color(0xff7a22);
/** How quickly a fire spreads and goes out, in seconds. */
const CATCH_FIRE = 0.35;
/** How quickly tiles turn red, and back, in seconds. */
const TURN_RED = 0.1;
const TURN_BACK = 0.3;
/** Ground that grows back starts to come up this long before it is whole, from this far below. */
const GROW_TIME = 0.55;
const GROWS_FROM = 2;
/** Tiles that fall farther than this are out of sight. */
const OUT_OF_SIGHT = 45;
/** The outline of the red tiles. A Shockmark and a Grasp have the color of the player they follow. */
const RIM = 0xffffff;
const MOST_RIMS = 420;
const RIM_WIDTH = 0.15;
/** The tile of a Grasp turns white for as long as a dash gets the player away. */
const DASH_NOW = 0xffffff;
/** The arrows that call everyone together move this far, in metres, and this often a second. */
const ARROW_WAY = 0.9;
const ARROW_RATE = 0.85;

/** What stays the same about the look of one tile. */
interface Look {
  tile: Tile;
  color: Color;
  /** Which of the greens it has, if there is grass on it, and how bright it is. */
  shade: { grass: number | undefined; light: number };
  /** The lump of earth under it, as seen from the tile. */
  earth: Matrix4;
  /** Which way round it lies. All six look the same but for the grass on it. */
  turn: Matrix4;
  /** What lies on it: which of the shapes, and which copy of that. */
  decor: { kind: number; copy: number } | undefined;
  /** How it tumbles when it falls. */
  spin: Vector3;
  /** The indexes of the tiles around it, in the order of `NEIGHBOURS`. There is none past the edge. */
  next: (number | undefined)[];
}

/** When a tile falls, and when it is whole again, if ever. */
interface Fall {
  fallsAt: number;
  growsAt: number;
}

/** The island. Its tiles turn red, shake, fall away and grow back. */
export class Ground {
  readonly group = new Group();
  private readonly looks: Look[];
  private readonly tops: InstancedMesh;
  private readonly earth: InstancedMesh;
  /** Everything that grows on the tiles. The grass shares its places and colors with the tops. */
  private readonly plants: InstancedMesh[];
  private readonly grass: InstancedMesh;
  private readonly decor: InstancedMesh[];
  private readonly wind = { value: 0 };
  /** Grow over the red tiles, and cover them at the moment of the hit. */
  private readonly fills: InstancedMesh;
  /** Lines around the red tiles, and the same lines where the Warden hides them. */
  private readonly rims: InstancedMesh;
  private readonly hiddenRims: InstancedMesh;
  /** Point to the middle of an island that a Skyfall is about to hit. */
  private readonly arrows: InstancedMesh;
  /** How far each tile is below its place, in metres. */
  private readonly sunk: number[];
  private isStill = false;
  private boss: Boss = 'warden';

  constructor() {
    const random = scatter(5);
    // The tiles with grass come first, and the bare ones last.
    const isBare = (tile: Tile) => ringOf(tile) === tuning.island.firstRing;
    const tiles = [...createArena().tiles].sort((a, b) => Number(isBare(a)) - Number(isBare(b)));
    const decor = decorShapes();
    const used = decor.map(() => 0);
    this.sunk = tiles.map(() => 0);
    const nameOf = ({ q, r }: Cell) => `${q},${r}`;
    const indexes = new Map(tiles.map((tile, index) => [nameOf(tile), index]));
    const any = () => random() * 2 - 1;
    this.looks = tiles.map((tile) => {
      const ring = ringOf(tile);
      const grass = isBare(tile) ? undefined : (((tile.q - tile.r) % 3) + 3) % 3;
      const depth = 2.2 + (tuning.island.lastRing - ring) * 0.9 + random() * 1.4;
      const wanted = Math.floor(random() * decor.length * DECOR_EVERY);
      const kind = isBare(tile) ? 2 : wanted;
      const shade = { grass, light: 0.96 + 0.08 * random() };
      return {
        tile,
        shade,
        turn: new Matrix4().makeRotationY(radians(60 * Math.floor(random() * 6))),
        decor: kind < decor.length ? { kind, copy: used[kind]!++ } : undefined,
        color: colorOf(shade, 'warden'),
        earth: new Matrix4()
          .makeScale(1, depth, 1)
          .setPosition(0, -TILE_THICKNESS - depth / 2, 0),
        spin: new Vector3(any(), 0, any()).multiplyScalar(0.9),
        next: NEIGHBOURS.map(([dq, dr]) => indexes.get(nameOf({ q: tile.q + dq, r: tile.r + dr }))),
      };
    });

    const inPlace = { at: new Vector3(), scale: new Vector3(1, 1, 1) };
    const painted = new MeshLambertMaterial({ vertexColors: true });
    this.tops = copies(tileShape(), painted, tiles.map(() => ({ ...inPlace, color: 0xffffff })));
    this.earth = copies(earthShape(), painted, tiles.map(() => ({ ...inPlace, color: EARTH[random() > 0.5 ? 0 : 1]! })));
    const grass = copies(grassShape(), grassPaint(this.wind), tiles.filter((tile) => !isBare(tile)).map(() => inPlace));
    grass.instanceMatrix = this.tops.instanceMatrix;
    grass.instanceColor = this.tops.instanceColor;
    this.decor = decor.map((shape, kind) => copies(shape, painted, Array.from({ length: used[kind]! }, () => inPlace)));
    this.grass = grass;
    this.plants = [grass, ...this.decor];
    for (const mesh of [this.tops, ...this.plants]) mesh.receiveShadow = true;
    for (const mesh of [this.tops, this.earth, ...this.plants]) mesh.frustumCulled = false;
    this.group.add(...this.plants);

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
    const white = new MeshBasicMaterial({ transparent: true, opacity: 0.92, depthWrite: false });
    this.arrows = copies(arrowShape(), white, tiles.map(() => ({ ...inPlace })));
    this.rims.renderOrder = 1;
    this.hiddenRims.renderOrder = 2;
    this.arrows.renderOrder = 3;
    for (const mesh of [this.fills, this.rims, this.hiddenRims, this.arrows]) {
      // They are somewhere else in every frame.
      mesh.frustumCulled = false;
      mesh.count = 0;
    }
    this.group.add(this.tops, this.earth, this.fills, this.rims, this.hiddenRims, this.arrows);

    const middle = new Mesh(middleShape(WORN, EARTH[1]!), painted);
    middle.receiveShadow = true;
    this.group.add(middle);
  }

  /** Leaves out some of the blades. */
  simplify(isSimple: boolean): void {
    const { index, attributes } = this.grass.geometry;
    const all = (index ?? attributes.position!).count;
    this.grass.geometry.setDrawRange(0, isSimple ? Math.floor(all / 6) * 3 : Infinity);
  }

  /** From far away, nobody sees what grows there. */
  showPlants(shown: boolean): void {
    for (const mesh of this.plants) mesh.visible = shown;
  }

  draw({ strikes, arena, me, team, boss }: Pick<Picture, 'strikes' | 'arena' | 'me' | 'team' | 'boss'>, elapsed: number): void {
    const { time } = me;
    this.wind.value += elapsed;
    const { holes, losses, fires } = arena;
    const red = strikes.filter(({ startsAt, landsAt }) => {
      return time >= startsAt && (time - landsAt) * STEP < TURN_BACK;
    });
    const isWhole = holes.length === 0 && losses.length === 0 && this.sunk.every((far) => far === 0);
    const isStill = red.length === 0 && fires.length === 0 && isWhole;
    if (isStill && this.isStill && boss === this.boss) return;
    this.isStill = isStill;
    if (boss !== this.boss) for (const look of this.looks) look.color = colorOf(look.shade, boss);
    this.boss = boss;

    let filled = 0;
    const place = new Matrix4();
    for (const [index, { tile, earth, turn, decor }] of this.looks.entries()) {
      const falls: Fall[] = [
        ...holes.filter((hole) => isInHole(tile, hole) && time < hole.growsAt),
        ...losses.filter((loss) => isPartOf(tile, loss)).map(({ fallsAt }) => ({ fallsAt, growsAt: Infinity })),
      ];
      const onTile = red.filter((strike) => isRed(tile, strike, arena));
      const isGrabbed = onTile.some(({ kind, landsAt }) => kind === 'grasp' && time < landsAt);
      this.place(place, index, falls, isGrabbed, time, elapsed);
      const turned = new Matrix4().multiplyMatrices(place, turn);
      this.tops.setMatrixAt(index, turned);
      this.earth.setMatrixAt(index, new Matrix4().multiplyMatrices(turned, earth));
      if (decor) this.decor[decor.kind]!.setMatrixAt(decor.copy, turned);

      const { color, fill, portion } = this.color(index, onTile, falls, time);
      const burning = Math.max(0, ...fires.filter((fire) => isInHole(tile, fire)).map((fire) => heatOf(fire, time)));
      if (burning > 0) {
        const flicker = 0.42 + 0.2 * Math.sin(time * 0.21 + index * 1.7) + 0.12 * Math.sin(time * 0.37 + index);
        color.lerp(new Color().lerpColors(BURNT, GLOWING, flicker), 0.9 * burning);
      }
      this.tops.setColorAt(index, color);
      if (portion <= 0 || this.sunk[index]! > 0) continue;
      this.fills.setMatrixAt(filled, new Matrix4().makeScale(portion, 1, portion).setPosition(tile.x, 0.03, tile.z));
      this.fills.setColorAt(filled, fill);
      filled += 1;
    }
    this.fills.count = filled;
    const coming = red.filter(({ landsAt }) => time < landsAt);
    this.drawRims(coming, [me, ...team], arena);
    this.drawArrows(coming.filter(({ kind }) => kind === 'skyfall' || kind === 'meteor'), arena, time);
    for (const mesh of [this.tops, this.earth, this.fills, this.rims]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
    for (const mesh of this.decor) mesh.instanceMatrix.needsUpdate = true;
  }

  /** Works out where a tile is. `falls` is every time it falls or has fallen, and one that is `isGrabbed` has a hand under it. */
  private place(to: Matrix4, index: number, falls: Fall[], isGrabbed: boolean, time: number, elapsed: number): void {
    const { tile, spin } = this.looks[index]!;
    const at = new Vector3(tile.x, 0, tile.z);
    const turn = new Quaternion();
    let size = 1;

    const open = falls.filter(({ fallsAt }) => fallsAt <= time);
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
      if (falls.length > 0 || isGrabbed) {
        const left = (Math.min(...falls.map(({ fallsAt }) => fallsAt)) - time) * STEP;
        const strength = isGrabbed ? 1.6 : mix(1, 0.35, clamp01(left / 1.2));
        const shiver = (speed: number) => Math.sin(time * speed + index * 2.4) * strength;
        at.y = shiver(1.9) * 0.05 - 0.06 * strength;
        turn.setFromAxisAngle(new Vector3(shiver(1.3), 0, shiver(1.6)).normalize(), 0.035 * strength);
      }
    }
    at.y -= this.sunk[index]!;
    to.compose(at, turn, new Vector3(size, size, size));
  }

  /** The color of a tile, and how much of it the red has filled up. */
  private color(index: number, red: Strike[], falls: Fall[], time: number) {
    const color = this.looks[index]!.color.clone();
    const { tile } = this.looks[index]!;
    if (falls.some(({ fallsAt }) => time < fallsAt)) color.lerp(new Color(BROKEN), 0.85);
    const fill = new Color();
    let portion = 0;
    for (const strike of red) {
      const { kind, startsAt, landsAt } = strike;
      const [light, dark] = fallsWith(tile, strike) ? RED.falls : RED.hit;
      const fade = clamp01(1 - ((time - landsAt) * STEP) / TURN_BACK);
      const strength = clamp01(((time - startsAt) * STEP) / TURN_RED) * fade;
      color.lerp(new Color(time < landsAt ? light : dark), strength);
      const filled = time < landsAt ? (time - startsAt) / (landsAt - startsAt) : 0;
      if (filled <= portion) continue;
      portion = filled;
      const canDash = kind === 'grasp' && (landsAt - time) * STEP <= tuning.warden.grasp.dodge;
      fill.set(canDash ? DASH_NOW : dark);
    }
    return { color, fill, portion };
  }

  /** Draws a line around the tiles of every big attack that is on its way. Under a burning rock, it has the color of whoever is there. */
  private drawRims(strikes: Strike[], figures: Figure[], arena: Arena): void {
    let count = 0;
    const color = new Color();
    const matrix = new Matrix4();
    for (const strike of strikes) {
      const { kind, follows } = strike;
      const owner = kind === 'meteor' ? figures.find((one) => standsOn(one, strike, arena))?.seat : follows;
      color.set(owner === undefined ? RIM : ROLE_COLORS[roleIn(owner)]);
      const isInside = this.looks.map(({ tile }, index) => this.sunk[index] === 0 && isRed(tile, strike, arena));
      for (const [index, { tile, next }] of this.looks.entries()) {
        if (!isInside[index]) continue;
        for (const [side, beyond] of next.entries()) {
          // When nearly everything is red, only the safe ground needs an outline.
          const isNeeded = beyond === undefined ? kind !== 'pillars' : !isInside[beyond];
          if (!isNeeded || count === MOST_RIMS) continue;
          const angle = radians(60 * side);
          const out = tuning.tile.width / 2 - RIM_WIDTH / 2;
          matrix.makeRotationY(Math.PI / 2 - angle);
          matrix.setPosition(tile.x + Math.cos(angle) * out, 0.045, tile.z + Math.sin(angle) * out);
          this.rims.setMatrixAt(count, matrix);
          this.rims.setColorAt(count, color);
          count += 1;
        }
      }
    }
    this.rims.count = this.hiddenRims.count = count;
  }

  /** Arrows that run inward over the red tiles, because there everyone has to stand together. */
  private drawArrows(strikes: Strike[], arena: Arena, time: number): void {
    let count = 0;
    for (const [index, { tile }] of this.looks.entries()) {
      const strike = strikes.find((one) => isRed(tile, one, arena));
      if (!strike || this.sunk[index] !== 0) continue;
      const middle = gridToWorld(strike.q, strike.r);
      const [dx, dz] = [middle.x - tile.x, middle.z - tile.z];
      const distance = Math.hypot(dx, dz);
      if (distance === 0) continue;
      const beat = (time * STEP * ARROW_RATE + distance * 0.12) % 1;
      const along = ((beat - 0.5) * ARROW_WAY) / distance;
      const matrix = new Matrix4().makeRotationY(-Math.atan2(dz, dx));
      const size = Math.min(1, 2.2 * Math.sin(beat * Math.PI));
      matrix.scale(new Vector3(size, 1, size)).setPosition(tile.x + dx * along, 0.06, tile.z + dz * along);
      this.arrows.setMatrixAt(count, matrix);
      count += 1;
    }
    this.arrows.count = count;
    this.arrows.instanceMatrix.needsUpdate = true;
  }
}

const colorOf = ({ grass, light }: Look['shade'], boss: Boss) =>
  new Color(grass === undefined ? WORN : GRASS[boss][grass]).multiplyScalar(light);

/** How strongly a patch burns right now, from 0 to 1. */
const heatOf = ({ startsAt, endsAt }: Fire, time: number) =>
  clamp01(((time - startsAt) * STEP) / CATCH_FIRE) * clamp01(((endsAt - time) * STEP) / CATCH_FIRE);

/** Whether a red tile falls away once it has been hit. */
function fallsWith(tile: Cell, strike: Strike): boolean {
  if (strike.kind === 'skyfall') return true;
  return (strike.kind === 'slam' || strike.kind === 'mark') && tilesApart(tile, strike) <= tuning.patch.rings;
}

/** A wide arrowhead that lies flat and points along +x. */
function arrowShape(): ShapeGeometry {
  const shape = new Shape();
  shape.moveTo(-0.34, 0.58);
  shape.lineTo(0, 0.58);
  shape.lineTo(0.4, 0);
  shape.lineTo(0, -0.58);
  shape.lineTo(-0.34, -0.58);
  shape.lineTo(0.06, 0);
  shape.closePath();
  return new ShapeGeometry(shape).rotateX(-Math.PI / 2);
}
