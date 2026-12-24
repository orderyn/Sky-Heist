import { clamp01, mixAngle, type Place } from '../math';
import { createArena, startingPlace } from '../sim/arena';
import { bladeReachesWarden, type PlayerEvent, stepPlayer } from '../sim/combat';
import { damageOf, type Report, reportOf } from '../sim/fight';
import { type Actions, createPlayer, type Player, standStill } from '../sim/player';
import type { Attack, AttackKind } from '../sim/warden';
import { STEP, steps, tuning } from '../tuning';
import type { Line } from './line';
import {
  type MemberUpdate,
  MOST_REPORTS,
  type NumberedReport,
  Pace,
  packPlayerUpdate,
  readRoomUpdate,
  type RoomUpdate,
} from './messages';
import { Playback } from './playback';
import { SharedClock } from './shared-clock';
import { alongTheWay, type Figure, Teammate } from './teammate';

/** Something for the screen to show. `seat` is the player it is about. */
export type SessionEvent =
  | (PlayerEvent & { seat: number })
  | { type: 'rockReturned'; seat: number }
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

  player: Player = createPlayer(startingPlace(0));
  me: Figure;
  team: Figure[] = [];
  /** The direction the Warden faces. */
  heading = 0;
  attacks: ShownAttack[] = [];
  tally = emptyTally();

  private readonly pace = new Pace();
  private clock = new SharedClock();
  private heardAt = -Infinity;
  private quiet = false;

  private seat = 0;
  private round = 0;
  /** The last step this player took on the shared clock, and where they were before it. */
  private time = 0;
  private before: Place = this.player.position;
  private reports: NumberedReport[] = [];
  private lastReport = 0;

  private readonly teammates = new Map<string, Teammate>();
  private turning = new Playback<number>();
  private events: SessionEvent[] = [];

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
    return room.members.length === tuning.online.teamSize ? 'full' : 'connecting';
  }

  /** Whether this player is in the fight that is on. */
  get fighting(): boolean {
    return this.room?.outcome === 'fighting' && this.wants === this.round && !this.quiet;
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

  /** Puts the player on the island, in the fight that is on or ready for the next one. */
  enter(): void {
    this.away = false;
    const asked = this.room?.outcome === 'fighting' ? this.round : this.round + 1;
    if (asked <= this.wants) return;
    this.wants = asked;
    this.goToStart();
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
    const { name, round, wants, hurry, away, time, player: state, reports } = this;
    const room = this.room?.room ?? 0;
    const update = { name, room, round, wants, hurry, away, sentAt: now, time, state, reports };
    this.line.send(packPlayerUpdate(update), now);
  }

  private receive(message: unknown, now: number): void {
    const update = readRoomUpdate(message);
    if (!update) return;
    if (this.room && update.room !== this.room.room) this.startOver();
    else if (this.room && update.time < this.room.time) return;

    const outcomeBefore = this.room?.outcome;
    this.room = update;
    this.heardAt = now;
    const mine = update.members.find(({ id }) => id === this.id);
    if (!mine) return;

    this.clock.measure(now, update.time, now - mine.echo - mine.held);
    const clock = this.clock.read(now) ?? update.time;
    if (mine.seat !== this.seat) {
      this.seat = mine.seat;
      this.goToStart();
    }
    if (update.round !== this.round) this.beginRound(update.round);
    else if (outcomeBefore === 'fighting' && (update.outcome === 'won' || update.outcome === 'lost')) {
      this.events.push({ type: update.outcome });
    }

    this.reports = this.reports.filter(({ number }) => number > mine.heard);
    // What the room has not heard of yet still counts here.
    const lost = this.reports.reduce((sum, { report }) => sum + damageOf(report), 0);
    const ready = this.wants > this.round;
    this.player.health = ready ? tuning.health : Math.max(0, mine.health - lost);

    this.turning.add(update.time, update.warden.heading, clock);
    this.hearOfAttacks(update.attacks, clock);
    this.hearOfTeam(update, clock);
  }

  /** This is a new room, which knows nothing of what went on in the old one. */
  private startOver(): void {
    // Whoever was in the fight goes on in the next one.
    this.wants = this.wants > 0 && this.wants >= this.round ? 1 : 0;
    this.round = 0;
    this.attacks = [];
    this.teammates.clear();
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

  private hearOfTeam({ members, round }: RoomUpdate, clock: number): void {
    const onIsland = members.filter(
      ({ id, wants }) => id !== this.id && wants >= Math.max(1, round),
    );
    for (const id of this.teammates.keys()) {
      if (!onIsland.some((member) => member.id === id)) this.teammates.delete(id);
    }
    for (const member of onIsland) {
      let teammate = this.teammates.get(member.id);
      if (!teammate) this.teammates.set(member.id, (teammate = new Teammate(member)));
      teammate.hear(member, clock);
    }
    this.team = [...this.teammates.values()].map(({ figure }) => figure);
  }

  private isOnMe({ target, result }: Attack): boolean {
    return target === this.seat && !result && this.wants === this.round;
  }

  /** Moves the player up to the present, one step at a time. */
  private walk(present: number, act: (() => Actions) | undefined): void {
    if (Math.abs(present - this.time) > LONG_STALL) this.time = present - 1;
    const teammates = this.team
      .filter(({ health, away, state }) => health > 0 && !away && state.respawnLeft === 0)
      .map(({ at }) => at);

    while (this.time < present) {
      this.time += 1;
      const { player, time, fighting } = this;
      this.before = { ...player.position };
      const attacks = this.attacks.filter((attack) => this.isOnMe(attack));
      for (const attack of attacks) if (attack.landsAt < time) this.avoid(attack);

      const actions = act?.() ?? standStill(player.facing);
      const around = { time, arena, attacks, teammates, fighting };
      for (const event of stepPlayer(player, actions, around)) this.note(event);
    }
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
    if (event.type !== 'parried' && event.type !== 'hurt') return;
    const { attack } = event;
    (attack as ShownAttack).ended = true;
    this.tally[attack.kind].total += 1;
    if (event.type === 'parried') this.tally[attack.kind].parried += 1;
  }

  private report(report: Report): void {
    this.lastReport += 1;
    this.reports.push({ number: this.lastReport, report });
    if (this.reports.length > MOST_REPORTS) this.reports.shift();
  }

  private goToStart(): void {
    this.player = createPlayer(startingPlace(this.seat));
    this.before = this.player.position;
    this.events.push({ type: 'returned', seat: this.seat });
  }

  /** Works out what to draw at one moment on the shared clock. */
  private look(clock: number): void {
    this.me = this.lookAtMyself(clamp01(clock - this.time));

    for (const teammate of this.teammates.values()) {
      if (!teammate.show(clock)) continue;
      const { seat, state } = teammate.figure;
      const fighting = this.room?.outcome === 'fighting';
      const hit = fighting && bladeReachesWarden(state.position, state.facing);
      this.events.push({ type: 'swing', seat, hit });
    }

    const turn = this.turning.at(clock);
    if (turn) this.heading = mixAngle(turn.from, turn.to, turn.portion);

    for (const attack of this.attacks) this.showEnd(attack);
  }

  /** `portion` is how far the moment to draw is between the last two steps. */
  private lookAtMyself(portion: number): Figure {
    const { seat, name, player, before, time } = this;
    const { position, health, attackCooldown } = player;
    const swungFor = steps(tuning.attack.interval) - attackCooldown - 1 + portion;
    return {
      seat,
      name,
      health,
      away: false,
      state: player,
      at: alongTheWay(before, position, portion),
      time: time - 1 + portion,
      sinceSwing: attackCooldown > 0 ? swungFor * STEP : Infinity,
    };
  }

  /** Shows how an attack ended at the moment its target is drawn at that point. */
  private showEnd(attack: ShownAttack): void {
    const { target: seat, kind, result, landsAt } = attack;
    const figure = [this.me, ...this.team].find((one) => one.seat === seat);
    if (!figure || !result) return;
    if (!attack.ended && figure.time >= landsAt) {
      attack.ended = true;
      if (result === 'parried') this.events.push({ type: 'parried', attack, seat });
      if (result === 'hurt') this.events.push({ type: 'hurt', attack, early: false, seat });
    }
    const returnsAt = landsAt + steps(tuning.warden.rock.returnTime);
    if (kind === 'rock' && result === 'parried' && !attack.returned && figure.time >= returnsAt) {
      attack.returned = true;
      this.events.push({ type: 'rockReturned', seat });
    }
  }
}
