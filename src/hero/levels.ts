import type { Boss } from '../sim/bosses';
import { tuning } from '../tuning';

const { most, hunting, growth, far } = tuning.levels;

/** What beating a small monster of some level is worth to somebody who can learn from it. */
const worth = (level: number) => Math.round(growth.experience.first * (1 + growth.experience.more * (level - 1)));

/** What it takes to get from a level to the next one: so many minutes among monsters of one's own level. */
export const experienceFor = (level: number) =>
  10 * Math.round(((hunting.first + hunting.more * (level - 1)) * hunting.perMinute * worth(level)) / 10);

/** What it takes to get to each level from the start. The first two places are for level 0 and level 1. */
const TOTALS = [0, 0];
for (let level = 1; level < most; level++) TOTALS.push(TOTALS[level]! + experienceFor(level));

/** All the experience that there is. */
export const MOST_EXPERIENCE = TOTALS[most]!;

export function levelAt(experience: number): number {
  let level = 1;
  while (level < most && experience >= TOTALS[level + 1]!) level += 1;
  return level;
}

/** How much of the way to the next level is done, and how long that way is. Somebody at the last level has none left. */
export function progressAt(experience: number): { level: number; done: number; needed: number } {
  const level = levelAt(experience);
  return { level, done: experience - TOTALS[level]!, needed: level === most ? 0 : experienceFor(level) };
}

/** Nobody learns much from what is far below them. */
function shareOf(level: number, of: number): number {
  const below = level - of;
  return below >= far.none ? 0 : below >= far.half ? 0.5 : 1;
}

/** What somebody of some level learns from beating a small monster. */
export const fromMonster = (level: number, monster: number) => Math.round(worth(monster) * shareOf(level, monster));

/** The same for a boss, which is worth as much as some minutes among monsters of its level. */
export function fromBoss(level: number, boss: Boss): number {
  const of = tuning.levels.bosses[boss];
  return Math.round(tuning.levels.bossMinutes * hunting.perMinute * worth(of) * shareOf(level, of));
}
