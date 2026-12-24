import type { Place } from '../math';
import type { Session, SessionEvent } from '../online/session';
import { STEP, tuning } from '../tuning';
import { fillList, find, part, setBar, setText } from './dom';
import { drawLag, parriedOf } from './results';
import { namesOf } from './words';

/** What is on screen during a fight, on top of the 3D scene. */
export class Hud {
  private readonly hud = find('hud');
  private readonly note = find('note');

  show(shown: boolean): void {
    this.hud.hidden = !shown;
  }

  /** `tagPlace` gives the place on screen for the name of someone who stands somewhere. */
  draw(session: Session, tagPlace: (at: Place) => { x: number; y: number } | undefined): void {
    const { player, team, room, lag, tally } = session;
    const { health, fullHealth } = room?.warden ?? { health: 1, fullHealth: 1 };
    setBar(find('warden-health'), health, fullHealth);
    setBar(find('player-health'), player.health, tuning.health);
    setText(find('player-number'), String(Math.ceil(player.health)));

    const wait = player.dashCooldown;
    find('dash').classList.toggle('ready', wait === 0);
    setText(find('dash-wait'), wait === 0 ? 'Shift' : String(Math.ceil(wait * STEP)));

    setText(find('swipes-parried'), parriedOf(tally.swipe));
    setText(find('rocks-parried'), parriedOf(tally.rock));
    drawLag(find('tally'), lag);

    fillList(find('team'), team, (row, { seat, name, health, away }) => {
      row.dataset.seat = String(seat);
      row.classList.toggle('away', away);
      setText(part(row, 'name'), name);
      setText(part(row, 'status'), health === 0 ? 'Down' : away ? 'Away' : '');
      setBar(part(row, 'bar'), health, tuning.health);
    });
    const inView = team.filter(({ state }) => state.respawnLeft === 0);
    fillList(find('tags'), inView, (tag, { seat, name, at }) => {
      const place = tagPlace(at);
      tag.hidden = !place;
      tag.dataset.seat = String(seat);
      setText(tag, name);
      if (place) tag.style.translate = `calc(${place.x}px - 50%) calc(${place.y}px - 100%)`;
    });

    this.keepNote(steadyNote(session));
  }

  /** Call for everything that happened to this player, or that they did. */
  react(event: SessionEvent): void {
    if (event.type === 'parried') this.say('Parried', 'good');
    if (event.type === 'missed') this.say('Missed', '');
    if (event.type === 'late') this.say('Too late', '');
    if (event.type === 'hurt') {
      if (event.early) this.say('Too early', '');
      find('hurt').animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: 'ease-out' });
    }
  }

  private keepNote(text: string): void {
    if (text) {
      setText(this.note, text);
      this.note.className = 'steady';
    } else if (this.note.className === 'steady') {
      this.note.className = '';
      this.note.textContent = '';
    }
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

/** Something that the player has to know for as long as it lasts. */
function steadyNote({ standing, player, team, fighting, waitingFor }: Session): string {
  if (standing === 'lost') return 'Connection lost. Trying again…';
  if (player.respawnLeft > 0) return `You fell. Back in ${Math.ceil(player.respawnLeft * STEP)} s`;
  const othersStand = team.some(({ health, away }) => health > 0 && !away);
  if (fighting && player.health === 0 && othersStand) return 'You are down. Your team fights on.';
  if (waitingFor.length === 0) return '';
  return `Waiting for ${namesOf(waitingFor)}\nPress Enter to start without them`;
}
