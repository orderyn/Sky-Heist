import type { Stats } from '../hero/stats';
import { radians, STEP, steps, tuning } from '../tuning';
import {
  apart,
  type Cell,
  createArena,
  gridToWorld,
  islandOf,
  type Point,
  type Stone,
  worldToGrid,
} from './arena';
import { breakerDamage, takenFrom, WARDEN } from './combat';
import { drain, inPlay, isExposed, isFree, lose, type PlayerState } from './player';
import { costOf, type Hit, type Report } from './report';
import { ROLES, roleIn } from './roles';
import { blowsOf, goneAt, isStopped, type Spell, type SpellKind } from './specials';
import {
  cellAhead,
  directWarden,
  follow,
  holdAttention,
  isOpening,
  isReeling,
  nextBigAttack,
  type Phase,
  startStrike,
  type Strike,
  type StrikeKind,
  type Warden,
} from './warden';

/** Who acts for a player: themselves, a stand-in, or nobody for the moment. */
export type PlayedBy = 'person' | 'standIn' | 'nobody';

/** One of the four on the team, as the fight knows them. */
export interface Fighter extends PlayerState {
  seat: number;
  /** What their level, their skill tree and their equipment make of them. */
  stats: Stats;
  health: number;
  /** Damage that a Barrier still takes for them, and the step on which it is gone. */
  guard: number;
  guardUntil: number;
  /** The next hit that would take them down leaves them at 1. */
  lastStand: boolean;
  /** How much of a teammate's help they have had to get back up, from 0 to 1. */
  revival: number;
  /** The Warden leaves someone alone while nobody plays them. */
  playedBy: PlayedBy;
}

/** A healer's circle on the ground. */
export interface Circle extends Point {
  id: number;
  /** The seat of the healer it comes from. It goes wherever they go if it `follows` them. */
  by: number;
  follows: boolean;
  endsAt: number;
}

/** The latest Breaker, for everyone to see what it did. */
export interface Break {
  id: number;
  seat: number;
  target: number;
  damage: number;
}

/** What the sub-DPS has laid bare, where every hit does more damage for a while. */
export interface WeakSpot {
  target: number;
  until: number;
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
  phases: Phase[];
  /** Which of them it is, from 0, and how many steps its clock has counted. */
  phase = 0;
  clock = 0;
  /** The step at which the ground is done changing for this phase. */
  changesUntil = -Infinity;
  circles: Circle[] = [];
  lastBreak: Break | undefined;
  /** The special skills that are under way. */
  spells: Spell[] = [];
  weakSpot: WeakSpot | undefined;
  /** What the team has done to the boss and the stones, for whoever runs this to take out. */
  hits: Hit[] = [];
  /** How many Slams and breaths there have been, and how many of them the tank stood up to, which makes the Warden reel. */
  openings = { won: 0, total: 0 };
  readonly arena = createArena();
  /** The steps on which parried rocks hit the Warden, and who sent them back. */
  private returningRocks: { at: number; from: Fighter }[] = [];
  private lastSpell = 0;

  constructor(
    /** The current step on the clock that everyone shares. */
    public time: number,
    readonly warden: Warden,
    readonly fighters: Fighter[],
  ) {
    this.arena.time = time;
    this.phases = tuning.bosses[warden.boss].phases;
  }

  /** What multiplies all the damage that the boss does. */
  get power(): number {
    return tuning.bosses[this.warden.boss].power;
  }

  /** The ground changes between two phases. Until that is over, the Warden does nothing and nobody can hurt it. */
  get isChanging(): boolean {
    return this.time < this.changesUntil;
  }

  /** Whether nothing can hurt the Warden right now. */
  get isShielded(): boolean {
    return this.isChanging || this.arena.hasPillar;
  }

  /** The pillars are still cover from a blast that is on its way. */
  get isBlastDue(): boolean {
    return this.warden.strikes.some(({ kind, landsAt }) => kind === 'pillars' && this.time < landsAt);
  }

  /** The phase waits for the team to break the pillars once their blast is over, and to free whoever the hand holds. */
  get isWaiting(): boolean {
    return this.arena.standingStones.length > 0 && !this.isBlastDue;
  }

  /** Time stands still for the boss. */
  get isStopped(): boolean {
    return isStopped(this.spells, this.time);
  }

  /** How many cracks a target can have, which one of the team can raise for everybody. */
  get mostCracks(): number {
    return Math.max(...this.fighters.map(({ stats }) => stats.mostCracks));
  }

  step(): void {
    this.time += 1;
    const { warden, arena, time } = this;
    arena.time = time;
    if (this.outcome === 'fighting' && !this.paused) this.fightOn();
    this.spells = this.spells.filter((spell) => time <= goneAt(spell));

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
    arena.fires = arena.fires.filter(({ endsAt }) => time < endsAt);
    // A broken pillar may still grow back.
    const { hasPillar } = arena;
    arena.stones = arena.stones.filter(
      ({ kind, goneAt = time }) => time <= goneAt + AFTERMATH || (kind === 'pillar' && hasPillar),
    );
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
    lose(fighter, costOf(report, this.power, fighter.stats));
    if (report.type === 'hit') this.hit(fighter, report);
    if (report.type === 'skill') this.useSkill(fighter, report);
    if (report.type === 'second') this.useSecond(fighter, report.targets);
    if (report.type === 'special') this.beginSpell(fighter, report.kind);
    if (report.type !== 'answer') return;
    if (report.result === 'parried' && fighter.health > 0) heal(fighter, fighter.stats.parryHeals * fighter.stats.health);
    if (strike) this.settleStrike(strike, fighter, report);
    if (!attack) return;

    attack.result = report.result;
    if (attack.kind === 'rock' && attack.result === 'parried') {
      const returnsAt = attack.landsAt + steps(tuning.warden.rock.returnTime);
      this.returningRocks.push({ at: Math.max(returnsAt, this.time + 1), from: fighter });
    }
  }

  private settleStrike(
    strike: Strike,
    { seat, stats }: Fighter,
    { result, at }: Extract<Report, { type: 'answer' }>,
  ): void {
    strike.results[seat] = result;
    const { warden, arena, time } = this;
    if (seat === TANK && isOpening(strike.kind, result)) {
      // The ground stays whole too.
      arena.holes = arena.holes.filter(({ id }) => id !== strike.id);
      arena.fires = arena.fires.filter(({ id }) => id !== strike.id);
      warden.reelsUntil = time + steps(stats.reeling);
      this.openings.won += 1;
    }
    if (!at || strike.follows !== seat) return;
    const { q, r } = at;
    Object.assign(strike, { q, r });
    const hole = arena.holes.find(({ id }) => id === strike.id);
    if (hole) Object.assign(hole, { q, r });
    if (strike.kind !== 'grasp' || result !== 'hurt') return;
    const { health } = tuning.warden.grasp;
    arena.stones.push({ id: strike.id, kind: 'hand', q, r, risesAt: strike.landsAt, health, cracks: 0, holds: seat });
  }

  private hit(fighter: Fighter, { target, behind }: Extract<Report, { type: 'hit' }>): void {
    const { seat, stats } = fighter;
    const role = roleIn(seat);
    this.hurt(target, tuning.roles[role].damage * stats.hits * backed(stats, behind), fighter);
    if (role === 'tank') holdAttention(this.warden, this.time);
    if (role === 'subDps') this.crack(target, 1);
    if (role === 'healer') {
      const hurt = mostHurt(this.fighters.filter((one) => one.seat !== seat));
      if (hurt) heal(hurt, tuning.orbHealing * stats.healing * stats.orbs);
    }
  }

  private useSkill(fighter: Fighter, { targets, behind, spot }: Extract<Report, { type: 'skill' }>): void {
    const { warden, time } = this;
    const { seat, stats } = fighter;
    switch (roleIn(seat)) {
      case 'tank':
        // The Bulwark itself is part of the tank's state.
        return holdAttention(warden, time);
      case 'dps': {
        const [target = WARDEN] = targets;
        const id = (this.lastBreak?.id ?? 0) + 1;
        const cracks = this.shatter(target, stats.keptCracks);
        const power = breakerDamage(cracks) * stats.skills * backed(stats, behind);
        const damage = this.hurt(target, power, fighter, cracks);
        this.lastBreak = { id, seat, target, damage };
        return;
      }
      case 'subDps':
        for (const target of targets) this.crack(target, stats.volleyCracks);
        return;
      case 'healer': {
        const id = 1 + Math.max(0, ...this.circles.map((circle) => circle.id));
        this.circles.push({ id, by: seat, follows: stats.mendFollows, ...spot, endsAt: time + steps(tuning.mend.duration) });
      }
    }
  }

  private useSecond(fighter: Fighter, [target = WARDEN]: number[]): void {
    const { warden, time, fighters } = this;
    const { seat, stats } = fighter;
    switch (roleIn(seat)) {
      case 'tank': {
        const { damage, attention } = tuning.shieldThrow;
        this.hurt(target, damage * stats.skills, fighter);
        this.crack(target, stats.throwCracks);
        return holdAttention(warden, time, attention);
      }
      case 'dps':
        // The Frenzy itself is part of the DPS's state.
        return;
      case 'subDps':
        this.weakSpot = { target, until: time + steps(stats.weakSpot) };
        return;
      case 'healer': {
        const guardUntil = time + steps(tuning.barrier.duration);
        for (const one of fighters) if (one.health > 0) Object.assign(one, { guard: stats.barrier, guardUntil });
      }
    }
  }

  private beginSpell({ seat }: Fighter, kind: SpellKind): void {
    const { spells, time } = this;
    // Nobody can fill their meter this quickly.
    if (spells.some((one) => one.seat === seat)) return;
    this.lastSpell += 1;
    spells.push({ id: this.lastSpell, kind, seat, startsAt: time, dealt: 0 });
  }

  /** Does what the special skills do on this step. */
  private castOn(): void {
    const { warden, fighters, arena, time } = this;
    for (const spell of this.spells) {
      const { kind, startsAt, seat } = spell;
      const caster = fighters.find((one) => one.seat === seat)!;
      const { stats } = caster;
      const others = stats.selfless ? fighters.filter((one) => one.seat !== seat) : fighters;
      const isAt = (seconds: number) => time === startsAt + steps(seconds);
      const { worldbreaker, stoppedClock, skycleave, zenith, lifewind } = tuning.specials;
      if (kind === 'stoppedClock' && isAt(stoppedClock.from)) {
        this.callOff();
        warden.reelsUntil = startsAt + steps(stoppedClock.to);
      }
      for (const { at, damage } of blowsOf(kind)) {
        if (time !== startsAt + at) continue;
        const power = stats.damage * stats.specials * (warden.cracks > 0 ? stats.cracked : 1);
        const cracks = kind === 'skycleave' ? this.shatter(WARDEN) : 0;
        const full = (damage + cracks * skycleave.damagePerCrack) * power;
        spell.dealt += this.hurtBoss(this.boosted(WARDEN, full), caster);
      }
      if (kind === 'worldbreaker' && isAt(worldbreaker.at)) {
        this.crack(WARDEN, worldbreaker.cracks);
        warden.reelsUntil = Math.max(warden.reelsUntil ?? 0, time + steps(worldbreaker.reels));
      }
      if (kind === 'zenith' && isAt(zenith.at)) {
        for (const one of others) if (one.health > 0) heal(one, zenith.healing * stats.healing);
      }
      if (kind !== 'lifewind' || !isAt(lifewind.at)) continue;
      arena.holes = arena.fires = [];
      for (const one of others) Object.assign(one, { health: one.stats.health, revival: 0 });
    }
  }

  private fightOn(): void {
    this.duration += 1;
    const { warden, time, fighters } = this;
    for (const one of fighters) if (one.health === 0 || time >= one.guardUntil) one.guard = 0;
    const targets = fighters.filter((one) => inPlay(one) && one.playedBy !== 'nobody');
    for (const { seat, bulwarkLeft } of targets) {
      if (roleIn(seat) === 'tank' && bulwarkLeft > 0) holdAttention(warden, time);
    }
    const free = targets.filter(isFree);
    this.castOn();
    if (!this.isChanging && !this.isStopped) {
      if (!this.isWaiting) {
        this.clock += 1;
        this.startBigAttack(free);
      }
      directWarden(warden, free, time, time + this.untilBigAttack());
    }
    this.landStrikes();
    this.growPillars();
    this.squeeze();
    this.burn();
    this.mend();
    this.revive(free);

    for (const { at, from } of this.returningRocks) {
      if (at === time) this.hurt(WARDEN, tuning.warden.rock.returnDamage * from.stats.returned, from);
    }
    this.returningRocks = this.returningRocks.filter(({ at }) => at > time);

    const isDone = warden.health <= this.goal;
    if (isDone && this.goal > 0) this.beginNextPhase();
    else if (isDone) this.end('won');
    else if (fighters.every(({ health }) => health === 0) || !this.arena.hasGround) this.end('lost');
  }

  private end(outcome: Outcome): void {
    this.outcome = outcome;
    this.arena.fires = [];
    this.callOff();
  }

  /** Whatever has not landed yet never will. */
  private callOff(): void {
    const { warden, time } = this;
    warden.strikes = warden.strikes.filter(({ landsAt }) => landsAt <= time);
    for (const attack of warden.attacks) if (attack.landsAt > time) attack.result ??= 'avoided';
  }

  /** What the boss can still lose in this phase. */
  get healthLeft(): number {
    return this.warden.health - this.goal;
  }

  /** The health at which this phase is over. */
  private get goal(): number {
    return this.phases[this.phase]!.until * this.warden.fullHealth;
  }

  /** The Warden lets go of everything, and the ground changes. */
  private beginNextPhase(): void {
    const { warden, arena, time } = this;
    this.phase += 1;
    this.clock = 0;
    this.changesUntil = time + steps(tuning.phaseChange);
    this.callOff();
    delete warden.reelsUntil;
    this.weakSpot = undefined;
    for (const stone of arena.standingStones) stone.goneAt = time;
    arena.holes = arena.fires = [];
    const { splits, sheds } = this.phases[this.phase]!;
    if (splits) arena.losses.push({ fallsAt: this.changesUntil });
    if (sheds) arena.losses.push({ ring: tuning.island.lastRing, fallsAt: this.changesUntil });
  }

  /** Steps until the next big attack starts, of any kind or of one. It can take longer when the phase has to wait. */
  untilBigAttack(kind?: StrikeKind): number {
    return nextBigAttack(this.phases[this.phase]!, this.clock, kind)?.wait ?? Infinity;
  }

  private startBigAttack(targets: Fighter[]): void {
    const { warden, arena, time } = this;
    // The same one can come more than once in a round.
    for (const kind of new Set(this.phases[this.phase]!.bigAttacks.map((one) => one.kind))) {
      const isDue = this.untilBigAttack(kind) === steps(tuning.warden.notice);
      if (isDue) startStrike(kind, warden, targets, arena, time);
    }
  }

  /** Moves the Shockmarks and the Grasp along with their players, and does to the ground what each attack does when it lands. */
  private landStrikes(): void {
    const { warden, arena, fighters, time } = this;
    for (const strike of warden.strikes) {
      const { id, kind, follows, landsAt, results, q, r } = strike;
      const isTurned = results[TANK] !== undefined && isOpening(kind, results[TANK]);
      const followed = fighters.find(({ seat }) => seat === follows);
      if (followed && time <= landsAt && !results[followed.seat]) follow(strike, followed, time);
      if (kind === 'skyfall' || kind === 'meteor') this.share(strike);
      if (time !== landsAt) continue;
      if (kind === 'slam' || kind === 'breath') this.openings.total += 1;
      if (kind === 'breath' && !isTurned) this.lightUp(strike);
      if (kind === 'mark' || (kind === 'slam' && !isTurned)) {
        const fallsAt = landsAt + steps(tuning.warden[kind].fallsAfter);
        const growsAt = fallsAt + steps(tuning.patch.growsBackAfter);
        arena.holes.push({ id, q: strike.q, r: strike.r, fallsAt, growsAt });
      }
      if (kind === 'pillars') {
        for (const pillar of arena.standingStones) pillar.health *= tuning.warden.pillars.leftByBlast;
      }
      const island = islandOf({ q, r });
      if (kind === 'skyfall' && island !== undefined) {
        arena.losses.push({ island, fallsAt: landsAt + steps(tuning.warden.skyfall.fallsAfter) });
      }
    }
  }

  /** The ground burns where a breath went. */
  private lightUp({ id, q, r }: Cell & { id: number }): void {
    const { x, z } = gridToWorld(q, r);
    const heading = Math.atan2(z, x);
    const { lastRing } = tuning.island;
    this.setFire(id, cellAhead(heading, Math.ceil(lastRing / 2)));
    for (const aside of [-20, 20]) this.setFire(id, cellAhead(heading + radians(aside), lastRing - 1));
  }

  private setFire(id: number, { q, r }: Cell): void {
    const startsAt = this.time + steps(tuning.warden.breath.burnsAfter);
    this.arena.fires.push({ id, q, r, startsAt, endsAt: startsAt + steps(tuning.fire.lasts) });
  }

  /**
   * Splits the damage of a Skyfall between those it hit, as soon as everyone
   * has said where they were. A burning rock that nobody has caught hurts
   * everyone too, and the ground burns there.
   */
  private share(strike: Strike): void {
    const { fighters, time } = this;
    const { kind, landsAt, results } = strike;
    const isKnown = fighters.every(({ seat }) => results[seat]) || time > landsAt + ANSWER_WITHIN;
    if (time < landsAt || strike.share !== undefined || !isKnown) return;
    const there = fighters.filter(({ seat }) => results[seat] === 'hurt');
    if (kind === 'meteor') {
      // Those who stood there have already lost their health.
      strike.share = there.length > 0 ? 0 : tuning.warden.meteor.missed * this.power;
      if (there.length > 0) return;
      this.setFire(strike.id, strike);
      for (const one of fighters.filter(isExposed)) lose(one, strike.share * takenFrom(kind, one.stats));
      return;
    }
    const { shared, missed } = tuning.warden.skyfall;
    strike.share = (there.length > 0 ? shared / there.length : missed) * this.power;
    for (const one of there.length > 0 ? there : fighters.filter(isExposed)) {
      lose(one, strike.share * one.stats.taken);
    }
  }

  /** Brings back each broken pillar for which the others were not broken in time. */
  private growPillars(): void {
    if (!this.arena.hasPillar) return;
    const { health, leftByBlast, growsBackAfter } = tuning.warden.pillars;
    for (const pillar of this.arena.stones) {
      if (pillar.goneAt === undefined || this.time < pillar.goneAt + steps(growsBackAfter)) continue;
      delete pillar.goneAt;
      const left = this.isBlastDue ? 1 : leftByBlast;
      Object.assign(pillar, { risesAt: this.time, health: health * left, cracks: 0 });
    }
  }

  /** The hand drains the player it holds, until they are down or on their way off the island. */
  private squeeze(): void {
    const { drain: drains, holds } = tuning.warden.grasp;
    for (const stone of this.arena.standingStones) {
      const caught = this.fighters.find(({ seat }) => seat === stone.holds);
      if (!caught) continue;
      drain(caught, drains * this.power * caught.stats.taken * STEP);
      // Their own computer decides when it throws them, and says so in their state.
      const isOver = this.time > stone.risesAt + steps(holds) + ANSWER_WITHIN;
      if (caught.health === 0 || caught.heldLeft === 0 || isOver) stone.goneAt = this.time;
    }
  }

  /** Burning ground hurts everyone who stands on it. */
  private burn(): void {
    const { arena, fighters } = this;
    for (const fighter of fighters) {
      const { x, z } = fighter.position;
      if (!isExposed(fighter) || !fighter.grounded || !arena.isBurning(worldToGrid(x, z))) continue;
      drain(fighter, tuning.fire.damagePerSecond * fighter.stats.fire * fighter.stats.taken * STEP);
    }
  }

  /** Heals everyone who stands in a circle, brings back the ground under it, and puts out the fire there. */
  private mend(): void {
    this.circles = this.circles.filter(({ endsAt }) => endsAt > this.time);
    const { arena } = this;
    const { radius, healingPerSecond } = tuning.mend;
    for (const circle of this.circles) {
      const healer = this.fighters.find(({ seat }) => seat === circle.by)!;
      if (circle.follows && inPlay(healer)) Object.assign(circle, { x: healer.position.x, z: healer.position.z });
      const isOutside = (patch: Cell) => apart(middleOf(patch), circle) > radius;
      arena.holes = arena.holes.filter(isOutside);
      arena.fires = arena.fires.filter(isOutside);
      for (const fighter of this.fighters) {
        if (!inPlay(fighter) || apart(fighter.position, circle) > radius) continue;
        if (fighter === healer && healer.stats.selfless) continue;
        heal(fighter, healingPerSecond * healer.stats.healing * STEP);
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
      const speeds = helpers.map(({ seat, stats }) => stats.reviving / (roleIn(seat) === 'healer' ? healerTime : time));
      const change = (STEP * Math.max(1 / time, ...speeds)) / fighter.stats.revival;
      fighter.revival = Math.max(0, fighter.revival + (helpers.length > 0 ? change : -change));
      if (fighter.revival < 1 - change / 2) continue;
      fighter.revival = 0;
      fighter.health = fighter.stats.health * health;
    }
  }

  /** The Warden or a stone, unless that is broken by now. */
  private find(target: number): Warden | Stone | undefined {
    return target === WARDEN ? this.warden : this.arena.standingStones.find(({ id }) => id === target);
  }

  private crack(target: number, count: number): void {
    const found = target === WARDEN && this.isShielded ? undefined : this.find(target);
    if (found) found.cracks = Math.min(this.mostCracks, found.cracks + count);
  }

  /** Takes the cracks out of a target, all but those that are `kept`, and says how many there were. */
  private shatter(target: number, kept = 0): number {
    const found = target === WARDEN && this.isShielded ? undefined : this.find(target);
    const cracks = found?.cracks ?? 0;
    if (found) found.cracks = Math.min(cracks, kept);
    return cracks;
  }

  /** A weak spot adds to all damage. */
  private boosted(target: number, damage: number): number {
    const { time, weakSpot } = this;
    const isWeak = weakSpot?.target === target && time <= weakSpot.until;
    return damage * (isWeak ? 1 + tuning.weakSpot.bonus : 1);
  }

  /** Somebody does this damage. Gives what became of it. */
  private hurt(target: number, damage: number, by: Fighter, cracks = this.find(target)?.cracks ?? 0): number {
    const { seat, stats } = by;
    const power = stats.damage * (target === WARDEN ? 1 : stats.stones) * (cracks > 0 ? stats.cracked : 1);
    const full = this.boosted(target, damage * power);
    if (target !== WARDEN) {
      const stone = this.arena.standingStones.find(({ id }) => id === target);
      if (!stone) return 0;
      stone.health = Math.max(0, stone.health - full);
      if (stone.health === 0) this.breakStone(stone);
      this.hits.push({ seat, target, damage: full });
      return full;
    }
    return this.isShielded ? 0 : this.hurtBoss(full, by);
  }

  /** The same for the boss, whatever protects it. */
  private hurtBoss(damage: number, { seat, stats: { openings } }: Fighter): number {
    const { warden, time } = this;
    const dealt = damage * (isReeling(warden, time - LATE_NEWS) ? (1 + tuning.warden.reeling.bonus) * openings : 1);
    warden.health = Math.max(this.goal, warden.health - dealt);
    this.hits.push({ seat, target: WARDEN, damage: dealt });
    return dealt;
  }

  private breakStone(stone: Stone): void {
    const { warden, time } = this;
    stone.goneAt = time;
    if (stone.kind !== 'pillar' || this.arena.hasPillar) return;
    warden.reelsUntil = time + steps(tuning.warden.pillars.reeling);
    // There is no blast either, if they were that quick.
    warden.strikes = warden.strikes.filter(({ kind, landsAt }) => kind !== 'pillars' || landsAt <= time);
  }
}

export const middleOf = ({ q, r }: Cell): Point => gridToWorld(q, r);

/** What an attack from behind does more. */
export const backed = (stats: Stats, behind: boolean) => (behind ? 1 + stats.behind : 1);

/** Gives somebody health back, but no more than they can have. */
export function heal(one: { health: number; stats: Stats }, amount: number): void {
  one.health = Math.min(one.stats.health, one.health + amount * one.stats.healed);
}

/** Whoever has the smallest share of their health left, out of those who can still be healed. A healer's orbs go to them. */
export function mostHurt<T extends { stats: Stats; health: number }>(team: T[]): T | undefined {
  const share = ({ stats, health }: T) => health / stats.health;
  return team
    .filter((one) => one.health > 0 && share(one) < 1)
    .sort((a, b) => share(a) - share(b))[0];
}
