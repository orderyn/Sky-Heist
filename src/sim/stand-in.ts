import { radians, steps, tuning } from '../tuning';
import {
  apart,
  gridToWorld,
  isInHole,
  nearest,
  type Point,
  startingPlace,
  type Tile,
  tilesApart,
} from './arena';
import { stepBeside } from './beside';
import { canBeStopped, reaches, shelters } from './combat';
import { type Fight, type Fighter, middleOf, mostHurt } from './fight';
import { findWay, reachFrom } from './paths';
import { type Actions, createPlayer, inPlay, type Player, standStill } from './player';
import { fullHealth, type Role, roleIn } from './roles';
import { type Attack, attacksOn, cellAhead, hits, isRed, isReeling, type Strike } from './warden';

/** Where each role stands: degrees from straight ahead of the Warden, and metres from its body. */
const POSTS: Record<Role, { angle: number; distance: number }> = {
  tank: { angle: 0, distance: 1.1 },
  dps: { angle: 180, distance: 1.1 },
  subDps: { angle: 115, distance: 6.2 },
  healer: { angle: -115, distance: 5.6 },
};

/** A stand-in sets off when they are this far from their place, and stops when they are this close to it. */
const FAR = 2;
const CLOSE = 0.35;
/** The same for someone who is down. */
const BESIDE = 1;
/** They look for a new way this often, and when they are this close to a corner of it. */
const LOOK_AGAIN = steps(0.1);
const CORNER = 0.3;
/** A stand-in attacks for a while and then takes a break, once in this time. */
const ROUND = steps(2.5);
/** The tank raises the Bulwark this long before a hit. */
const RAISE = steps(0.3);
/** Mend is for someone with less than this share of their health, and then for holes. */
const HURT = 0.65;
/** A hole that grows back within this time is not worth a Mend. */
const SOON_WHOLE = steps(5);
/** Breaker is worth its wait with this many cracks. Volley fills up fewer than that. */
const ENOUGH_CRACKS = 4;
/** An opening that lasts no longer than this is the last chance for a Breaker. */
const LAST_CHANCE = steps(1);

/** It takes them this long to see that tiles have turned red, or that the Warden reels. */
const REACTION = steps(0.35);
/** They set off for the edge with their Shockmark this long before it lands. */
const CARRY = steps(2.6);
/** They stay out of the way of someone else's for this long before it lands. */
const MAKE_WAY = steps(1);
/** Two Shockmarks that are this many tiles apart break none of the same ground. */
const NO_OVERLAP = 2 * tuning.warden.mark.rings + 1;
/** Bringing a Shockmark closer to another than that is as bad as a detour of this many metres. */
const CROWDED = 8;

const directionTo = (from: Point, to: Point): Point => {
  const [x, z] = [to.x - from.x, to.z - from.z];
  const distance = Math.hypot(x, z) || 1;
  return { x: x / distance, z: z / distance };
};
const MIDDLE: Point = { x: 0, z: 0 };

/** Plays one role by a simple script, for a role that nobody picked or whose player is gone for a while. */
export class StandIn {
  private readonly player: Player;
  private walking = false;
  private way = { stop: MIDDLE, end: MIDDLE, until: -Infinity };
  /** The Shockmark that is on its way to the edge, and where there. */
  private carrying: { id: number; to: Tile } | undefined;
  /** The hits that they have made up their mind about, and whether they will parry them. */
  private readonly plans = new Map<number, boolean>();

  /** Carries on from the state that the fighter in `seat` is in. */
  constructor(
    private readonly fight: Fight,
    private readonly seat: number,
  ) {
    const { health, seat: _, revival, playedBy, ...state } = structuredClone(this.fighter);
    this.player = { ...createPlayer(startingPlace(seat), roleIn(seat)), ...state, health };
  }

  /** Call just before the fight's own step. */
  step(): void {
    stepBeside(this.fight, this.seat, this.player, this.decide());
  }

  private get fighter(): Fighter {
    return this.fight.fighters.find(({ seat }) => seat === this.seat)!;
  }

  private decide(): Actions {
    const { fight, player } = this;
    if (fight.outcome !== 'fighting' || !inPlay(player)) return standStill(player.facing);
    const aim = directionTo(player.position, MIDDLE);
    const canReach = reaches(player.position, aim, tuning.roles[player.role].reach);
    return {
      ...standStill(aim),
      move: this.walk(),
      attack: canReach && this.isAttacking(),
      ...this.answerAttacks(),
      ...this.useSkill(),
    };
  }

  /**
   * Getting out of danger comes first, and then taking a Shockmark to the edge
   * and helping someone up. Otherwise everyone has their own place around the
   * Warden.
   */
  private walk(): Point {
    const { fight, player } = this;
    const { position } = player;
    const under = fight.arena.tileAt(position.x, position.z);
    if (under && !this.isSafe(under)) return this.walkTo(position, 0, 0);

    const mark = this.markToCarry();
    if (mark) return this.walkTo(this.edgeFor(mark), CLOSE, CLOSE);

    const down = fight.fighters.find(({ health, respawnLeft }) => health === 0 && respawnLeft === 0);
    if (down && this.isNextToHelp(down)) return this.walkTo(down.position, BESIDE, BESIDE);

    const toMend = this.placeToMend();
    if (toMend && apart(position, toMend) > tuning.mend.distance) return this.walkTo(toMend, 0, 0);

    const { angle, distance } = POSTS[player.role];
    const bearing = fight.warden.heading + radians(angle);
    const out = tuning.warden.radius + distance;
    return this.walkTo({ x: Math.cos(bearing) * out, z: Math.sin(bearing) * out }, FAR, CLOSE);
  }

  /** One stand-in goes to help: the healer if they can, or else the nearest. */
  private isNextToHelp({ position }: Fighter): boolean {
    const free = this.fight.fighters.filter((one) => one.playedBy === 'standIn' && inPlay(one));
    const healer = free.find(({ seat }) => roleIn(seat) === 'healer');
    const [closest] = free.sort((a, b) => apart(a.position, position) - apart(b.position, position));
    return (healer ?? closest)?.seat === this.seat;
  }

  /** The direction to go in, or none when they are close enough. */
  private walkTo(goal: Point, far: number, close: number): Point {
    const { fight, player } = this;
    const { position } = player;
    if (fight.time >= this.way.until || apart(position, this.way.stop) < CORNER) {
      const way = findWay(fight.arena, position, goal, this.isSafe);
      this.way = { ...way, until: fight.time + LOOK_AGAIN };
    }
    const { stop, end } = this.way;
    this.walking = apart(position, end) > (this.walking ? close : far);
    return this.walking ? directionTo(position, stop) : MIDDLE;
  }

  /** Whether a tile is neither about to be hit nor about to fall. */
  private readonly isSafe = (tile: Tile): boolean => {
    const { arena, warden, time } = this.fight;
    const falls = arena.holes.some((hole) => time < hole.fallsAt && isInHole(tile, hole));
    return !falls && !warden.strikes.some((one) => this.avoids(one) && isRed(tile, one.kind, one));
  };

  private avoids(strike: Strike): boolean {
    const { time } = this.fight;
    const { kind, follows, startsAt, landsAt } = strike;
    if (time > landsAt || time < startsAt + REACTION) return false;
    if (kind === 'slam') return !this.standsUpTo(strike);
    return follows !== this.seat && landsAt - time <= MAKE_WAY;
  }

  /** The tank stays for a Slam, unless that would be the end of them. */
  private standsUpTo({ id }: Strike): boolean {
    const { role, health, skillCooldown, bulwarkLeft } = this.player;
    if (role !== 'tank') return false;
    const canBlock = skillCooldown === 0 || bulwarkLeft > 0;
    return this.willParry(id) || canBlock || health > tuning.warden.slam.damage;
  }

  private markToCarry(): Strike | undefined {
    const { warden, time } = this.fight;
    return warden.strikes.find(
      ({ follows, landsAt }) =>
        follows === this.seat && time <= landsAt && landsAt - time <= CARRY,
    );
  }

  /** The tile at the edge of the island where they let a Shockmark land: close to their own side, and away from the others. */
  private edgeFor({ id }: Strike): Tile | Point {
    const { warden, arena } = this.fight;
    const { position, role } = this.player;
    const { carrying } = this;
    if (carrying?.id === id && this.isSafe(carrying.to)) return carrying.to;

    const { lastRing } = tuning.island;
    const ownSide = cellAhead(warden.heading + radians(POSTS[role].angle), lastRing);
    const others = warden.strikes.filter((one) => one.kind === 'mark' && one.id !== id);
    const cost = (tile: Tile, length: number) =>
      length * tuning.tile.width +
      apart(tile, gridToWorld(ownSide.q, ownSide.r)) +
      CROWDED * others.filter((one) => tilesApart(tile, one) < NO_OVERLAP).length;
    const [best] = reachFrom(arena, position, this.isSafe)
      .filter(({ tile }) => this.isSafe(tile) && tilesApart(tile, { q: 0, r: 0 }) === lastRing)
      .map(({ tile, length }) => ({ tile, cost: cost(tile, length) }))
      .sort((a, b) => a.cost - b.cost);
    if (!best) return position;
    this.carrying = { id, to: best.tile };
    return best.tile;
  }

  /** Where the healer wants their next circle: on someone who is badly hurt, or else on the hole closest to the Warden. */
  private placeToMend(): Point | undefined {
    const { fighters, arena, time } = this.fight;
    const { role, skillCooldown } = this.player;
    if (role !== 'healer' || skillCooldown > 0) return undefined;
    const hurt = mostHurt(fighters);
    if (hurt && hurt.health <= HURT * fullHealth(hurt.seat)) return hurt.position;
    const holes = arena.holes.filter(({ growsAt }) => growsAt - time > SOON_WHOLE);
    return nearest(holes.map(middleOf), MIDDLE);
  }

  /** Whether the Warden reels, and they have had the time to see it. */
  private isOpening(): boolean {
    const { warden, time } = this.fight;
    const { reelsUntil = -Infinity } = warden;
    const began = reelsUntil - steps(tuning.warden.reeling.duration);
    return isReeling(warden, time) && time >= began + REACTION;
  }

  /** They take a short break now and then, each at a different moment, but not while the Warden reels. */
  private isAttacking(): boolean {
    const { time } = this.fight;
    if (this.isOpening()) return true;
    return ((time + this.seat * ROUND * 0.4) % ROUND) / ROUND < tuning.standIn.attacks;
  }

  private answerAttacks(): Partial<Actions> {
    const { fight, seat, player } = this;
    const { position, role } = player;
    const sheltered = [player, ...fight.fighters].some((one) => shelters(one, position));
    const parry = attacksOn(fight.warden, seat).some((attack) => {
      const { id, kind, landsAt, result } = attack;
      if (result || landsAt - fight.time !== steps(tuning.parry.cue)) return false;
      // Only the tank's parry of a Slam does more than a shield would.
      const isWorthIt = !sheltered || (kind === 'slam' && role === 'tank');
      return isWorthIt && canBeStopped(attack) && hits(attack, position) && this.willParry(id);
    });
    return { parry };
  }

  private useSkill(): Partial<Actions> {
    const { fight, player } = this;
    const { warden, time } = fight;
    if (player.skillCooldown > 0) return {};
    const { position, role } = player;
    switch (role) {
      case 'tank': {
        const isComing = ({ landsAt }: Attack | Strike) => time < landsAt && landsAt - time <= RAISE;
        const slam = warden.strikes.some((one) => one.kind === 'slam' && isComing(one) && !this.willParry(one.id));
        return { skill: slam || warden.attacks.some((attack) => !attack.result && isComing(attack)) };
      }
      case 'dps':
        return { skill: this.isTimeForBreaker() };
      case 'subDps':
        return { skill: warden.cracks < ENOUGH_CRACKS - 1 };
      case 'healer': {
        const goal = this.placeToMend();
        const aimDistance = goal ? apart(position, goal) : Infinity;
        if (!goal || aimDistance > tuning.mend.distance) return {};
        return { skill: true, aim: directionTo(position, goal), aimDistance };
      }
    }
  }

  /** The DPS keeps it for the opening that comes after a parried Slam, if that is not far off. */
  private isTimeForBreaker(): boolean {
    const { fight, player } = this;
    const { warden, fighters, time } = fight;
    const { position } = player;
    if (!reaches(position, directionTo(position, MIDDLE), tuning.roles.dps.reach)) return false;

    const isThere = (role: Role) => fighters.some((one) => roleIn(one.seat) === role && inPlay(one));
    const isWorthIt = warden.cracks >= (isThere('subDps') ? ENOUGH_CRACKS : 0);
    if (this.isOpening()) return isWorthIt || !isReeling(warden, time + LAST_CHANCE);
    const slam = warden.strikes.find(({ kind }) => kind === 'slam');
    // The news of a parry takes a moment too.
    const isUnderWay = slam && time <= slam.landsAt + 2 * REACTION;
    const landsIn = fight.untilBigAttack('slam') + steps(tuning.warden.slam.warning);
    const isNear = isUnderWay || landsIn < steps(tuning.roles.dps.skillWait);
    return isWorthIt && !(isNear && isThere('tank'));
  }

  /** Decided by chance, once for each hit. */
  private willParry(attack: number): boolean {
    const { plans } = this;
    if (!plans.has(attack)) plans.set(attack, this.fight.warden.random() < tuning.standIn.parries);
    return plans.get(attack)!;
  }
}
