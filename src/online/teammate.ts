import { distanceBetween, mix, mixPlaces, type Place } from '../math';
import type { PlayerState } from '../sim/player';
import { STEP, steps, tuning } from '../tuning';
import type { MemberUpdate } from './messages';
import { Playback } from './playback';

/** One player at the moment they are drawn. */
export interface Figure {
  seat: number;
  name: string;
  health: number;
  /** A teammate who is in a menu or cut off, and so out of the fight for now. */
  away: boolean;
  state: PlayerState;
  at: Place;
  /** The moment this shows, in steps on the shared clock. Teammates are shown a little in the past. */
  time: number;
  /** Seconds since their last swing began. */
  sinceSwing: number;
}

/** Moving farther than this in one go is a return to the island, so it is not smoothed. */
const LEAP = 3;

/** Where someone is on their way from one place to the next. */
export const alongTheWay = (from: Place, to: Place, portion: number) =>
  distanceBetween(from, to) > LEAP ? from : mixPlaces(from, to, portion);

/** Another player, drawn from what their own computer last said. */
export class Teammate {
  readonly figure: Figure;
  private readonly playback = new Playback<PlayerState>();
  /** The state that was last looked at for a new swing. */
  private checkedAt = Infinity;

  constructor({ seat, name, health, away, state, time }: MemberUpdate) {
    this.figure = { seat, name, health, away, state, at: state.position, time, sinceSwing: Infinity };
  }

  hear(member: MemberUpdate, clock: number): void {
    const { name, health, away, cutOff, time, state } = member;
    Object.assign(this.figure, { name, health, away: away || cutOff });
    this.playback.add(time, state, clock);
  }

  /** Moves the figure on to what it should show now. Says whether a swing has begun. */
  show(clock: number): boolean {
    const shown = this.playback.at(clock);
    if (!shown) return false;
    const { time, from, to, fromTime, portion } = shown;
    const { attackCooldown, facing } = from;
    const swungAt = fromTime + attackCooldown - steps(tuning.attack.interval);
    Object.assign(this.figure, {
      time,
      at: alongTheWay(from.position, to.position, portion),
      state: {
        ...from,
        facing: { x: mix(facing.x, to.facing.x, portion), z: mix(facing.z, to.facing.z, portion) },
      },
      sinceSwing: attackCooldown > 0 ? (time - swungAt) * STEP : Infinity,
    });
    const swung = attackCooldown > 0 && swungAt > this.checkedAt;
    this.checkedAt = fromTime;
    return swung;
  }
}
