import type { Session, Tally } from '../online/session';
import { STEP, tuning } from '../tuning';
import { find, setText } from './dom';

type Count = Tally[keyof Tally];

/** Lag shorter than this is not worth a mention, in ms. */
export const LEAST_LAG = 5;

const parriedOf = ({ parried, total }: Count) => `${parried} of ${total}`;
export const phaseOf = (phase: number) => `${phase + 1} of ${tuning.phases.length}`;

const withShare = (count: Count) =>
  count.total === 0
    ? 'None came'
    : `${parriedOf(count)} (${Math.round((count.parried / count.total) * 100)}%)`;

/** Fills in the last row of a table, or hides it when there is next to no lag. */
export function drawLag(table: HTMLElement, lag: number): void {
  table.classList.toggle('with-lag', lag >= LEAST_LAG);
  setText(table.querySelector('dd.lag')!, `${Math.round(lag)} ms`);
}

/** Fills in the table at the end of a fight. */
export function drawResults({ room, tally, lag }: Session): void {
  if (!room) return;
  const seconds = Math.round(room.duration * STEP);
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const left = (room.warden.health / room.warden.fullHealth) * 100;
  setText(find('result-time'), time);
  setText(find('result-swipes'), withShare(tally.swipe));
  setText(find('result-rocks'), withShare(tally.rock));
  setText(find('result-slams'), withShare(room.slams));
  setText(find('result-phase'), phaseOf(room.phase));
  setText(find('result-warden'), `${Math.max(1, Math.round(left))}%`);
  const table = find('results');
  table.classList.toggle('with-warden', left > 0);
  drawLag(table, lag);
}
