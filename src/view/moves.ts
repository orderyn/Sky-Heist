import type { Figure } from '../online/teammate';
import { STEP } from '../tuning';

/** Something that somebody's feet did. */
export interface Move {
  figure: Figure;
  kind: 'jumped' | 'landed' | 'dashed' | 'stepped';
}

/** Somebody sets a foot down each time they have run this far, in metres. */
const STRIDE = 1.55;

interface Before {
  grounded: boolean;
  dashing: boolean;
  isHere: boolean;
  gone: number;
  /** How fast they fell, in metres a second. */
  falling: number;
}

/** Notices when people jump, land, dash and take a step. */
export class Moves {
  private readonly before: (Before | undefined)[] = [];

  look(figures: Figure[], elapsed: number): Move[] {
    const moves: Move[] = [];
    for (const figure of figures) {
      const { seat, state, health } = figure;
      const { grounded, dashLeft, velocity, respawnLeft, heldLeft } = state;
      const isHere = respawnLeft === 0 && heldLeft === 0 && health > 0;
      const now: Before = { grounded, dashing: dashLeft > 0, isHere, gone: 0, falling: -velocity.y };
      const was = this.before[seat];
      this.before[seat] = now;
      if (!was?.isHere || !isHere) continue;
      if (now.dashing && !was.dashing) moves.push({ figure, kind: 'dashed' });
      if (was.grounded && !grounded && velocity.y > 2) moves.push({ figure, kind: 'jumped' });
      // Someone who only steps over a gap makes no fuss about it.
      if (!was.grounded && grounded && was.falling > 3) moves.push({ figure, kind: 'landed' });
      now.gone = grounded ? was.gone + Math.hypot(velocity.x, velocity.z) * Math.min(elapsed, 4 * STEP) : 0;
      if (now.gone < STRIDE) continue;
      now.gone = 0;
      if (!now.dashing) moves.push({ figure, kind: 'stepped' });
    }
    return moves;
  }
}
