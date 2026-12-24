import { steps } from '../tuning';
import { toSteps, UPDATE_EVERY } from './messages';

/** The delay fits this many of the latest updates, which is three seconds' worth. */
const REMEMBERED = 60;
/** Except for this share of them, so that one bad moment changes nothing. */
const TOO_SLOW = 0.05;
/** How much faster than time it may run to catch up, once updates come sooner again. */
const CATCH_UP = 1.1;
/** When it is farther behind than this, it skips ahead. */
const FAR_BEHIND = steps(1);

/**
 * Plays back states that come in 20 times a second as one smooth motion. It
 * runs a little behind the present, just far enough that the next state has
 * always come.
 */
export class Playback<State> {
  private states: { time: number; state: State }[] = [];
  /** How late the latest updates were, in steps. */
  private lateness: number[] = [];
  private shown = -Infinity;
  private readAt = 0;

  /** Takes in the state at `time`. `clock` is the time now. */
  add(time: number, state: State, clock: number): void {
    const last = this.states.at(-1);
    if (last && time <= last.time) return;
    this.states.push({ time, state });
    this.lateness = [...this.lateness, clock - time].slice(-REMEMBERED);
  }

  /** The states on either side of the moment to show, and how far between them that moment is. */
  at(clock: number): { time: number; from: State; fromTime: number; to: State; portion: number } | undefined {
    const slowestFirst = [...this.lateness].sort((a, b) => b - a);
    const usual = slowestFirst[Math.floor(slowestFirst.length * TOO_SLOW)] ?? 0;
    const wanted = clock - usual - toSteps(UPDATE_EVERY) - 1;
    const fastest = this.shown + (clock - this.readAt) * CATCH_UP;
    const next = wanted - this.shown > FAR_BEHIND ? wanted : Math.min(wanted, fastest);
    this.shown = Math.max(this.shown, next);
    this.readAt = clock;

    while (this.states.length > 1 && this.states[1]!.time <= this.shown) this.states.shift();
    const [from, to = from] = this.states;
    if (!from || !to) return undefined;
    const time = Math.max(from.time, Math.min(to.time, this.shown));
    const portion = to === from ? 0 : (time - from.time) / (to.time - from.time);
    return { time, from: from.state, fromTime: from.time, to: to.state, portion };
  }
}
