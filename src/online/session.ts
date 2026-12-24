import { clamp01, mixAngle, type Place } from '../math';
import { createArena, type Point, startingPlace } from '../sim/arena';
import { type PlayerEvent, reaches, spotOf, stepPlayer } from '../sim/combat';
import { type Circle, costOf, type Report, reportOf } from '../sim/fight';
import {
  type Actions,
  createPlayer,
  type Player,
  type PlayerState,
  standStill,
} from '../sim/player';
import { fullHealth, ROLES, roleIn, TEAM_SIZE } from '../sim/roles';
import { type Attack, type AttackKind, isBehind } from '../sim/warden';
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
  | { type: 'down'; seat: number }
  | { type: 'revived'; seat: number }
  | { type: 'began' }
  | { type: 'won' }
  | { type: 'lost' };

/** How this player stands with the room. */
export type Standing = 'connecting' | 'in' | 'full' | 'lost';

export type Tally = Record<AttackKind, { parried: number; total: number }>;

/** An attack, and how much of its end has been shown. */
interface ShownAttack extends Attack {
  ended?: boolean;
  returned?: boolean;
}

/** A room that says nothing for this long is out of reach, in ms. */
const SILENCE = 2000;
/** After a stall longer than this many steps, the time in between is skipped. */
const LONG_STALL = steps(0.25);
/** An attack that lag hides for longer than this does nothing, because nobody could be ready for it. */
const LEAST_WARNING = steps(tuning.warden.warning / 2);

/** The role of someone who has not picked one. */
const FIRST_SEAT = ROLES.indexOf('dps');

const arena = createArena();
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
  attacks: ShownAttack[] = [];
  tally = emptyTally();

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
    return spotOf(player.position, actions, this.standingTeammates());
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
    this.attacks = [];
    this.figures.clear();
    this.watching = false;
    this.clock = new SharedClock();
    this.turning = new Playback();
  }

  private beginRound(round: number): void {
    this.round = round;
    this.wants = Math.min(this.wants, round);
    this.hurry = false;
    this.attacks = [];
    this.reports = [];
    this.tally = emptyTally();
    this.events.push({ type: 'began' });
  }

  private hearOfAttacks(attacks: Attack[], clock: number): void {
    this.attacks = attacks.map((attack) => {
      const known = this.attacks.find(({ id }) => id === attack.id);
      if (known) {
        known.result ??= attack.result;
        return known;
      }
      if (this.isOnMe(attack) && attack.landsAt - clock < LEAST_WARNING) this.avoid(attack);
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
      const { player, time, heading, fighting } = this;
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
    (attack as ShownAttack).ended = true;
    if (event.type === 'blocked') return;
    this.tally[attack.kind].total += 1;
    if (event.type === 'parried') this.tally[attack.kind].parried += 1;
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

    for (const attack of this.attacks) this.showEnd(attack);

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
