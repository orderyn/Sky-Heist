import type { Session } from '../online/session';
import { apart, isInHole, type Tile, worldToGrid } from '../sim/arena';
import { shelters } from '../sim/combat';
import { findWay, reachFrom, type Way } from '../sim/paths';
import { roleIn } from '../sim/roles';
import { isRed } from '../sim/warden';

type Situation = Pick<Session, 'me' | 'team' | 'fighting' | 'strikes' | 'arena'>;

/** How a player who stands in the wrong place gets to the closest tile that is right. */
export function wayOut({ me, team, fighting, strikes, arena }: Situation): Way | undefined {
  const { at, health, time, seat, state } = me;
  if (!fighting || health === 0 || state.respawnLeft > 0 || state.heldLeft > 0 || state.thrown) return undefined;
  const { q, r } = worldToGrid(at.x, at.z);
  const here = arena.standing(q, r);
  if (!here) return undefined;

  const isBreaking = (tile: Tile) =>
    arena.holes.some((hole) => time < hole.fallsAt && isInHole(tile, hole)) ||
    arena.losses.some((loss) => time < loss.fallsAt && loss.island === tile.island);
  const [strike] = strikes.filter(({ startsAt, landsAt, lost }) => startsAt <= time && time < landsAt && !lost);
  const isRight = (tile: Tile): boolean => {
    if (isBreaking(tile)) return false;
    switch (strike?.kind) {
      // The tank stays, to parry it.
      case 'slam':
        return roleIn(seat) === 'tank' || !isRed(tile, strike, arena);
      case 'pillars':
        return !isRed(tile, strike, arena);
      case 'skyfall':
        return isRed(tile, strike, arena);
      // Marks and hands follow their player, so there is no place that is safe from them.
      default:
        return true;
    }
  };
  if (isRight(here)) return undefined;
  const isSheltered = [me, ...team].some((one) => shelters({ ...one.state, position: one.at }, at));
  if (strike?.kind === 'pillars' && isSheltered && !isBreaking(here)) return undefined;

  // Of two that are as many steps away, the one that takes fewer metres.
  const far = ({ length, tile }: { length: number; tile: Tile }) => length + apart(tile, at) / 100;
  const [best] = reachFrom(arena, at, isRight)
    .filter(({ tile }) => isRight(tile))
    .sort((a, b) => far(a) - far(b));
  return best && findWay(arena, at, best.tile, isRight);
}
