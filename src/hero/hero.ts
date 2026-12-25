import { type Boss, BOSSES } from '../sim/bosses';
import { type Role, ROLES } from '../sim/roles';
import { attempt, type Check, list, number, oneOf, shape, whole } from '../online/checks';
import { tuning } from '../tuning';
import { type Gear, newGear, packGear, readGear } from './gear';
import { levelAt, MOST_EXPERIENCE } from './levels';
import { isWhole, NODES, packTree } from './tree';

/** What a player keeps from one visit to the next. It is one hero, whichever role they pick. */
export interface Hero {
  experience: number;
  /** The bosses they have beaten at least once. */
  beaten: Boss[];
  /** The nodes they have taken, for each role on its own. */
  trees: Record<Role, number[]>;
  gear: Gear;
}

/** What decides how strong a hero is in one role: their level, and the nodes and the equipment they have, packed. */
export interface Build {
  level: number;
  tree: string;
  gear: string;
}

/** Someone who has just begun. */
export const PLAIN: Build = { level: 1, tree: '', gear: '' };

export const newHero = (): Hero => ({
  experience: 0,
  beaten: [],
  trees: { tank: [], dps: [], subDps: [], healer: [] },
  gear: newGear(),
});

export const levelOf = ({ experience }: Hero) => levelAt(experience);

/** Each level after the first is good for a point, and so is the first win over each boss. */
export const pointsOf = (hero: Hero) => levelOf(hero) - 1 + hero.beaten.length;
/** The most nodes that anybody can have at some level. */
export const mostNodes = (level: number) => level - 1 + BOSSES.length;

export const pointsLeft = (hero: Hero, role: Role) => pointsOf(hero) - hero.trees[role].length;

export const buildOf = (hero: Hero, role: Role): Build => ({
  level: levelOf(hero),
  tree: packTree(hero.trees[role]),
  gear: packGear(hero.gear, role),
});

/** Adds experience, and says how many levels that was good for. */
export function learn(hero: Hero, experience: number): number {
  const before = levelOf(hero);
  hero.experience = Math.min(MOST_EXPERIENCE, hero.experience + experience);
  return levelOf(hero) - before;
}

/** Notes a win over a boss, and says whether it was the first. */
export function noteWin(hero: Hero, boss: Boss): boolean {
  if (hero.beaten.includes(boss)) return false;
  hero.beaten.push(boss);
  return true;
}

/** What it costs to take back so many nodes, in shards. It is free at first. */
export const priceOfBack = (hero: Hero, count: number) =>
  levelOf(hero) > tuning.gear.takingBack.freeUntil ? count * tuning.gear.takingBack.shards : 0;

/** Changes the nodes of one role, if the hero has enough points and shards and every node can be reached. */
export function changeTree(hero: Hero, role: Role, nodes: number[]): boolean {
  if (nodes.length > pointsOf(hero) || !isWhole(role, nodes)) return false;
  const price = priceOfBack(hero, hero.trees[role].filter((id) => !nodes.includes(id)).length);
  if (price > hero.gear.shards) return false;
  if (price > 0) {
    hero.gear.shards -= price;
    hero.gear.changes += 1;
  }
  hero.trees[role] = [...nodes];
  return true;
}

export const readNodes: Check<number[]> = list(whole(0, NODES.length - 1), NODES.length);

const fields = shape<Omit<Hero, 'gear'> & { gear: Gear | undefined }>({
  experience: number(0, MOST_EXPERIENCE),
  beaten: list(oneOf(...BOSSES), BOSSES.length),
  trees: shape<Hero['trees']>({ tank: readNodes, dps: readNodes, subDps: readNodes, healer: readNodes }),
  // Heroes from before there was equipment have none, and nobody loses their hero over an item.
  gear: (value) => attempt(readGear, value),
});

/** Turns what was stored or sent into a hero, or gives nothing if it makes no sense. A tree that does not fit any more starts over, and no item has a higher level than the hero. */
export function readHero(value: unknown): Hero | undefined {
  const read = attempt(fields, value);
  if (!read) return undefined;
  const hero: Hero = { ...read, gear: read.gear ?? newGear() };
  const level = levelOf(hero);
  for (const item of [...hero.gear.worn, ...hero.gear.bag]) item.level = Math.min(item.level, level);
  hero.beaten = [...new Set(hero.beaten)];
  for (const role of ROLES) if (!changeTree(hero, role, hero.trees[role])) hero.trees[role] = [];
  return hero;
}
