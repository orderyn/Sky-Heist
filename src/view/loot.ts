import {
  BoxGeometry,
  type BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  OctahedronGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import type { Item, Rarity } from '../hero/gear';
import type { Drop } from '../hero/haul';
import { clamp01, type Place } from '../math';
import type { Point } from '../sim/arena';
import { STEP, tuning } from '../tuning';
import { Band } from './effects';
import { RARITY_COLORS, RARITY_GLOWS } from './gear-words';
import { Sculpture } from './sculpt';
import type { Spectacle } from './spectacle';
import { plain } from './things';

const STEEL = 0xd5dee8;
const BRASS = 0xe0b95a;
const LEATHER = 0x8a5a36;
const WOOD = 0x80552f;

/** How high the light over an item goes, in metres, and how strong it is. A normal one has none. */
const BEAMS: Record<Rarity, { height: number; wide: number; bright: number }> = {
  normal: { height: 0, wide: 0, bright: 0 },
  magic: { height: 2.6, wide: 0.09, bright: 0.5 },
  rare: { height: 6, wide: 0.14, bright: 0.75 },
  unique: { height: 11, wide: 0.22, bright: 0.95 },
};
/** An item is in the air for this long, in seconds, and what a boss drops a little longer. */
const FALL = 0.6;
const LONG_FALL = 1.1;
/** What a boss drops is there to look at for this long, in seconds. It is in the bag already. */
const SHOWN = 9;
/** Items lie this high, so that nobody loses them in the grass, in metres. */
const LIES = 0.42;
/** They disappear slowly at the end, in seconds. */
const FADES = 5;

/** A small model of what it is, which lies on its side. */
function shapeOf({ slot, role }: Pick<Item, 'slot' | 'role'>): BufferGeometry {
  const shape = new Sculpture();
  switch (slot) {
    case 'weapon':
      if (role === 'tank') shape.add(new CylinderGeometry(0.36, 0.38, 0.08, 6), 0x2b5ca8).add(new CylinderGeometry(0.24, 0.26, 0.12, 6), STEEL).add(new OctahedronGeometry(0.1, 0), BRASS, { at: [0, 0.07, 0] });
      else if (role === 'subDps') shape.add(new TorusGeometry(0.42, 0.04, 5, 14, Math.PI * 0.95).rotateX(Math.PI / 2), 0xa06f3f).add(new CylinderGeometry(0.012, 0.012, 0.84, 4).rotateZ(Math.PI / 2), 0xf2ead8);
      else if (role === 'healer') shape.add(new CylinderGeometry(0.035, 0.03, 1, 6).rotateZ(Math.PI / 2), 0x9a6a3a).add(new OctahedronGeometry(0.13, 0), 0x9ff5dd, { at: [0.55, 0, 0] });
      else shape.add(new BoxGeometry(0.74, 0.05, 0.15), STEEL, { at: [0.2, 0, 0] }).add(new ConeGeometry(0.1, 0.2, 4).rotateZ(-Math.PI / 2), STEEL, { at: [0.66, 0, 0], scale: [1, 0.35, 1] }).add(new BoxGeometry(0.07, 0.09, 0.38), BRASS, { at: [-0.2, 0, 0] }).add(new CylinderGeometry(0.03, 0.03, 0.26, 6).rotateZ(Math.PI / 2), WOOD, { at: [-0.35, 0, 0] });
      break;
    case 'helmet':
      shape.add(new SphereGeometry(0.24, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), STEEL).add(new TorusGeometry(0.24, 0.035, 5, 14).rotateX(Math.PI / 2), BRASS).add(new BoxGeometry(0.4, 0.09, 0.05), BRASS, { at: [0, 0.23, 0] });
      break;
    case 'armor':
      shape.add(new CylinderGeometry(0.27, 0.2, 0.46, 8), STEEL, { scale: [1, 1, 0.65] }).add(new BoxGeometry(0.42, 0.07, 0.3), LEATHER, { at: [0, -0.2, 0] });
      for (const side of [-1, 1]) shape.add(new SphereGeometry(0.12, 8, 6), BRASS, { at: [0.3 * side, 0.2, 0] });
      break;
    case 'boots':
      for (const side of [-1, 1]) shape.add(new CylinderGeometry(0.085, 0.075, 0.3, 7), LEATHER, { at: [-0.05, 0.08, 0.13 * side] }).add(new BoxGeometry(0.27, 0.1, 0.14), LEATHER, { at: [0.04, -0.09, 0.13 * side] }).add(new TorusGeometry(0.085, 0.025, 5, 10).rotateX(Math.PI / 2), BRASS, { at: [-0.05, 0.22, 0.13 * side] });
      break;
    case 'ring':
      shape.add(new TorusGeometry(0.17, 0.035, 6, 16), BRASS).add(new OctahedronGeometry(0.09, 0), 0xff6a5a, { at: [0, 0.21, 0] });
      break;
    case 'amulet':
      shape.add(new TorusGeometry(0.2, 0.018, 5, 18), BRASS).add(new OctahedronGeometry(0.11, 0), 0x6fd8ff, { at: [0, -0.26, 0], scale: [0.8, 1.2, 0.5] });
  }
  return plain(shape);
}

/** One item that can be seen, with the light over it. */
class Shown {
  readonly group = new Group();
  private readonly thing: Mesh;
  private readonly beam: Mesh<BufferGeometry, MeshBasicMaterial> | undefined;
  private readonly ring: Band;
  private hasLanded = false;

  constructor(readonly item: Item, shape: BufferGeometry, solid: MeshLambertMaterial) {
    const color = RARITY_GLOWS[item.rarity];
    const { height, wide } = BEAMS[item.rarity];
    this.thing = new Mesh(shape, solid);
    this.thing.castShadow = true;
    this.thing.scale.setScalar(1.25);
    this.ring = new Band(color, 4);
    this.group.add(this.thing, this.ring.mesh);
    if (height === 0) return;
    const geometry = new CylinderGeometry(wide * 0.5, wide, height, 10, 4, true).translate(0, height / 2, 0);
    const heights = geometry.getAttribute('position');
    // It fades out toward the top.
    const colors = Array.from({ length: heights.count }, (_, i) => [1, 1, 1, (1 - heights.getY(i) / height) ** 1.5]);
    geometry.setAttribute('color', new Float32BufferAttribute(colors.flat(), 4));
    const paint = { color, vertexColors: true, transparent: true, side: DoubleSide, depthWrite: false, fog: false };
    this.beam = new Mesh(geometry, new MeshBasicMaterial(paint));
    this.beam.renderOrder = 5;
    this.group.add(this.beam);
  }

  /** `from` is where it flies out of, as seen from where it lands. Gives true at the moment when it lands. */
  draw(age: number, left: number, fall: number, from: Vector3): boolean {
    const portion = clamp01(age / fall);
    const { thing, beam, ring } = this;
    const { rarity, id } = this.item;
    const over = 1 - portion;
    thing.position.copy(from).multiplyScalar(over);
    thing.position.y += LIES + 5 * portion * over + (portion < 1 ? 0 : 0.06 * Math.sin(age * 2.2));
    thing.rotation.set(portion < 1 ? age * 13 : 0, id + age * (portion < 1 ? 7 : 0.9), 0.25);
    const solid = clamp01(left / FADES);
    const since = Math.max(0, age - fall);
    thing.visible = left > 0;
    // It shoots up when the item lands, and then beats slowly.
    const flash = Math.exp(-3 * since);
    ring.mesh.visible = portion === 1;
    ring.mesh.position.y = 0.09;
    ring.draw(0.48 + 0.9 * flash, 0.07 + 0.12 * flash, solid * (0.45 + 0.3 * flash + 0.1 * Math.sin(age * 3)));
    if (beam) {
      beam.visible = portion === 1;
      beam.scale.set(1 + 1.8 * flash, clamp01(since * 5), 1 + 1.8 * flash);
      beam.material.opacity = solid * BEAMS[rarity].bright * (0.85 + 0.15 * Math.sin(age * 3) + flash);
    }
    const lands = portion === 1 && !this.hasLanded;
    this.hasLanded ||= lands;
    return lands;
  }

  dispose(): void {
    this.ring.mesh.geometry.dispose();
    this.ring.mesh.material.dispose();
    this.beam?.geometry.dispose();
    this.beam?.material.dispose();
  }
}

/** Where to write the name of an item. */
export interface LootSign {
  item: Item;
  at: Place;
}

interface Won {
  item: Item;
  at: Point;
  age: number;
}

/** Everything that lies on the ground for this player, and what a boss has just dropped for them. */
export class Loot {
  readonly group = new Group();
  /** The items that can be read about right now. */
  signs: LootSign[] = [];
  private readonly solid = new MeshLambertMaterial({ vertexColors: true });
  private readonly shapes = new Map<string, BufferGeometry>();
  private readonly shown = new Map<number, Shown>();
  private won: Won[] = [];

  /** A boss drops this. It lands between the boss and the player, beside the others. */
  win(item: Item, { x, z }: Point): void {
    const angle = Math.atan2(z, x) + [0, 0.42, -0.42, 0.84][this.won.length % 4]!;
    const far = Math.max(5.5, Math.min(9, Math.hypot(x, z) - 2.5));
    this.won.push({ item, at: { x: Math.cos(angle) * far, z: Math.sin(angle) * far }, age: -0.35 * this.won.length });
  }

  /** `toScene` turns a place in the world into one in the scene, and `heightAt` tells how high the ground is there. */
  draw(drops: Drop[], time: number, toScene: (at: Point) => Point, heightAt: (at: Point) => number, spectacle: Spectacle, elapsed: number): void {
    this.signs = [];
    for (const one of this.won) one.age += elapsed;
    this.won = this.won.filter(({ age }) => age < SHOWN);
    const seen = new Set<number>();
    const show = (item: Item, at: Point, age: number, left: number, fall: number, from: Vector3) => {
      seen.add(item.id);
      const y = heightAt(at);
      const one = this.shown.get(item.id) ?? this.add(item);
      one.group.visible = age >= 0;
      one.group.position.set(at.x, y, at.z);
      if (one.draw(Math.max(0, age), left, fall, from) && age < fall + 0.5) {
        const color = RARITY_COLORS[item.rarity];
        const middle = new Vector3(at.x, y + LIES, at.z);
        spectacle.sparks(middle, color, { normal: 5, magic: 12, rare: 26, unique: 50 }[item.rarity], new Vector3(0, 3, 0), 4);
        if (item.rarity !== 'normal') spectacle.flash(middle, color, item.rarity === 'magic' ? 1.6 : 3.4, 0.25);
      }
      if (age >= fall) this.signs.push({ item, at: { x: at.x, y: y + LIES, z: at.z } });
    };
    for (const { item, x, z, until } of drops) {
      const left = (until - time) * STEP;
      show(item, toScene({ x, z }), tuning.gear.drops.lasts - left, left, FALL, new Vector3(0, 0.6, 0));
    }
    for (const { item, at, age } of this.won) show(item, at, age, SHOWN - age, LONG_FALL, new Vector3(-at.x, 4.5, -at.z));
    for (const [id, one] of this.shown) {
      if (seen.has(id)) continue;
      this.group.remove(one.group);
      one.dispose();
      this.shown.delete(id);
    }
  }

  private add(item: Item): Shown {
    const kind = `${item.slot} ${item.role}`;
    const shape = this.shapes.get(kind) ?? shapeOf(item);
    this.shapes.set(kind, shape);
    const one = new Shown(item, shape, this.solid);
    this.shown.set(item.id, one);
    this.group.add(one.group);
    return one;
  }
}
