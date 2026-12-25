import type { Session } from '../online/session';
import type { Boss } from '../sim/bosses';
import { STEP, tuning } from '../tuning';
import { fillList, find, setText } from './dom';
import { nameOfItem } from './gear-words';

/** Lag shorter than this is not worth a mention, in ms. */
export const LEAST_LAG = 5;

const number = new Intl.NumberFormat('en');

export const phaseOf = (phase: number, boss: Boss) => `${phase + 1} of ${tuning.bosses[boss].phases.length}`;

const withShare = (count: number, total: number) =>
  total === 0 ? 'None came' : `${count} of ${total} (${Math.round((count / total) * 100)}%)`;

/** Fills in the last row of a table, or hides it when there is next to no lag. */
export function drawLag(table: HTMLElement, lag: number): void {
  table.classList.toggle('with-lag', lag >= LEAST_LAG);
  setText(table.querySelector('dd.lag')!, `${Math.round(lag)} ms`);
}

/** Fills in the table at the end of a fight. */
export function drawResults({ room, tally, lag, gained, practice, treasure }: Session): void {
  if (!room) return;
  const seconds = Math.round(room.duration * STEP);
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const left = (room.warden.health / room.warden.fullHealth) * 100;
  setText(find('result-time'), time);
  setText(find('result-swipes'), withShare(tally.swipe.parried, tally.swipe.total));
  setText(find('result-rocks'), withShare(tally.rock.parried, tally.rock.total));
  setText(find('result-openings'), withShare(room.openings.won, room.openings.total));
  setText(find('result-phase'), phaseOf(room.phase, room.boss));
  setText(find('result-warden'), `${Math.max(1, Math.round(left))}%`);
  setText(find('result-experience'), practice ? 'None, for practice' : `+${number.format(gained)}`);
  find('spoils').hidden = treasure.length === 0;
  fillList(find('result-items'), treasure, (row, { item }) => {
    row.dataset.rarity = item.rarity;
    setText(row, nameOfItem(item));
  });
  const table = find('results');
  table.classList.toggle('with-warden', left > 0);
  drawLag(table, lag);
}
