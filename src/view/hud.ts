import type { Place } from '../math';
import type { Session, SessionEvent } from '../online/session';
import type { Figure } from '../online/teammate';
import { middleOf } from '../sim/fight';
import { fullHealth, roleIn } from '../sim/roles';
import { STEP, steps, tuning } from '../tuning';
import { callFor } from './calls';
import { fillList, find, part, setBar, setIcon, setText } from './dom';
import { drawLag, parriedOf, phaseOf } from './results';
import type { Spot } from './scene';
import { mention, nameOf, namesOf, ROLE_NAMES, SKILL_NAMES } from './words';

/** Gives the place on screen that is `height` metres above somewhere, or where the name of a player goes who stands there. */
type TagSpot = (at: Place, height?: number) => Spot;

/** The signs for someone who is down and out of view stay this far from the edge of the window, in pixels. */
const MARGIN = 64;
/** The health of the Warden, of a pillar and of the hand shows this high above the ground, in metres. */
const CHEST = 4;
const ABOVE = { pillar: 4.9, hand: 2.95 };
/** The callout ends this far from the top of the window, in pixels. */
const CALLOUT_ENDS = 136;

/** What is on screen during a fight, on top of the 3D scene. */
export class Hud {
  private readonly hud = find('hud');
  private readonly note = find('note');

  constructor() {
    find('aim').style.top = `${tuning.camera.aimHeight * 100}%`;
    // Marks on the Warden's health show where the next phases begin.
    for (const { until } of tuning.phases.filter((phase) => phase.until > 0)) {
      const mark = document.createElement('i');
      mark.style.left = `${until * 100}%`;
      find('warden-health').append(mark);
    }
  }

  show(shown: boolean): void {
    this.hud.hidden = !shown;
  }

  draw(session: Session, tagSpot: TagSpot): void {
    const { player, seat, team, room, lag, tally, cracks, phase, isShielded } = session;
    const { health, fullHealth: full } = room?.warden ?? { health: 1, fullHealth: 1 };
    setBar(find('warden-health'), health, full);
    find('warden').classList.toggle('shielded', isShielded);
    drawCracks(find('cracks'), cracks);
    setText(find('phase'), `Phase ${phaseOf(phase)}`);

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
      row.classList.toggle('down', needsHelp(figure));
      setIcon(part(row, 'icon'), roleIn(place));
      setText(part(row, 'name'), nameOf(figure));
      const trouble = figure.health === 0 ? 'Down' : state.heldLeft > 0 ? 'Caught' : '';
      setText(part(row, 'status'), trouble || (away ? 'Away' : standIn ? 'Stand-in' : ''));
      setBar(part(row, 'bar'), figure.health, fullHealth(place));
      drawSlot(part(row, 'slot'), state.skillCooldown, '✓', figure.health === 0);
    });

    this.drawStones(session, tagSpot);
    const about = team.filter(({ state }) => state.respawnLeft === 0);
    fillList(find('tags'), about, (tag, figure) => {
      tag.dataset.seat = String(figure.seat);
      setText(tag, figure.health === 0 ? `${nameOf(figure)} is down` : nameOf(figure));
      // The hand has a sign of its own, which says whom it holds.
      if (figure.state.heldLeft > 0) tag.hidden = true;
      else putAbove(tag, tagSpot(figure.at));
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

  /** Tells the player something for a moment. */
  tell(text: string): void {
    this.say(text, '');
  }

  /** Call for everything that happened. `mine` is for what this player did, or what happened to them. */
  react(event: SessionEvent, mine: boolean, { arena, seat, player }: Session, tagSpot: TagSpot): void {
    if (event.type === 'broke') {
      const stone = arena.stones.find(({ id }) => id === event.target);
      const at = stone ? middleOf(stone) : { x: 0, z: 0 };
      this.showBlow(event.damage, tagSpot({ ...at, y: 0 }, stone ? 0.6 * ABOVE[stone.kind] : CHEST));
    }
    if (event.type === 'shared' && (event.seats.includes(seat) || event.seats.length === 0)) {
      this.say(aboutShare(event.seats.length, Math.round(event.share)), '', 2600);
      if (event.seats.length === 0 && player.health > 0) this.flashRed();
    }
    if (!mine) return;
    if (event.type === 'parried') this.say('Parried', 'good');
    if (event.type === 'blocked') this.say('Blocked', 'good');
    if (event.type === 'missed') this.say('Missed', '');
    if (event.type === 'late') this.say('Too late', '');
    if (event.type === 'outOfReach') this.say('Out of reach', '');
    if (event.type === 'revived') this.say('Back up', 'good');
    if (event.type === 'thrown') this.say('Nobody broke the hand', '', 1800);
    if (event.type === 'hurt') {
      if (event.early) this.say('Too early', '');
      this.flashRed();
    }
  }

  /** The health and the cracks of the pillars and the hand, above each of them. */
  private drawStones({ arena, me, team }: Session, tagSpot: TagSpot): void {
    const { hasPillar, stones } = arena;
    const shown = stones.filter(({ kind, risesAt, goneAt }) => {
      return risesAt <= me.time && (goneAt === undefined || (kind === 'pillar' && hasPillar));
    });
    fillList(find('stones'), shown, (sign, stone) => {
      const { kind, health, cracks, goneAt, holds } = stone;
      const caught = team.find(({ seat }) => seat === holds);
      const growsAt = goneAt !== undefined && goneAt + steps(tuning.warden.pillars.growsBackAfter);
      sign.classList.toggle('broken', growsAt !== false);
      const left = growsAt && Math.max(1, Math.ceil((growsAt - me.time) * STEP));
      setText(part(sign, 'label'), left ? `Back in ${left}` : caught ? `${nameOf(caught)} is caught` : '');
      setBar(part(sign, 'bar'), health, tuning.warden[kind === 'pillar' ? 'pillars' : 'grasp'].health);
      drawCracks(part(sign, 'cracks'), cracks);
      const spot = tagSpot({ ...middleOf(stone), y: 0 }, growsAt ? 1.6 : ABOVE[kind]);
      putAbove(sign, spot, CALLOUT_ENDS);
    });
  }

  private flashRed(): void {
    find('hurt').animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: 'ease-out' });
  }

  /** Puts a sign at the edge of the window for everyone who needs help and is out of view. */
  private pointToHelp(team: Figure[], tagSpot: TagSpot): void {
    const away = team
      .filter(needsHelp)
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

  private say(text: string, className: string, duration = 900): void {
    this.note.textContent = text;
    this.note.className = className;
    this.note.animate(
      [
        { opacity: 1, transform: 'scale(1.15)' },
        { opacity: 1, transform: 'scale(1)', offset: 0.12 },
        { opacity: 1, offset: 0.6 },
        { opacity: 0 },
      ],
      { duration, fill: 'forwards' },
    );
  }
}

/** Down, or in the grip of the hand. */
const needsHelp = ({ health, state }: Figure) => health === 0 || state.heldLeft > 0;

function drawCracks(row: HTMLElement, cracks: number): void {
  [...row.children].forEach((pip, index) => pip.classList.toggle('open', index < cracks));
  row.setAttribute('aria-valuenow', String(cracks));
}

/** Puts a sign right above a place on screen, or as high as `top` lets it go, and hides it while that is out of view. */
function putAbove(sign: HTMLElement, { x, y, inView }: Spot, top = 0): void {
  sign.hidden = !inView;
  if (inView) sign.style.translate = `calc(${x}px - 50%) max(${top}px, ${y}px - 100%)`;
}

function aboutShare(count: number, share: number): string {
  if (count === 0) return `Nobody was there\n${share} damage for everyone`;
  if (count === 1) return `You took it alone\n${share} damage`;
  return `Shared by ${count}\n${share} damage each`;
}

/** Shows how many seconds are left until something can be used again, or `ready`. */
function drawSlot(slot: HTMLElement, wait: number, ready: string, isDown: boolean): void {
  slot.classList.toggle('ready', wait === 0 && !isDown);
  setText(slot, wait === 0 ? ready : String(Math.ceil(wait * STEP)));
}

const isBeside = (one: Place, other: Place) =>
  Math.hypot(one.x - other.x, one.z - other.z) <= tuning.revive.reach;

/** Something that the player has to know for as long as it lasts. */
function steadyNote({ standing, room, player, me, team, fighting, waitingFor }: Session): string {
  if (standing === 'lost') return 'Connection lost. Trying again…';
  // After the last island has fallen, there is nowhere to come back to.
  const comesBack = player.respawnLeft > 0 && room?.outcome !== 'lost';
  if (comesBack) return `You fell. Back in ${Math.ceil(player.respawnLeft * STEP)} s`;
  if (fighting && player.health === 0) {
    return me.revival > 0
      ? `Getting back up: ${Math.round(me.revival * 100)}%`
      : 'You are down\nA teammate can get you back up';
  }
  const helped = fighting && team.find(({ health, at }) => health === 0 && isBeside(at, me.at));
  if (helped) return `Getting ${mention(helped)} back up`;
  if (waitingFor.length === 0) return '';
  return `Waiting for ${namesOf(waitingFor)}\nPress Enter to start without them`;
}
