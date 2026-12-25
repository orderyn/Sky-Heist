import type { MemberUpdate } from '../online/messages';
import { isInvited, onClaude } from '../online/route';
import type { Destination, Session } from '../online/session';
import { BOSSES } from '../sim/bosses';
import { ROLES } from '../sim/roles';
import { fillList, find, part, remember, setIcon, setText } from './dom';
import { drawResults } from './results';
import { SPECIALS } from '../sim/specials';
import {
  BOSS_TEXTS,
  namesOf,
  PLACE_TEXTS,
  ROLE_NAMES,
  ROLE_TEXTS,
  SKILL_KEYS,
  SKILL_NAMES,
  SPECIAL_KEYS,
  SPELL_NAMES,
  SPELL_TEXTS,
} from './words';

export type ScreenName = 'start' | 'team' | 'paused' | 'won' | 'lost';

/** What the screens show. */
export interface Situation {
  session: Session;
  withFriends: boolean;
  /** How far the page got in finding the way to the others. */
  route: 'looking' | 'found' | 'none';
  /** Where the player begins in the world, or nothing for where they are. */
  goesTo: Destination | undefined;
}

interface Words {
  title: string;
  summary: string;
  main: string;
  other: string;
  /** Nothing can be started from here for now. */
  blocked?: boolean;
}

/** The end of a fight ignores clicks for this long, so that a player who is still attacking does not skip it. */
const SETTLE_TIME = 600;

const FOR_PRACTICE = 'Going straight there is for practice, without your level and equipment, and with nothing to gain. Walk there for the real fight.';

/** The menus before, between and after fights. */
export class Screens {
  current: ScreenName | undefined;
  private readonly screen = find('screen');
  private readonly main = find<HTMLButtonElement>('main-action');
  private readonly other = find<HTMLButtonElement>('other-action');
  private shownAt = 0;
  /** Set while the game is on its way to what the player chose. */
  private busy = false;

  /** Calls back when the player presses the big button on a screen, the one beside it, a role, or a place. */
  constructor(
    onMain: () => void,
    onOther: () => void,
    private readonly onRole: (seat: number) => void,
    private readonly onPlace: (place: Destination) => void,
  ) {
    this.main.addEventListener('click', () => {
      // Capturing the mouse can take a second, and must not start twice.
      this.busy = true;
      onMain();
    });
    this.other.addEventListener('click', onOther);
    remember(this.nameField);
    this.nameField.addEventListener('keydown', ({ key }) => {
      if (key === 'Enter') this.nameField.blur();
    });
    const link = find<HTMLInputElement>('link');
    link.addEventListener('focus', () => link.select());
    find('copy').addEventListener('click', () => void copy(link));
  }

  /** The name the player has typed in. */
  get name(): string {
    return this.nameField.value;
  }

  /** Width in pixels that a menu covers on the left of the window, or 0 without one. */
  get width(): number {
    return this.screen.offsetWidth;
  }

  show(name: ScreenName | undefined): void {
    this.current = name;
    this.busy = false;
    this.shownAt = performance.now();
    this.screen.hidden = !name;
    if (!name) return;
    this.screen.dataset.name = name;
    const over = name === 'won' || name === 'lost';
    find('gathering').hidden = name !== 'team' && !over;
    find('results').hidden = !over;
    if (!over) find('spoils').hidden = true;
    find('help').hidden = over;
    // Whoever starts here gets to them on the next screen.
    find('rules').hidden = name === 'start';
    find('test').hidden = name !== 'start';
  }

  draw(situation: Situation): void {
    const { current } = this;
    if (!current) return;
    const { title, summary, main, other, blocked } = describe(current, situation);
    setText(find('title'), title);
    setText(find('summary'), summary);
    setText(this.main, main);
    setText(this.other, other);

    const over = current === 'won' || current === 'lost';
    const settling = over && performance.now() - this.shownAt < SETTLE_TIME;
    const wasDisabled = this.main.disabled;
    this.main.disabled = this.busy || settling || Boolean(blocked);
    // A page inside another one may not take the focus before the first click.
    const free = current !== 'start' && document.activeElement === document.body;
    if (wasDisabled && !this.main.disabled && free) this.main.focus();

    if (over) drawResults(situation.session);
    if (over || current === 'team') {
      this.drawPlaces(situation);
      this.drawTeam(situation);
    }
  }

  private drawPlaces({ session: { room, boss }, goesTo }: Situation): void {
    // In the middle of a fight, there is no choice left.
    const isFighting = room?.outcome === 'fighting';
    const chosen = isFighting ? boss : goesTo;
    fillList(find('places'), ['village', ...BOSSES] as const, (button, one) => {
      button.onclick = () => this.onPlace(one);
      button.setAttribute('aria-pressed', String(one === chosen));
      (button as HTMLButtonElement).disabled = isFighting && one !== chosen;
      const { name, level } = PLACE_TEXTS[one];
      setText(part(button, 'name'), name);
      setText(part(button, 'level'), level);
    });
    const about = chosen ? PLACE_TEXTS[chosen].about : 'You go on from where you are.';
    const isPractice = chosen !== undefined && chosen !== 'village' && !isFighting;
    setText(find('place-about'), isPractice ? `${about} ${FOR_PRACTICE}` : about);
  }

  private get nameField(): HTMLInputElement {
    return find('name');
  }

  private drawTeam({ session, route, withFriends }: Situation): void {
    const invites = withFriends && this.current === 'team';
    find('own-name').hidden = !invites;
    find('invite-link').hidden = !invites || onClaude;
    find('invite-people').hidden = !invites || !onClaude || route === 'none';
    const link = find<HTMLInputElement>('link');
    if (isInvited() && link.value !== location.href) link.value = location.href;

    const connected = route === 'found' && session.room !== undefined;
    const members = connected ? session.room!.members : [];
    fillList(find('roles'), [...ROLES], (row, role) => {
      const seat = ROLES.indexOf(role);
      const member = members.find((one) => one.seat === seat);
      const own = seat === session.seat;
      row.dataset.seat = String(seat);
      const button = row.firstElementChild as HTMLButtonElement;
      button.onclick = () => this.onRole(seat);
      button.setAttribute('aria-pressed', String(own));
      button.disabled = !own && !session.canPick(seat);
      setIcon(part(row, 'icon'), role);
      setText(part(row, 'role'), ROLE_NAMES[role]);
      const name = member && withFriends ? member.name : '';
      setText(part(row, 'name'), own ? (name ? `${name} (you)` : 'You') : name);
      const status = member ? (withFriends ? statusOf(member, session) : '') : own ? '' : 'Stand-in';
      setText(part(row, 'status'), status);
      const { job, skills } = ROLE_TEXTS[role];
      setText(part(row, 'job'), job);
      row.querySelectorAll('.skill').forEach((line, index) => {
        const kind = SPECIALS[role][index - 2];
        setText(line.firstElementChild!, kind ? SPECIAL_KEYS[index - 2]! : SKILL_KEYS[index]!);
        const text = kind ? `${SPELL_NAMES[kind]} ${SPELL_TEXTS[kind]}` : `${SKILL_NAMES[role][index]} ${skills[index]}`;
        setText(line.lastElementChild!, text);
      });
    });
  }
}

function describe(screen: ScreenName, situation: Situation): Words {
  const { withFriends, session } = situation;
  const { name } = BOSS_TEXTS[session.boss];
  const other = withFriends ? 'Leave the team' : 'Main menu';
  switch (screen) {
    case 'start':
      return {
        title: 'Sky Warden',
        summary: 'Three giants guard the sky. Bring them down before they do the same to you.',
        main: 'Play with friends',
        other: 'Play alone',
      };
    case 'paused':
      return { title: 'Paused', summary: `The ${name} is waiting.`, main: 'Continue', other };
    case 'won':
      return {
        title: `You beat the ${name}`,
        summary: whoIsReady(situation) || 'The way back is open. Walk on to the next boss, or try another role.',
        main: situation.goesTo ? 'Go there' : 'Walk on',
        other,
      };
    case 'lost':
      return {
        title: isTeamDown(situation) ? 'Your team went down' : 'The last island fell',
        summary: whoIsReady(situation) || `The ${name} is still standing. You can also try another role.`,
        main: situation.goesTo ? 'Go there' : 'Try again',
        other,
      };
    case 'team':
      return withFriends
        ? { title: 'Your team', other, ...describeTeam(situation) }
        : describeAlone(situation, other);
  }
}

function describeAlone({ route, session: { room, standing } }: Situation, other: string): Words {
  const words = { title: 'Pick your role', main: 'Enter the world', other };
  // A server that keeps the hero takes a moment to answer.
  if (route === 'looking' || !room) return { ...words, summary: 'Connecting…', blocked: true };
  if (standing === 'lost') return { ...words, summary: 'Connection lost. Trying again…', blocked: true };
  return { ...words, summary: 'The computer plays the other three once a fight begins.' };
}

function describeTeam({ session, route }: Situation): Omit<Words, 'title' | 'other'> {
  const start = 'Enter the world';
  if (route === 'none') {
    return {
      summary: 'This page cannot reach other players. Sign in to Claude, or ask to be invited by email.',
      main: start,
      blocked: true,
    };
  }
  const { standing, room, wants, id } = session;
  if (route === 'looking' || standing === 'connecting' || !room) {
    return { summary: 'Connecting…', main: start, blocked: true };
  }
  if (standing === 'lost') {
    return { summary: 'Connection lost. Trying again…', main: start, blocked: true };
  }
  if (standing === 'full') {
    return {
      summary: 'This team is full. You can join as soon as someone leaves.',
      main: start,
      blocked: true,
    };
  }

  if (room.outcome === 'fighting') {
    return wants === room.round
      ? {
          summary: 'A stand-in plays for you while this menu is open.',
          main: 'Back to the fight',
        }
      : {
          summary: 'Your team is fighting right now. You can take over from a stand-in.',
          main: 'Join the fight',
        };
  }
  if (wants > room.round) {
    return { summary: 'The fight starts when everyone is ready.', main: 'Back to the world' };
  }
  const others = room.members.filter((member) => member.id !== id && !member.cutOff);
  if (others.length === 0) {
    return {
      summary: 'Invite up to three friends. The computer plays every role that nobody takes.',
      main: start,
    };
  }
  return { summary: 'Travel together. Anyone can call the others to a fight when they reach a boss.', main: start };
}

/** The other way to lose is to run out of ground. */
const isTeamDown = ({ session: { room } }: Situation) =>
  room?.fighters.every(({ health }) => health === 0) ?? true;

/** Names the others who are waiting for the player to go again. */
function whoIsReady({ session: { room, id } }: Situation): string {
  const ready = room?.members.filter((one) => one.id !== id && !one.cutOff && one.wants > room.round);
  if (!ready?.length) return '';
  return `${namesOf(ready)} ${ready.length === 1 ? 'is' : 'are'} ready to go again.`;
}

function statusOf({ cutOff, wants, seat, away, roams }: MemberUpdate, { room }: Session): string {
  if (cutOff || !room) return 'Away';
  if (wants > room.round) return 'Ready';
  if (roams) return 'Exploring';
  if (room.outcome !== 'fighting' || wants < room.round) return 'In the menu';
  const { health } = room.fighters[seat]!;
  return away ? 'In the menu' : health === 0 ? 'Down' : 'Fighting';
}

async function copy(field: HTMLInputElement): Promise<void> {
  try {
    await navigator.clipboard.writeText(field.value);
  } catch {
    // Without https, browsers only offer the old way.
    field.select();
    document.execCommand('copy');
  }
  const button = find('copy');
  button.textContent = 'Copied';
  setTimeout(() => (button.textContent = 'Copy'), 2000);
}
