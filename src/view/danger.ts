import type { Session } from '../online/session';
import type { Figure } from '../online/teammate';
import { type Arena, apart, isInHole, isPartOf, type Tile, worldToGrid } from '../sim/arena';
import { shelters } from '../sim/combat';
import { findWay, reachFrom, type Way } from '../sim/paths';
import { roleIn } from '../sim/roles';
import { isRed, type Strike } from '../sim/warden';

type Situation = Pick<Session, 'me' | 'team' | 'fighting' | 'strikes' | 'arena'>;

/** Whether somebody stands on the red tiles of a big attack. */
export const standsOn = ({ health, state, at }: Figure, strike: Strike, arena: Arena) =>
  health > 0 && state.respawnLeft === 0 && isRed(worldToGrid(at.x, at.z), strike, arena);

/** The burning rocks that still need this player. Where two stand under one, the first of them has it. */
export const freeRocks = ({ me, team, arena }: Pick<Situation, 'me' | 'team' | 'arena'>, strikes: Strike[]) =>
  strikes.filter((strike) => {
    const isMine = standsOn(me, strike, arena);
    return strike.kind === 'meteor' && !team.some((one) => standsOn(one, strike, arena) && (!isMine || one.seat < me.seat));
  });

/** Whether the tank can take a breath of fire on their shield. */
export const canBlockFire = ({ seat, state }: Figure) =>
  roleIn(seat) === 'tank' && (state.skillCooldown === 0 || state.bulwarkLeft > 0);

/** How a player who stands in the wrong place gets to the closest tile that is right. */
export function wayOut({ me, team, fighting, strikes, arena }: Situation): Way | undefined {
  const { at, health, time, seat, state } = me;
  if (!fighting || health === 0 || state.respawnLeft > 0 || state.heldLeft > 0 || state.thrown) return undefined;
  const { q, r } = worldToGrid(at.x, at.z);
  const here = arena.standing(q, r);
  if (!here) return undefined;

  const isBreaking = (tile: Tile) =>
    arena.holes.some((hole) => time < hole.fallsAt && isInHole(tile, hole)) ||
    arena.losses.some((loss) => time < loss.fallsAt && isPartOf(tile, loss));
  const coming = strikes.filter(({ startsAt, landsAt, lost }) => startsAt <= time && time < landsAt && !lost);
  const [strike] = coming;
  const rocks = freeRocks({ me, team, arena }, coming);
  const isRight = (tile: Tile): boolean => {
    if (isBreaking(tile) || arena.isBurning(tile)) return false;
    switch (strike?.kind) {
      // The tank stays, to parry it.
      case 'slam':
        return roleIn(seat) === 'tank' || !isRed(tile, strike, arena);
      case 'breath':
        return canBlockFire(me) || !isRed(tile, strike, arena);
      case 'pillars':
        return !isRed(tile, strike, arena);
      // Each of them needs somebody.
      case 'meteor':
        return rocks.length === 0 || rocks.some((rock) => isRed(tile, rock, arena));
      case 'skyfall':
        return isRed(tile, strike, arena);
      // Marks and hands follow their player, and waves and wind go everywhere, so no place is safe from them.
      default:
        return true;
    }
  };
  if (isRight(here)) return undefined;
  const isSheltered = [me, ...team].some((one) => shelters({ ...one.state, stats: one.stats, position: one.at }, at));
  const isBlocked = strike?.kind === 'pillars' || strike?.kind === 'breath';
  if (isBlocked && isSheltered && !isBreaking(here) && !arena.isBurning(here)) return undefined;

  // Of two that are as many steps away, the one that takes fewer metres.
  const far = ({ length, tile }: { length: number; tile: Tile }) => length + apart(tile, at) / 100;
  const [best] = reachFrom(arena, at, isRight)
    .filter(({ tile }) => isRight(tile))
    .sort((a, b) => far(a) - far(b));
  return best && findWay(arena, at, best.tile, isRight);
}
