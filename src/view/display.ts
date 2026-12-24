import type { Fight, FightEvent } from '../sim/fight';
import { STEP, tuning } from '../tuning';

export type ScreenName = 'start' | 'paused' | 'won' | 'lost';

const SCREENS: Record<ScreenName, { title: string; summary: string; button: string }> = {
  start: {
    title: 'Sky Warden',
    summary: 'Bring the stone giant down before it does the same to you.',
    button: 'Start the fight',
  },
  paused: { title: 'Paused', summary: 'The Warden is waiting.', button: 'Continue' },
  won: { title: 'You beat the Warden', summary: 'The giant is back to rubble.', button: 'Fight again' },
  lost: { title: 'You went down', summary: 'The Warden is still standing.', button: 'Try again' },
};

/** A new screen ignores clicks this long, so that a player who is still attacking does not skip it. */
const SETTLE_TIME = 600;

export const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Everything on screen that is not part of the 3D scene. */
export class Display {
  private readonly overlay = find('display');
  private readonly screen = find('screen');
  private readonly play = find<HTMLButtonElement>('play');
  private readonly note = find('note');

  /** Calls back when the player presses the big button on a screen. */
  onPlay(action: () => void): void {
    this.play.addEventListener('click', () => {
      // Capturing the mouse can take a second, and must not start twice.
      this.play.disabled = true;
      action();
    });
  }

  draw(fight: Fight): void {
    const player = fight.players[0]!;
    setBar('warden-health', fight.warden.health, tuning.solo.wardenHealth);
    setBar('player-health', player.health, tuning.health);
    setText('player-number', String(Math.ceil(player.health)));

    const wait = player.dashCooldown;
    find('dash').classList.toggle('ready', wait === 0);
    setText('dash-wait', wait === 0 ? 'Shift' : String(Math.ceil(wait * STEP)));

    for (const kind of ['swipe', 'rock'] as const) {
      setText(`${kind}s-parried`, parried(fight, kind));
    }
    if (player.respawnLeft > 0) {
      this.note.textContent = `You fell. Back in ${Math.ceil(player.respawnLeft * STEP)} s`;
      this.note.className = 'steady';
    } else if (this.note.className === 'steady') {
      this.note.className = '';
      this.note.textContent = '';
    }
  }

  /** Call for everything that happened in a simulation step. */
  react(event: FightEvent): void {
    if (event.type === 'parried') this.say('Parried', 'good');
    if (event.type === 'missed') this.say('Missed', '');
    if (event.type === 'late') this.say('Too late', '');
    if (event.type === 'hurt') {
      if (event.early) this.say('Too early', '');
      find('hurt').animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: 'ease-out' });
    }
  }

  /** Width in pixels that a menu covers on the left of the window, or 0 without one. */
  get menuWidth(): number {
    return this.screen.offsetWidth;
  }

  /** Shows a menu over the left of the window. */
  showScreen(name: ScreenName, fight: Fight): void {
    const { title, summary, button } = SCREENS[name];
    setText('title', title);
    setText('summary', summary);
    this.play.textContent = button;

    const over = name === 'won' || name === 'lost';
    find('results').hidden = !over;
    find('help').hidden = over;
    const seconds = Math.round(fight.duration * STEP);
    setText('result-time', `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`);
    setText('result-swipes', withShare(fight, 'swipe'));
    setText('result-rocks', withShare(fight, 'rock'));
    const left = (fight.warden.health / tuning.solo.wardenHealth) * 100;
    setText('result-warden', left === 0 ? 'None' : `${Math.max(1, Math.round(left))}%`);

    this.screen.hidden = false;
    this.overlay.hidden = true;
    this.play.disabled = over;
    const ready = () => {
      this.play.disabled = false;
      // A page inside another one may not take the focus before the first click.
      if (name !== 'start') this.play.focus();
    };
    if (over) setTimeout(ready, SETTLE_TIME);
    else ready();
  }

  hideScreen(): void {
    this.screen.hidden = true;
    this.overlay.hidden = false;
  }

  private say(text: string, className: string): void {
    this.note.textContent = text;
    this.note.className = className;
    this.note.animate(
      [
        { opacity: 1, transform: 'scale(1.15)' },
        { opacity: 1, transform: 'scale(1)', offset: 0.12 },
        { opacity: 1, offset: 0.6 },
        { opacity: 0 },
      ],
      { duration: 900, fill: 'forwards' },
    );
  }
}

const parried = ({ tally }: Fight, kind: 'swipe' | 'rock') =>
  `${tally[kind].parried} of ${tally[kind].total}`;

function withShare(fight: Fight, kind: 'swipe' | 'rock'): string {
  const { parried: count, total } = fight.tally[kind];
  return total === 0 ? 'None came' : `${parried(fight, kind)} (${Math.round((count / total) * 100)}%)`;
}

/** Leaves the page alone when nothing changed, since this runs every frame. */
function setText(id: string, text: string): void {
  const element = find(id);
  if (element.textContent !== text) element.textContent = text;
}

function setBar(id: string, value: number, full: number): void {
  const bar = find(id);
  bar.style.setProperty('--left', String(value / full));
  bar.setAttribute('aria-valuenow', String(Math.ceil((value / full) * 100)));
}
