import type { Stats } from '../hero/stats';
import { tuning } from '../tuning';
import type { Cell, Point } from './arena';
import { damageOf, type PlayerEvent, takenFrom } from './combat';
import type { SpellKind } from './specials';
import type { AttackKind, AttackResult } from './warden';

/** Damage that somebody has done to a target. */
export interface Hit {
  seat: number;
  target: number;
  damage: number;
}

/** What a player's own computer tells the fight, once each. */
export type Report =
  /** Their attack or one of their skills hit something. What that does depends on their role. */
  | { type: 'hit'; target: number; behind: boolean }
  | { type: 'skill'; targets: number[]; behind: boolean; spot: Point }
  | { type: 'second'; targets: number[] }
  /** Out in the world, it goes off at `spot`. */
  | { type: 'special'; kind: SpellKind; spot?: Point | undefined }
  | {
      type: 'answer';
      attack: number;
      kind: AttackKind;
      result: AttackResult;
      /** Where a Shockmark landed or the hand came up, as this player saw it. It counts if that followed them. */
      at?: Cell;
    }
  | { type: 'fell' }
  /** They were down out in the world, and got up in the village. */
  | { type: 'woke' };

/** Picks out what the fight has to know. The rest matters only to the player it happened to. */
export function reportOf(event: PlayerEvent): Report | undefined {
  switch (event.type) {
    case 'attacked': {
      const { target, behind } = event;
      return target === undefined ? undefined : { type: 'hit', target, behind };
    }
    case 'skill':
    case 'second':
    case 'special':
      return event;
    case 'parried':
    case 'blocked':
    case 'hurt':
    case 'avoided': {
      const { id, kind, at } = event.attack;
      const answer = { type: 'answer', attack: id, kind, result: event.type } as const;
      const follows = kind === 'mark' || kind === 'grasp';
      return follows && at ? { ...answer, at: { q: at.q, r: at.r } } : answer;
    }
    case 'fell':
    case 'woke':
      return { type: event.type };
  }
}

/** Health that a player loses by what they report, in a fight with a boss or a monster of this strength. */
export function costOf(report: Report, power: number, stats: Stats): number {
  if (report.type === 'fell') return tuning.fall.damage * stats.falls;
  if (report.type === 'answer' && report.result === 'hurt') return damageOf(report.kind, power) * takenFrom(report.kind, stats);
  return 0;
}
