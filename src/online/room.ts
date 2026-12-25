import { plainGear } from '../hero/gear';
import { Haul, type HaulNews } from '../hero/haul';
import { type Build, type Hero, PLAIN } from '../hero/hero';
import { fromBoss, fromMonster } from '../hero/levels';
import { type Stats, statsOf } from '../hero/stats';
import { apart, startingPlace } from '../sim/arena';
import type { Boss } from '../sim/bosses';
import { Fight, type Fighter } from '../sim/fight';
import { Hunt, type Hunter } from '../sim/hunt';
import { createPlayer, dress } from '../sim/player';
import type { Hit } from '../sim/report';
import { type Role, ROLES, roleIn, TEAM_SIZE } from '../sim/roles';
import { StandIn } from '../sim/stand-in';
import { createWarden } from '../sim/warden';
import { isInArena, SITES, toArena, toWorld, villagePlace } from '../sim/world';
import { steps, tuning } from '../tuning';
import { awakeIn, huntUpdateOf } from './beasts';
import {
  type BossPick,
  cleanName,
  MOST_HITS,
  packRoomUpdate,
  type PlayerUpdate,
  readPlayerUpdate,
  type RolePick,
  type RoomUpdate,
  toMs,
  toSteps,
} from './messages';
import { isFresh, type Ping } from './pings';

/** One person in the room, whether or not they are fighting. */
interface Member {
  readonly id: string;
  name: string;
  /** The seat of the role they have, and the number of the last pick that arrived. */
  seat: number;
  picked: number;
  /** The number of the last boss they picked. */
  bossPicked: number;
  /** The last round they asked to fight in, and whether they want to start it without the others. */
  wants: number;
  hurry: boolean;
  /** In a menu, or out of touch. */
  away: boolean;
  /** Out in the world, and how they are there. */
  roams: boolean;
  life: Hunter;
  /** How strong their hero is in the role they have, unless a fight is for practice. */
  build: Build;
  practice: boolean;
  /** What lies on the ground for them. */
  haul: Haul;
  /** All the experience that they have gained in this room. */
  earned: number;
  /** Up and about there, and not on the way back from a fall. */
  isAbout: boolean;
  /** Their computer has gone quiet. */
  cutOff: boolean;
  /** The number of the last report that arrived. */
  heard: number;
  /** When their last message was sent, on their clock, and when it came, on this one. */
  echo: number;
  cameAt: number;
  /** When they were last playing, and not away. */
  playedAt: number;
  /** When they were last known to be connected. A page in the background can be silent for long. */
  seenAt: number;
  /** The last thing they pointed out. */
  ping?: Ping | undefined;
}

/** One of the four on the team. */
interface TeamFighter extends Fighter {
  /** The step at which they were in their current state. */
  time: number;
  /** What their `stats` come from. */
  build: Build;
}

/** Where a room looks up the heroes of its players, if it does not have to take their word for them. */
export interface HeroBook {
  buildOf(player: string, role: Role): Build | undefined;
  /** A player has gained some experience, maybe from beating a boss. */
  learned(player: string, experience: number, boss?: Boss): void;
  /** Lets the room give something to the hero of a player, and gives back what comes of it. */
  change?<T>(player: string, change: (hero: Hero) => T): T | undefined;
}

const { cutOffAfter, standInAfter, goneAfter } = tuning.online;
/** When the computer that runs a room has been asleep, no more than this gets played through. */
const MOST_CATCH_UP = steps(10);
/** Every update tells of a hit for this long. */
const HIT_NEWS = steps(0.6);

/** Someone fresh at the start of a fight. */
const atStart = (seat: number, stats: Stats) => ({
  ...createPlayer(startingPlace(seat), roleIn(seat), stats),
  revival: 0,
  guardUntil: 0,
});

/** Somebody in good health out in the world. */
const freshLife = (seat: number, build: Build): Hunter => {
  const stats = statsOf(roleIn(seat), build);
  return {
    ...{ seat, stats, position: villagePlace(seat), health: stats.health, guard: 0, guardUntil: 0 },
    ...{ isPrey: false, busyAt: -Infinity },
  };
};

/**
 * Up to four players and the fight they share. It also runs the small monsters
 * out in the world, whether or not a fight is on. It runs on the server, or on
 * the computer of one of the players. Round after round, a new fight starts as
 * soon as everybody has asked for it, or somebody who has will not wait. There
 * are always four in a fight, because stand-ins play the roles that nobody has
 * and those of players who are gone for a while. While all the players are
 * gone, the fight waits for them.
 */
export class Room {
  private id: number;
  /** The round being fought, or the last one that was. */
  private round = 0;
  /** Who the team wants to fight next. */
  private nextBoss: Boss = 'warden';
  /** The four who fight, in the order of their seats. */
  private readonly fighters: TeamFighter[] = ROLES.map((_, seat) => ({
    ...atStart(seat, statsOf(roleIn(seat))),
    seat,
    playedBy: 'standIn',
    time: 0,
    build: PLAIN,
  }));
  private fight!: Fight;
  private standIns: (StandIn | undefined)[] = [];
  private readonly members: Member[] = [];
  private readonly hunt = new Hunt(0);
  /** What the players have just hit, with the step on which the news of it ends, and how many hits there have been. */
  private dealt: (Hit & { until: number })[] = [];
  private lastHit = 0;

  constructor(
    /** When the shared clock was at step 0, in ms on this computer's clock. */
    private readonly began: number,
    private readonly random: () => number,
    private readonly book?: HeroBook,
  ) {
    this.id = 1 + Math.floor(random() * 2 ** 32);
    this.fight = this.nextFight(0);
  }

  /** Carries on where another computer left off. Its last update came `ago` ms before `now`. */
  static resume(update: RoomUpdate, ago: number, now: number, random: () => number): Room {
    const room = new Room(now - ago - toMs(update.time), random);
    room.id = update.room;
    room.round = update.round;
    room.nextBoss = update.boss;
    for (const [seat, { state, ...rest }] of update.fighters.entries()) {
      const stats = statsOf(roleIn(seat), rest.build);
      Object.assign(room.fighters[seat]!, rest, state, { stats }, { position: { ...state.position, ...toArena(update.boss, state.position) } });
    }
    for (const member of update.members) {
      const gone = update.fighters[member.seat]!.playedBy === 'standIn';
      const playedAt = gone ? -Infinity : now;
      const { health, guard } = member;
      const { build } = update.fighters[member.seat]!;
      const life = { ...freshLife(member.seat, build), health, guard, guardUntil: update.time + steps(tuning.barrier.duration) };
      room.members.push({ ...member, haul: new Haul(random), build, practice: false, hurry: false, roams: false, life, isAbout: false, cameAt: now, seenAt: now, playedAt });
    }
    const { gone, circles: healing, spells: cast, weakSpot: laidBare } = update.hunt;
    room.hunt.time = Math.floor(update.time);
    room.hunt.resume(gone, awakeIn(update.hunt, update.time));
    Object.assign(room.hunt, { circles: healing, spells: cast, weakSpot: laidBare });
    room.lastHit = update.hits.last;
    room.dealt = update.hits.dealt.map((hit) => ({ ...hit, until: room.hunt.time + HIT_NEWS }));
    room.fight = room.nextFight(Math.floor(update.time));
    room.nextBoss = update.nextBoss;
    const { fight } = room;
    const { outcome, duration, phase, clock, changesUntil = -Infinity } = update;
    const { attacks, strikes, holes, losses, fires, stones, openings } = update;
    const { circles, lastBreak, weakSpot, spells } = update;
    Object.assign(fight, { outcome, duration, phase, clock, changesUntil, openings, circles, lastBreak, weakSpot, spells });
    Object.assign(fight.arena, { holes, losses, fires, stones });
    const used = [...attacks, ...strikes, ...holes, ...fires, ...stones].map(({ id }) => id);
    // Leaves out some numbers, in case the other computer used them after its last update.
    const nextAttackId = 100 + Math.max(0, ...used);
    Object.assign(fight.warden, update.warden, { attacks, strikes, nextAttackId });
    return room;
  }

  get empty(): boolean {
    return this.members.length === 0;
  }

  /** Whether a fight is on that somebody plays in. One that everybody has left behind for a while does not count. */
  get busy(): boolean {
    return this.fight.outcome === 'fighting' && this.fighters.some(({ playedBy }) => playedBy !== 'standIn');
  }

  /** Takes in a message from a player. Anyone new gets a role, if there is one. */
  receive(id: string, message: unknown, now: number): void {
    const update = readPlayerUpdate(message);
    if (!update) return;
    const member = this.members.find((one) => one.id === id) ?? this.admit(id, update, now);
    if (!member || update.sentAt < member.echo) return;

    member.name = cleanName(update.name) || `Player ${member.seat + 1}`;
    member.away = update.away;
    member.cutOff = false;
    member.echo = update.sentAt;
    member.cameAt = member.seenAt = now;
    // Someone who has not heard from this room yet does not know its clock and its rounds.
    if (update.room !== this.id) return;
    member.hurry = update.hurry;
    if (update.pick.seat === member.seat || this.book) member.build = this.buildFor(member, update.build);
    member.practice = update.practice;
    // Whoever has just come out into the world is in good health.
    if (!update.roams || !member.roams) this.renew(member);
    else dress(member.life, statsOf(roleIn(member.seat), member.build));
    member.roams = update.roams;
    member.ping = update.ping;
    this.givePick(member, update.pick);
    this.giveBoss(member, update.bossPick);
    this.letIn(member, update.wants, now);
    if (!update.away) member.playedAt = now;

    const fighting = this.fight.outcome === 'fighting';
    const fighter = this.fighters[member.seat]!;
    this.cast(fighter, now);
    // Until they hear of a swap, they are still in their old role.
    // And until they hear that a fight has begun, they are still somewhere out in the world.
    const isLate = fighting && update.round !== this.round;
    if (fighter.playedBy !== 'standIn' && update.pick.seat === member.seat && !isLate) {
      const { state, time } = update;
      const position = { ...state.position, ...toArena(this.boss, state.position) };
      Object.assign(fighter, state, { position, time: Math.min(time, this.clock(now)) });
    }
    const { x, z } = update.state.position;
    member.life.position = { x, z };
    member.isAbout = !update.away && update.state.respawnLeft === 0;
    this.hear(member, update);
  }

  /** Notes that someone is still connected, even if they say nothing. */
  keep(id: string, now: number): void {
    const member = this.members.find((one) => one.id === id);
    if (member) member.seenAt = now;
  }

  /** Lets go of everyone who has gone quiet and is not in a list of those who are connected. */
  keepOnly(connected: Set<string>): void {
    const lost = this.members.filter(({ id, cutOff }) => cutOff && !connected.has(id));
    for (const { id } of lost) this.leave(id);
  }

  leave(id: string): void {
    const { members, fight } = this;
    const place = members.findIndex((one) => one.id === id);
    if (place < 0) return;
    members.splice(place, 1);
    // A fight that everyone has left is called off.
    if (fight.outcome === 'fighting' && !members.some((one) => this.isIn(one))) {
      this.fight = this.nextFight(fight.time);
    }
  }

  /** Brings the fight up to the present. */
  advance(now: number): void {
    for (const member of [...this.members]) {
      member.cutOff = now - member.cameAt > cutOffAfter * 1000;
      if (now - member.seenAt > goneAfter * 1000) this.leave(member.id);
    }

    const here = this.members.filter(({ cutOff }) => !cutOff);
    const ready = here.filter(({ wants }) => wants > this.round);
    const agreed = ready.length === here.length || ready.some(({ hurry }) => hurry);
    if (ready.length > 0 && agreed && this.fight.outcome !== 'fighting') this.beginRound(now);

    for (const fighter of this.fighters) this.cast(fighter, now);
    const { fight } = this;
    // Stand-ins never fight on by themselves.
    fight.paused = this.fighters.every(({ playedBy }) => playedBy !== 'person');
    const present = Math.floor(this.clock(now));
    fight.time = Math.max(fight.time, present - MOST_CATCH_UP);
    while (fight.time < present) this.step();
    this.noteHits();
  }

  /** Keeps what the players have hit for a moment, so that each of them can see their damage. */
  private noteHits(): void {
    const { fight, hunt, fighters } = this;
    const fresh = [...fight.hits.splice(0), ...hunt.hits.splice(0)].filter(({ seat }) => fighters[seat]!.playedBy !== 'standIn');
    this.lastHit += fresh.length;
    this.dealt.push(...fresh.map((hit) => ({ ...hit, until: fight.time + HIT_NEWS })));
    this.dealt = this.dealt.filter(({ until }) => fight.time < until).slice(-MOST_HITS);
  }

  /** Whom the fight is against. Places in it count from there. */
  private get boss(): Boss {
    return this.fight.warden.boss;
  }

  /** The message that tells everyone everything. Where it gets too long, it can go without the hits, which follow a moment later. */
  update(now: number, withHits = true): object {
    const { id: room, round, fight, nextBoss, members, fighters } = this;
    const { outcome, duration, phase, clock, changesUntil } = fight;
    const { warden, arena, openings, circles, lastBreak, weakSpot, spells } = fight;
    const { health, fullHealth: full, cracks, heading, eyesOn, reelsUntil, attacks, strikes } = warden;
    return packRoomUpdate({
      room,
      time: this.clock(now),
      boss: warden.boss,
      nextBoss,
      round,
      outcome,
      duration,
      phase,
      clock,
      ...(phase > 0 && { changesUntil }),
      warden: {
        ...{ health, fullHealth: full, cracks, heading },
        ...(eyesOn !== undefined && { eyesOn }),
        ...(reelsUntil && { reelsUntil }),
      },
      attacks,
      strikes,
      holes: arena.holes,
      losses: arena.losses,
      fires: arena.fires,
      stones: arena.stones,
      openings,
      circles,
      ...(lastBreak && { lastBreak }),
      ...(weakSpot && { weakSpot }),
      spells,
      members: members.map(({ cameAt, ping, hurry, playedAt, seenAt, life, isAbout, build, practice, haul, ...member }) => {
        const isShown = ping && isFresh(ping, this.clock(now));
        const { health, guard } = life;
        return { ...member, health, guard, held: now - cameAt, ...(isShown && { ping }) };
      }),
      hits: withHits ? { last: this.lastHit, dealt: this.dealt } : { last: this.lastHit - this.dealt.length, dealt: [] },
      fighters: fighters.map((fighter) => {
        const { health, guard, guardUntil, revival, lastStand, build, playedBy, time } = fighter;
        const position = { ...fighter.position, ...toWorld(warden.boss, fighter.position) };
        return { health, guard, guardUntil, revival, lastStand, build, playedBy, time, state: { ...fighter, position } };
      }),
      hunt: huntUpdateOf(this.hunt, Number(this.clock(now).toFixed(2))),
    });
  }

  private clock(now: number): number {
    return toSteps(now - this.began);
  }

  /** Whether someone takes part in the round that is on or was the last, or is ready for the next. */
  private isIn({ wants }: Pick<Member, 'wants'>): boolean {
    return wants >= Math.max(1, this.round);
  }

  /** Everyone who is out in the world. */
  private get hunters(): Hunter[] {
    const fighting = this.fight.outcome === 'fighting';
    return this.members.flatMap(({ roams, isAbout, cutOff, life, ...member }) => {
      if (!roams || (fighting && this.isIn(member))) return [];
      life.isPrey = isAbout && !cutOff && life.health > 0;
      return [life];
    });
  }

  private step(): void {
    const { fight, fighters, hunters } = this;
    // Before a fight there are only people on the island.
    const scripted = fighters.filter(
      ({ playedBy }) => playedBy === 'standIn' && fight.outcome !== 'waiting' && !fight.paused,
    );
    for (const { seat } of scripted) (this.standIns[seat] ??= new StandIn(fight, seat)).step();
    const { outcome } = fight;
    fight.step();
    if (outcome === 'fighting' && fight.outcome === 'won') this.praise();
    for (const fighter of scripted) fighter.time = fight.time;
    this.hunt.step(fight.time, hunters);
    this.teach();
    this.pickUp(hunters);
    if (fight.outcome === 'fighting') return;
    for (const { seat, health, guard } of hunters) Object.assign(fighters[seat]!, { health, guard });
  }

  /** Everyone who was in the fight to the end learns from the win, unless it was for practice. */
  private praise(): void {
    const { boss } = this;
    for (const member of this.members) {
      const isThere = this.isIn(member) && !member.cutOff && this.fighters[member.seat]!.playedBy !== 'standIn';
      if (!isThere || member.practice) continue;
      this.reward(member, fromBoss(member.build.level, boss), boss);
      this.book?.change?.(member.id, (hero) => member.haul.won(hero, roleIn(member.seat), boss));
    }
  }

  /** Everyone close to a monster that has been beaten learns from it, whoever did that. */
  private teach(): void {
    if (this.hunt.fallen.length === 0) return;
    const { hunters } = this;
    for (const monster of this.hunt.fallen.splice(0)) {
      for (const member of this.members) {
        const isNear = hunters.includes(member.life) && apart(member.life.position, monster) <= tuning.levels.near;
        const experience = isNear ? fromMonster(member.build.level, monster.level) : 0;
        if (experience === 0) continue;
        this.reward(member, experience);
        this.book?.change?.(member.id, (hero) => member.haul.slain(hero, roleIn(member.seat), monster, this.hunt.time));
      }
    }
  }

  /** Whoever walks over something that lies there for them takes it along. */
  private pickUp(hunters: Hunter[]): void {
    const { time } = this.hunt;
    for (const { id, life, haul } of this.members) {
      const { health, position } = life;
      if (!hunters.includes(life) || health === 0 || !haul.isNear(position, time)) continue;
      this.book?.change?.(id, (hero) => haul.pass(hero, position, time));
    }
  }

  /** What only this player gets to know: their items. There is nothing if that has not changed, unless they want to hear it `again`. */
  haulFor(id: string, again = false): HaulNews | undefined {
    const member = this.members.find((one) => one.id === id);
    return member && this.book?.change?.(id, ({ gear }) => member.haul.tell(gear, again));
  }

  private reward(member: Member, experience: number, boss?: Boss): void {
    member.earned += experience;
    if (experience > 0 || boss) this.book?.learned(member.id, experience, boss);
  }

  /** How strong a member is. Where there is a book, it does not matter what they say. */
  private buildFor({ id, seat }: Member, claimed: Build): Build {
    return this.book ? (this.book.buildOf(id, roleIn(seat)) ?? PLAIN) : claimed;
  }

  /** Puts somebody in good health out in the world, right where they are. */
  private renew(member: Member): void {
    member.life = { ...freshLife(member.seat, member.build), position: member.life.position };
  }

  /** What a member can do in a fight, or on the way to one. */
  private fightingBuild({ practice, roams, build }: Member): Build {
    return practice && (!roams || this.fight.outcome === 'fighting') ? PLAIN : build;
  }

  /** Stand-ins have the average level of the players, normal items, and nothing from the skill tree. */
  private standInBuild(role: Role): Build {
    const all = this.members.map((one) => this.fightingBuild(one).level);
    const level = Math.round(all.reduce((sum, one) => sum + one, 0) / all.length);
    return all.length === 0 ? PLAIN : { level, tree: '', gear: plainGear(role, level) };
  }

  /** Decides who plays one of the four right now. */
  private cast(fighter: TeamFighter, now: number): void {
    const { seat } = fighter;
    const member = this.members.find((one) => one.seat === seat);
    const isHere = member && (this.isIn(member) || (member.roams && this.fight.outcome !== 'fighting'));
    const plays = isHere && now - member.playedAt <= standInAfter * 1000;
    fighter.playedBy = !plays ? 'standIn' : member.away ? 'nobody' : 'person';
    if (plays) this.standIns[seat] = undefined;
    fighter.build = plays ? this.fightingBuild(member) : this.standInBuild(roleIn(seat));
    dress(fighter, statsOf(roleIn(seat), fighter.build));
  }

  /** Finds a role for someone new. When the team is full, they take over from a player who is cut off. */
  private admit(id: string, { pick, bossPick, build }: PlayerUpdate, now: number): Member | undefined {
    const { members } = this;
    if (members.length >= TEAM_SIZE) {
      const quietest = [...members].sort((a, b) => a.cameAt - b.cameAt)[0]!;
      if (!quietest.cutOff) return undefined;
      this.leave(quietest.id);
    }
    const isFree = (seat: number) => members.every((other) => other.seat !== seat);
    const given = isFree(pick.seat) ? pick.seat : ROLES.findIndex((_, seat) => isFree(seat));
    const member: Member = {
      id,
      name: '',
      seat: given,
      picked: pick.number,
      bossPicked: bossPick.number,
      wants: 0,
      hurry: false,
      away: true,
      roams: false,
      life: freshLife(given, build),
      build,
      practice: false,
      haul: new Haul(this.random),
      earned: 0,
      isAbout: false,
      cutOff: false,
      heard: 0,
      echo: 0,
      cameAt: now,
      playedAt: now,
      seenAt: now,
    };
    // The first to come says who it is, such as after the server has started again.
    if (members.length === 0 && bossPick.number > 0) this.prepareFor(bossPick.boss);
    member.build = this.buildFor(member, build);
    this.renew(member);
    members.push(member);
    return member;
  }

  /**
   * Gives a member the role they picked. If someone else has it, the two swap,
   * unless that one is fighting or ready to. Nobody changes roles in a fight.
   */
  private givePick(member: Member, { number, seat }: RolePick): void {
    if (number <= member.picked) return;
    member.picked = number;
    const fighting = this.fight.outcome === 'fighting';
    const holder = this.members.find((one) => one.seat === seat);
    if (holder && holder.wants > this.round) return;
    if (fighting && (this.isIn(member) || (holder && this.isIn(holder)))) return;
    if (holder) holder.seat = member.seat;
    member.seat = seat;
    for (const one of holder ? [holder, member] : [member]) {
      // Until they say how good they are in it, only their level counts.
      one.build = this.buildFor(one, { ...one.build, tree: '', gear: '' });
      this.renew(one);
    }
    if (member.wants > this.round) this.refresh(seat);
  }

  /** Everyone can pick the boss for the whole team, but not in the middle of a fight. */
  private giveBoss(member: Member, { number, boss }: BossPick): void {
    if (number <= member.bossPicked) return;
    member.bossPicked = number;
    if (this.fight.outcome !== 'fighting') this.prepareFor(boss);
  }

  /** Before the first fight, the boss is already there to look at. */
  private prepareFor(boss: Boss): void {
    this.nextBoss = boss;
    if (this.fight.outcome === 'waiting') this.fight = this.nextFight(this.fight.time);
  }

  /** Signs a member up for the next round, or lets them take over from the stand-in in the fight that is on. */
  private letIn(member: Member, wants: number, now: number): void {
    const fighting = this.fight.outcome === 'fighting';
    const asked = Math.min(wants, fighting ? this.round : this.round + 1);
    if (asked <= member.wants) return;
    member.wants = asked;
    member.playedAt = now;
    if (!fighting) this.refresh(member.seat);
  }

  private refresh(seat: number): void {
    const fighter = this.fighters[seat]!;
    const { health, lastStand } = fighter.stats;
    Object.assign(fighter, { health, lastStand, guard: 0, revival: 0 });
  }

  private hear(member: Member, { round, roams, reports }: PlayerUpdate): void {
    const fighting = !roams && round === this.round && this.isIn(member);
    const { hunters } = this;
    for (const { number, report } of reports) {
      if (number <= member.heard) continue;
      member.heard = number;
      if (fighting) this.fight.settle(this.fighters[member.seat]!, report);
      else if (hunters.includes(member.life)) this.hunt.settle(member.life, report, hunters);
    }
  }

  private beginRound(now: number): void {
    this.round += 1;
    this.fight = this.nextFight(this.fight.time);
    this.fight.outcome = 'fighting';
    for (const fighter of this.fighters) {
      const { seat } = fighter;
      this.cast(fighter, now);
      // People may already be walking about on the island. Everyone else is brought there.
      if (fighter.playedBy === 'standIn' || !isInArena(fighter.position)) Object.assign(fighter, atStart(seat, fighter.stats));
      this.refresh(seat);
    }
  }

  private nextFight(time: number): Fight {
    this.standIns = [];
    const boss = this.nextBoss;
    // Everyone stays where they are in the world when the middle of it moves.
    const [from, to] = [SITES[this.fight?.warden.boss ?? boss], SITES[boss]];
    for (const fighter of this.fighters) {
      const { x, y, z } = fighter.position;
      fighter.position = { x: x + from.x - to.x, y, z: z + from.z - to.z };
    }
    const warden = createWarden(tuning.bosses[boss].health, startingPlace(0), this.random, boss);
    return new Fight(time, warden, this.fighters);
  }
}
