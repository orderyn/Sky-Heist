import { steps, tuning } from '../tuning';
import type { Role } from './roles';

/** The special skills, which use up a full meter. */
export const SPELLS = [
  'worldbreaker',
  'stoppedClock',
  'crimsonDomain',
  'skycleave',
  'singularity',
  'explosion',
  'zenith',
  'lifewind',
] as const;
export type SpellKind = (typeof SPELLS)[number];

/** The two that each role can choose from. */
export const SPECIALS: Record<Role, readonly [SpellKind, SpellKind]> = {
  tank: ['worldbreaker', 'stoppedClock'],
  dps: ['crimsonDomain', 'skycleave'],
  subDps: ['singularity', 'explosion'],
  healer: ['zenith', 'lifewind'],
};

/** A special skill that is under way. Everyone's screen shows it from the same step on. */
export interface Spell {
  id: number;
  kind: SpellKind;
  /** The seat of whoever casts it. */
  seat: number;
  startsAt: number;
  /** The damage that it has done so far. */
  dealt: number;
}

/** One moment at which a spell hurts the boss, in steps from its start. */
interface Blow {
  at: number;
  damage: number;
}

/** When a spell hurts the boss, and how much. A Skycleave does more than this for each crack. */
export function blowsOf(kind: SpellKind): Blow[] {
  const spell = tuning.specials[kind];
  if (!('damage' in spell)) return [];
  if (!('every' in spell)) return [{ at: steps(spell.at), damage: spell.damage }];
  const { from, to, every, end, damage } = spell;
  const count = Math.round((to - from) / every);
  // The last one counts as several.
  const part = damage / (count + end);
  const cuts = Array.from({ length: count }, (_, i) => ({ at: steps(from + i * every), damage: part }));
  return [...cuts, { at: steps(to), damage: part * end }];
}

/** Whether a spell needs a boss that can be hurt when it starts. */
export const isHarmful = (kind: SpellKind) => kind !== 'lifewind';

/** The step after which nothing of a spell is left to see. */
export const goneAt = ({ kind, startsAt }: Pick<Spell, 'kind' | 'startsAt'>) =>
  startsAt + steps(tuning.specials[kind].lasts);

/** Whether time stands still for the boss on some step. */
export const isStopped = (spells: Pick<Spell, 'kind' | 'startsAt'>[], time: number) =>
  spells.some(({ kind, startsAt }) => {
    const { from, to } = tuning.specials.stoppedClock;
    return kind === 'stoppedClock' && time >= startsAt + steps(from) && time < startsAt + steps(to);
  });
