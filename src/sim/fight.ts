import { STEP, steps, tuning } from '../tuning';
import {
  apart,
  type Cell,
  createArena,
  gridToWorld,
  type Hole,
  type Point,
  worldToGrid,
} from './arena';
import { damageOf, type PlayerEvent } from './combat';
import { inPlay, type PlayerState } from './player';
import { fullHealth, ROLES, roleIn } from './roles';
import {
  type AttackKind,
  type AttackResult,
  directWarden,
  holdAttention,
  isReeling,
  type Strike,
  type StrikeKind,
  startMarks,
  startSlam,
  type Warden,
} from './warden';

/** What a player's own computer tells the fight, once each. */
export type Report =
  /** Their attack or their skill hit the Warden. What that does depends on their role. */
  | { type: 'hit'; behind: boolean }
  | { type: 'skill'; behind: boolean; spot: Point }
  | {
      type: 'answer';
      attack: number;
      kind: AttackKind;
      result: AttackResult;
      /** Where a Shockmark landed, as this player saw it. It counts if the mark followed them. */
      at?: Cell;
    }
  | { type: 'fell' };

/** Picks out what the fight has to know. The rest matters only to the player it happened to. */
export function reportOf(event: PlayerEvent): Report | undefined {
  switch (event.type) {
    case 'attacked':
      return event.hit ? { type: 'hit', behind: event.behind } : undefined;
    case 'skill':
      return event;
    case 'parried':
    case 'blocked':
    case 'hurt':
    case 'avoided': {
      const { id, kind, at } = event.attack;
      const answer = { type: 'answer', attack: id, kind, result: event.type } as const;
      return kind === 'mark' && at ? { ...answer, at: { q: at.q, r: at.r } } : answer;
    }
    case 'fell':
      return { type: 'fell' };
  }
}

/** Health that a player loses by what they report. */
export function costOf(report: Report): number {
  if (report.type === 'fell') return tuning.fall.damage;
  if (report.type === 'answer' && report.result === 'hurt') return damageOf(report.kind);
  return 0;
}

/** Who acts for a player: themselves, a stand-in, or nobody for the moment. */
export type PlayedBy = 'person' | 'standIn' | 'nobody';

/** One of the four on the team, as the fight knows them. */
export interface Fighter extends PlayerState {
  seat: number;
  health: number;
  /** How much of a teammate's help they have had to get back up, from 0 to 1. */
  revival: number;
  /** The Warden leaves someone alone while nobody plays them. */
  playedBy: PlayedBy;
}

/** A healer's circle on the ground. */
export interface Circle extends Point {
  id: number;
  endsAt: number;
}

/** The latest Breaker, for everyone to see what it did. */
export interface Break {
  id: number;
  seat: number;
  damage: number;
}

export type Outcome = 'waiting' | 'fighting' | 'won' | 'lost';

/** An attack that nobody has answered this long after it landed did nothing. */
const ANSWER_WITHIN = steps(1);
/** Attacks stay in the list this long after they land, so that every screen can finish showing them. */
const AFTERMATH = steps(2);
/** What a player does as the Warden stops reeling still counts, although the news of it takes a moment. */
const LATE_NEWS = steps(tuning.warden.notice);

const TANK = ROLES.indexOf('tank');

/**
 * What the whole team shares: the Warden, everyone's health and how the fight
 * ends. One computer runs it for everybody. It knows nothing about drawing,
 * sound, input devices or connections.
 */
export class Fight {
  outcome: Outcome = 'waiting';
  /** The Warden does nothing for as long as this is set. */
  paused = false;
  /** Steps until the fight was over, or until now. */
  duration = 0;
  circles: Circle[] = [];
  lastBreak: Break | undefined;
  /** How many Slams have landed, and how many of them the tank parried. */
  slams = { parried: 0, total: 0 };
  readonly arena = createArena();
  /** The big attacks of every round. */
  bigAttacks = tuning.phase.bigAttacks;
  /** The steps on which parried rocks hit the Warden. */
  private returningRocks: number[] = [];

  constructor(
    /** The current step on the clock that everyone shares. */
    public time: number,
    readonly warden: Warden,
    readonly fighters: Fighter[],
  ) {}

  step(): void {
    this.time += 1;
    const { warden, arena, time } = this;
    arena.time = time;
    if (this.outcome === 'fighting' && !this.paused) this.fightOn();

    warden.attacks = warden.attacks.filter(({ landsAt }) => time <= landsAt + AFTERMATH);
    for (const attack of warden.attacks) {
      if (time > attack.landsAt + ANSWER_WITHIN) attack.result ??= 'avoided';
    }
    warden.strikes = warden.strikes.filter(({ landsAt }) => time <= landsAt + AFTERMATH);
    for (const { landsAt, results } of warden.strikes) {
      if (time <= landsAt + ANSWER_WITHIN) continue;
      for (const { seat } of this.fighters) results[seat] ??= 'avoided';
    }
    arena.holes = arena.holes.filter(({ growsAt }) => time < growsAt);
  }

  /** Takes in what a player's own computer decided. */
  settle(fighter: Fighter, report: Report): void {
    if (this.outcome !== 'fighting') return;
    const { attacks, strikes } = this.warden;
    const isAnswered = ({ id }: { id: number }) => report.type === 'answer' && id === report.attack;
    const attack = attacks.find(isAnswered);
    const strike = strikes.find(isAnswered);
    // A stand-in may have answered it first, while they were taking over or handing back.
    if (attack?.result || strike?.results[fighter.seat]) return;
    fighter.health = Math.max(0, fighter.health - costOf(report));
    if (report.type === 'hit') this.hit(fighter, report.behind);
    if (report.type === 'skill') this.useSkill(fighter, report.behind, report.spot);
    if (report.type !== 'answer') return;
    if (strike) this.settleStrike(strike, fighter, report);
    if (!attack) return;

    attack.result = report.result;
    if (attack.kind === 'rock' && attack.result === 'parried') {
      const returnsAt = attack.landsAt + steps(tuning.warden.rock.returnTime);
      this.returningRocks.push(Math.max(returnsAt, this.time + 1));
    }
  }

  private settleStrike(
    strike: Strike,
    { seat }: Fighter,
    { result, at }: Extract<Report, { type: 'answer' }>,
  ): void {
    strike.results[seat] = result;
    const { warden, arena, time } = this;
    if (strike.kind === 'slam' && seat === TANK && result === 'parried') {
      arena.holes = arena.holes.filter(({ id }) => id !== strike.id);
      warden.reelsUntil = time + steps(tuning.warden.reeling.duration);
      this.slams.parried += 1;
    }
    if (!at || strike.follows !== seat) return;
    const { q, r } = at;
    Object.assign(strike, { q, r });
    const hole = arena.holes.find(({ id }) => id === strike.id);
    if (hole) Object.assign(hole, { q, r });
  }

  private hit({ seat }: Fighter, behind: boolean): void {
    const role = roleIn(seat);
    this.hurtWarden(tuning.roles[role].damage * bonus(behind));
    if (role === 'tank') holdAttention(this.warden, this.time);
    if (role === 'subDps') this.crack(1);
    if (role === 'healer') {
      const hurt = mostHurt(this.fighters.filter((one) => one.seat !== seat));
      if (hurt) heal(hurt, tuning.orbHealing);
    }
  }

  private useSkill({ seat }: Fighter, behind: boolean, spot: Point): void {
    const { warden, time } = this;
    switch (roleIn(seat)) {
      case 'tank':
        // The Bulwark itself is part of the tank's state.
        return holdAttention(warden, time);
      case 'dps': {
        const { damage, damagePerCrack } = tuning.breaker;
        const blow = (damage + damagePerCrack * warden.cracks) * bonus(behind);
        warden.cracks = 0;
        this.lastBreak = {
          id: (this.lastBreak?.id ?? 0) + 1,
          seat,
          damage: this.hurtWarden(blow),
        };
        return;
      }
      case 'subDps':
        return this.crack(tuning.volley.cracks);
      case 'healer': {
        const id = 1 + Math.max(0, ...this.circles.map((circle) => circle.id));
        this.circles.push({ id, ...spot, endsAt: time + steps(tuning.mend.duration) });
      }
    }
  }

  private fightOn(): void {
    this.duration += 1;
    const { warden, time, fighters } = this;
    const targets = fighters.filter((one) => inPlay(one) && one.playedBy !== 'nobody');
    for (const { seat, bulwarkLeft } of targets) {
      if (roleIn(seat) === 'tank' && bulwarkLeft > 0) holdAttention(warden, time);
    }
    this.startBigAttack(targets);
    directWarden(warden, targets, time, time + this.untilBigAttack());
    this.landStrikes();
    this.mend();
    this.revive(targets);

    for (const at of this.returningRocks) {
      if (at === time) this.hurtWarden(tuning.warden.rock.returnDamage);
    }
    this.returningRocks = this.returningRocks.filter((at) => at > time);

    if (warden.health === 0) {
      this.outcome = 'won';
      for (const attack of warden.attacks) attack.result ??= 'avoided';
    } else if (fighters.every(({ health }) => health === 0)) {
      this.outcome = 'lost';
    }
    if (this.outcome !== 'fighting') {
      warden.strikes = warden.strikes.filter(({ landsAt }) => landsAt <= time);
    }
  }

  /** Steps until the tiles turn red the next time, for any big attack or for one kind. */
  untilBigAttack(kind?: StrikeKind): number {
    const round = steps(tuning.phase.round);
    const waits = this.bigAttacks
      .filter((one) => !kind || one.kind === kind)
      .map(({ at }) => (steps(at) - (this.duration % round) + round) % round);
    return Math.min(...waits);
  }

  /** The Warden settles on a big attack a moment before the tiles turn red. */
  private startBigAttack(targets: Fighter[]): void {
    const { warden, time } = this;
    const isDue = (kind: StrikeKind) => this.untilBigAttack(kind) === steps(tuning.warden.notice);
    if (isDue('slam')) startSlam(warden, time);
    if (isDue('mark')) startMarks(warden, targets, time);
  }

  /** Moves the Shockmarks along with their players, and breaks the ground wherever something lands. */
  private landStrikes(): void {
    const { warden, arena, fighters, time } = this;
    for (const strike of warden.strikes) {
      const { id, kind, follows, landsAt, results } = strike;
      const followed = fighters.find(({ seat }) => seat === follows);
      if (followed && inPlay(followed) && time <= landsAt && !results[followed.seat]) {
        Object.assign(strike, worldToGrid(followed.position.x, followed.position.z));
      }
      if (time !== landsAt) continue;
      if (kind === 'slam') {
        this.slams.total += 1;
        if (results[TANK] === 'parried') continue;
      }
      const { q, r } = strike;
      const fallsAt = landsAt + steps(tuning.warden[kind].fallsAfter);
      arena.holes.push({ id, q, r, fallsAt, growsAt: fallsAt + steps(tuning.patch.growsBackAfter) });
    }
  }

  /** Heals everyone who stands in a circle, and brings back the ground under it. */
  private mend(): void {
    this.circles = this.circles.filter(({ endsAt }) => endsAt > this.time);
    const { arena } = this;
    const { radius, healingPerSecond } = tuning.mend;
    for (const circle of this.circles) {
      arena.holes = arena.holes.filter((hole) => apart(middleOf(hole), circle) > radius);
      for (const fighter of this.fighters) {
        if (inPlay(fighter) && apart(fighter.position, circle) <= radius) {
          heal(fighter, healingPerSecond * STEP);
        }
      }
    }
  }

  /** Gets everyone up who has had a teammate at their side for long enough. Without one, they slip back again. */
  private revive(standing: Fighter[]): void {
    const { reach, time, healerTime, health } = tuning.revive;
    for (const fighter of this.fighters) {
      if (fighter.health > 0 || fighter.respawnLeft > 0) {
        fighter.revival = 0;
        continue;
      }
      const helpers = standing.filter(({ position }) => apart(position, fighter.position) <= reach);
      const healer = helpers.some(({ seat }) => roleIn(seat) === 'healer');
      const change = STEP / (healer ? healerTime : time);
      fighter.revival = Math.max(0, fighter.revival + (helpers.length > 0 ? change : -change));
      if (fighter.revival < 1 - change / 2) continue;
      fighter.revival = 0;
      fighter.health = fullHealth(fighter.seat) * health;
    }
  }

  private crack(count: number): void {
    const { warden } = this;
    warden.cracks = Math.min(tuning.mostCracks, warden.cracks + count);
  }

  /** Gives the damage that it did. */
  private hurtWarden(damage: number): number {
    const { warden, time } = this;
    const bonus = isReeling(warden, time - LATE_NEWS) ? tuning.warden.reeling.bonus : 0;
    const dealt = damage * (1 + bonus);
    warden.health = Math.max(0, warden.health - dealt);
    return dealt;
  }
}

export const middleOf = ({ q, r }: Hole | Strike): Point => gridToWorld(q, r);

const bonus = (behind: boolean) => (behind ? 1 + tuning.behind.bonus : 1);

function heal(fighter: Fighter, amount: number): void {
  fighter.health = Math.min(fullHealth(fighter.seat), fighter.health + amount);
}

/** Whoever has the smallest share of their health left, out of those who can still be healed. A healer's orbs go to them. */
export function mostHurt<T extends { seat: number; health: number }>(team: T[]): T | undefined {
  const share = ({ seat, health }: T) => health / fullHealth(seat);
  return team
    .filter((one) => one.health > 0 && share(one) < 1)
    .sort((a, b) => share(a) - share(b))[0];
}
