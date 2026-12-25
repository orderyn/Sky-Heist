import { tuning } from '../tuning';

/**
 * Everyone the team can fight. The rules call whoever stands in the middle of
 * the island the Warden, because that was the first of them. They share their
 * swipes, their rocks and the ways to hurt them. What sets them apart is their
 * health and the big attacks of their phases.
 */
export const BOSSES = ['warden', 'ember', 'storm'] as const;
export type Boss = (typeof BOSSES)[number];

/** The most phases that any of them has. */
export const mostPhases = () => Math.max(...BOSSES.map((boss) => tuning.bosses[boss].phases.length));
