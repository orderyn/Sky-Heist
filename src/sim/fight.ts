import { STEP, steps, tuning } from '../tuning';
import type { PlayerEvent } from './combat';
import { inPlay, type PlayerState } from './player';
import { type AttackKind, type AttackResult, directWarden, type Warden } from './warden';

/** What a player's own computer tells the fight, once each. */
export type Report =
  | { type: 'hit' }
  | { type: 'answer'; attack: number; kind: AttackKind; result: AttackResult }
  | { type: 'fell' };

/** Picks out what the fight has to know. The rest matters only to the player it happened to. */
export function reportOf(event: PlayerEvent): Report | undefined {
  switch (event.type) {
    case 'swing':
      return event.hit ? { type: 'hit' } : undefined;
    case 'parried':
    case 'hurt':
    case 'avoided': {
      const { id, kind } = event.attack;
      return { type: 'answer', attack: id, kind, result: event.type };
    }
    case 'fell':
      return { type: 'fell' };
  }
}

/** Health that a player loses by what they report. */
export function damageOf(report: Report): number {
  if (report.type === 'fell') return tuning.fall.damage;
  if (report.type === 'answer' && report.result === 'hurt') return tuning.warden[report.kind].damage;
  return 0;
}

/** A player as the fight knows them, from what their own computer last said. */
export interface Fighter extends PlayerState {
  seat: number;
  health: number;
  /** In a menu, so the Warden leaves them alone. */
  away: boolean;
  /** Their computer has gone quiet. */
  cutOff: boolean;
}

export type Outcome = 'waiting' | 'fighting' | 'won' | 'lost';

/** An attack that nobody has answered this long after it landed did nothing. */
const ANSWER_WITHIN = steps(1);
/** Attacks stay in the list this long after they land, so that every screen can finish showing them. */
const AFTERMATH = steps(2);

/**
 * What the whole team shares: the Warden, everyone's health and how the fight
 * ends. One computer runs it for everybody. It knows nothing about drawing,
 * sound, input devices or connections.
 */
export class Fight {
  outcome: Outcome = 'waiting';
  /** Steps until the fight was over, or until now. */
  duration = 0;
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
    if (this.outcome === 'fighting') this.fightOn();

    const { warden, time } = this;
    warden.attacks = warden.attacks.filter(({ landsAt }) => time <= landsAt + AFTERMATH);
    for (const attack of warden.attacks) {
      if (time > attack.landsAt + ANSWER_WITHIN) attack.result ??= 'avoided';
    }
  }

  /** Takes in what a player's own computer decided. */
  settle(fighter: Fighter, report: Report): void {
    if (this.outcome !== 'fighting') return;
    fighter.health = Math.max(0, fighter.health - damageOf(report));
    if (report.type === 'hit') this.hurtWarden(tuning.attack.damage);
    if (report.type !== 'answer') return;

    const attack = this.warden.attacks.find(({ id }) => id === report.attack);
    if (!attack || attack.result) return;
    attack.result = report.result;
    if (attack.kind === 'rock' && attack.result === 'parried') {
      const returnsAt = attack.landsAt + steps(tuning.warden.rock.returnTime);
      this.returningRocks.push(Math.max(returnsAt, this.time + 1));
    }
  }

  private fightOn(): void {
    this.duration += 1;
    const { warden, time } = this;
    const targets = this.fighters.filter((one) => inPlay(one) && !one.away && !one.cutOff);
    for (const one of targets) {
      one.health = Math.min(tuning.health, one.health + tuning.untilRoles.healing * STEP);
    }
    directWarden(warden, targets, time);

    for (const at of this.returningRocks) {
      if (at === time) this.hurtWarden(tuning.warden.rock.returnDamage);
    }
    this.returningRocks = this.returningRocks.filter((at) => at > time);

    const down = this.fighters.filter(({ health }) => health === 0);
    const standing = this.fighters.filter(({ health, cutOff }) => health > 0 && !cutOff);
    if (warden.health === 0) {
      this.outcome = 'won';
      for (const attack of warden.attacks) attack.result ??= 'avoided';
    } else if (down.length > 0 && standing.length === 0) {
      this.outcome = 'lost';
    }
  }

  private hurtWarden(damage: number): void {
    this.warden.health = Math.max(0, this.warden.health - damage);
  }
}
