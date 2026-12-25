import { type Check, list, number, oneOf, shape, whole } from '../online/checks';
import type { Boss } from '../sim/bosses';
import type { Role } from '../sim/roles';
import { steps, tuning } from '../tuning';
import { breaksAtOnce, type Gear, type Item, keep, type Kept, makeItem, readGear, readItem, rollRarity, treasureOf } from './gear';
import { type Hero, levelOf } from './hero';

const { drops: numbers } = tuning.gear;

/** An item on the ground, which only one player can see. Its place counts from the village. */
export interface Drop {
  item: Item;
  x: number;
  z: number;
  /** The step on the shared clock when it is gone. */
  until: number;
}

/** What has become of an item. Those from a boss never lie on the ground. */
export interface Found {
  item: Item;
  kept: Kept;
  from: 'ground' | 'boss';
}

/** All that a player has to know about their items. */
export interface HaulNews {
  drops: Drop[];
  gear: Gear;
  found: Found[];
}

/** Everybody should see it fall first. This comes in steps. */
const FALLS = steps(0.7);

interface Lying extends Drop {
  /** The step from which on it can be picked up. */
  from: number;
  /** Whether they know that they have no space for it. */
  isTold: boolean;
}

/** They lie this far from where the monster was, in metres. */
const SCATTER = 1.1;
/** Whoever has no space for an item hears of it once, until they have been this far away from it. */
const AWAY = 2;

/**
 * What the monsters and the bosses drop for one player. A server runs this for
 * the heroes it keeps. Everywhere else, the player's own page does.
 */
export class Haul {
  private drops: Lying[] = [];
  private found: Found[] = [];
  private hasNews = false;

  constructor(private readonly random: () => number = Math.random) {}

  /** A small monster has been beaten close to the hero, who has learned something from it. */
  slain(hero: Hero, role: Role, monster: { level: number; x: number; z: number }, time: number): void {
    const { random } = this;
    if (random() >= numbers.chance) return;
    const level = Math.min(levelOf(hero), monster.level);
    const item = makeItem(hero.gear, { role, level, rarity: rollRarity(random) }, random);
    if (breaksAtOnce(hero.gear, item)) return this.take(hero, item, 'ground');
    const angle = random() * 2 * Math.PI;
    const at = { x: monster.x + SCATTER * Math.cos(angle), z: monster.z + SCATTER * Math.sin(angle) };
    const now = Math.round(time);
    this.drops.push({ item, ...at, until: now + steps(numbers.lasts), from: now + FALLS, isTold: false });
    this.hasNews = true;
  }

  /** The hero has beaten a boss. What it drops goes right to them. */
  won(hero: Hero, role: Role, boss: Boss): void {
    const level = Math.min(levelOf(hero), tuning.levels.bosses[boss]);
    for (const item of treasureOf(hero.gear, { boss, role, level }, this.random)) this.take(hero, item, 'boss');
  }

  /** Whether `pass` would do anything. */
  isNear(place: { x: number; z: number }, time: number): boolean {
    return this.drops.some((drop) => {
      if (drop.isTold) return time > drop.until || this.gap(drop, place) > numbers.reach + AWAY;
      return time > drop.until || (time >= drop.from && this.gap(drop, place) <= numbers.reach);
    });
  }

  /** The hero is in a place, and picks up what lies there. */
  pass(hero: Hero, place: { x: number; z: number }, time: number): void {
    for (const drop of [...this.drops]) {
      const gap = this.gap(drop, place);
      if (time > drop.until) this.remove(drop);
      else if (gap > numbers.reach + AWAY) drop.isTold = false;
      if (time > drop.until || time < drop.from || gap > numbers.reach) continue;
      const kept = keep(hero.gear, drop.item);
      if (kept !== 'full') this.remove(drop);
      if (kept === 'full' && drop.isTold) continue;
      drop.isTold = kept === 'full';
      this.found.push({ item: drop.item, kept, from: 'ground' });
      this.hasNews = true;
    }
  }

  /** What is new since the last time, or everything there is. */
  tell(gear: Gear, again = false): HaulNews | undefined {
    if (!this.hasNews && !again) return undefined;
    this.hasNews = false;
    return { drops: this.drops.map(({ item, x, z, until }) => ({ item, x, z, until })), gear, found: this.found.splice(0) };
  }

  private take(hero: Hero, item: Item, from: Found['from']): void {
    this.found.push({ item, kept: keep(hero.gear, item, from === 'boss'), from });
    this.hasNews = true;
  }

  private remove(drop: Drop): void {
    this.drops = this.drops.filter((one) => one !== drop);
    this.hasNews = true;
  }

  private gap({ x, z }: Drop, place: { x: number; z: number }): number {
    return Math.hypot(x - place.x, z - place.z);
  }
}

const place = number(-1000, 1000);
/** What a server tells a player. */
export const readHaul: Check<HaulNews> = shape<HaulNews>({
  drops: list(shape<Drop>({ item: readItem, x: place, z: place, until: whole(0, Number.MAX_SAFE_INTEGER) }), 1000),
  gear: readGear,
  found: list(shape<Found>({ item: readItem, kept: oneOf('worn', 'bag', 'broken', 'full'), from: oneOf('ground', 'boss') }), 1000),
});
