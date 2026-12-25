import type { Stats } from '../hero/stats';
import { STEP, steps, tuning } from '../tuning';
import { apart, type Point } from './arena';
import { breakerDamage, type Field, marksAhead } from './combat';
import { backed, type Circle, heal, mostHurt, type WeakSpot } from './fight';
import { lose } from './player';
import { costOf, type Hit, type Report } from './report';
import { roleIn } from './roles';
import { blowsOf, goneAt, isHarmful, type Spell, type SpellKind } from './specials';
import type { Attack } from './warden';
import { CAMPS, isDry, LANDMARKS, type MonsterKind, type Post, POSTS, thingsNear, wayOutOf } from './world';

/** Monsters have numbers from here on where players name what they hit, so that nobody takes one for a pillar. */
const FIRST_TARGET = 1_000_000;
export const targetOf = (monster: number) => FIRST_TARGET + monster;
/** Which monster a target is, if it is one. */
export const monsterIn = (target: number | undefined) =>
  target !== undefined && target >= FIRST_TARGET ? target - FIRST_TARGET : undefined;

/** One monster. Its place counts from the village. */
export interface Monster extends Point {
  /** Its number in the list of all posts. */
  readonly id: number;
  readonly kind: MonsterKind;
  readonly level: number;
  /** The direction it looks, as an angle from +x toward +z. */
  heading: number;
  health: number;
  cracks: number;
  /** At its post, after somebody, on its way back, or gone until its camp fills up again. */
  mood: 'rests' | 'hunts' | 'returns' | 'gone';
  /** The seat of the player it is after. */
  target?: number | undefined;
  /** Steps until it can attack again. */
  wait: number;
  /** It can do nothing up to this step. */
  dazedUntil: number;
  /** The step on which its own rock comes back at it. */
  rockBackAt?: number | undefined;
  /** How hard that hits, and the seat of whoever sent it. */
  rockPower?: number;
  rockFrom?: number;
  /** What it is doing to someone, or has just done. */
  attack?: Attack | undefined;
  /** Steps since it set off for its post. */
  walked: number;
  /** The step on which it comes back, once it is gone. */
  backAt: number;
  /** It has only just come back, and notices nobody up to this step. */
  calmUntil: number;
}

/** A player who is out in the world. */
export interface Hunter {
  seat: number;
  stats: Stats;
  /** Counts from the village. */
  position: Point;
  health: number;
  /** Damage that a Barrier still takes for them, and the step on which it is gone. */
  guard: number;
  guardUntil: number;
  /** Whether monsters care about them: they are up, and somebody plays them. */
  isPrey: boolean;
  /** The last step on which something hurt them or was after them. */
  busyAt: number;
}

/** A special skill that somebody uses out in the world, and where. */
export interface WildSpell extends Spell, Point {}

/** An attack that nobody has answered this long after it landed did nothing. */
const ANSWER_WITHIN = steps(1);
/** It stays known for this long after it lands, so that every screen can finish showing it. */
const AFTERMATH = steps(1.4);
/** A monster stops following its target this long before its swipe lands. */
const SET = steps(0.3);
/** Monsters keep this far from each other, as a share of how wide they are. */
const ROOM = 1.15;
/** One that takes longer than this to get back to its post is just put there. */
const LOST = steps(15);
/** Someone in the village rests at once. */
const HOME = LANDMARKS.village.radius;

export const strengthOf = (kind: MonsterKind) => tuning.hunt[kind];
/** Monsters gain health and damage with each level. */
const grown = (level: number, more: number) => 1 + more * (level - 1);
export const fullHealthOf = ({ kind, level }: Pick<Post, 'kind' | 'level'>) =>
  Math.round(strengthOf(kind).health * grown(level, tuning.levels.growth.monster.health));
/** What multiplies the damage that a monster does. */
export const powerOf = (level: number) => grown(level, tuning.levels.growth.monster.damage);
/** The last blow of a special skill, in steps from its start. */
const lastBlow = (kind: SpellKind) => Math.max(0, ...blowsOf(kind).map(({ at }) => at));

/** Until when a special skill holds the monsters around it where they are. */
function holdsUntil({ kind, startsAt }: Spell): number {
  if (kind === 'stoppedClock') return startsAt + steps(tuning.specials.stoppedClock.to);
  return isHarmful(kind) ? startsAt + lastBlow(kind) : -Infinity;
}

const atPost = ({ id, kind, level, x, z, heading }: Post): Monster => ({
  ...{ id, kind, level, x, z, heading },
  health: fullHealthOf({ kind, level }),
  cracks: 0,
  mood: 'rests',
  wait: 0,
  dazedUntil: -Infinity,
  walked: 0,
  backAt: Infinity,
  calmUntil: -Infinity,
});

/**
 * All the small monsters, and what the players out there do to them. Like a
 * fight, one computer runs this for everybody, and each player's own computer
 * decides whether they parried and what they hit.
 */
export class Hunt {
  readonly monsters: Monster[] = POSTS.map(atPost);
  circles: Circle[] = [];
  spells: WildSpell[] = [];
  weakSpot: WeakSpot | undefined;
  /** Those that have been beaten and that nobody has learned from yet. */
  fallen: Monster[] = [];
  /** What the players have done to them, for whoever runs this to take out. */
  hits: Hit[] = [];
  /** The most cracks that a monster can have right now. */
  private mostCracks = tuning.mostCracks;
  /** When the last attack on each seat lands. */
  private readonly landing: number[] = [];
  private nextId = 1;

  constructor(public time: number) {}

  /** Takes over what another computer knew. */
  resume(gone: number[], awake: Pick<Monster, 'id' | 'x' | 'z' | 'heading' | 'health' | 'cracks' | 'attack'>[]): void {
    const backAt = this.time + steps(tuning.hunt.refill.after);
    for (const [camp, bits] of gone.entries()) {
      for (const { id, place } of CAMPS[camp]!.posts) if (bits & (1 << place)) Object.assign(this.monsters[id]!, { mood: 'gone', backAt });
    }
    for (const one of awake) {
      Object.assign(this.monsters[one.id]!, one, { mood: 'returns', walked: 0 });
      // Leaves out some numbers, in case the other computer used them after its last update.
      this.nextId = Math.max(this.nextId, (one.attack?.id ?? 0) + 100);
    }
  }

  get awake(): Monster[] {
    return this.monsters.filter(({ mood }) => mood === 'hunts' || mood === 'returns');
  }

  /** Which monsters of each camp are gone, with one bit for each. */
  get gone(): number[] {
    return CAMPS.map(({ posts }) =>
      posts.reduce((bits, { id, place }) => bits | (this.monsters[id]!.mood === 'gone' ? 1 << place : 0), 0),
    );
  }

  /** `hunters` are all the players who are out in the world. */
  step(time: number, hunters: Hunter[]): void {
    this.time = time;
    this.mostCracks = Math.max(tuning.mostCracks, ...hunters.map(({ stats }) => stats.mostCracks));
    this.circles = this.circles.filter(({ endsAt }) => endsAt > time);
    for (const circle of this.circles) {
      const healer = circle.follows ? hunters.find(({ seat }) => seat === circle.by) : undefined;
      if (healer?.isPrey) Object.assign(circle, { x: healer.position.x, z: healer.position.z });
    }
    this.spells = this.spells.filter((spell) => time <= goneAt(spell));
    if (this.weakSpot && this.weakSpot.until < time) this.weakSpot = undefined;
    this.castOn(hunters);
    this.look(hunters);
    for (const monster of this.monsters) if (monster.mood !== 'gone') this.act(monster, hunters);
    this.refill(hunters);
    for (const hunter of hunters) this.rest(hunter, hunters);
  }

  /** Takes in what the computer of a player out in the world decided. */
  settle(hunter: Hunter, report: Report, hunters: Hunter[]): void {
    const { seat, stats } = hunter;
    if (report.type === 'woke') {
      Object.assign(hunter, { health: stats.health, guard: 0 });
      return;
    }
    const attacker =
      report.type === 'answer' ? this.monsters.find(({ attack }) => attack?.id === report.attack && attack.target === seat) : undefined;
    if (report.type === 'answer' && (!attacker || attacker.attack!.result)) return;
    lose(hunter, costOf(report, powerOf(attacker?.level ?? 1), stats));
    switch (report.type) {
      case 'hit':
        return this.hit(hunter, report, hunters);
      case 'skill':
        return this.useSkill(hunter, report);
      case 'second':
        return this.useSecond(hunter, report.targets, hunters);
      case 'special': {
        // Nobody can fill their meter this quickly.
        if (this.spells.some((one) => one.seat === seat)) return;
        const { x, z } = report.spot ?? hunter.position;
        this.spells.push({ id: this.nextId++, kind: report.kind, seat, startsAt: this.time, dealt: 0, x, z });
        return;
      }
      case 'answer':
        return this.takeAnswer(attacker!, report.result, hunter);
    }
  }

  private takeAnswer(monster: Monster, result: Attack['result'], hunter: Hunter): void {
    const attack = monster.attack!;
    attack.result = result;
    if (result === 'hurt') hunter.busyAt = this.time;
    if (result !== 'parried') return;
    if (hunter.health > 0) heal(hunter, hunter.stats.parryHeals * hunter.stats.health);
    monster.dazedUntil = this.time + steps(strengthOf(monster.kind).dazed);
    const { returnTime } = tuning.hunt.slinger;
    if (attack.kind !== 'sling') return;
    monster.rockBackAt = Math.max(attack.landsAt + steps(returnTime), this.time + 1);
    monster.rockPower = hunter.stats.damage;
    monster.rockFrom = hunter.seat;
  }

  /** The monster that somebody hits, unless it is gone by now. */
  private find(target: number | undefined): Monster | undefined {
    const monster = this.monsters[monsterIn(target) ?? -1];
    return monster?.mood === 'gone' ? undefined : monster;
  }

  private hit(hunter: Hunter, { target, behind }: Extract<Report, { type: 'hit' }>, hunters: Hunter[]): void {
    const role = roleIn(hunter.seat);
    const { stats } = hunter;
    const monster = this.find(target);
    if (role === 'healer') {
      const hurt = mostHurt(hunters.filter((one) => !(stats.selfless && one === hunter) && apart(one.position, hunter.position) <= tuning.hunt.near));
      if (hurt) heal(hurt, tuning.orbHealing * stats.healing * stats.orbs);
    }
    if (!monster) return;
    if (role === 'subDps') this.crack(monster, 1);
    this.hurt(monster, tuning.roles[role].damage * stats.hits * backed(stats, behind), hunter);
    if (role === 'tank') monster.target = hunter.seat;
  }

  private useSkill(hunter: Hunter, { targets, behind, spot }: Extract<Report, { type: 'skill' }>): void {
    const { taunt, volley } = tuning.hunt;
    const { stats } = hunter;
    switch (roleIn(hunter.seat)) {
      case 'tank':
        for (const monster of this.monsters) {
          if (monster.mood !== 'gone' && apart(monster, hunter.position) <= taunt) this.wake(monster, hunter.seat);
        }
        return;
      case 'dps': {
        const monster = this.find(targets[0]);
        if (!monster) return;
        const { cracks } = monster;
        const damage = breakerDamage(cracks) * stats.skills * backed(stats, behind);
        monster.cracks = Math.min(cracks, stats.keptCracks);
        return this.hurt(monster, damage, hunter, cracks);
      }
      case 'subDps':
        for (const target of targets) {
          const monster = this.find(target);
          if (!monster) continue;
          this.crack(monster, stats.volleyCracks);
          this.hurt(monster, tuning.roles.subDps.damage * volley * stats.skills, hunter);
        }
        return;
      case 'healer':
        this.circles.push({
          ...{ id: this.nextId++, by: hunter.seat, follows: stats.mendFollows, ...spot },
          endsAt: this.time + steps(tuning.mend.duration),
        });
    }
  }

  private useSecond(hunter: Hunter, [target]: number[], hunters: Hunter[]): void {
    const { time } = this;
    const { stats } = hunter;
    const monster = this.find(target);
    switch (roleIn(hunter.seat)) {
      case 'tank':
        if (!monster) return;
        this.crack(monster, stats.throwCracks);
        this.hurt(monster, tuning.shieldThrow.damage * stats.skills, hunter);
        monster.target = hunter.seat;
        return;
      case 'dps':
        // The Frenzy itself is part of the DPS's state.
        return;
      case 'subDps':
        if (!monster) return;
        this.weakSpot = { target: target!, until: time + steps(stats.weakSpot) };
        return this.wake(monster, hunter.seat);
      case 'healer':
        for (const one of hunters) {
          if (one.health === 0 || apart(one.position, hunter.position) > tuning.hunt.near) continue;
          Object.assign(one, { guard: stats.barrier, guardUntil: time + steps(tuning.barrier.duration) });
        }
    }
  }

  /** Does the damage of a role to a monster, and wakes its whole camp. */
  private hurt(monster: Monster, damage: number, { seat, stats }: Hunter, cracks = monster.cracks): void {
    const isWeak = monsterIn(this.weakSpot?.target) === monster.id;
    const chance = (isWeak ? 1 + tuning.weakSpot.bonus : 1) * (this.time <= monster.dazedUntil ? stats.openings : 1) * (cracks > 0 ? stats.cracked : 1);
    this.wound(monster, damage * stats.damage * tuning.hunt.might[roleIn(seat)] * chance, seat);
    if (monster.mood !== 'gone') this.wake(monster, monster.mood === 'hunts' ? monster.target : seat);
    for (const { id } of CAMPS[campOf(monster)]!.posts) {
      const one = this.monsters[id]!;
      if (one.mood === 'rests' && this.awake.length < tuning.hunt.mostAwake) this.wake(one, seat);
    }
  }

  private crack(monster: Monster, count: number): void {
    monster.cracks = Math.min(Math.max(monster.cracks, this.mostCracks), monster.cracks + count);
  }

  private wound(monster: Monster, damage: number, seat: number): void {
    if (monster.mood === 'gone') return;
    this.hits.push({ seat, target: targetOf(monster.id), damage });
    monster.health = Math.max(0, monster.health - damage);
    if (monster.health > 0) return;
    this.fallen.push({ ...monster });
    const backAt = this.time + steps(tuning.hunt.refill.after);
    Object.assign(monster, { mood: 'gone', attack: undefined, target: undefined, rockBackAt: undefined, backAt });
  }

  private wake(monster: Monster, target: number | undefined): void {
    if (monster.mood === 'rests') monster.wait = steps(0.5);
    Object.assign(monster, { mood: 'hunts', target });
  }

  /** Does what the special skills do on this step. */
  private castOn(hunters: Hunter[]): void {
    const { time, monsters } = this;
    const { zenith, lifewind } = tuning.specials;
    for (const spell of this.spells) {
      const { kind, startsAt, seat } = spell;
      const caster = hunters.find((one) => one.seat === seat);
      const { damage: might = 1, specials = 1, cracked = 1, healing = 1, selfless = false } = caster?.stats ?? {};
      const around = monsters.filter((one) => one.mood !== 'gone' && this.isAround(one, spell));
      if (time === startsAt + 1 && isHarmful(kind)) for (const one of around) this.wake(one, seat);
      for (const { at, damage: usual } of blowsOf(kind)) {
        if (time !== startsAt + at) continue;
        for (const monster of around) {
          const damage = usual * might * specials * (monster.cracks > 0 ? cracked : 1);
          spell.dealt += Math.min(damage, monster.health);
          this.wound(monster, damage, seat);
        }
      }
      const isNear = (one: Hunter) => apart(one.position, spell) <= tuning.hunt.near && !(selfless && one === caster);
      if (kind === 'zenith' && time === startsAt + steps(zenith.at)) {
        for (const one of hunters.filter(isNear)) if (one.health > 0) heal(one, zenith.healing * healing);
      }
      if (kind === 'lifewind' && time === startsAt + steps(lifewind.at)) {
        for (const one of hunters.filter(isNear)) one.health = one.stats.health;
      }
    }
  }

  private isAround(place: Point, spell: WildSpell): boolean {
    return apart(place, spell) <= tuning.hunt.special.radius;
  }

  /** Lets the monsters notice whoever has come too close. */
  private look(hunters: Hunter[]): void {
    const { notice, leash, mostAwake } = tuning.hunt;
    const prey = hunters.filter(({ isPrey }) => isPrey);
    if (prey.length === 0) return;
    let count = this.awake.length;
    for (const monster of this.monsters) {
      if ((monster.mood !== 'rests' && monster.mood !== 'returns') || this.time < monster.calmUntil) continue;
      const camp = CAMPS[campOf(monster)]!;
      const seen = prey
        .filter(({ position }) => apart(position, monster) <= notice && apart(position, camp) <= leash)
        .sort((a, b) => apart(a.position, monster) - apart(b.position, monster))[0];
      if (!seen || (monster.mood === 'rests' && count >= mostAwake)) continue;
      if (monster.mood === 'rests') count += 1;
      this.wake(monster, seen.seat);
    }
  }

  private act(monster: Monster, hunters: Hunter[]): void {
    const { time } = this;
    const { attack } = monster;
    if (attack && !attack.result && time > attack.landsAt + ANSWER_WITHIN) attack.result = 'avoided';
    if (attack && time > attack.landsAt + AFTERMATH) monster.attack = undefined;
    if (monster.rockBackAt !== undefined && time >= monster.rockBackAt) {
      monster.rockBackAt = undefined;
      this.wound(monster, tuning.hunt.slinger.returnDamage * (monster.rockPower ?? 1), monster.rockFrom ?? 0);
      if (monster.health === 0) return;
    }
    if (monster.mood === 'rests') return;
    monster.wait = Math.max(0, monster.wait - 1);

    if (this.spells.some((spell) => time <= holdsUntil(spell) && this.isAround(monster, spell))) {
      if (monster.attack && !monster.attack.result) monster.attack = undefined;
      return;
    }
    if (time <= monster.dazedUntil) return;
    if (monster.mood === 'returns') return this.goBack(monster);

    const target = hunters.find(({ seat }) => seat === monster.target);
    const camp = CAMPS[campOf(monster)]!;
    if (!target?.isPrey || apart(target.position, camp) > tuning.hunt.leash) {
      // What is already on its way still lands.
      if (monster.attack && !monster.attack.result && time < monster.attack.landsAt) return;
      Object.assign(monster, { mood: 'returns', target: undefined, walked: 0 });
      return;
    }
    target.busyAt = time;
    this.chase(monster, target);
  }

  private chase(monster: Monster, { seat, position }: Hunter): void {
    const { time } = this;
    const { starts, warning, interval, speed, radius } = strengthOf(monster.kind);
    const distance = apart(monster, position);
    const { attack } = monster;
    const isBusy = attack !== undefined && !attack.result && time <= attack.landsAt;
    const isSet = isBusy && (monster.kind === 'slinger' || time > attack.landsAt - SET);
    // A Slinger stays where it can throw from, and the others come right up.
    const close = monster.kind === 'slinger' ? starts * 0.85 : radius + tuning.body.radius + 0.35;
    if (!isSet && distance > close) this.walk(monster, position, speed);
    else monster.heading = Math.atan2(position.z - monster.z, position.x - monster.x);

    if (isBusy || monster.wait > 0 || distance > starts) return;
    const startsAt = time + steps(tuning.warden.notice);
    const landsAt = startsAt + steps(warning);
    // It waits for its turn, so that the player can parry each of them.
    if (landsAt < (this.landing[seat] ?? -Infinity) + steps(tuning.hunt.spacing)) return;
    this.landing[seat] = landsAt;
    monster.wait = steps(interval);
    const kind = monster.kind === 'mossling' ? 'claw' : 'sling';
    monster.attack = { id: this.nextId++, kind, target: seat, startsAt, landsAt };
  }

  private goBack(monster: Monster): void {
    const post = POSTS[monster.id]!;
    monster.walked += 1;
    if (apart(monster, post) > 0.3 && monster.walked < LOST) return this.walk(monster, post, strengthOf(monster.kind).speed);
    Object.assign(monster, atPost(post), { attack: undefined, target: undefined, rockBackAt: undefined });
  }

  /** Takes one step toward a place, around whatever is in the way. */
  private walk(monster: Monster, to: Point, speed: number): void {
    const { radius } = strengthOf(monster.kind);
    const distance = apart(monster, to);
    monster.heading = Math.atan2(to.z - monster.z, to.x - monster.x);
    const portion = Math.min(1, (speed * STEP) / (distance || 1));
    const next = { x: monster.x + (to.x - monster.x) * portion, z: monster.z + (to.z - monster.z) * portion };
    for (const other of this.monsters) {
      if (other === monster || other.mood === 'gone' || other.mood === 'rests') continue;
      const gap = apart(next, other);
      const room = (radius + strengthOf(other.kind).radius) * ROOM;
      if (gap >= room || gap === 0) continue;
      const push = ((room - gap) / gap) * 0.5;
      next.x += (next.x - other.x) * push;
      next.z += (next.z - other.z) * push;
    }
    for (const thing of thingsNear(next.x, next.z)) {
      const out = wayOutOf(thing, next, radius);
      if (!out) continue;
      next.x += out.x;
      next.z += out.z;
      // Whoever runs straight at a tree slips past on one side.
      const side = Math.sign(out.x * (to.z - monster.z) - out.z * (to.x - monster.x)) || 1;
      const deep = Math.hypot(out.x, out.z) || 1;
      next.x -= (out.z / deep) * side * speed * STEP * 0.7;
      next.z += (out.x / deep) * side * speed * STEP * 0.7;
    }
    if (isDry(next)) Object.assign(monster, next);
  }

  /** Brings back every monster that has been gone for long enough, but not right on top of somebody. */
  private refill(hunters: Hunter[]): void {
    const { clear, calm } = tuning.hunt.refill;
    for (const { id, mood, backAt } of this.monsters) {
      if (mood !== 'gone' || this.time < backAt) continue;
      const post = POSTS[id]!;
      if (hunters.some(({ position }) => apart(position, post) <= clear)) continue;
      this.monsters[id] = { ...atPost(post), calmUntil: this.time + steps(calm) };
    }
  }

  /** Does what circles and a rest do for a player. */
  private rest(hunter: Hunter, hunters: Hunter[]): void {
    const { time } = this;
    if (time >= hunter.guardUntil || hunter.health === 0) hunter.guard = 0;
    if (hunter.health === 0) return;
    const { radius, healingPerSecond } = tuning.mend;
    const strengths = this.circles.flatMap(({ by, ...circle }) => {
      const { healing = 1, selfless = false } = hunters.find(({ seat }) => seat === by)?.stats ?? {};
      return apart(circle, hunter.position) <= radius && !(selfless && by === hunter.seat) ? [healing] : [];
    });
    if (strengths.length > 0) heal(hunter, healingPerSecond * Math.max(...strengths) * STEP);
    const { after, share } = tuning.hunt.rest;
    const isHome = Math.hypot(hunter.position.x, hunter.position.z) < HOME;
    if (isHome || time > hunter.busyAt + steps(after)) heal(hunter, hunter.stats.health * share * STEP);
  }
}

const campOf = ({ id }: { id: number }) => POSTS[id]!.camp;

/** Whether a blow gets somebody at this place. A rock finds them anywhere. */
export const blowReaches = (kind: MonsterKind, monster: Point, position: Point) =>
  apart(monster, position) <= strengthOf(kind).reach;

/** What a player out in the world can hit. All places count from wherever theirs does. */
export function wildField(monsters: Pick<Monster, 'id' | 'kind' | 'x' | 'z' | 'heading'>[]): Field {
  const marks = monsters.map(({ id, kind, x, z }) => ({ id: targetOf(id), at: { x, z }, radius: strengthOf(kind).radius }));
  const ahead: Field['ahead'] = (from, aim, reach, arc = tuning.hunt.lockOn) =>
    marksAhead(from, aim, reach, arc, marks)
      .sort((a, b) => a.past - b.past || a.distance - b.distance)
      .map(({ id }) => id);
  const placeOf: Field['placeOf'] = (target) => marks.find(({ id }) => id === target)?.at ?? { x: 0, z: 0 };
  return {
    ahead,
    placeOf,
    isUseless: () => false,
    isBehind(from, target) {
      const monster = monsters.find(({ id }) => targetOf(id) === target);
      if (!monster) return false;
      const way = Math.atan2(from.z - monster.z, from.x - monster.x);
      return Math.cos(way - monster.heading) <= -Math.cos((tuning.behind.arc * Math.PI) / 180);
    },
    castFrom(from, aim, kind) {
      const { reach } = tuning.hunt.special;
      // Whatever they look at comes first, and then whatever is closest.
      const [target] = [tuning.touch.lockOn, 180].flatMap((arc) => ahead(from, aim, reach, arc));
      if (target === undefined) return isHarmful(kind) ? 'outOfReach' : { facing: aim, spot: from };
      const at = placeOf(target);
      const far = apart(from, at) || 1;
      const facing = { x: (at.x - from.x) / far, z: (at.z - from.z) / far };
      if (!isHarmful(kind)) return { facing, spot: { x: from.x, z: from.z } };
      // It goes off in the middle of all those around the target.
      const crowd = marks.filter((one) => apart(one.at, at) <= CROWD);
      const middle = (axis: 'x' | 'z') => crowd.reduce((sum, one) => sum + one.at[axis], 0) / crowd.length;
      return { facing, spot: { x: middle('x'), z: middle('z') } };
    },
  };
}
/** Monsters this close to each other count as one crowd, in metres. */
const CROWD = 9;

