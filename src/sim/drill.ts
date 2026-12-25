import type { Build } from '../hero/hero';
import { statsOf } from '../hero/stats';
import { scatter } from '../random';
import { steps, tuning } from '../tuning';
import { startingPlace } from './arena';
import type { Boss } from './bosses';
import { Fight, type Fighter } from './fight';
import { createPlayer } from './player';
import { type Role, ROLES, roleIn } from './roles';
import { StandIn } from './stand-in';
import { createWarden } from './warden';

export interface Drill {
  boss?: Boss;
  /** Only this phase, counted from 0, as a fight of its own. Without it, they play the whole fight. */
  phase?: number;
  /** Nobody plays this role, so whoever has it just stands there. */
  without?: Role;
  seed?: number;
  /** What the Warden starts with, for a drill that has to last a while. */
  health?: number;
  /** What some of them have made of their hero. The others have just begun. */
  builds?: Partial<Record<Role, Build>>;
}

/** For tests: a fight with nobody but stand-ins on the team. */
export function drill({ boss = 'warden', phase, without, seed = 1, health, builds = {} }: Drill = {}) {
  const fighters = ROLES.map(
    (role, seat, _, stats = statsOf(role, builds[role])): Fighter => ({
      ...createPlayer(startingPlace(seat), role, stats),
      lastStand: stats.lastStand,
      seat,
      revival: 0,
      guardUntil: 0,
      playedBy: role === without ? 'person' : 'standIn',
    }),
  );
  const { phases, health: full } = tuning.bosses[boss];
  const only = phase === undefined ? undefined : phases[phase];
  const before = phase ? phases[phase - 1]!.until : 1;
  const share = only ? before - only.until : 1;
  const warden = createWarden(health ?? full * share, startingPlace(0), scatter(seed), boss);
  const fight = new Fight(0, warden, fighters);
  fight.outcome = 'fighting';
  if (only) fight.phases = [{ ...only, until: 0 }];
  if (only?.splits) fight.arena.losses.push({ fallsAt: 0 });
  if (only?.sheds) fight.arena.losses.push({ ring: tuning.island.lastRing, fallsAt: 0 });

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
