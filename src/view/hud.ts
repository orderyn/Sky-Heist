import type { Place } from '../math';
import type { Session, SessionEvent } from '../online/session';
import type { Figure } from '../online/teammate';
import { fullHealth, roleIn } from '../sim/roles';
import { STEP, tuning } from '../tuning';
import { callFor } from './calls';
import { fillList, find, part, setBar, setIcon, setText } from './dom';
import { drawLag, parriedOf } from './results';
import type { Spot } from './scene';
import { namesOf, ROLE_NAMES, SKILL_NAMES } from './words';

/** The signs for someone who is down and out of view stay this far from the edge of the window, in pixels. */
const MARGIN = 64;

/** What is on screen during a fight, on top of the 3D scene. */
export class Hud {
  private readonly hud = find('hud');
  private readonly note = find('note');
  private readonly cracks = [...find('cracks').children];

  constructor() {
    find('aim').style.top = `${tuning.camera.aimHeight * 100}%`;
  }

  show(shown: boolean): void {
    this.hud.hidden = !shown;
  }

  /** `tagSpot` gives the place on screen for the name of someone who stands somewhere. */
  draw(session: Session, tagSpot: (at: Place) => Spot): void {
    const { player, seat, team, room, lag, tally, cracks } = session;
    const { health, fullHealth: full } = room?.warden ?? { health: 1, fullHealth: 1 };
    setBar(find('warden-health'), health, full);
    this.cracks.forEach((pip, index) => pip.classList.toggle('open', index < cracks));
    find('cracks').setAttribute('aria-valuenow', String(cracks));

    const { role } = player;
    const most = fullHealth(seat);
    find('player').dataset.seat = String(seat);
    setIcon(find('player-icon'), role);
    setText(find('player-name'), ROLE_NAMES[role]);
    setText(find('player-number'), `${Math.ceil(player.health)} / ${most}`);
    setBar(find('player-health'), player.health, most);
    setText(find('skill-name'), SKILL_NAMES[role]);
    const isDown = player.health === 0;
    drawSlot(find('skill'), player.skillCooldown, 'E', isDown);
    drawSlot(find('dash'), player.dashCooldown, 'Shift', isDown);

    setText(find('swipes-parried'), parriedOf(tally.swipe));
    setText(find('rocks-parried'), parriedOf(tally.rock));
    setText(find('slams-parried'), parriedOf(room?.slams ?? { parried: 0, total: 0 }));
    drawLag(find('tally'), lag);

    fillList(find('team'), team, (row, figure) => {
      const { seat: place, away, standIn, state } = figure;
      row.dataset.seat = String(place);
      row.classList.toggle('away', away);
      row.classList.toggle('down', figure.health === 0);
      setIcon(part(row, 'icon'), roleIn(place));
      setText(part(row, 'name'), nameOf(figure));
      const status = figure.health === 0 ? 'Down' : away ? 'Away' : standIn ? 'Stand-in' : '';
      setText(part(row, 'status'), status);
      setBar(part(row, 'bar'), figure.health, fullHealth(place));
      drawSlot(part(row, 'slot'), state.skillCooldown, '✓', figure.health === 0);
    });

    const about = team.filter(({ state }) => state.respawnLeft === 0);
    fillList(find('tags'), about, (tag, figure) => {
      const { x, y, inView } = tagSpot(figure.at);
      tag.hidden = !inView;
      tag.dataset.seat = String(figure.seat);
      setText(tag, figure.health === 0 ? `${nameOf(figure)} is down` : nameOf(figure));
      if (inView) tag.style.translate = `calc(${x}px - 50%) calc(${y}px - 100%)`;
    });
    this.pointToHelp(about, tagSpot);
    this.keepNote(steadyNote(session));

    const call = callFor(session);
    const panel = find('call');
    panel.hidden = !call;
    if (!call) return;
    panel.className = call.mood;
    setText(find('call-title'), call.title);
    setText(find('call-job'), call.job);
  }

  /** Call for everything that happened. `mine` is for what this player did, or what happened to them. */
  react(event: SessionEvent, mine: boolean, chest: Spot): void {
    if (event.type === 'broke') this.showBlow(event.damage, chest);
    if (!mine) return;
    if (event.type === 'parried') this.say('Parried', 'good');
    if (event.type === 'blocked') this.say('Blocked', 'good');
    if (event.type === 'missed') this.say('Missed', '');
    if (event.type === 'late') this.say('Too late', '');
    if (event.type === 'outOfReach') this.say('Out of reach', '');
    if (event.type === 'revived') this.say('Back up', 'good');
    if (event.type === 'hurt') {
      if (event.early) this.say('Too early', '');
      find('hurt').animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: 'ease-out' });
    }
  }

  /** Puts a sign at the edge of the window for everyone who is down and out of view. */
  private pointToHelp(team: Figure[], tagSpot: (at: Place) => Spot): void {
    const away = team
      .filter(({ health }) => health === 0)
      .map((figure) => ({ figure, spot: tagSpot(figure.at) }))
      .filter(({ spot }) => !spot.inView);
    fillList(find('help-needed'), away, (sign, { figure, spot }) => {
      sign.dataset.seat = String(figure.seat);
      setIcon(part(sign, 'icon'), roleIn(figure.seat));
      const [middleX, middleY] = [innerWidth / 2, innerHeight / 2];
      const [across, down] = [spot.x - middleX, spot.y - middleY];
      const fit = Math.min(
        (middleX - MARGIN) / Math.max(1, Math.abs(across)),
        (middleY - 2.4 * MARGIN) / Math.max(1, Math.abs(down)),
      );
      const [x, y] = [middleX + across * fit, middleY + down * fit];
      sign.style.translate = `calc(${x}px - 50%) calc(${y}px - 50%)`;
      sign.style.setProperty('--turn', `${Math.atan2(down, across)}rad`);
    });
  }

  /** The damage of a Breaker, which everyone on the team should see. */
  private showBlow(damage: number, { x, y, inView }: Spot): void {
    if (!inView) return;
    const blow = find('blow');
    blow.textContent = String(Math.round(damage));
    blow.style.left = `${x}px`;
    blow.style.top = `${y}px`;
    blow.style.fontSize = `${Math.round(30 + Math.min(damage, 900) / 18)}px`;
    blow.animate(
      [
        { opacity: 1, transform: 'translate(-50%, -50%) scale(1.5)' },
        { opacity: 1, transform: 'translate(-50%, -60%) scale(1)', offset: 0.14 },
        { opacity: 1, transform: 'translate(-50%, -90%)', offset: 0.7 },
        { opacity: 0, transform: 'translate(-50%, -130%)' },
      ],
      { duration: 1300, easing: 'ease-out', fill: 'forwards' },
    );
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

const nameOf = ({ name, seat }: Figure) => name || ROLE_NAMES[roleIn(seat)];

/** Shows how many seconds are left until something can be used again, or `ready`. */
function drawSlot(slot: HTMLElement, wait: number, ready: string, isDown: boolean): void {
  slot.classList.toggle('ready', wait === 0 && !isDown);
  setText(slot, wait === 0 ? ready : String(Math.ceil(wait * STEP)));
}

const isBeside = (one: Place, other: Place) =>
  Math.hypot(one.x - other.x, one.z - other.z) <= tuning.revive.reach;

/** Something that the player has to know for as long as it lasts. */
function steadyNote({ standing, player, me, team, fighting, waitingFor }: Session): string {
  if (standing === 'lost') return 'Connection lost. Trying again…';
  if (player.respawnLeft > 0) return `You fell. Back in ${Math.ceil(player.respawnLeft * STEP)} s`;
  if (fighting && player.health === 0) {
    return me.revival > 0
      ? `Getting back up: ${Math.round(me.revival * 100)}%`
      : 'You are down\nA teammate can get you back up';
  }
  const helped = fighting && team.find(({ health, at }) => health === 0 && isBeside(at, me.at));
  if (helped) return `Getting ${helped.name || `the ${ROLE_NAMES[roleIn(helped.seat)]}`} back up`;
  if (waitingFor.length === 0) return '';
  return `Waiting for ${namesOf(waitingFor)}\nPress Enter to start without them`;
}
