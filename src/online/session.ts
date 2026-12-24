import { clamp01, mixAngle, type Place } from '../math';
import { createArena, type Hole, type Point, startingPlace, worldToGrid } from '../sim/arena';
import { type PlayerEvent, reaches, spotOf, stepPlayer } from '../sim/combat';
import { type Circle, costOf, middleOf, type Report, reportOf } from '../sim/fight';
import {
  type Actions,
  createPlayer,
  type Player,
  type PlayerState,
  standStill,
} from '../sim/player';
import { fullHealth, ROLES, roleIn, TEAM_SIZE } from '../sim/roles';
import {
  type Attack,
  isBehind,
  isReeling,
  nextBigAttack,
  type Strike,
  type StrikeKind,
  strikeOn,
} from '../sim/warden';
import { STEP, steps, tuning } from '../tuning';
import type { Line } from './line';
import {
  type MemberUpdate,
  MOST_REPORTS,
  type NumberedReport,
  Pace,
  packPlayerUpdate,
  readRoomUpdate,
  type RolePick,
  type RoomUpdate,
} from './messages';
import { Playback } from './playback';
import { SharedClock } from './shared-clock';
import { alongTheWay, type Figure, Teammate } from './teammate';

/** Something for the screen to show. `seat` is the player it is about. */
export type SessionEvent =
  | (PlayerEvent & { seat: number })
  | { type: 'rockReturned'; seat: number }
  /** What a Breaker did to the Warden. */
  | { type: 'broke'; seat: number; damage: number }
  /** A big attack hit the ground. */
  | { type: 'landed'; kind: StrikeKind; at: Point }
  /** The tank has parried a Slam. */
  | { type: 'reeling' }
  | { type: 'down'; seat: number }
  | { type: 'revived'; seat: number }
  | { type: 'began' }
  | { type: 'won' }
  | { type: 'lost' };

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
/** After a stall longer than this many steps, the time in between is skipped. */
const LONG_STALL = steps(0.25);
/** An attack that lag hides for longer than this does nothing, because nobody could be ready for it. */
const LEAST_WARNING = steps(tuning.warden.warning / 2);

/** The role of someone who has not picked one. */
const FIRST_SEAT = ROLES.indexOf('dps');
const TANK = ROLES.indexOf('tank');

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

  private readonly arena = createArena();
  private readonly pace = new Pace();
  private clock = new SharedClock();
  private heardAt = -Infinity;
  private quiet = false;

  private pick: RolePick = { number: 0, seat: FIRST_SEAT };
  private round = 0;
  /** A stand-in plays for this player, who can only watch until they enter the fight again. */
  watching = false;
  /** The last step this player took on the shared clock, and where they were before it. */
  private time = 0;
  private before: Place = this.player.position;
  private reports: NumberedReport[] = [];
  private lastReport = 0;

  /** Everyone on the island by their seat. This player is only drawn from here while they watch a stand-in. */
  private readonly figures = new Map<number, Teammate>();
  private turning = new Playback<number>();
  private events: SessionEvent[] = [];
  /** A Breaker that is still to be shown, and the step on which the room told of it. */
  private broke: { time: number; seat: number; damage: number } | undefined;
  private wasReeling = false;

  constructor(
    /** What the room knows this player by. */
    readonly id: string,
    private readonly line: Line,
  ) {
    line.onMessage = (message, now) => this.receive(message, now);
    this.me = this.lookAtMyself(0);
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

  /** How many cracks the Warden has. */
  get cracks(): number {
    return this.room?.warden.cracks ?? 0;
  }

  /** The healer's circles on the ground. */
  get circles(): Circle[] {
    return this.room?.circles ?? [];
  }

  /** The ground that has fallen or is about to. */
  get holes(): Hole[] {
    return this.arena.holes;
  }

  /** The next big attack, and how many seconds it is until its tiles turn red. */
  get nextBigAttack(): { kind: StrikeKind; seconds: number } | undefined {
    const { room, me, fighting } = this;
    if (!room || !fighting) return undefined;
    const next = nextBigAttack(tuning.phase.bigAttacks, room.duration + me.time - room.time);
    return next && { kind: next.kind, seconds: next.wait * STEP };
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
    const { player, fighting } = this;
    const { role, skillCooldown, health, respawnLeft } = player;
    const ready = role === 'healer' && skillCooldown === 0 && health > 0 && respawnLeft === 0;
    if (!fighting || !ready) return undefined;
    return spotOf(player.position, actions, this.standingTeammates(), this.holes);
  }

  /** Asks for a role. The room gives it if nobody else needs it. */
  pickRole(seat: number): void {
    this.pick = { number: this.pick.number + 1, seat };
    if (this.room || seat === this.seat) return;
    this.seat = seat;
    this.goToStart();
  }

  /** Puts the player on the island, in the fight that is on or ready for the next one. */
  enter(): void {
    this.away = false;
    const fighting = this.room?.outcome === 'fighting';
    const asked = fighting ? this.round : this.round + 1;
    const isNew = asked > this.wants;
    this.wants = Math.max(this.wants, asked);
    if (fighting && this.watching) this.takeOver();
    else if (isNew) this.goToStart();
    this.watching = false;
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
    const { name, pick, round, wants, hurry, time, player: state, reports } = this;
    const room = this.room?.room ?? 0;
    // Without word from the room, this player cannot know what goes on, so a stand-in had better play.
    const away = this.away || this.quiet;
    const update = { name, pick, room, round, wants, hurry, away, sentAt: now, time, state, reports };
    this.line.send(packPlayerUpdate(update), now);
  }

  private receive(message: unknown, now: number): void {
    const update = readRoomUpdate(message);
    if (!update) return;
    if (this.room && update.room !== this.room.room) this.startOver();
    else if (this.room && update.time < this.room.time) return;

    const before = this.room;
    const wasSilent = now - this.heardAt > SILENCE;
    this.room = update;
    this.heardAt = now;
    const mine = update.members.find(({ id }) => id === this.id);
    if (!mine) return;

    this.clock.measure(now, update.time, now - mine.echo - mine.held);
    const clock = this.clock.read(now) ?? update.time;
    // Two players can swap roles, and the room can say no to a pick.
    if (mine.picked >= this.pick.number) this.pick.seat = mine.seat;
    if (mine.seat !== this.seat) {
      this.seat = mine.seat;
      this.goToStart();
    }
    if (update.round !== this.round) this.beginRound(update.round);
    else if (before) this.compare(before, update);

    this.reports = this.reports.filter(({ number }) => number > mine.heard);
    // What the room has not heard of yet still counts here.
    const lost = this.reports.reduce((sum, { report }) => sum + costOf(report), 0);
    const { health, playedBy } = update.fighters[this.seat]!;
    const ready = this.wants > this.round;
    this.player.health = ready ? fullHealth(this.seat) : Math.max(0, health - lost);

    this.turning.add(update.time, update.warden.heading, clock);
    this.reelsUntil = Math.max(this.reelsUntil, update.warden.reelsUntil ?? -Infinity);
    this.hearOfStrikes(update, clock);
    this.hearOfAttacks(update.attacks, clock);
    this.hearOfTeam(update, clock);

    if (playedBy !== 'standIn' || update.outcome === 'waiting') this.watching = false;
    else if (this.away || this.wants < this.round) this.watching = true;
    else if (wasSilent) this.takeOver();
  }

  /** Finds out what has happened since the last update. */
  private compare(before: RoomUpdate, { time, outcome, lastBreak, fighters }: RoomUpdate): void {
    if (before.outcome !== 'fighting') return;
    if (outcome === 'won' || outcome === 'lost') this.events.push({ type: outcome });
    if (lastBreak && lastBreak.id !== before.lastBreak?.id) {
      this.broke = { time, seat: lastBreak.seat, damage: lastBreak.damage };
    }
    for (const [seat, { health }] of fighters.entries()) {
      const had = before.fighters[seat]!.health;
      if (had > 0 && health === 0) this.events.push({ type: 'down', seat });
      if (had === 0 && health > 0) this.events.push({ type: 'revived', seat });
    }
  }

  /** This is a new room, which knows nothing of what went on in the old one. */
  private startOver(): void {
    // Whoever was in the fight goes on in the next one.
    this.wants = this.wants > 0 && this.wants >= this.round ? 1 : 0;
    this.round = 0;
    this.forgetAttacks();
    this.figures.clear();
    this.watching = false;
    this.clock = new SharedClock();
    this.turning = new Playback();
  }

  private beginRound(round: number): void {
    this.round = round;
    this.wants = Math.min(this.wants, round);
    this.hurry = false;
    this.forgetAttacks();
    this.reports = [];
    this.tally = emptyTally();
    this.events.push({ type: 'began' });
  }

  private forgetAttacks(): void {
    this.attacks = [];
    this.strikes = [];
    this.arena.holes = [];
    this.reelsUntil = -Infinity;
  }

  private hearOfStrikes({ strikes, holes }: RoomUpdate, clock: number): void {
    this.strikes = strikes.map((strike) => {
      const known = this.strikes.find(({ id }) => id === strike.id);
      if (!known) return { ...strike, landed: strike.landsAt < clock };
      const { follows, results, q, r } = strike;
      known.results = results;
      // The one it follows has the last word on where it landed.
      if (follows !== undefined && results[follows]) Object.assign(known, { q, r });
      return known;
    });
    // The room breaks the ground before it knows that the tank has parried, or where a mark ended up.
    this.arena.holes = holes.flatMap((hole) => {
      const strike = this.strikes.find(({ id }) => id === hole.id);
      if (!strike) return [hole];
      const { kind, q, r } = strike;
      const onTank = this.attacks.find(({ id, target }) => id === hole.id && target === TANK);
      return kind === 'slam' && onTank?.result === 'parried' ? [] : [{ ...hole, q, r }];
    });
  }

  private hearOfAttacks(ordinary: Attack[], clock: number): void {
    const big = this.strikes.flatMap((strike) => ROLES.map((_, seat) => strikeOn(strike, seat)));
    this.attacks = [...ordinary, ...big].map((attack) => {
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

  private hearOfTeam({ members, fighters, outcome }: RoomUpdate, clock: number): void {
    for (const [seat, fighter] of fighters.entries()) {
      // Before a fight, only those who are ready for it are on the island.
      if (fighter.playedBy === 'standIn' && outcome === 'waiting') {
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

  private isOnMe({ target, result }: Attack): boolean {
    return target === this.seat && !result && this.wants === this.round && !this.watching;
  }

  /** Moves the player up to the present, one step at a time. */
  private walk(present: number, act: (() => Actions) | undefined): void {
    if (Math.abs(present - this.time) > LONG_STALL) this.time = present - 1;
    if (this.watching) this.time = present;
    const teammates = this.standingTeammates();

    while (this.time < present) {
      this.time += 1;
      const { player, time, arena, heading, fighting } = this;
      arena.time = time;
      this.before = { ...player.position };
      const attacks = this.attacks.filter((attack) => this.isOnMe(attack));
      for (const attack of attacks) if (attack.landsAt < time) this.avoid(attack);

      const actions = act?.() ?? standStill(player.facing);
      const around = { time, arena, heading, attacks, teammates, fighting };
      for (const event of stepPlayer(player, actions, around)) this.note(event);
    }
  }

  /** The others who can be bumped into, sheltered behind or healed, where this player sees them. */
  private standingTeammates(): PlayerState[] {
    return this.team
      .filter(({ health, away, state }) => health > 0 && !away && state.respawnLeft === 0)
      .map(({ state, at }) => ({ ...state, position: at }));
  }

  /** Settles an attack that this player never got to see. */
  private avoid(attack: ShownAttack): void {
    attack.result = 'avoided';
    this.note({ type: 'avoided', attack });
  }

  private note(event: PlayerEvent): void {
    this.events.push({ ...event, seat: this.seat });
    const report = reportOf(event);
    if (report) this.report(report);
    if (event.type !== 'parried' && event.type !== 'blocked' && event.type !== 'hurt') return;
    const { attack } = event;
    const { kind } = attack;
    (attack as ShownAttack).ended = true;
    if (kind === 'slam' || kind === 'mark') {
      // The room says the same a moment later.
      const isOpening = kind === 'slam' && event.type === 'parried' && this.seat === TANK;
      if (isOpening) this.reelsUntil = this.time + steps(tuning.warden.reeling.duration);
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
    this.player = createPlayer(startingPlace(this.seat), roleIn(this.seat));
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

    for (const [seat, teammate] of this.figures) {
      const { attacked, usedSkill } = teammate.show(clock);
      if (seat === this.seat && !this.watching) continue;
      const { position, facing } = teammate.figure.state;
      const behind = roleIn(seat) === 'dps' && isBehind(position, this.heading);
      const fighting = this.room?.outcome === 'fighting';
      const hit = fighting && reaches(position, facing, tuning.roles[roleIn(seat)].reach);
      if (attacked) this.events.push({ type: 'attacked', seat, hit, behind });
      if (usedSkill) this.events.push({ type: 'skill', seat, behind, spot: position });
    }
    const standIn = this.watching && this.figures.get(this.seat)?.figure;
    this.me = standIn || this.lookAtMyself(clamp01(clock - this.time));

    this.showStrikes();
    for (const attack of this.attacks) this.showEnd(attack);
    const reeling = isReeling(this, this.me.time);
    if (reeling && !this.wasReeling) this.events.push({ type: 'reeling' });
    this.wasReeling = reeling;

    // It shows together with the blow, and others are drawn a little in the past.
    const { broke } = this;
    const breaker = broke && [this.me, ...this.team].find(({ seat }) => seat === broke.seat);
    if (!broke || (breaker && breaker.time < broke.time)) return;
    this.events.push({ type: 'broke', seat: broke.seat, damage: broke.damage });
    this.broke = undefined;
  }

  /** `portion` is how far the moment to draw is between the last two steps. */
  private lookAtMyself(portion: number): Figure {
    const { seat, name, player, before, time } = this;
    const { position, health, attackCooldown, skillCooldown, role } = player;
    const { interval, skillWait } = tuning.roles[role];
    const since = (left: number, wait: number) =>
      left > 0 ? (steps(wait) - left - 1 + portion) * STEP : Infinity;
    return {
      seat,
      name,
      health,
      revival: this.room?.fighters[seat]?.revival ?? 0,
      away: false,
      standIn: false,
      state: player,
      at: alongTheWay(before, position, portion),
      time: time - 1 + portion,
      sinceAttack: since(attackCooldown, interval),
      sinceSkill: since(skillCooldown, skillWait),
    };
  }

  /** Moves the Shockmarks along with their players, and shows what has just landed. */
  private showStrikes(): void {
    for (const strike of this.strikes) {
      const { kind, follows, landsAt } = strike;
      if (this.time < landsAt) {
        const figure = [this.me, ...this.team].find(({ seat }) => seat === follows);
        const canFollow = figure && figure.health > 0 && figure.state.respawnLeft === 0;
        if (canFollow) Object.assign(strike, worldToGrid(figure.at.x, figure.at.z));
      } else if (!strike.landed && this.me.time >= landsAt) {
        strike.landed = true;
        this.events.push({ type: 'landed', kind, at: middleOf(strike) });
      }
    }
  }

  /** Shows how an attack ended at the moment its target is drawn at that point. */
  private showEnd(attack: ShownAttack): void {
    const { target: seat, kind, result, landsAt } = attack;
    const figure = [this.me, ...this.team].find((one) => one.seat === seat);
    if (!figure || !result) return;
    if (!attack.ended && figure.time >= landsAt) {
      attack.ended = true;
      if (result === 'parried' || result === 'blocked') {
        this.events.push({ type: result, attack, seat });
      }
      if (result === 'hurt') this.events.push({ type: 'hurt', attack, early: false, seat });
    }
    const returnsAt = landsAt + steps(tuning.warden.rock.returnTime);
    if (kind === 'rock' && result === 'parried' && !attack.returned && figure.time >= returnsAt) {
      attack.returned = true;
      this.events.push({ type: 'rockReturned', seat });
    }
  }
}
