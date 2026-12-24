import { startingPlace } from '../sim/arena';
import { Fight, type Fighter } from '../sim/fight';
import { createPlayer } from '../sim/player';
import { createWarden } from '../sim/warden';
import { steps, tuning } from '../tuning';
import {
  cleanName,
  packRoomUpdate,
  type PlayerUpdate,
  readPlayerUpdate,
  type RoomUpdate,
  toMs,
  toSteps,
} from './messages';

/** One person in the room, whether or not they are fighting. */
interface Member extends Fighter {
  readonly id: string;
  name: string;
  /** The last round they asked to fight in, and whether they want to start it without the others. */
  wants: number;
  hurry: boolean;
  /** The step at which their own computer had them in their current state. */
  time: number;
  /** The number of the last report that arrived. */
  heard: number;
  /** When their last message was sent, on their clock, and when it came, on this one. */
  echo: number;
  cameAt: number;
  /** When they were last known to be connected. A page in the background can be silent for long. */
  seenAt: number;
}

const { teamSize, cutOffAfter, goneAfter } = tuning.online;
/** When the computer that runs a room has been asleep, no more than this gets played through. */
const MOST_CATCH_UP = steps(10);

/**
 * Up to four players and the fight they share. It runs on the server, or on
 * the computer of one of the players. Round after round, a new fight starts as
 * soon as everybody has asked for it, or somebody who has will not wait.
 */
export class Room {
  private id: number;
  /** The round being fought, or the last one that was. */
  private round = 0;
  private fight: Fight;
  private readonly members: Member[] = [];

  constructor(
    /** When the shared clock was at step 0, in ms on this computer's clock. */
    private readonly began: number,
    private readonly random: () => number,
  ) {
    this.id = 1 + Math.floor(random() * 2 ** 32);
    this.fight = this.nextFight(0, []);
  }

  /** Carries on where another computer left off. Its last update came `ago` ms before `now`. */
  static resume(update: RoomUpdate, ago: number, now: number, random: () => number): Room {
    const room = new Room(now - ago - toMs(update.time), random);
    room.id = update.room;
    room.round = update.round;
    for (const { state, ...rest } of update.members) {
      room.members.push({ ...rest, ...state, hurry: false, cameAt: now, seenAt: now });
    }
    const { round, outcome, duration, attacks } = update;
    const fighters = room.members.filter(({ wants }) => wants >= round);
    room.fight = room.nextFight(Math.floor(update.time), round > 0 ? fighters : []);
    const { fight } = room;
    Object.assign(fight, { outcome, duration });
    Object.assign(fight.warden, update.warden, {
      attacks,
      // Leaves out some numbers, in case the other computer used them after its last update.
      nextAttackId: 100 + Math.max(0, ...attacks.map(({ id }) => id)),
    });
    return room;
  }

  get empty(): boolean {
    return this.members.length === 0;
  }

  /** Takes in a message from a player. Anyone new gets a seat, if there is one. */
  receive(id: string, message: unknown, now: number): void {
    const update = readPlayerUpdate(message);
    if (!update) return;
    const member = this.members.find((one) => one.id === id) ?? this.seat(id, now);
    if (!member || update.sentAt < member.echo) return;

    member.name = cleanName(update.name) || `Player ${member.seat + 1}`;
    member.away = update.away;
    member.cutOff = false;
    member.echo = update.sentAt;
    member.cameAt = member.seenAt = now;
    // Someone who has not heard from this room yet does not know its clock and its rounds.
    if (update.room !== this.id) return;
    member.hurry = update.hurry;
    member.time = Math.min(update.time, this.clock(now));
    Object.assign(member, update.state);
    this.letIn(member, update.wants);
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
    const member = members.find((one) => one.id === id);
    if (!member) return;
    remove(members, member);
    remove(fight.fighters, member);
    // A fight that everyone has left is called off.
    if (fight.outcome === 'fighting' && fight.fighters.length === 0) {
      this.fight = this.nextFight(fight.time, []);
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
    if (ready.length > 0 && agreed && this.fight.outcome !== 'fighting') this.beginRound();

    const { fight } = this;
    const present = Math.floor(this.clock(now));
    fight.time = Math.max(fight.time, present - MOST_CATCH_UP);
    while (fight.time < present) fight.step();
  }

  /** The message that tells everyone everything. */
  update(now: number): object {
    const { id: room, round, fight, members } = this;
    const { outcome, duration, warden } = fight;
    return packRoomUpdate({
      room,
      time: this.clock(now),
      round,
      outcome,
      duration,
      warden: { health: warden.health, fullHealth: warden.fullHealth, heading: warden.heading },
      attacks: warden.attacks,
      members: members.map((member) => ({
        id: member.id,
        name: member.name,
        seat: member.seat,
        wants: member.wants,
        away: member.away,
        cutOff: member.cutOff,
        health: member.health,
        heard: member.heard,
        echo: member.echo,
        held: now - member.cameAt,
        time: member.time,
        state: member,
      })),
    });
  }

  private clock(now: number): number {
    return toSteps(now - this.began);
  }

  /** Finds a place for someone new. When the team is full, they take over from a player who is cut off. */
  private seat(id: string, now: number): Member | undefined {
    const { members } = this;
    if (members.length >= teamSize) {
      const quietest = [...members].sort((a, b) => a.cameAt - b.cameAt)[0]!;
      if (!quietest.cutOff) return undefined;
      this.leave(quietest.id);
    }
    const seat = Array.from({ length: teamSize }, (_, index) => index).find((index) =>
      members.every((other) => other.seat !== index),
    )!;
    const member: Member = {
      ...createPlayer(startingPlace(seat)),
      id,
      name: '',
      seat,
      wants: 0,
      hurry: false,
      away: true,
      cutOff: false,
      time: this.clock(now),
      heard: 0,
      echo: 0,
      cameAt: now,
      seenAt: now,
    };
    members.push(member);
    return member;
  }

  /** Signs a member up for the next round, or lets them join the fight that is on. */
  private letIn(member: Member, wants: number): void {
    const { round, fight } = this;
    const fighting = fight.outcome === 'fighting';
    const asked = Math.min(wants, fighting ? round : round + 1);
    if (asked <= member.wants) return;
    member.wants = asked;
    member.health = tuning.health;
    if (!fighting || asked < round) return;

    fight.fighters.push(member);
    const { warden } = fight;
    const more = wardenHealth(fight.fighters.length) - warden.fullHealth;
    if (more <= 0) return;
    warden.fullHealth += more;
    warden.health += more;
  }

  private hear(member: Member, { round, reports }: PlayerUpdate): void {
    const fighting = round === this.round && this.fight.fighters.includes(member);
    for (const { number, report } of reports) {
      if (number <= member.heard) continue;
      member.heard = number;
      if (fighting) this.fight.settle(member, report);
    }
  }

  private beginRound(): void {
    this.round += 1;
    const fighters = this.members.filter(({ wants }) => wants === this.round);
    for (const fighter of fighters) fighter.health = tuning.health;
    this.fight = this.nextFight(this.fight.time, fighters);
    this.fight.outcome = 'fighting';
  }

  private nextFight(time: number, fighters: Member[]): Fight {
    const warden = createWarden(wardenHealth(fighters.length), startingPlace(0), this.random);
    return new Fight(time, warden, fighters);
  }
}

/** The Warden gets stronger with the team, and with everyone who joins it later. */
const wardenHealth = (players: number) => tuning.untilRoles.wardenHealth * Math.max(1, players);

function remove<T>(group: T[], one: T): void {
  const place = group.indexOf(one);
  if (place >= 0) group.splice(place, 1);
}
