import type { Session, SessionEvent } from '../online/session';
import { type Role, roleIn } from '../sim/roles';
import { tuning } from '../tuning';
import { recall, store } from './dom';
import type { Move } from './moves';
import { SPECIALS } from '../sim/specials';
import { SKILL_KEYS, SKILL_NAMES, SPECIAL_KEYS, SPELL_NAMES } from './words';

/** What there is to learn, in this order. */
const LESSONS = ['move', 'bag', 'hunt', 'travel', 'special', 'attack', 'dash', 'skill', 'second', 'jump', 'ping'] as const;
type Lesson = (typeof LESSONS)[number];

/** What to press, which is a mouse button or a key, and what it is good for. */
export interface Hint {
  keys: string[];
  text: string;
  /** What to use on a touchscreen instead. The first is a button there, and the other only differs for some. */
  buttons: string[];
  touchText?: string;
}

/** After this many parries, nobody needs to be told which button it is. */
const PARRIES = 3;
/** A lesson that a player leaves alone for this long, in seconds, waits for the next fight. */
const PATIENCE = 14;
/** How long to wait between two of them, in seconds. */
const PAUSE = 1.2;
/** Running this far shows that somebody knows how, in seconds. */
const ENOUGH_RUNNING = 0.8;

const TO_ATTACK: Record<Role, string> = {
  tank: 'Get close to your target and hold to attack',
  dps: 'Get close to your target and hold to attack',
  subDps: 'Aim at your target and hold to shoot',
  healer: 'Aim at your target and hold. Every hit also heals',
};
const TO_USE_SKILL: Record<Role, string> = {
  tank: 'raise a shield for everyone behind you',
  dps: 'one heavy blow that shatters every crack',
  subDps: 'three cracks at once',
  healer: 'heal everyone in a circle',
};
const TO_USE_SECOND: Record<Role, string> = {
  tank: 'hit your target from afar, and keep it on you',
  dps: 'attack faster for a few seconds',
  subDps: 'your target takes more damage from everyone',
  healer: 'protect the whole team from the next hits',
};

type Situation = Pick<Session, 'me' | 'fighting' | 'room' | 'arena' | 'strikes'> & Partial<Pick<Session, 'roams' | 'near' | 'hunting' | 'hero'>>;

/** Teaches a new player the keys, one at a time and only until they have used each of them. */
export class Hints {
  private readonly learned: Set<string>;
  private parries: number;
  private running = 0;
  /** How long each has been on screen in this fight, in seconds. */
  private shown = new Map<Lesson, number>();
  private pause = PAUSE;

  constructor() {
    this.learned = new Set(recall('learned')?.split(' '));
    this.parries = Number(recall('parries') ?? 0);
  }

  /** Whether to say which button parries. */
  get teachesParry(): boolean {
    return this.parries < PARRIES;
  }

  /** Call for everything that this player did, or that happened to them. */
  react(event: SessionEvent): void {
    if (event.type === 'began') this.shown.clear();
    if (event.type === 'attacked' && event.target !== undefined) this.learn('attack');
    if (event.type === 'skill') this.learn('skill');
    if (event.type === 'second') this.learn('second');
    if (event.type === 'special') this.learn('special');
    if (event.type === 'pinged') this.learn('ping');
    if (event.type === 'parried' && this.teachesParry) {
      this.parries += 1;
      store('parries', String(this.parries));
    }
  }

  /** The player has looked into the bag. */
  openedBag(): void {
    this.learn('bag');
  }

  move({ kind }: Move): void {
    if (kind === 'dashed') this.learn('dash');
    if (kind === 'jumped') this.learn('jump');
  }

  /** Call for every frame, with whether there is time to read. */
  update(situation: Situation, isCalm: boolean, elapsed: number): Hint | undefined {
    const { me } = situation;
    const { x, z } = me.state.velocity;
    if (Math.hypot(x, z) > tuning.run.speed / 2) this.running += elapsed;
    if (this.running > ENOUGH_RUNNING) this.learn('move');
    if (situation.near) this.learn('travel');
    if (situation.hunting) this.learn('hunt');

    this.pause = Math.max(0, this.pause - elapsed);
    if (!isCalm || this.pause > 0) return undefined;
    const isDue = (lesson: Lesson) =>
      !this.learned.has(lesson) && (this.shown.get(lesson) ?? 0) < PATIENCE && isUseful(lesson, situation);
    const lesson = LESSONS.find(isDue);
    if (!lesson) return undefined;
    this.shown.set(lesson, (this.shown.get(lesson) ?? 0) + elapsed);
    return hintFor(lesson, roleIn(me.seat));
  }

  private learn(lesson: Lesson): void {
    if (this.learned.has(lesson)) return;
    this.learned.add(lesson);
    this.pause = PAUSE;
    store('learned', [...this.learned].join(' '));
  }
}

function isUseful(lesson: Lesson, { me, fighting: isInFight, room, arena, strikes, roams, hunting, hero }: Situation): boolean {
  const fighting = isInFight || hunting;
  switch (lesson) {
    case 'bag':
      return Boolean(roams) && !hunting && hero !== undefined && hero.gear.worn.length + hero.gear.bag.length > 0;
    case 'hunt':
    case 'travel':
      return Boolean(roams) && !hunting;
    case 'special':
      return Boolean(fighting) && me.state.charge >= 1;
    case 'attack':
      return Boolean(fighting);
    case 'skill':
      return Boolean(fighting) && me.state.skillCooldown === 0;
    case 'second':
      return Boolean(fighting) && me.state.secondCooldown === 0;
    // There is nothing to jump over while the ground is whole and no wave comes.
    case 'jump':
      return arena.holes.length + arena.losses.length > 0 || strikes.some(({ kind }) => kind === 'quake');
    case 'ping':
      return room !== undefined && room.members.length > 1;
    default:
      return true;
  }
}

function hintFor(lesson: Lesson, role: Role): Hint {
  switch (lesson) {
    case 'bag':
      return { keys: ['I'], buttons: ['open-bag-touch'], text: 'See what you wear and what is in your bag' };
    case 'hunt':
      return { keys: [], buttons: [], text: 'Smoke marks a camp of small monsters. Go and fight them' };
    case 'travel':
      return { keys: ['1', '2', '3'], buttons: [], text: 'On the map are the bosses. Follow a road to one' };
    case 'special': {
      const [first, second] = SPECIALS[role].map((kind) => SPELL_NAMES[kind]);
      return { keys: [...SPECIAL_KEYS], buttons: ['firstSpecial', 'secondSpecial'], text: `Your meter is full. Use ${first} or ${second}` };
    }
    case 'move':
      return {
        ...{ keys: ['W', 'A', 'S', 'D'], text: 'Move. The mouse turns the view' },
        ...{ buttons: ['stick'], touchText: 'Move with your left thumb. Slide on the right to look around' },
      };
    case 'attack':
      return { keys: ['left'], buttons: ['attack'], text: TO_ATTACK[role] };
    case 'dash':
      return { keys: ['Shift'], buttons: ['dash'], text: 'Dash out of danger' };
    case 'skill':
      return { keys: [SKILL_KEYS[0]], buttons: ['skill'], text: `${SKILL_NAMES[role][0]}: ${TO_USE_SKILL[role]}` };
    case 'second':
      return { keys: [SKILL_KEYS[1]], buttons: ['second'], text: `${SKILL_NAMES[role][1]}: ${TO_USE_SECOND[role]}` };
    case 'jump':
      return { keys: ['Space'], buttons: ['jump'], text: 'Jump over gaps and waves' };
    case 'ping':
      return { keys: ['Q'], buttons: ['ping'], text: 'Point something out to your team' };
  }
}
