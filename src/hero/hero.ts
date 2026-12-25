import { type Boss, BOSSES } from '../sim/bosses';
import { type Role, ROLES } from '../sim/roles';
import { attempt, type Check, list, number, oneOf, shape, whole } from '../online/checks';
import { levelAt, MOST_EXPERIENCE } from './levels';
import { isWhole, NODES, packTree } from './tree';

/** What a player keeps from one visit to the next. It is one hero, whichever role they pick. */
export interface Hero {
  experience: number;
  /** The bosses they have beaten at least once. */
  beaten: Boss[];
  /** The nodes they have taken, for each role on its own. */
  trees: Record<Role, number[]>;
}

/** What decides how strong a hero is in one role: their level and the nodes they have, packed. */
export interface Build {
  level: number;
  tree: string;
}

/** Someone who has just begun. */
export const PLAIN: Build = { level: 1, tree: '' };

export const newHero = (): Hero => ({
  experience: 0,
  beaten: [],
  trees: { tank: [], dps: [], subDps: [], healer: [] },
});

export const levelOf = ({ experience }: Hero) => levelAt(experience);

/** Each level after the first is good for a point, and so is the first win over each boss. */
export const pointsOf = (hero: Hero) => levelOf(hero) - 1 + hero.beaten.length;
/** The most nodes that anybody can have at some level. */
export const mostNodes = (level: number) => level - 1 + BOSSES.length;

export const pointsLeft = (hero: Hero, role: Role) => pointsOf(hero) - hero.trees[role].length;

export const buildOf = (hero: Hero, role: Role): Build => ({ level: levelOf(hero), tree: packTree(hero.trees[role]) });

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

/** Changes the nodes of one role, if the hero has enough points and every node can be reached. */
export function changeTree(hero: Hero, role: Role, nodes: number[]): boolean {
  if (nodes.length > pointsOf(hero) || !isWhole(role, nodes)) return false;
  hero.trees[role] = [...nodes];
  return true;
}

export const readNodes: Check<number[]> = list(whole(0, NODES.length - 1), NODES.length);

const fields = shape<Hero>({
  experience: number(0, MOST_EXPERIENCE),
  beaten: list(oneOf(...BOSSES), BOSSES.length),
  trees: shape<Hero['trees']>({ tank: readNodes, dps: readNodes, subDps: readNodes, healer: readNodes }),
});

/** Turns what was stored or sent into a hero, or gives nothing if it makes no sense. A tree that does not fit any more starts over. */
export function readHero(value: unknown): Hero | undefined {
  const hero = attempt(fields, value);
  if (!hero) return undefined;
  hero.beaten = [...new Set(hero.beaten)];
  for (const role of ROLES) if (!changeTree(hero, role, hero.trees[role])) hero.trees[role] = [];
  return hero;
}
