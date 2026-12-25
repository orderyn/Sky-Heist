import type { Place } from '../math';
import type { Session, SessionEvent } from '../online/session';
import type { Figure } from '../online/teammate';
import type { Point } from '../sim/arena';
import { apart } from '../sim/arena';
import { WARDEN } from '../sim/combat';
import { monsterIn } from '../sim/hunt';
import { toArena } from '../sim/world';
import type { Way } from '../sim/paths';
import { roleIn } from '../sim/roles';
import type { StrikeKind } from '../sim/warden';
import { STEP, steps, tuning } from '../tuning';
import type { Look } from '../view/camera';
import { callFor } from '../view/calls';
import { comingAt } from '../view/effects';
import type { Move } from '../view/moves';
import { cue, type EffectName, playEffect } from './effects';
import { Music } from './music';
import type { PieceName } from './score';
import { Synth } from './synth';

/** The rising sound before a parry starts at most this long before it, in seconds. */
const CUE = 0.55;
/** The alarm repeats this often while the player stands in the wrong place, in seconds. */
const ALARM_EVERY = 0.75;
/** What others do is this much quieter than what the player does. */
const OTHERS = 0.4;
/** Something this far away, in metres, is half as loud as right here. */
const HALF_AS_LOUD = 9;
/** Too many sounds at once are only noise. */
const MOST_AT_ONCE = 14;

const SWINGS: Record<ReturnType<typeof roleIn>, EffectName> = {
  tank: 'swingHammer',
  dps: 'swingSword',
  subDps: 'shootArrow',
  healer: 'shootOrb',
};
const SECONDS: typeof SWINGS = {
  tank: 'shieldThrow',
  dps: 'frenzy',
  subDps: 'weakSpot',
  healer: 'barrier',
};
/** How long an arrow and an orb are in the air, in seconds for each metre. */
const FLIGHT = { tank: 0, dps: 0, subDps: 1 / 55, healer: 1 / 26 };
/** How much each kind of item rings when it falls. */
const RINGS = { normal: 0, magic: 0.25, rare: 0.75, unique: 1 };
const LANDINGS: Partial<Record<StrikeKind, EffectName>> = {
  slam: 'slam',
  mark: 'mark',
  pillars: 'blast',
  grasp: 'grab',
  skyfall: 'skyfall',
  breath: 'breath',
  meteor: 'meteor',
  quake: 'pound',
};
/** Those that come in numbers are quieter. */
const LOUD: Partial<Record<StrikeKind, number>> = { mark: 0.8, meteor: 0.6 };
/** Those that announce themselves, and how long before they land, in seconds. */
const APPROACHES: Partial<Record<StrikeKind, { effect: EffectName; before: number }>> = {
  pillars: { effect: 'gather', before: 2 },
  skyfall: { effect: 'falling', before: 1.6 },
  breath: { effect: 'inhale', before: 1.4 },
  meteor: { effect: 'falling', before: 1.6 },
  gale: { effect: 'gale', before: tuning.warden.gale.blows },
};

/** How loud everything is, each from 0 to 1. */
export interface Volumes {
  effects: number;
  music: number;
}

interface Moment {
  look: Look;
  way: Way | undefined;
  playing: boolean;
}

/** Everything there is to hear. */
export class Sound {
  private context: AudioContext | undefined;
  private effects: GainNode | undefined;
  private song: GainNode | undefined;
  private music: Music | undefined;
  private volumes: Volumes = { effects: 1, music: 1 };

  /** Where the player is, and which way they look. */
  private ear = { x: 0, z: 0, turn: 0 };
  /** When the sounds end that are playing now. */
  private playing: number[] = [];
  private readonly cued = new Set<string>();
  /** The rocks of the Slingers that have left their hands. */
  private readonly thrown = new Set<number>();
  private wasEngaged = false;
  /** By their kinds and the steps on which they land. */
  private readonly announced = new Set<string>();
  private urgent = '';
  private wasFull = false;
  private alarmIn = 0;

  /** Browsers only let a page make a sound once somebody has pressed something on it. */
  start(): void {
    if (this.context) {
      if (this.context.state === 'suspended' && !document.hidden) void this.context.resume();
      return;
    }
    if (!('AudioContext' in globalThis)) return;
    const context = new AudioContext({ latencyHint: 'interactive' });
    this.context = context;
    const { effects, song } = connect(context, context.destination);
    this.effects = effects;
    this.song = song;
    this.music = new Music(context, song);
    this.setVolumes(this.volumes);
  }

  /** Stops everything for as long as nobody has the page open. */
  hush(hidden: boolean): void {
    if (hidden) void this.context?.suspend();
    else void this.context?.resume();
  }

  setVolumes(volumes: Volumes): void {
    this.volumes = volumes;
    const { context, effects, song } = this;
    if (!context) return;
    // Loudness is felt in steps that grow, so half of the slider is a quarter of the strength.
    effects!.gain.setTargetAtTime(volumes.effects ** 2, context.currentTime, 0.03);
    song!.gain.setTargetAtTime(volumes.music ** 2, context.currentTime, 0.08);
  }

  /** Plays one sound, as it is heard from `at`. */
  play(name: EffectName, { at, gain = 1, strength = 0.5, later = 0 }: { at?: Point; gain?: number; strength?: number; later?: number } = {}): void {
    const { context, effects, ear } = this;
    if (!context || !effects || context.state !== 'running' || this.volumes.effects === 0) return;
    const now = context.currentTime;
    this.playing = this.playing.filter((end) => end > now);
    let [side, far] = [0, 1];
    if (at) {
      const [x, z] = [at.x - ear.x, at.z - ear.z];
      const away = Math.hypot(x, z);
      far = HALF_AS_LOUD / (HALF_AS_LOUD + away);
      const right = -x * Math.sin(ear.turn) + z * Math.cos(ear.turn);
      side = Math.max(-0.75, Math.min(0.75, right / Math.max(4, away)));
    }
    const loud = gain * far;
    // The quiet ones have to give way when there is a lot going on.
    if (loud < 0.02 || (this.playing.length >= MOST_AT_ONCE && loud < 0.5)) return;
    this.playing.push(now + later + 0.3);
    playEffect(name, new Synth(context, effects).moved({ gain: loud, side, later }), strength);
  }

  /** Call for everything that happened. */
  react(event: SessionEvent, session: Session): void {
    const { me, team } = session;
    const figure = 'seat' in event ? [me, ...team].find(({ seat }) => seat === event.seat) : undefined;
    const isMine = figure === me;
    const own = { gain: isMine ? 1 : OTHERS, ...(figure && !isMine && { at: figure.at }) };
    switch (event.type) {
      case 'attacked':
        return this.playAttack(figure ?? me, event.target, own, session);
      case 'skill': {
        const role = roleIn(event.seat);
        if (role === 'tank') this.play('bulwark', own);
        if (role === 'subDps') this.play('volley', own);
        if (role === 'healer') this.play('mend', own);
        return;
      }
      case 'second':
        return this.play(SECONDS[roleIn(event.seat)], { ...own, gain: isMine ? 1 : 0.6 });
      case 'spell':
        return this.play(event.kind, { gain: isMine ? 1 : 0.8 });
      case 'arrived':
        return isMine ? this.play('barrier', { gain: 0.7 }) : undefined;
      case 'shielded':
        return this.play('hitShield');
      case 'broke':
        return this.play('breaker', { gain: isMine ? 1 : 0.8, strength: Math.min(1, event.damage / 750) });
      case 'parried':
        return this.play('parry', { ...own, gain: isMine ? 1 : event.attack.kind === 'slam' ? 0.9 : 0.35 });
      case 'blocked':
        return this.play('block', own);
      case 'hurt':
        return this.play('hurt', { ...own, gain: isMine ? 1 : 0.3 });
      case 'avoided':
        return this.play('dodge', own);
      case 'rockReturned':
        return this.play('returned', { at: placeOfBeast(event.by, session) ?? { x: 0, z: 0 }, gain: event.by === undefined ? 1 : 0.6 });
      case 'slain':
        return this.play('beastDown', { at: event.at });
      case 'dropped':
        return this.play('dropped', { at: event.at, strength: RINGS[event.drop.item.rarity] });
      case 'found':
        if (event.from === 'boss') return this.play('dropped', { later: 1, strength: RINGS[event.item.rarity] });
        return this.play(event.kept === 'broken' ? 'shattered' : event.kept === 'full' ? 'hitShield' : 'pickedUp', { gain: 0.8 });
      case 'leveled':
        return this.play('leveled', { gain: isMine ? 1 : 0.4 });
      case 'mastered':
        return this.play('leveled', { later: 0.6 });
      case 'woke':
        return this.play('revived', { gain: isMine ? 0.7 : 0.4 });
      case 'landed': {
        const effect = LANDINGS[event.kind];
        return effect && this.play(effect, { at: event.at, gain: LOUD[event.kind] ?? 1.2 });
      }
      case 'shared':
        return this.play(event.seats.length > 0 ? 'shared' : 'hurt');
      case 'reeling':
        return this.play('reel');
      case 'rose':
        return this.play('rise', { at: event.at });
      case 'gone':
        return event.broken ? this.play('crumble', { at: event.at }) : undefined;
      case 'split':
        return this.play('split');
      case 'phase':
        return this.play('roar', { later: 0.2 });
      case 'pinged':
        return this.play('ping', { gain: isMine ? 0.7 : 1, ...(!isMine && { at: event.ping }) });
      case 'down':
        return this.play('down', { gain: isMine ? 1 : 0.7 });
      case 'revived':
        return this.play('revived', { gain: isMine ? 1 : 0.7 });
      case 'began':
        this.cued.clear();
        this.announced.clear();
        return this.play('begin');
      case 'won':
        this.play('split', { gain: 0.8 });
        return this.play('roar', { gain: 0.8 });
      case 'lost':
        return this.play('down');
    }
  }

  /** Feet on the ground, or off it. */
  move({ figure, kind }: Move, session: Session): void {
    const isMine = figure === session.me;
    const at = isMine ? {} : { at: figure.at };
    if (kind === 'dashed') this.play('dash', { ...at, gain: isMine ? 1 : 0.3 });
    if (kind === 'jumped' && isMine) this.play('jump');
    if (kind === 'landed') this.play('land', { ...at, gain: isMine ? 1 : 0.2 });
    if (kind === 'stepped' && isMine) this.play('step');
  }

  /** Call for every frame. `way` leads out of danger, and `playing` is false while a menu is open. */
  update(session: Session, { look, way, playing }: Moment, elapsed: number): void {
    const { context, music } = this;
    const { x, z } = session.me.at;
    this.ear = { x, z, turn: look.turn };
    if (!context || !music || context.state !== 'running') return;
    if (this.volumes.music > 0) {
      music.play(pieceFor(session), session.boss);
      music.update();
    }
    const isFull = (session.fighting || session.hunting) && session.player.charge >= 1;
    if (isFull && !this.wasFull) this.play('charged');
    this.wasFull = isFull;
    if (!playing) return;
    this.hearBeasts(session);
    if (session.fighting || session.hunting) this.warnOfHits(session);
    if (!session.fighting) return;
    this.warnOfStrikes(session);
    this.warnOfPlace(session, way !== undefined, elapsed);
  }

  private playAttack(
    { at, seat }: Figure,
    target: number | undefined,
    own: { gain: number; at?: Place },
    session: Session,
  ): void {
    const { arena, isShielded } = session;
    const role = roleIn(seat);
    this.play(SWINGS[role], { ...own, gain: own.gain * 0.8 });
    if (target === undefined) return;
    const heavy = role === 'dps' ? 0.9 : role === 'tank' ? 0.7 : 0.25;
    const beast = placeOfBeast(monsterIn(target), session);
    if (beast) return this.play('hitBeast', { ...own, gain: own.gain * 0.7, strength: heavy, later: 0.05 + FLIGHT[role] * apart(at, beast) });
    const stone = arena.stones.find(({ id }) => id === target);
    const isWard = target === WARDEN && isShielded;
    const later = 0.05 + FLIGHT[role] * Math.max(0, Math.hypot(at.x, at.z) - tuning.warden.radius);
    this.play(isWard ? 'hitShield' : 'hitStone', { ...own, gain: own.gain * (stone ? 0.8 : 0.7), strength: heavy, later });
  }

  /** The rising sound that ends when it is time to parry. */
  private warnOfHits(session: Session): void {
    for (const { attack: { id, by, landsAt }, reaches } of comingAt(session)) {
      const left = (landsAt - session.me.time) * STEP - tuning.parry.cue;
      const name = `${by} ${id}`;
      // Nobody has to parry the claws of a monster that they have run away from.
      if ((by !== undefined && !reaches) || left > CUE || left < 0 || this.cued.has(name)) continue;
      this.cued.add(name);
      cue(new Synth(this.context!, this.effects!), left);
    }
  }

  /** The small monsters: one that wakes up, and rocks that fly. */
  private hearBeasts(session: Session): void {
    const { engaged, beastAttacks, me } = session;
    if (engaged && !this.wasEngaged) this.play('beastWake', { gain: 0.8 });
    this.wasEngaged = engaged;
    for (const { id, by, kind, startsAt } of beastAttacks) {
      const leavesAt = startsAt + steps(tuning.hunt.slinger.windUp);
      if (kind !== 'sling' || me.time < leavesAt || this.thrown.has(id)) continue;
      this.thrown.add(id);
      const at = placeOfBeast(by, session);
      if (at && me.time - leavesAt < steps(0.3)) this.play('sling', { at });
    }
  }

  private warnOfStrikes({ strikes, me }: Session): void {
    for (const { kind, landsAt } of strikes) {
      const name = `${kind} ${landsAt}`;
      const approach = APPROACHES[kind];
      const left = (landsAt - me.time) * STEP;
      if (!approach || left > approach.before || left < approach.before - 0.5 || this.announced.has(name)) continue;
      this.announced.add(name);
      this.play(approach.effect, { gain: 0.9 });
    }
  }

  /** An alarm for as long as the player stands in the wrong place, and a single one for other bad news. */
  private warnOfPlace(session: Session, isWrong: boolean, elapsed: number): void {
    this.alarmIn = Math.max(0, this.alarmIn - elapsed);
    if (isWrong) {
      if (this.alarmIn === 0) this.play('alarm');
      if (this.alarmIn === 0) this.alarmIn = ALARM_EVERY;
      return;
    }
    const call = callFor(session);
    // The numbers in a title count down, which is not news.
    const title = call?.mood === 'urgent' ? call.title.replace(/\d+/g, '') : '';
    if (title && title !== this.urgent && this.alarmIn === 0) this.play('notice');
    this.urgent = title;
  }
}

/** Where a small monster is, counted from the same boss as the players. */
function placeOfBeast(id: number | undefined, { beasts, boss }: Session): Point | undefined {
  const beast = beasts.find((one) => one.id === id);
  return beast && toArena(boss, beast);
}

/** The music that fits what is going on. */
function pieceFor(session: Session): PieceName {
  const { room, phase, fighting, watching } = session;
  if (room?.outcome === 'won' || room?.outcome === 'lost') return room.outcome;
  if (!fighting && !watching) return 'menu';
  return (['one', 'two', 'three'] as const)[phase]!;
}

/** Leads both kinds of sound to `out` through a little echo, and keeps loud moments from crackling. */
export function connect(context: BaseAudioContext, out: AudioNode) {
  const limit = new DynamicsCompressorNode(context, { threshold: -14, knee: 10, ratio: 6, attack: 0.003, release: 0.18 });
  limit.connect(out);
  const effects = new GainNode(context, { gain: 1 });
  const song = new GainNode(context, { gain: 1 });
  const echo = new ConvolverNode(context, { buffer: hall(context) });
  const [far, farther] = [new GainNode(context, { gain: 0.16 }), new GainNode(context, { gain: 0.3 })];
  effects.connect(limit);
  song.connect(limit);
  effects.connect(far).connect(echo);
  song.connect(farther).connect(echo);
  echo.connect(limit);
  return { effects, song };
}

/** The echo of a wide open place: noise that dies away. */
function hall(context: BaseAudioContext): AudioBuffer {
  const LONG = 1.5;
  const buffer = context.createBuffer(2, LONG * context.sampleRate, context.sampleRate);
  for (const side of [0, 1]) {
    const samples = buffer.getChannelData(side);
    let smooth = 0;
    for (let i = 0; i < samples.length; i++) {
      // Far away sounds lose what is high in them.
      smooth += 0.35 * (Math.random() * 2 - 1 - smooth);
      samples[i] = smooth * (1 - i / samples.length) ** 3.2;
    }
  }
  return buffer;
}
