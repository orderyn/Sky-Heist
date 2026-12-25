import { scatter } from '../random';
import { steps, tuning } from '../tuning';
import { startingPlace } from './arena';
import { Fight, type Fighter } from './fight';
import { createPlayer } from './player';
import { type Role, ROLES, roleIn } from './roles';
import { StandIn } from './stand-in';
import { createWarden } from './warden';

export interface Drill {
  /** Only this phase, counted from 0, as a fight of its own. Without it, they play the whole fight. */
  phase?: number;
  /** Nobody plays this role, so whoever has it just stands there. */
  without?: Role;
  seed?: number;
  /** What the Warden starts with, for a drill that has to last a while. */
  health?: number;
}

/** For tests: a fight with nobody but stand-ins on the team. */
export function drill({ phase, without, seed = 1, health }: Drill = {}) {
  const fighters = ROLES.map(
    (role, seat): Fighter => ({
      ...createPlayer(startingPlace(seat), role),
      seat,
      revival: 0,
      guardUntil: 0,
      playedBy: role === without ? 'person' : 'standIn',
    }),
  );
  const only = phase === undefined ? undefined : tuning.phases[phase];
  const before = phase ? tuning.phases[phase - 1]!.until : 1;
  const share = only ? before - only.until : 1;
  const warden = createWarden(health ?? tuning.warden.health * share, startingPlace(0), scatter(seed));
  const fight = new Fight(0, warden, fighters);
  fight.outcome = 'fighting';
  if (only) fight.phases = [{ ...only, until: 0 }];
  if (only?.splits) fight.arena.losses.push({ fallsAt: 0 });

  const standIns = fighters.flatMap(({ seat }) =>
    roleIn(seat) === without ? [] : [new StandIn(fight, seat)],
  );
  const run = (seconds: number, eachStep = () => {}) => {
    for (let i = 0; i < steps(seconds) && fight.outcome === 'fighting'; i++) {
      for (const standIn of standIns) standIn.step();
      fight.step();
      eachStep();
    }
  };
  const of = (role: Role) => fighters[ROLES.indexOf(role)]!;
  return { fight, warden, fighters, run, of };
}
