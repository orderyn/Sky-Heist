import type { Actions } from '../sim/player';

/** Lets one player use several devices at once. The strongest movement wins. */
export function mergeActions(sources: Actions[]): Actions {
  const strength = ({ move }: Actions) => Math.hypot(move.x, move.z);
  const strongest = sources.reduce((a, b) => (strength(b) > strength(a) ? b : a));
  return {
    move: strongest.move,
    jump: sources.some((source) => source.jump),
    dash: sources.some((source) => source.dash),
    shove: sources.some((source) => source.shove),
  };
}
