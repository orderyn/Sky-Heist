import { type Drop, type Found, Haul, type HaulNews, readHaul } from '../hero/haul';
import { type Build, buildOf, type Hero, learn, newHero, noteWin, PLAIN } from '../hero/hero';
import { fromMonster } from '../hero/levels';
import { type Stats, statsOf } from '../hero/stats';
import { clamp01, mixAngle, type Place } from '../math';
import { apart, createArena, type Point, startingPlace, type Stone } from '../sim/arena';
import {
  arenaField,
  type Field,
  helpedAim,
  type Mate,
  paceOf,
  type PlayerEvent,
  secondTargets,
  skillTargets,
  spotOf,
  stepPlayer,
} from '../sim/combat';
import { type Boss, BOSSES } from '../sim/bosses';
import { monsterIn, powerOf, wildField, type WildSpell } from '../sim/hunt';
import { comeBack, stepTraveler, type Trail, wildReport } from '../sim/travel';
import { bossNear, gatePlace, groundAt, isInArena, LANDMARKS, POSTS, SITES, toArena, toWorld, villagePlace } from '../sim/world';
import { type Circle, middleOf } from '../sim/fight';
import {
  type Actions,
  createPlayer,
  dress,
  inPlay,
  isFree,
  lose,
  type Player,
  standStill,
} from '../sim/player';
import { costOf, type Report, reportOf } from '../sim/report';
import { ROLES, roleIn, TEAM_SIZE } from '../sim/roles';
import { isStopped, type Spell, type SpellKind } from '../sim/specials';
import {
  type Attack,
  attacksOf,
  follow,
  hasArrived,
  waveLeaves,
  isOpening,
  isReeling,
  nextBigAttack,
  type Strike,
  type StrikeKind,
} from '../sim/warden';
import { STEP, steps, tuning } from '../tuning';
import { type BeastFigure, Beasts, type Loss as BeastLoss } from './beasts';
import { attempt } from './checks';
import type { Line } from './line';
import {
  type BossPick,
  type MemberUpdate,
  MOST_REPORTS,
  type NumberedReport,
  Pace,
  packPlayerUpdate,
  readRoomUpdate,
  type RolePick,
  type RoomUpdate,
} from './messages';
import { isFresh, type Ping, PING_WAIT, pointAt } from './pings';
import { Playback } from './playback';
import { SharedClock } from './shared-clock';
import { alongTheWay, type Figure, Teammate } from './teammate';

/** Something for the screen to show. `seat` is the player it is about. */
export type SessionEvent =
  | (PlayerEvent & { seat: number })
  /** A parried rock is back at whoever threw it, which is the boss or the monster `by` this number. */
  | { type: 'rockReturned'; seat: number; by?: number | undefined }
  /** A small monster has been beaten, which taught this player so much. Its place counts from the same boss as the player's. */
  | ({ type: 'slain'; experience: number } & BeastLoss)
  /** This player has done damage to a target. If that is a small monster, it was at this place. */
  | { type: 'dealt'; seat: number; target: number; damage: number; at?: Place | undefined }
  /** What a Breaker did to its target. */
  | { type: 'broke'; seat: number; target: number; damage: number }
  /** Somebody casts a special skill, and it hurts the boss, by this much so far. */
  | { type: 'spell'; seat: number; kind: SpellKind }
  | { type: 'struck'; seat: number; kind: SpellKind; dealt: number }
  /** A big attack hit the ground. A wave does that where it sets off. */
  | { type: 'landed'; kind: StrikeKind; at: Point }
  /** What a Skyfall took from each of those in `seats`, or from everyone if nobody was there. A burning rock that nobody caught does that too. */
  | { type: 'shared'; kind: StrikeKind; seats: number[]; share: number }
  /** The tank has parried a Slam or blocked a breath, or the team has broken all the pillars. */
  | { type: 'reeling' }
  /** A pillar or a hand came up out of the ground, or it went, and `broken` says whether the team did that. */
  | { type: 'rose'; kind: Stone['kind']; at: Point }
  | { type: 'gone'; kind: Stone['kind']; at: Point; broken: boolean }
  /** One of the islands is lost, or the ground between them, or everything from one `ring` on out. */
  | { type: 'split'; island?: number; ring?: number }
  /** The next phase begins, with the ground changing. */
  | { type: 'phase'; phase: number }
  /** Someone points something out to the team. */
  | { type: 'pinged'; seat: number; ping: Ping }
  /** This player has come to another place in the world. */
  | { type: 'arrived'; seat: number }
  /** This player has gained experience, or beaten a boss for the first time. */
  | { type: 'learned'; seat: number; experience: number }
  /** Something has dropped for this player alone. Its place counts from the same boss as theirs. */
  | { type: 'dropped'; seat: number; drop: Drop; at: Place }
  /** This player has got an item, or has no space for it. */
  | ({ type: 'found'; seat: number } & Found)
  | { type: 'mastered'; seat: number; boss: Boss }
  /** Somebody has got to the next level. */
  | { type: 'leveled'; seat: number; level: number }
  | { type: 'down'; seat: number }
  | { type: 'revived'; seat: number }
  | { type: 'began' }
  | { type: 'won' }
  | { type: 'lost' };

/** Where somebody can start in the world. */
export type Destination = Boss | 'village';

/** How this player stands with the room. */
export type Standing = 'connecting' | 'in' | 'full' | 'lost';

/** How many swipes and rocks hit this player or were parried by them. */
export type Tally = Record<'swipe' | 'rock', { parried: number; total: number }>;

/** An attack, and how much of its end has been shown. */
interface ShownAttack extends Attack {
  ended?: boolean;
  returned?: boolean;
}

/** A big attack, and whether its landing has been shown. */
interface ShownStrike extends Strike {
  landed?: boolean;
}

/** A room that says nothing for this long is out of reach, in ms. */
const SILENCE = 2000;
/** What happened longer ago than this many steps is no news to someone who has just joined. */
const OLD_NEWS = steps(1);
/** After a stall longer than this many steps, the time in between is skipped. */
const LONG_STALL = steps(0.25);
/** Monsters farther away than this do not matter to a player, in metres. */
const AROUND = 45;
/** Whoever comes this close to one, in metres, gets their weapon ready, and keeps it so for this long after, in seconds. */
const HUNT_WITHIN = 22;
/** A player who came to a boss from the menu has left it again when they are this far away, in metres. */
const PRACTICE_WITHIN = 60;
const HUNT_LASTS = 2.5;
/** An attack that lag hides for longer than this does nothing, because nobody could be ready for it. */
const LEAST_WARNING = steps(tuning.warden.warning / 2);

/** The role of someone who has not picked one. */
const FIRST_SEAT = ROLES.indexOf('dps');
const TANK = ROLES.indexOf('tank');

/** When a big attack can be seen to hit the ground. */
const showsAt = ({ kind, landsAt }: Strike) => (kind === 'quake' ? waveLeaves(landsAt) : landsAt);

const emptyTally = (): Tally => ({ swipe: { parried: 0, total: 0 }, rock: { parried: 0, total: 0 } });

/**
 * One player's side of a fight that is shared over a line. This computer
 * decides what its own player does and what happens to them. Everything else
 * is what the room says.
 */
export class Session {
  name = '';
  /** In a menu, where the Warden leaves the player alone. */
  away = true;
  /** The last round this player asked to fight in. */
  wants = 0;
  /** Set this to start the next round without waiting for the others. */
  hurry = false;
  /**
   * They came to a boss from the menu instead of walking there. A fight there
   * is for practice: their level, their tree and their equipment do not count, and there is nothing to gain.
   */
  practice = false;
  /** How much experience has come since the last fight began. */
  gained = 0;
  /** What the boss has dropped for this player since then. */
  treasure: Found[] = [];
  /** What lies on the ground for this player. Places count from the village. */
  drops: Drop[] = [];
  /** The last word from the room. */
  room: RoomUpdate | undefined;

  /** Which of the four this player is, which also says their role. */
  seat = FIRST_SEAT;
  player: Player = createPlayer(startingPlace(FIRST_SEAT), roleIn(FIRST_SEAT));
  me: Figure;
  /** The other three, in the order of their seats. */
  team: Figure[] = [];
  /** The direction the Warden faces. */
  heading = 0;
  /** The last step on which it reels. */
  reelsUntil = -Infinity;
  /** Every swipe and rock, and what each big attack is to each of the four. */
  attacks: ShownAttack[] = [];
  /** The big attacks themselves. A Shockmark is wherever this player sees the one it follows. */
  strikes: ShownStrike[] = [];
  tally = emptyTally();
  /** The ground, the pillars and the hand, as this player sees them. */
  readonly arena = createArena();

  private readonly pace = new Pace();
  private clock = new SharedClock();
  private heardAt = -Infinity;
  private quiet = false;

  private pick: RolePick = { number: 0, seat: FIRST_SEAT };
  private bossPick: BossPick = { number: 0, boss: 'warden' };
  round = 0;
  /** Whether this player is out in the world. */
  roams = false;
  /** Whoever the places here count from, and where this player goes back to after a fall in the world. */
  private home: Boss = 'warden';
  private readonly trail: Trail = { safe: villagePlace(0) };
  /** The small monsters out there, and the last step on which some were around this player. */
  private wild = new Beasts();
  private huntedAt = -Infinity;
  /** A stand-in plays for this player, who can only watch until they enter the fight again. */
  watching = false;
  /** The last step this player took on the shared clock, and where they were before it. */
  private time = 0;
  private before: Place = this.player.position;
  private reports: NumberedReport[] = [];
  private lastReport = 0;

  /** How much experience the room had given this player when it last said so. */
  private earned: number | undefined;
  /** Decides what this player finds, unless a server does. */
  private readonly haul: Haul | undefined;
  /** The number of the last hit that the room has told of. */
  private lastHit: number | undefined;

  /** Everyone on the island by their seat. This player is only drawn from here while they watch a stand-in. */
  private readonly figures = new Map<number, Teammate>();
  private turning = new Playback<number>();
  private events: SessionEvent[] = [];
  /** A Breaker that is still to be shown, and the step on which the room told of it. */
  private broke: { time: number; seat: number; target: number; damage: number } | undefined;
  private wasReeling = false;
  /** The last thing this player pointed out, and when each of the others last did, by their seats. */
  private ping: Ping | undefined;
  private readonly pinged = new Map<number, number>();
  /** The stones that stood a frame ago, and how much ground was lost by then. */
  private stood: Stone[] = [];
  private lost = 0;

  constructor(
    /** What the room knows this player by. */
    readonly id: string,
    private readonly line: Line,
    /** What this player has learned so far, which grows as they play. */
    readonly hero: Hero = newHero(),
    luck: () => number = Math.random,
  ) {
    line.onMessage = (message, now) => this.receive(message, now);
    if (line.onHaul) {
      line.onHaul = (news) => {
        const haul = attempt(readHaul, news);
        if (haul) this.hearOfHaul(haul);
      };
    } else this.haul = new Haul(luck);
    this.me = this.lookAtMyself(0);
  }

  /** How strong this player is right now, in the role that they have. */
  get build(): Build {
    return this.isPractice ? PLAIN : buildOf(this.hero, roleIn(this.seat));
  }

  /** Whether this player's level does not count where they are now. */
  get isPractice(): boolean {
    return this.practice && !this.roams;
  }

  private get stats(): Stats {
    return statsOf(roleIn(this.seat), this.build);
  }

  /** How many cracks a target can have, which one of the team can raise for everybody. */
  get mostCracks(): number {
    return Math.max(...[this.me, ...this.team].map(({ stats }) => stats.mostCracks));
  }

  /** The lag: how long a message takes to reach the room and come back, in ms. */
  get lag(): number {
    return this.clock.roundTrip;
  }

  get standing(): Standing {
    const { room } = this;
    if (!room) return 'connecting';
    if (this.quiet) return 'lost';
    if (room.members.some(({ id }) => id === this.id)) return 'in';
    return room.members.length === TEAM_SIZE ? 'full' : 'connecting';
  }

  /** Whether this player is in the fight that is on. */
  get fighting(): boolean {
    return this.room?.outcome === 'fighting' && this.wants === this.round && !this.quiet;
  }

  /** Who stands in the middle of the island. */
  get boss(): Boss {
    return this.room?.boss ?? this.bossPick.boss;
  }

  /** Who the team fights next. A pick shows at once, and the room has the last word. */
  get nextBoss(): Boss {
    const { room, bossPick, id } = this;
    const heard = room?.members.find((one) => one.id === id)?.bossPicked ?? 0;
    return room && heard >= bossPick.number ? room.nextBoss : bossPick.boss;
  }

  /** How many cracks the Warden has. */
  get cracks(): number {
    return this.room?.warden.cracks ?? 0;
  }

  /** The seat of the player that the Warden is watching. */
  get eyesOn(): number | undefined {
    return this.fighting || this.watching ? this.room?.warden.eyesOn : undefined;
  }

  /** What takes more damage from everyone right now, because the sub-DPS has found a weak spot. */
  get weakSpot(): number | undefined {
    if (this.roams) {
      const { weakSpot } = this.wild;
      return weakSpot && this.me.time <= weakSpot.until ? weakSpot.target : undefined;
    }
    const { weakSpot, outcome } = this.room ?? {};
    return weakSpot && outcome === 'fighting' && this.me.time <= weakSpot.until ? weakSpot.target : undefined;
  }

  /** The healer's circles on the ground. */
  get circles(): Circle[] {
    if (this.roams) return this.wild.circles.map((circle) => this.withHealer({ ...circle, ...toArena(this.home, circle) }));
    return (this.room?.circles ?? []).map((circle) => this.withHealer(circle));
  }

  /** A circle that follows somebody is where they are drawn. */
  private withHealer(circle: Circle): Circle {
    const healer = circle.follows ? [this.me, ...this.team].find(({ seat }) => seat === circle.by) : undefined;
    return healer && healer.health > 0 ? { ...circle, x: healer.at.x, z: healer.at.z } : circle;
  }

  /** The special skills that are under way. Those out in the world are not at the boss, but in a place of their own. */
  get spells(): (Spell | WildSpell)[] {
    if (this.roams) return this.wild.spells.map((spell) => ({ ...spell, ...toArena(this.home, spell) }));
    return this.room?.spells ?? [];
  }

  /** The small monsters, wherever they are drawn. Their places count from the village. */
  get beasts(): BeastFigure[] {
    return this.wild.figures;
  }

  /** How many monsters are left in a camp. */
  leftIn(camp: number): number {
    return this.wild.leftIn(camp);
  }

  /** What small monsters do to the players right now. */
  get beastAttacks(): Attack[] {
    return this.roams ? this.wild.attacks : [];
  }

  /** Seconds until somebody who went down out there gets up in the village. */
  get downLeft(): number {
    return this.roams && this.player.health === 0 ? (this.trail.downLeft ?? 0) * STEP : 0;
  }

  /** Whether some of them are after this player. */
  get engaged(): boolean {
    return this.roams && this.wild.figures.some(({ target }) => target === this.seat);
  }

  /** Whether small monsters are around, or were a moment ago, so that the player has a use for their weapon. */
  get hunting(): boolean {
    return this.roams && this.time - this.huntedAt < steps(HUNT_LASTS);
  }

  /** What this player can hit. */
  private get field(): Field {
    return this.roams ? wildField(this.around()) : arenaField(this.arena, this.isShielded, this.heading);
  }

  /** The monsters that are close to this player, with places that count from the same boss as theirs. */
  private around(): BeastFigure[] {
    const place = toWorld(this.home, this.player.position);
    return this.wild.near(place, AROUND).map((one) => ({ ...one, ...toArena(this.home, one) }));
  }

  /** Whether time stands still for the boss. */
  get isStopped(): boolean {
    return isStopped(this.spells, this.me.time);
  }

  /** How strong the boss is, which multiplies its damage. */
  get power(): number {
    return tuning.bosses[this.boss].power;
  }

  /** Which phase the fight is in, from 0. */
  get phase(): number {
    return this.room?.phase ?? 0;
  }

  /** The step at which the ground was or will be done changing for this phase. */
  get changesUntil(): number {
    return this.room?.changesUntil ?? -Infinity;
  }

  /** Where this player is in the world. */
  get place(): Point {
    return toWorld(this.home, this.me.at);
  }

  /** The boss that this player can challenge from where they are. */
  get near(): Boss | undefined {
    return this.roams ? bossNear(this.place) : undefined;
  }

  /** Those who have asked for the next fight, while this player has not. */
  get callers(): MemberUpdate[] {
    const { room } = this;
    if (!room || room.outcome === 'fighting' || this.wants > room.round) return [];
    return room.members.filter(({ id, wants, cutOff }) => id !== this.id && !cutOff && wants > room.round);
  }

  /** Whether nothing can hurt the Warden right now. */
  get isShielded(): boolean {
    return this.time < this.changesUntil || this.arena.hasPillar;
  }

  /**
   * The next big attack, and how many seconds it is until its tiles turn red.
   * There is none for as long as the phase waits for the team.
   */
  get nextBigAttack(): { kind: StrikeKind; seconds: number } | undefined {
    const { room, me, arena, fighting } = this;
    if (!room || !fighting || this.isStopped) return undefined;
    const isBlastDue = room.strikes.some(({ kind, landsAt }) => kind === 'pillars' && me.time < landsAt);
    if (arena.standingStones.length > 0 && !isBlastDue) return undefined;
    const since = me.time - Math.max(room.time, this.changesUntil);
    const next = nextBigAttack(tuning.bosses[room.boss].phases[room.phase]!, room.clock + since);
    return next && { kind: next.kind, seconds: next.wait * STEP };
  }

  /** What everyone points out right now, and who does. */
  get pings(): { seat: number; ping: Ping }[] {
    const { ping, seat: mine, room, me } = this;
    const others = (room?.members ?? []).filter(({ id }) => id !== this.id);
    return [{ seat: mine, ping }, ...others].flatMap(({ seat, ping }) =>
      ping && isFresh(ping, me.time) ? [{ seat, ping }] : [],
    );
  }

  /** Whether the Warden is down. */
  get beaten(): boolean {
    return this.room?.outcome === 'won';
  }

  /** The others who are still to ask for the next round, once this player has. */
  get waitingFor(): MemberUpdate[] {
    const { room } = this;
    if (!room || this.wants <= room.round) return [];
    return room.members.filter(
      ({ id, wants, cutOff }) => id !== this.id && !cutOff && wants <= room.round,
    );
  }

  /** Whether the room would give this player a role. Nobody changes roles in the middle of a fight. */
  canPick(seat: number): boolean {
    const { room } = this;
    if (!room) return true;
    const holder = room.members.find((member) => member.seat === seat);
    if (!holder) return !this.fighting;
    if (holder.wants > room.round) return false;
    return room.outcome !== 'fighting' || (!this.fighting && holder.wants < room.round);
  }

  /** Where a circle would go right now, if this player is a healer who can use one. */
  circleSpot(actions: Actions): Point | undefined {
    const { player, fighting, hunting } = this;
    const isReady = player.role === 'healer' && player.skillCooldown === 0 && isFree(player);
    if (!(fighting || hunting) || !isReady) return undefined;
    return spotOf(player.position, actions, this.standingTeammates(), this.roams ? [] : this.arena.holes);
  }

  /** Where the target is that this player aims at, or nearly does. */
  targetAhead({ aim }: Actions): Point | undefined {
    const { player, fighting, hunting, field } = this;
    if (!(fighting || hunting) || !isFree(player)) return undefined;
    return helpedAim(player.position, aim, player.stats, field);
  }

  /** Points something out to the team: whatever the player aims at. */
  pointOut(actions: Actions): void {
    const { me, time, ping: last, arena, team } = this;
    if (this.standing !== 'in' || this.watching) return;
    if (last && Math.abs(time - last.time) < steps(PING_WAIT)) return;
    const ping = { ...pointAt(me.at, actions, this.roams ? undefined : arena, team), time };
    this.ping = ping;
    this.events.push({ type: 'pinged', seat: this.seat, ping });
  }

  /** Asks for a role. The room gives it if nobody else needs it. */
  pickRole(seat: number): void {
    this.pick = { number: this.pick.number + 1, seat };
    if (this.room || seat === this.seat) return;
    this.changeSeat(seat);
  }

  /** Picks who the team fights next. Nobody can do that in the middle of a fight. */
  pickBoss(boss: Boss): void {
    if (this.room?.outcome === 'fighting' || boss === this.nextBoss) return;
    this.bossPick = { number: this.bossPick.number + 1, boss };
    this.rebase();
  }

  /** Asks for a fight, against whoever is picked or against somebody else. The others can come along. */
  challenge(boss = this.nextBoss): void {
    if (this.room?.outcome === 'fighting') return;
    this.pickBoss(boss);
    this.wants = Math.max(this.wants, this.round + 1);
  }

  /** Says yes to somebody else's fight. */
  join(): void {
    if (this.callers.length > 0) this.wants = this.round + 1;
  }

  /** Puts a player who is out in the world at the bridge to a boss, or back in the village. */
  travelTo(place: Destination = 'village'): void {
    if (!this.roams) return;
    const boss = place === 'village' ? undefined : place;
    this.trail.safe = boss ? gatePlace(boss, this.seat) : villagePlace(this.seat);
    comeBack(this.player, toArena(this.home, this.trail.safe), this.home);
    this.player.facing = boss ? { ...SITES[boss].way } : { x: SITES.warden.way.x, z: SITES.warden.way.z };
    this.before = { ...this.player.position };
    this.events.push({ type: 'arrived', seat: this.seat });
  }

  /** Puts the player in the fight that is on, or out in the world: in the village, near a boss, or where they are. */
  enter(place?: Destination): void {
    this.away = false;
    const fighting = this.room?.outcome === 'fighting';
    if (!fighting) {
      if (place) this.practice = place !== 'village';
      this.watching = false;
      this.roam(place);
      return;
    }
    const isNew = this.round > this.wants;
    this.wants = Math.max(this.wants, this.round);
    // Out in the world, they come in for the stand-in too.
    const comesIn = this.watching || (this.roams && isNew);
    // What they did out there does not count in here.
    if (this.roams) this.reports = [];
    this.roams = false;
    if (comesIn) this.takeOver();
    else if (isNew) this.goToStart();
    this.watching = false;
  }

  /** The fight is over, and the way out is open again. */
  private roam(place?: Destination): void {
    if (this.roams) {
      if (place) this.travelTo(place);
      return;
    }
    const { player } = this;
    const canWalk = !place && this.round > 0 && this.wants === this.round && inPlay(player) && this.room?.outcome === 'won';
    this.roams = true;
    this.reports = [];
    this.forgetAttacks();
    if (!canWalk) return this.travelTo(place ?? (this.round > 0 && this.wants > 0 ? this.home : 'village'));
    this.trail.safe = gatePlace(this.home, this.seat);
    this.heal();
  }

  private heal(): void {
    Object.assign(this.player, { health: this.player.stats.health, guard: 0 });
  }

  /** The places of a fight count from its boss. When that is another one, everybody stays where they are in the world. */
  private rebase(): void {
    const [from, to] = [SITES[this.home], SITES[this.boss]];
    if (from === to) return;
    this.home = this.boss;
    this.figures.clear();
    this.team = [];
    if (!this.roams) return;
    const move = ({ x, y, z }: Place) => ({ x: x + from.x - to.x, y, z: z + from.z - to.z });
    this.player.position = move(this.player.position);
    this.before = move(this.before);
    this.me = this.lookAtMyself(1);
  }

  private changeSeat(seat: number): void {
    this.seat = seat;
    if (!this.roams) return this.goToStart();
    const { position, facing } = this.player;
    this.player = createPlayer(position, roleIn(seat), this.stats);
    Object.assign(this.player, { position, facing });
  }

  leave(): void {
    this.line.close();
  }

  /**
   * Brings everything up to the present, and gives what happened since the
   * last time. Call it once a frame. Without `act` the player stands still.
   */
  advance(now: number, act?: () => Actions): SessionEvent[] {
    this.line.tick(now);
    this.quiet = now - this.heardAt > SILENCE;
    const clock = this.clock.read(now);
    if (clock !== undefined) {
      this.walk(Math.floor(clock), act);
      this.look(clock);
      this.pickUp();
    }
    if (this.pace.due(now)) this.send(now);
    return this.events.splice(0);
  }

  /** Tells the room at once that the player is away, for when the browser is about to stop drawing. */
  stepOut(now: number): void {
    this.away = true;
    this.send(now);
    this.line.rest();
  }

  private send(now: number): void {
    const { name, pick, bossPick, round, wants, hurry, roams, practice, time, player, reports, ping, home } = this;
    const build = buildOf(this.hero, roleIn(this.seat));
    const room = this.room?.room ?? 0;
    // Without word from the room, this player cannot know what goes on, so a stand-in had better play.
    const away = this.away || this.quiet;
    const state = { ...player, position: { ...player.position, ...toWorld(home, player.position) } };
    const update = { name, pick, bossPick, room, round, wants, hurry, away, roams, build, practice, sentAt: now, time, state, reports };
    const isShown = ping && isFresh(ping, time);
    this.line.send(packPlayerUpdate({ ...update, ...(isShown && { ping: { ...ping, ...toWorld(home, ping) } }) }), now);
  }

  private receive(message: unknown, now: number): void {
    const update = readRoomUpdate(message);
    if (!update) return;
    for (const { state } of update.fighters) Object.assign(state.position, toArena(update.boss, state.position));
    for (const { ping } of update.members) if (ping) Object.assign(ping, toArena(update.boss, ping));
    if (this.room && update.room !== this.room.room) this.startOver();
    else if (this.room && update.time < this.room.time) return;

    const before = this.room;
    const wasSilent = now - this.heardAt > SILENCE;
    this.room = update;
    this.rebase();
    this.heardAt = now;
    const mine = update.members.find(({ id }) => id === this.id);
    if (!mine) return;

    this.clock.measure(now, update.time, now - mine.echo - mine.held);
    const clock = this.clock.read(now) ?? update.time;
    // Two players can swap roles, and the room can say no to a pick.
    if (mine.picked >= this.pick.number) this.pick.seat = mine.seat;
    if (mine.seat !== this.seat) this.changeSeat(mine.seat);
    if (update.round !== this.round) this.beginRound(update.round);
    else if (before) this.compare(before, update);

    const { level } = buildOf(this.hero, roleIn(this.seat));
    const learned = this.learnFrom(mine.earned);
    this.reports = this.reports.filter(({ number }) => number > mine.heard);
    // What the room has not heard of yet still counts here.
    const { health, guard, lastStand, playedBy } = update.fighters[this.seat]!;
    const ready = this.wants > this.round;
    dress(this.player, this.stats);
    if (this.roams) Object.assign(this.player, { health: mine.health, guard: mine.guard, lastStand: false });
    else if (ready) Object.assign(this.player, { health: this.player.stats.health, guard: 0 });
    else Object.assign(this.player, { health, guard, lastStand });
    for (const { report } of this.reports) {
      if (report.type === 'woke') this.heal();
      else if (this.roams || !ready) lose(this.player, costOf(report, this.powerBehind(report), this.player.stats));
    }

    this.turning.add(update.time, update.warden.heading, clock);
    this.reelsUntil = Math.max(this.reelsUntil, update.warden.reelsUntil ?? -Infinity);
    this.hearOfStrikes(update, clock);
    this.hearOfAttacks(update.attacks, clock);
    this.hearOfHits(update);
    this.hearOfBeasts(update, clock, learned > 0 ? level : undefined);
    this.hearOfTeam(update, clock);
    this.hearOfPings(update, clock);

    if (playedBy !== 'standIn' || update.outcome === 'waiting' || this.roams) this.watching = false;
    else if (this.away || this.wants < this.round) this.watching = true;
    else if (wasSilent) this.takeOver();
  }

  /** How strong whatever a report is about is. */
  private powerBehind(report: Report): number {
    if (!this.roams) return this.power;
    const blow = report.type === 'answer' && this.wild.attacks.find(({ id }) => id === report.attack);
    return blow ? powerOf(POSTS[blow.by]!.level) : 1;
  }

  /** Takes in what the room has given this player so far, and says how much of it is new. A new room starts from nothing. */
  private learnFrom(earned: number): number {
    const news = earned - (this.earned ?? earned);
    this.earned = earned;
    if (news <= 0) return 0;
    const { seat, hero } = this;
    const levels = learn(hero, news);
    this.gained += news;
    this.events.push({ type: 'learned', seat, experience: news });
    if (levels > 0) this.events.push({ type: 'leveled', seat, level: buildOf(hero, roleIn(seat)).level });
    return news;
  }

  /** Where no server does it, this player's own page looks for what they walk over. */
  private pickUp(): void {
    const { haul, hero, player, time } = this;
    if (!haul) return;
    const place = toWorld(this.home, player.position);
    if (this.roams && player.health > 0 && haul.isNear(place, time)) haul.pass(hero, place, time);
    const news = haul.tell(hero.gear);
    if (news) this.hearOfHaul(news);
  }

  private hearOfHaul({ drops, gear, found }: HaulNews): void {
    const { seat, hero, home } = this;
    const fresh = drops.filter(({ item }) => this.drops.every((known) => known.item.id !== item.id));
    this.drops = drops;
    // The answer to something that the player did in the bag may have been quicker.
    if (gear.changes >= hero.gear.changes) hero.gear = gear;
    for (const drop of fresh) {
      const at = { ...toArena(home, drop), y: groundAt(drop.x, drop.z) ?? 0 };
      this.events.push({ type: 'dropped', seat, drop, at });
    }
    for (const one of found) {
      if (one.from === 'boss') this.treasure.push(one);
      this.events.push({ type: 'found', seat, ...one });
    }
  }

  /** The room tells of each hit more than once. */
  private hearOfHits({ hits: { last, dealt } }: RoomUpdate): void {
    const news = last - (this.lastHit ??= last);
    if (news <= 0) return;
    this.lastHit = last;
    for (const { seat, target, damage } of dealt.slice(-news)) {
      if (seat !== this.seat) continue;
      const monster = monsterIn(target);
      // This comes before the news that the monster is gone.
      const beast = this.wild.figures.find(({ id }) => id === monster);
      if (monster !== undefined && !(beast && this.roams)) continue;
      this.events.push({ type: 'dealt', seat, target, damage, at: beast && { ...toArena(this.home, beast), y: beast.y } });
    }
  }

  /** Finds out what has happened since the last update. */
  private compare(before: RoomUpdate, { time, outcome, phase, lastBreak, fighters, spells, hunt }: RoomUpdate): void {
    const [now, then] = this.roams ? [hunt.spells, before.hunt.spells] : [spells, before.spells];
    for (const { id, kind, seat, dealt } of now) {
      const known = then.find((spell) => spell.id === id);
      if (!known) this.events.push({ type: 'spell', seat, kind });
      if (dealt > (known?.dealt ?? 0)) this.events.push({ type: 'struck', seat, kind, dealt });
    }
    // Out in the world, this computer is the first to know about its own player.
    const down = [...fighters.entries()].filter(
      ([seat, { health }]) => health === 0 && before.fighters[seat]!.health > 0 && !(this.roams && seat === this.seat),
    );
    for (const [seat] of down) this.events.push({ type: 'down', seat });
    for (const [seat, { build, playedBy }] of fighters.entries()) {
      const then = before.fighters[seat]!;
      const isSame = playedBy === 'person' && then.playedBy === 'person' && this.nameIn(seat) === this.nameIn(seat, before);
      if (seat === this.seat || !isSame || build.level !== then.build.level + 1) continue;
      this.events.push({ type: 'leveled', seat, level: build.level });
    }
    if (before.outcome !== 'fighting') return;
    if (phase !== before.phase) {
      this.reelsUntil = -Infinity;
      this.events.push({ type: 'phase', phase });
    }
    if (outcome === 'won' || outcome === 'lost') this.events.push({ type: outcome });
    const isWinner = outcome === 'won' && this.wants === this.round && !this.practice && fighters[this.seat]!.playedBy !== 'standIn';
    if (isWinner) this.haul?.won(this.hero, roleIn(this.seat), this.boss);
    if (isWinner && noteWin(this.hero, this.boss)) this.events.push({ type: 'mastered', seat: this.seat, boss: this.boss });
    if (lastBreak && lastBreak.id !== before.lastBreak?.id) {
      const { seat, target, damage } = lastBreak;
      this.broke = { time, seat, target, damage };
    }
    for (const [seat, { health }] of fighters.entries()) {
      const had = before.fighters[seat]!.health;
      if (had === 0 && health > 0) this.events.push({ type: 'revived', seat });
    }
  }

  private nameIn(seat: number, update = this.room): string | undefined {
    return update?.members.find((member) => member.seat === seat)?.id;
  }

  /** This is a new room, which knows nothing of what went on in the old one. */
  private startOver(): void {
    // Whoever was in the fight goes on in the next one.
    this.wants = !this.roams && this.wants > 0 && this.wants >= this.round ? 1 : 0;
    this.round = 0;
    this.earned = undefined;
    this.lastHit = undefined;
    this.forgetAttacks();
    this.figures.clear();
    this.wild = new Beasts();
    this.ping = undefined;
    this.watching = false;
    this.clock = new SharedClock();
    this.turning = new Playback();
  }

  private beginRound(round: number): void {
    this.round = round;
    // Whoever is elsewhere in the world is brought to the island.
    const comes = this.roams && this.wants >= round;
    this.wants = Math.min(this.wants, round);
    this.roams &&= !comes;
    this.hurry = false;
    this.forgetAttacks();
    this.reports = [];
    this.tally = emptyTally();
    this.events.push({ type: 'began' });
    if (!comes) return;
    this.watching = false;
    this.gained = 0;
    this.treasure = [];
    if (isInArena(this.player.position) && inPlay(this.player)) this.player.position.y = Math.max(0, this.player.position.y);
    else this.goToStart();
    dress(this.player, this.stats);
    // Everyone begins a fight with an empty meter, or nearly so, wherever they come from.
    this.player.charge = this.player.stats.headStart;
  }

  private forgetAttacks(): void {
    this.attacks = [];
    this.strikes = [];
    Object.assign(this.arena, { holes: [], losses: [], fires: [], stones: [] });
    this.reelsUntil = -Infinity;
    this.stood = [];
    this.lost = 0;
  }

  private hearOfStrikes({ strikes, holes, losses, fires, stones }: RoomUpdate, clock: number): void {
    // All the ground is back for whoever walks away from a fight.
    if (this.roams) return;
    this.strikes = strikes.map((strike) => {
      const known = this.strikes.find(({ id }) => id === strike.id);
      if (!known) return { ...strike, landed: showsAt(strike) < clock };
      const { follows, results, share, q, r } = strike;
      // Nothing is left to share of a rock that somebody has caught.
      if (share && known.share === undefined) {
        const seats = results.flatMap((result, seat) => (result === 'hurt' ? [seat] : []));
        this.events.push({ type: 'shared', kind: strike.kind, seats, share });
      }
      Object.assign(known, { results, share });
      // The one it follows has the last word on where it landed.
      if (follows !== undefined && results[follows]) Object.assign(known, { q, r });
      return known;
    });
    // The room breaks the ground before it knows that the tank has parried, or where a mark ended up.
    this.arena.holes = holes.flatMap((hole) => {
      const strike = this.strikes.find(({ id }) => id === hole.id);
      if (!strike) return [hole];
      const { q, r } = strike;
      return this.isTurned(hole.id) ? [] : [{ ...hole, q, r }];
    });
    this.arena.fires = fires.filter(({ id }) => !this.isTurned(id));
    Object.assign(this.arena, { losses, stones });
  }

  /** Whether the tank stood up to a big attack, as far as this player knows. */
  private isTurned(strike: number): boolean {
    const { kind, result } = this.attacks.find(({ id, target }) => id === strike && target === TANK) ?? {};
    return kind !== undefined && result !== undefined && isOpening(kind, result);
  }

  private hearOfAttacks(ordinary: Attack[], clock: number): void {
    this.attacks = [...ordinary, ...this.strikes.flatMap(attacksOf)].map((attack) => {
      const { id, target, landsAt, result } = attack;
      const known = this.attacks.find((one) => one.id === id && one.target === target);
      if (known) {
        known.result ??= result;
        return known;
      }
      // The Warden leaves a player alone who is in a menu.
      const canBeReady = !this.away && landsAt - clock >= LEAST_WARNING;
      if (this.isOnMe(attack) && !canBeReady) this.avoid(attack);
      return attack;
    });
  }

  /** `learnedAt` is the level this player had when they learned something, if they did. */
  private hearOfBeasts({ hunt, time }: RoomUpdate, clock: number, learnedAt?: number): void {
    const losses = this.wild.hear(hunt, time, clock);
    if (!this.roams) return;
    for (const loss of losses) {
      const isNear = learnedAt !== undefined && apart(this.place, loss.at) <= tuning.levels.near;
      const experience = isNear ? fromMonster(learnedAt, loss.level) : 0;
      if (experience > 0) this.haul?.slain(this.hero, roleIn(this.seat), { level: loss.level, ...loss.at }, this.time);
      this.events.push({ type: 'slain', ...loss, experience, at: { ...loss.at, ...toArena(this.home, loss.at) } });
    }
    for (const attack of this.wild.fresh) {
      if (this.isAtMe(attack) && attack.landsAt - clock < LEAST_WARNING) this.avoid(attack);
    }
    for (const attack of this.wild.attacks) if (this.away && this.isAtMe(attack)) this.avoid(attack);
  }

  /** The same as `isOnMe`, for small monsters. */
  private isAtMe({ target, result }: Attack): boolean {
    return this.roams && target === this.seat && !result;
  }

  private hearOfTeam({ members, fighters, outcome }: RoomUpdate, clock: number): void {
    for (const [seat, fighter] of fighters.entries()) {
      // Before a fight, only those who are ready for it are on the island.
      if (fighter.playedBy === 'standIn' && (outcome === 'waiting' || (this.roams && outcome !== 'fighting'))) {
        this.figures.delete(seat);
        continue;
      }
      let teammate = this.figures.get(seat);
      if (!teammate) this.figures.set(seat, (teammate = new Teammate(seat, fighter)));
      const name = members.find((member) => member.seat === seat)?.name ?? '';
      teammate.hear(name, fighter, clock);
    }
    this.team = [...this.figures.values()]
      .map(({ figure }) => figure)
      .filter(({ seat }) => seat !== this.seat)
      .sort((a, b) => a.seat - b.seat);
  }

  private hearOfPings({ members }: RoomUpdate, clock: number): void {
    for (const { id, seat, ping } of members) {
      if (id === this.id || !ping || this.pinged.get(seat) === ping.time) continue;
      this.pinged.set(seat, ping.time);
      if (isFresh(ping, clock)) this.events.push({ type: 'pinged', seat, ping });
    }
  }

  private isOnMe({ target, result }: Attack): boolean {
    return target === this.seat && !result && this.wants === this.round && !this.watching;
  }

  /** Moves the player up to the present, one step at a time. */
  private walk(present: number, act: (() => Actions) | undefined): void {
    if (Math.abs(present - this.time) > LONG_STALL) this.time = present - 1;
    if (this.watching) this.time = present;
    this.arena.time = this.time;
    const teammates = this.standingTeammates();
    const beasts = this.roams ? this.around() : [];
    dress(this.player, this.stats);

    while (this.time < present) {
      this.time += 1;
      this.arena.time = this.time;
      const { player, time, arena, heading, fighting, power, isShielded: shielded, isFreed: freed } = this;
      this.before = { ...player.position };
      const attacks = this.attacks.filter((attack) => this.isOnMe(attack));
      for (const attack of attacks) if (attack.landsAt < time) this.avoid(attack);

      const actions = act?.() ?? standStill(player.facing);
      if (this.roams) {
        const mine = this.wild.attacks.filter((attack) => this.isAtMe(attack));
        for (const attack of mine) if (attack.landsAt < time) this.avoid(attack);
        const wilds = { time, beasts, attacks: mine, engaged: this.engaged };
        // A key that answers an offer does not also cast something.
        const asked = this.hunting ? actions : { ...actions, special: undefined };
        const wasUp = player.health > 0;
        for (const event of stepTraveler(player, asked, this.trail, teammates, this.home, wilds)) this.note(event);
        if (wasUp && player.health === 0) this.events.push({ type: 'down', seat: this.seat });
        const place = toWorld(this.home, player.position);
        // In front of a boss, the keys are for the challenge until a monster comes.
        const isBusy = this.engaged || (!bossNear(place) && this.wild.near(place, HUNT_WITHIN).length > 0);
        if (isBusy) this.huntedAt = time;
        const isHome = apart(place, LANDMARKS.village) < LANDMARKS.village.radius;
        const isFar = BOSSES.every((boss) => apart(place, SITES[boss]) > PRACTICE_WITHIN);
        if (isBusy || isHome || isFar) this.practice = false;
        continue;
      }
      const around = { time, arena, heading, attacks, teammates, fighting, power, shielded, freed };
      for (const event of stepPlayer(player, actions, around)) this.note(event);
    }
  }

  /** The others who can be bumped into, sheltered behind or healed, where this player sees them. */
  private standingTeammates(): Mate[] {
    return this.team
      .filter(({ health, away, state }) => !away && inPlay({ ...state, health }))
      .map(({ state, at, stats }) => ({ ...state, position: at, stats }));
  }

  /** Whether no hand holds this player any more. The room has to hear first that one did. */
  private get isFreed(): boolean {
    const isNews = this.reports.some(({ report }) => report.type === 'answer' && report.kind === 'grasp');
    return !isNews && !this.arena.standingStones.some(({ holds }) => holds === this.seat);
  }

  /** Settles an attack that this player never got to see. */
  private avoid(attack: ShownAttack): void {
    attack.result = 'avoided';
    this.note({ type: 'avoided', attack });
  }

  private note(event: PlayerEvent): void {
    this.events.push({ ...event, seat: this.seat });
    const report = this.roams ? wildReport(event, this.home) : reportOf(event);
    if (report) this.report(report);
    if (event.type !== 'parried' && event.type !== 'blocked' && event.type !== 'hurt') return;
    const { attack } = event;
    const { kind } = attack;
    (attack as ShownAttack).ended = true;
    if (kind !== 'swipe' && kind !== 'rock') {
      // The room says the same a moment later.
      if (isOpening(kind, event.type) && this.seat === TANK) this.reelsUntil = this.time + steps(this.player.stats.reeling);
      return;
    }
    if (event.type === 'blocked') return;
    this.tally[kind].total += 1;
    if (event.type === 'parried') this.tally[kind].parried += 1;
  }

  private report(report: Report): void {
    this.lastReport += 1;
    this.reports.push({ number: this.lastReport, report });
    if (this.reports.length > MOST_REPORTS) this.reports.shift();
  }

  private goToStart(): void {
    this.player = createPlayer(startingPlace(this.seat), roleIn(this.seat), this.stats);
    this.before = this.player.position;
    this.events.push({ type: 'returned', seat: this.seat });
  }

  /** Carries on where the stand-in is now. */
  private takeOver(): void {
    const { state, health } = this.room!.fighters[this.seat]!;
    this.goToStart();
    Object.assign(this.player, structuredClone(state), { health });
    this.before = this.player.position;
    this.watching = false;
    // Nobody can be ready for a hit that lands right after.
    for (const attack of this.attacks) {
      if (this.isOnMe(attack) && attack.landsAt - this.time < LEAST_WARNING) this.avoid(attack);
    }
  }

  /** Works out what to draw at one moment on the shared clock. */
  private look(clock: number): void {
    const turn = this.turning.at(clock);
    if (turn) this.heading = mixAngle(turn.from, turn.to, turn.portion);
    this.wild.show(clock);

    for (const [seat, teammate] of this.figures) {
      const { attacked, usedSkill, usedSecond } = teammate.show(clock);
      if (seat === this.seat && !this.watching) continue;
      if (attacked) this.showAttack(teammate.figure);
      if (usedSkill) this.showSkill(teammate.figure);
      if (usedSecond) this.showSecond(teammate.figure);
    }
    const standIn = this.watching && this.figures.get(this.seat)?.figure;
    this.me = standIn || this.lookAtMyself(clamp01(clock - this.time));

    this.showStrikes();
    this.showGround();
    for (const attack of this.roams ? this.wild.attacks : this.attacks) this.showEnd(attack);
    const reeling = isReeling(this, this.me.time);
    if (reeling && !this.wasReeling) this.events.push({ type: 'reeling' });
    this.wasReeling = reeling;

    // It shows together with the blow, and others are drawn a little in the past.
    const { broke } = this;
    const breaker = broke && [this.me, ...this.team].find(({ seat }) => seat === broke.seat);
    if (!broke || (breaker && breaker.time < broke.time)) return;
    const { seat, target, damage } = broke;
    this.events.push({ type: 'broke', seat, target, damage });
    this.broke = undefined;
  }

  /** Works out what a teammate's attack hits from where they are drawn. */
  private showAttack({ seat, stats, state: { position, facing } }: Figure): void {
    const { field } = this;
    const ahead = field.ahead(position, facing, stats.reach);
    const target = this.roams || this.room?.outcome === 'fighting' ? ahead[0] : undefined;
    const behind = stats.behind > 0 && target !== undefined && field.isBehind(position, target);
    this.events.push({ type: 'attacked', seat, ...(target !== undefined && { target }), behind });
  }

  private showSkill({ seat, stats, state: { position, facing } }: Figure): void {
    const { field } = this;
    const role = roleIn(seat);
    const targets = skillTargets({ role, stats }, position, facing, field) ?? [];
    const behind = role === 'dps' && targets[0] !== undefined && field.isBehind(position, targets[0]);
    this.events.push({ type: 'skill', seat, targets, behind, spot: position });
  }

  private showSecond({ seat, stats, state: { position, facing } }: Figure): void {
    const targets = secondTargets({ role: roleIn(seat), stats }, position, facing, this.field) ?? [];
    this.events.push({ type: 'second', seat, targets });
  }

  /** `portion` is how far the moment to draw is between the last two steps. */
  private lookAtMyself(portion: number): Figure {
    const { seat, name, player, before, time } = this;
    const { position, health, guard, attackCooldown, skillCooldown, secondCooldown, stats } = player;
    const { interval, skillWait, secondWait } = stats;
    const since = (left: number, wait: number, pace = 1) =>
      left > 0 ? Math.max(0, steps(wait) - left - pace * (1 - portion)) * STEP : Infinity;
    return {
      seat,
      name,
      stats,
      health,
      guard,
      revival: this.room?.fighters[seat]?.revival ?? 0,
      away: false,
      standIn: false,
      state: player,
      at: alongTheWay(before, position, portion),
      time: time - 1 + portion,
      sinceAttack: since(attackCooldown, interval, paceOf(player)),
      sinceSkill: since(skillCooldown, skillWait),
      sinceSecond: since(secondCooldown, secondWait),
    };
  }

  /** Moves the Shockmarks and the Grasp along with their players, and shows what has just landed. */
  private showStrikes(): void {
    for (const strike of this.strikes) {
      const { kind, follows, landsAt } = strike;
      if (follows !== undefined && this.time < landsAt) {
        const figure = [this.me, ...this.team].find(({ seat }) => seat === follows);
        if (figure) follow(strike, { ...figure.state, position: figure.at, health: figure.health }, this.time);
      }
      if (!strike.landed && this.me.time >= showsAt(strike)) {
        strike.landed = true;
        this.events.push({ type: 'landed', kind, at: middleOf(strike) });
      }
    }
  }

  /** Tells of the stones that have come up or gone, and of the ground that has fallen for good. */
  private showGround(): void {
    const { stones, losses, standingStones: standing } = this.arena;
    const isIn = (list: Stone[], stone: Stone) => list.some(({ id }) => id === stone.id);
    const isNews = (at: number) => this.time - at <= OLD_NEWS;
    for (const stone of standing) {
      if (isIn(this.stood, stone) || !isNews(stone.risesAt)) continue;
      this.events.push({ type: 'rose', kind: stone.kind, at: middleOf(stone) });
    }
    for (const stone of this.stood) {
      if (isIn(standing, stone)) continue;
      const broken = stones.some(({ id, health }) => id === stone.id && health === 0);
      this.events.push({ type: 'gone', kind: stone.kind, at: middleOf(stone), broken });
    }
    this.stood = standing;

    const fallen = losses.filter(({ fallsAt }) => fallsAt <= this.time);
    for (const { fallsAt, ...part } of fallen.slice(this.lost)) {
      if (isNews(fallsAt)) this.events.push({ type: 'split', ...part });
    }
    this.lost = fallen.length;
  }

  /** Shows how an attack ended at the moment its target is drawn at that point. */
  private showEnd(attack: ShownAttack): void {
    const { target: seat, kind, result, landsAt, by } = attack;
    const figure = [this.me, ...this.team].find((one) => one.seat === seat);
    if (!figure || !result) return;
    if (!attack.ended && hasArrived(attack, figure.at, figure.time)) {
      attack.ended = true;
      if (result === 'parried' || result === 'blocked') {
        this.events.push({ type: result, attack, seat });
      }
      if (result === 'hurt') this.events.push({ type: 'hurt', attack, early: false, seat });
    }
    const returnsAt = landsAt + steps(kind === 'sling' ? tuning.hunt.slinger.returnTime : tuning.warden.rock.returnTime);
    if ((kind === 'rock' || kind === 'sling') && result === 'parried' && !attack.returned && figure.time >= returnsAt) {
      attack.returned = true;
      this.events.push({ type: 'rockReturned', seat, by });
    }
  }
}
