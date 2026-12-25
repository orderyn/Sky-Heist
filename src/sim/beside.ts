import { type PlayerEvent, stepPlayer } from './combat';
import type { Fight } from './fight';
import { type Actions, inPlay, type Player } from './player';
import { reportOf } from './report';
import { attacksOn } from './warden';

/**
 * Moves someone by one step whose side of the rules runs right beside the
 * fight, without a connection in between. Call it just before the fight's own
 * step.
 */
export function stepBeside(fight: Fight, seat: number, player: Player, actions: Actions): PlayerEvent[] {
  const { warden, fighters, arena } = fight;
  const fighter = fighters.find((one) => one.seat === seat)!;
  player.health = fighter.health;
  player.guard = fighter.guard;
  player.stats = fighter.stats;
  player.lastStand = fighter.lastStand;
  const time = fight.time + 1;
  arena.time = time;
  const events = stepPlayer(player, actions, {
    time,
    arena,
    heading: warden.heading,
    // These are copies. The fight settles the attacks itself, once it has the report.
    attacks: attacksOn(warden, seat),
    teammates: fighters.filter((one) => one !== fighter && inPlay(one) && one.playedBy !== 'nobody'),
    power: fight.power,
    fighting: fight.outcome === 'fighting',
    shielded: fight.isShielded,
    freed: !arena.standingStones.some(({ holds }) => holds === seat),
  });
  const { health, guard, stats, lastStand, ...state } = player;
  Object.assign(fighter, state);
  for (const event of events) {
    const report = reportOf(event);
    if (report) fight.settle(fighter, report);
  }
  return events;
}
