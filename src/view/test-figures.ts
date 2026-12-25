import { statsOf } from '../hero/stats';
import type { Figure } from '../online/teammate';
import { type Arena, type Cell, createArena, gridToWorld } from '../sim/arena';
import { createPlayer, type PlayerState } from '../sim/player';
import { roleIn } from '../sim/roles';
import type { Strike } from '../sim/warden';
import { steps } from '../tuning';

export const NOW = 1000;
/** On the first island, and on the second. */
export const HERE = { q: 4, r: 0 };
export const THERE = { q: -4, r: 4 };

export function figure(seat: number, tile: Cell, state: Partial<PlayerState> = {}, name = ''): Figure {
  const at = { ...gridToWorld(tile.q, tile.r), y: 0 };
  return {
    seat,
    name,
    stats: statsOf(roleIn(seat)),
    health: 100,
    guard: 0,
    revival: 0,
    away: false,
    standIn: false,
    state: { ...createPlayer(at, roleIn(seat)), ...state },
    at,
    time: NOW,
    sinceAttack: Infinity,
    sinceSkill: Infinity,
    sinceSecond: Infinity,
  };
}

export const ground = (change: Partial<Pick<Arena, 'holes' | 'losses' | 'stones' | 'fires'>> = {}) =>
  Object.assign(createArena(), { time: NOW }, change);

export const strike = (kind: Strike['kind'], landsIn: number, change: Partial<Strike> = {}): Strike => {
  return { id: 1, kind, ...HERE, startsAt: NOW - 1, landsAt: NOW + steps(landsIn), results: [], ...change };
};
export const hole = { id: 1, ...HERE, fallsAt: NOW + 60, growsAt: NOW + 1200 };
