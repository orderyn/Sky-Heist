import { distanceBetween, mix, mixPlaces, type Place } from '../math';
import type { PlayerState } from '../sim/player';
import { roleIn } from '../sim/roles';
import { STEP, steps, tuning } from '../tuning';
import type { FighterUpdate } from './messages';
import { Playback } from './playback';

/** One of the four at the moment they are drawn. */
export interface Figure {
  /** Also says which role they have. */
  seat: number;
  /** Empty for a role that nobody picked. */
  name: string;
  health: number;
  /** How far along they are to get back up, from 0 to 1. */
  revival: number;
  /** Nobody plays them for the moment. */
  away: boolean;
  /** A stand-in plays them. */
  standIn: boolean;
  state: PlayerState;
  at: Place;
  /** The moment this shows, in steps on the shared clock. Teammates are shown a little in the past. */
  time: number;
  /** Seconds since they last attacked, and since they last used their skill. */
  sinceAttack: number;
  sinceSkill: number;
}

/** Moving farther than this in one go is a return to the island, so it is not smoothed. */
const LEAP = 3;

/** Where someone is on their way from one place to the next. */
export const alongTheWay = (from: Place, to: Place, portion: number) =>
  distanceBetween(from, to) > LEAP ? from : mixPlaces(from, to, portion);

/** The step on which something began that has to wait for `wait` seconds, with `left` steps still to go at `time`. */
const beganAt = (time: number, left: number, wait: number) =>
  left > 0 ? time + left - steps(wait) : -Infinity;

/** Another player, drawn from what their own computer last said, or a stand-in. */
export class Teammate {
  readonly figure: Figure;
  private readonly playback = new Playback<PlayerState>();
  /** The state that was last looked at for new attacks. */
  private checkedAt = Infinity;

  constructor(seat: number, { state, time }: FighterUpdate) {
    this.figure = {
      seat,
      name: '',
      health: 0,
      revival: 0,
      away: false,
      standIn: false,
      state,
      at: state.position,
      time,
      sinceAttack: Infinity,
      sinceSkill: Infinity,
    };
  }

  hear(name: string, fighter: FighterUpdate, clock: number): void {
    const { health, revival, playedBy, time, state } = fighter;
    const [away, standIn] = [playedBy === 'nobody', playedBy === 'standIn'];
    Object.assign(this.figure, { name, health, revival, away, standIn });
    this.playback.add(time, state, clock);
  }

  /** Moves the figure on to what it should show now. Says whether they have attacked or used their skill since the last time. */
  show(clock: number): { attacked: boolean; usedSkill: boolean } {
    const shown = this.playback.at(clock);
    if (!shown) return { attacked: false, usedSkill: false };
    const { time, from, to, fromTime, portion } = shown;
    const { facing, attackCooldown, skillCooldown } = from;
    const { interval, skillWait } = tuning.roles[roleIn(this.figure.seat)];
    const attackAt = beganAt(fromTime, attackCooldown, interval);
    const skillAt = beganAt(fromTime, skillCooldown, skillWait);
    Object.assign(this.figure, {
      time,
      at: alongTheWay(from.position, to.position, portion),
      state: {
        ...from,
        facing: { x: mix(facing.x, to.facing.x, portion), z: mix(facing.z, to.facing.z, portion) },
      },
      sinceAttack: (time - attackAt) * STEP,
      sinceSkill: (time - skillAt) * STEP,
    });
    const isNew = (begun: number) => begun > this.checkedAt;
    const news = { attacked: isNew(attackAt), usedSkill: isNew(skillAt) };
    this.checkedAt = fromTime;
    return news;
  }
}
