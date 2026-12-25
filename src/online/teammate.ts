import { type Stats, statsOf } from '../hero/stats';
import { distanceBetween, mix, mixPlaces, type Place } from '../math';
import { paceOf } from '../sim/combat';
import type { PlayerState } from '../sim/player';
import { roleIn } from '../sim/roles';
import { STEP, steps } from '../tuning';
import type { FighterUpdate } from './messages';
import { Playback } from './playback';

/** One of the four at the moment they are drawn. */
export interface Figure {
  /** Also says which role they have. */
  seat: number;
  /** Empty for a role that nobody picked. */
  name: string;
  /** What their level, their skill tree and their equipment make of them. */
  stats: Stats;
  health: number;
  /** Damage that a Barrier still takes for them. */
  guard: number;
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
  /** Seconds since they last attacked, as the attack goes at its normal speed, and since they last used each skill. */
  sinceAttack: number;
  sinceSkill: number;
  sinceSecond: number;
}

/** Moving farther than this in one go is a return to the island, so it is not smoothed. */
const LEAP = 3;

/** Where someone is on their way from one place to the next. */
export const alongTheWay = (from: Place, to: Place, portion: number) =>
  distanceBetween(from, to) > LEAP ? from : mixPlaces(from, to, portion);

/**
 * The step on which something began that has to wait for `wait` seconds, with
 * `left` steps still to go at `time`. The wait runs down `pace` times as fast.
 */
const beganAt = (time: number, left: number, wait: number, pace = 1) =>
  left > 0 ? time - (steps(wait) - left) / pace : -Infinity;

/** Another player, drawn from what their own computer last said, or a stand-in. */
export class Teammate {
  readonly figure: Figure;
  private readonly playback = new Playback<PlayerState>();
  /** The state that was last looked at for new attacks. */
  private checkedAt = Infinity;

  constructor(seat: number, { state, time, build }: FighterUpdate) {
    this.figure = {
      seat,
      name: '',
      stats: statsOf(roleIn(seat), build),
      health: 0,
      guard: 0,
      revival: 0,
      away: false,
      standIn: false,
      state,
      at: state.position,
      time,
      sinceAttack: Infinity,
      sinceSkill: Infinity,
      sinceSecond: Infinity,
    };
  }

  hear(name: string, fighter: FighterUpdate, clock: number): void {
    const { health, guard, revival, playedBy, time, state, build } = fighter;
    const stats = statsOf(roleIn(this.figure.seat), build);
    const [away, standIn] = [playedBy === 'nobody', playedBy === 'standIn'];
    Object.assign(this.figure, { name, stats, health, guard, revival, away, standIn });
    this.playback.add(time, state, clock);
  }

  /** Moves the figure on to what it should show now. Says whether they have attacked or used a skill since the last time. */
  show(clock: number): { attacked: boolean; usedSkill: boolean; usedSecond: boolean } {
    const shown = this.playback.at(clock);
    if (!shown) return { attacked: false, usedSkill: false, usedSecond: false };
    const { time, from, to, fromTime, portion } = shown;
    const { facing, attackCooldown, skillCooldown, secondCooldown } = from;
    const { interval, skillWait, secondWait } = this.figure.stats;
    const pace = paceOf(from);
    const attackAt = beganAt(fromTime, attackCooldown, interval, pace);
    const skillAt = beganAt(fromTime, skillCooldown, skillWait);
    const secondAt = beganAt(fromTime, secondCooldown, secondWait);
    Object.assign(this.figure, {
      time,
      at: alongTheWay(from.position, to.position, portion),
      state: {
        ...from,
        facing: { x: mix(facing.x, to.facing.x, portion), z: mix(facing.z, to.facing.z, portion) },
      },
      sinceAttack: (time - attackAt) * STEP * pace,
      sinceSkill: (time - skillAt) * STEP,
      sinceSecond: (time - secondAt) * STEP,
    });
    const isNew = (begun: number) => begun > this.checkedAt;
    const news = { attacked: isNew(attackAt), usedSkill: isNew(skillAt), usedSecond: isNew(secondAt) };
    this.checkedAt = fromTime;
    return news;
  }
}
