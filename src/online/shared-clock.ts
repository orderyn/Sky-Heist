import { steps } from '../tuning';
import { toSteps } from './messages';

/** Measurements older than this no longer count, in ms. */
const KEEP_FOR = 10_000;
/** How much faster or slower than normal the clock may run while it corrects itself. */
const MOST_DRIFT = 0.04;
/** An error larger than this is corrected at once. */
const JUMP = steps(0.25);

/** Works out where the room's clock is now, from messages that take a while to come. */
export class SharedClock {
  /** The lag: how long a message takes to reach the room and come back, in ms. */
  roundTrip = 0;
  private measurements: { at: number; roundTrip: number; ahead: number }[] = [];
  /** How far the room's clock is ahead of this computer's, in steps. */
  private ahead = 0;
  private readAt = 0;

  /** Takes in a message that came `now`, was sent when the room's clock was at `time`, and took part in a round trip. */
  measure(now: number, time: number, roundTrip: number): void {
    const first = this.measurements.length === 0;
    const ahead = time + toSteps(roundTrip / 2) - toSteps(now);
    this.measurements = this.measurements.filter(({ at }) => now - at < KEEP_FOR);
    this.measurements.push({ at: now, roundTrip, ahead });
    this.roundTrip += (roundTrip - this.roundTrip) * (first ? 1 : 0.1);
    if (first) this.ahead = ahead;
  }

  /** The step the room's clock is at, or nothing before the first measurement. */
  read(now: number): number | undefined {
    if (this.measurements.length === 0) return undefined;
    // The fastest trip says the most, because its message spent the least time waiting on the way.
    const best = this.measurements.reduce((a, b) => (b.roundTrip < a.roundTrip ? b : a));
    const error = best.ahead - this.ahead;
    const most = toSteps(Math.max(0, now - this.readAt)) * MOST_DRIFT;
    this.ahead += Math.abs(error) > JUMP ? error : Math.max(-most, Math.min(most, error));
    this.readAt = now;
    return toSteps(now) + this.ahead;
  }
}
