import { createArena } from './arena';
import { type PlayerEvent, stepPlayer } from './combat';
import { type Fight, reportOf } from './fight';
import { type Actions, inPlay, type Player } from './player';

const arena = createArena();

/**
 * Moves someone by one step whose side of the rules runs right beside the
 * fight, without a connection in between. Call it just before the fight's own
 * step.
 */
export function stepBeside(fight: Fight, seat: number, player: Player, actions: Actions): PlayerEvent[] {
  const { warden, fighters } = fight;
  const fighter = fighters.find((one) => one.seat === seat)!;
  player.health = fighter.health;
  const events = stepPlayer(player, actions, {
    time: fight.time + 1,
    arena,
    heading: warden.heading,
    // The fight settles the attacks itself, once it has the report.
    attacks: warden.attacks.filter(({ target }) => target === seat).map((attack) => ({ ...attack })),
    teammates: fighters.filter((one) => one !== fighter && inPlay(one) && one.playedBy !== 'nobody'),
    fighting: fight.outcome === 'fighting',
  });
  const { health, ...state } = player;
  Object.assign(fighter, state);
  for (const event of events) {
    const report = reportOf(event);
    if (report) fight.settle(fighter, report);
  }
  return events;
}
