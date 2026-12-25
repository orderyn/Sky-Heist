import { radians, steps, tuning } from '../tuning';
import { apart, gridToWorld, nearest, type Point, startingPlace, type Tile, tilesApart } from './arena';
import { stepBeside } from './beside';
import { arenaField, breakerDamage, canParry, secondTargets, shelters, targetsAhead } from './combat';
import { type Fight, type Fighter, middleOf, mostHurt } from './fight';
import { chooseGoal, type Goal, goalsOf, isTimeToFinish, isWorthHitting } from './goals';
import { findWay, reachFrom, type Way } from './paths';
import { type Actions, createPlayer, inPlay, isFree, type Player, standStill } from './player';
import { type Role, roleIn } from './roles';
import { isHarmful, SPECIALS, type SpellKind } from './specials';
import {
  type Attack,
  attacksOn,
  cellAhead,
  hits,
  isBlowing,
  isRed,
  isReeling,
  type Strike,
  type StrikeKind,
  waveAt,
} from './warden';

/** Where each role stands: degrees from straight ahead of the Warden, and metres from its body. */
const POSTS: Record<Role, { angle: number; distance: number }> = {
  tank: { angle: 0, distance: 1.1 },
  dps: { angle: 180, distance: 1.1 },
  subDps: { angle: 115, distance: 8 },
  healer: { angle: -115, distance: 7 },
};

/** A stand-in sets off when they are this far from their place, and stops when they are this close to it. */
const FAR = 2;
const CLOSE = 0.35;
/** The same for someone who is down. */
const BESIDE = 1;
/** They look for a new way this often, and when they are this close to a corner of it. */
const LOOK_AGAIN = steps(0.1);
const CORNER = 0.3;
/** They slow down this close to the end of the way, and jump when there is no ground this far ahead. */
const SLOW_DOWN = 1;
const EDGE = 0.3;
/** This close to a gap they are too fast to stop, so they jump whatever happens. */
const TOO_LATE = 0.8;
/** Nobody stands still this close to an edge, where a teammate could push them off. */
const CAREFUL = 0.6;
/** A stand-in attacks for a while and then takes a break, once in this time. */
const ROUND = steps(2.5);
/** The tank raises the Bulwark this long before a hit. */
const RAISE = steps(0.3);
/** Someone who gets away from the hand dashes this long before it comes. */
const DODGE = steps(0.15);
/** Mend is for someone with less than this share of their health, and then for holes. */
const HURT = 0.65;
/** A hole that grows back within this time is not worth a Mend. */
const SOON_WHOLE = steps(5);
/** Breaker is worth its wait with this many cracks. Volley fills up fewer than that. */
const ENOUGH_CRACKS = 4;
/** Nobody uses their second skill this soon after the start. */
const GET_GOING = steps(1);
/** A Barrier goes up this long before something that hits everybody, or for someone with less than this share of their health. */
const SHELTER = steps(0.8);
const BADLY_HURT = 0.4;
/** A special skill is wasted on a boss that has less than this left to lose in a phase. */
const WORTH_A_SPECIAL = 1200;

/** An opening that lasts no longer than this is the last chance for a Breaker. */
const LAST_CHANCE = steps(1);

/** It takes them this long to see that tiles have turned red, or that the Warden reels. */
const REACTION = steps(0.35);
/** They set off for the edge with their Shockmark this long before it lands. */
const CARRY = steps(3.1);
/** They stay out of the way of someone else's for this long before it lands. */
const MAKE_WAY = steps(1);
/** They run behind a pillar this long before the blast. */
const TAKE_COVER = steps(3);
/** They jump when a wave is this far away, which has them well up in the air as it passes. */
const JUMP = tuning.warden.quake.speed * 0.3;
/** What the tank can turn into an opening. */
const TURNED: StrikeKind[] = ['slam', 'breath'];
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

const inDirection = (degrees: number): Point => ({ x: Math.cos(radians(degrees)), z: Math.sin(radians(degrees)) });
const ALL_AROUND = Array.from({ length: 12 }, (_, i) => inDirection(30 * i));

/** Plays one role by a simple script, for a role that nobody picked or whose player is gone for a while. */
export class StandIn {
  private readonly player: Player;
  private walking = false;
  private way: Way = { stop: MIDDLE, leaps: false, end: MIDDLE };
  private lookAgainAt = -Infinity;
  /** The Shockmark that is on its way to the edge, and where there. */
  private carrying: { id: number; to: Tile } | undefined;
  /** The attacks that they have made up their mind about, and whether they will be quick enough for them. */
  private readonly plans = new Map<number, boolean>();
  /** The step on which the Warden began to reel. */
  private reelsFrom: number | undefined;

  /** Carries on from the state that the fighter in `seat` is in. */
  constructor(
    private readonly fight: Fight,
    private readonly seat: number,
  ) {
    const { stats, health, position, velocity, facing } = this.fighter;
    const { guard, guardUntil, seat: _, revival, playedBy, ...state } = this.fighter;
    const own = { position: { ...position }, velocity: { ...velocity }, facing: { ...facing } };
    this.player = { ...createPlayer(startingPlace(seat), roleIn(seat), stats), ...state, ...own, health };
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
    const { position, role } = player;
    this.reelsFrom = isReeling(fight.warden, fight.time) ? (this.reelsFrom ?? fight.time) : undefined;
    if (fight.outcome !== 'fighting' || !isFree(player)) return standStill(player.facing);

    const goal = chooseGoal(fight, role, position);
    const aim = directionTo(position, goal.at);
    const [first] = targetsAhead(position, aim, player.stats.reach, fight.arena, fight.isShielded);
    const ahead = goalsOf(fight).find(({ id }) => id === first);
    const canHit = ahead !== undefined && isWorthHitting(fight, ahead);
    const walk = this.walk(goal, canHit);
    return {
      ...standStill(aim),
      attack: canHit && this.isAttacking(),
      ...walk,
      jump: walk.jump || this.isTimeToJump(),
      ...this.answerAttacks(),
      ...this.useSkill(canHit ? ahead : undefined),
      ...this.useSecond(aim, canHit ? ahead : undefined),
      ...this.useSpecial(goal),
    };
  }

  /**
   * Getting out of danger comes first. Then a Shockmark has to go to the edge,
   * a Skyfall has to be shared, somebody has to stand under each burning rock,
   * and someone may need help. Otherwise everyone
   * goes for a stone if there is one, or to their own place around the Warden.
   */
  private walk(goal: Goal, canHit: boolean): Partial<Actions> {
    const { fight, player } = this;
    const { position } = player;
    const under = fight.arena.tileAt(position.x, position.z);
    if (under && !this.isSafe(under)) return this.walkTo(position, 0, 0);

    const mark = this.markToCarry();
    if (mark) return this.walkTo(this.edgeFor(mark), CLOSE, CLOSE);

    const shared = this.placeToGather() ?? this.placeToCatch();
    if (shared) return this.walkTo(shared, CLOSE, CLOSE);

    const down = fight.fighters.find(({ health, respawnLeft }) => health === 0 && respawnLeft === 0);
    if (down && this.isNextToHelp(down)) return this.walkTo(down.position, BESIDE, BESIDE);

    const toMend = this.placeToMend();
    if (toMend && apart(position, toMend) > tuning.mend.distance) return this.walkTo(toMend, 0, 0);

    // Whoever stops in the wind is on their way to the edge.
    if (this.isWindy) return this.walkTo(this.post, 0, 0);
    if (goal.kind === 'warden') return this.walkTo(this.post, FAR, CLOSE);
    return canHit ? this.stay() : this.walkTo(goal.at, 0, 0);
  }

  /** Their own place around the Warden. */
  private get post(): Point {
    const { angle, distance } = POSTS[this.player.role];
    const bearing = this.fight.warden.heading + radians(angle);
    const out = tuning.warden.radius + distance;
    return { x: Math.cos(bearing) * out, z: Math.sin(bearing) * out };
  }

  /** One stand-in goes to help: the healer if they can, or else the nearest. */
  private isNextToHelp({ position }: Fighter): boolean {
    const free = this.fight.fighters.filter((one) => one.playedBy === 'standIn' && isFree(one));
    const healer = free.find(({ seat }) => roleIn(seat) === 'healer');
    const [closest] = free.sort((a, b) => apart(a.position, position) - apart(b.position, position));
    return (healer ?? closest)?.seat === this.seat;
  }

  /** Runs there and over the gaps on the way, or stays when they are close enough. */
  private walkTo(goal: Point, far: number, close: number): Partial<Actions> {
    const { fight, player } = this;
    const { position, grounded } = player;
    // Nobody changes their mind halfway through a jump, or right before it.
    const isJumping = this.way.leaps && (!grounded || this.isTooLate);
    const isDue = fight.time >= this.lookAgainAt || apart(position, this.way.stop) < CORNER;
    if (isDue && !isJumping) {
      this.way = findWay(fight.arena, position, goal, this.isSafe);
      this.lookAgainAt = fight.time + LOOK_AGAIN;
    }
    const { stop, leaps, end } = this.way;
    this.walking = isJumping || apart(position, end) > (this.walking ? close : far);
    if (!this.walking) return this.stay();
    if (!leaps && stop !== end) return { move: directionTo(position, stop) };
    const isAtEdge = !this.groundAt(directionTo(position, stop), EDGE);
    return { move: this.slowlyTo(stop), jump: leaps && grounded && isAtEdge };
  }

  /** Whether they are about to jump over a gap and would slide into it if they stopped. */
  private get isTooLate(): boolean {
    const { position, velocity } = this.player;
    const { stop } = this.way;
    const ahead = directionTo(position, stop);
    const isRunning = velocity.x * ahead.x + velocity.z * ahead.z > tuning.run.speed / 2;
    const isStillThere = this.fight.arena.tileAt(stop.x, stop.z) !== undefined;
    return isRunning && isStillThere && !this.groundAt(ahead, TOO_LATE);
  }

  /** Stands still, or steps back from the edge. */
  private stay(): Partial<Actions> {
    const under = this.groundAt(MIDDLE, 0);
    const isAtEdge = ALL_AROUND.some((way) => !this.groundAt(way, CAREFUL));
    return under && isAtEdge ? { move: this.slowlyTo(under) } : {};
  }

  /** The way to run to a place and end up right there. */
  private slowlyTo(place: Point): Point {
    const { x, z } = directionTo(this.player.position, place);
    const pace = Math.min(1, apart(this.player.position, place) / SLOW_DOWN);
    return { x: x * pace, z: z * pace };
  }

  /** The tile this far away from them. */
  private groundAt({ x, z }: Point, distance: number): Tile | undefined {
    const { position } = this.player;
    return this.fight.arena.tileAt(position.x + x * distance, position.z + z * distance);
  }

  /** Whether a tile is neither about to be hit nor about to fall, and does not burn. */
  private readonly isSafe = (tile: Tile): boolean => {
    const { arena, warden } = this.fight;
    return !arena.isFalling(tile) && !arena.isBurning(tile) && !warden.strikes.some((one) => this.avoids(one) && isRed(tile, one, arena));
  };

  private avoids(strike: Strike): boolean {
    const { time } = this.fight;
    const { kind, follows, startsAt, landsAt } = strike;
    if (time > landsAt || time < startsAt + REACTION) return false;
    switch (kind) {
      case 'slam':
      case 'breath':
        return !this.standsUpTo(strike);
      case 'mark':
        return follows !== this.seat && landsAt - time <= MAKE_WAY;
      case 'pillars':
        return landsAt - time <= TAKE_COVER;
      // The hand finds its player wherever they are, and so do waves and wind. Whatever falls from the sky has to be caught.
      case 'grasp':
      case 'skyfall':
      case 'meteor':
      case 'quake':
      case 'gale':
        return false;
    }
  }

  /** The tank stays for a Slam, unless that would be the end of them, and for a breath that they can block. */
  private standsUpTo({ id, kind }: Strike): boolean {
    const { role, health, skillCooldown, bulwarkLeft } = this.player;
    if (role !== 'tank') return false;
    const canBlock = skillCooldown === 0 || bulwarkLeft > 0;
    if (kind === 'breath') return canBlock && this.willParry(id);
    return this.willParry(id) || canBlock || health > tuning.warden.slam.damage;
  }

  private markToCarry(): Strike | undefined {
    const { warden, time } = this.fight;
    return warden.strikes.find(
      ({ kind, follows, landsAt }) =>
        kind === 'mark' && follows === this.seat && time <= landsAt && landsAt - time <= CARRY,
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

  /** The tile closest to their own place on the island that a Skyfall is about to hit. */
  private placeToGather(): Point | undefined {
    const { warden, arena, time } = this.fight;
    const rock = warden.strikes.find(({ kind, landsAt }) => kind === 'skyfall' && time <= landsAt);
    if (!rock || time < rock.startsAt + REACTION) return undefined;
    const lit = arena.tiles.filter((tile) => isRed(tile, rock, arena) && this.isSafe(tile));
    return nearest(lit, this.post);
  }

  /**
   * Under one of the burning rocks. Everyone who can takes one of them, so
   * that all their ways together are as short as they can be.
   */
  private placeToCatch(): Point | undefined {
    const { warden, time, fighters, arena } = this.fight;
    const isDue = ({ kind, startsAt, landsAt }: Strike) =>
      kind === 'meteor' && time >= startsAt + REACTION && time <= landsAt;
    const rocks = warden.strikes.filter(isDue).map(middleOf);
    if (rocks.length === 0) return undefined;
    const free = fighters.filter(isFree);
    const ways = free.map(({ position }) => rocks.map((rock) => apart(position, rock)));
    const mine = shareOut(ways)[free.findIndex(({ seat }) => seat === this.seat)];
    const rock = mine === undefined ? undefined : rocks[mine];
    if (!rock) return undefined;
    const reach = (tuning.warden.meteor.rings + 0.4) * tuning.tile.width;
    const near = arena.tiles.filter((tile) => apart(tile, rock) <= reach && this.isSafe(tile));
    // Close enough to the middle of it is good enough.
    return apart(this.player.position, rock) < 1 ? this.player.position : nearest(near, rock);
  }

  /** The wind blows, and nothing stands in its way. */
  private get isWindy(): boolean {
    const { warden, time, fighters } = this.fight;
    const { player } = this;
    const blows = warden.strikes.some(({ kind, landsAt }) => kind === 'gale' && isBlowing(landsAt, time));
    return blows && ![player, ...fighters].some((one) => shelters(one, player.position));
  }

  /** Whether a wave is about to get to them, and they are quick enough for it. */
  private isTimeToJump(): boolean {
    const { warden, time } = this.fight;
    const { x, z } = this.player.position;
    return warden.strikes.some(({ id, kind, landsAt }) => {
      const left = Math.hypot(x, z) - waveAt(landsAt, time);
      return kind === 'quake' && left > 0 && left <= JUMP && this.isQuickEnough(id, tuning.standIn.jumps);
    });
  }

  /** Where the healer wants their next circle: on someone who is badly hurt, or else on the hole or the fire closest to the Warden. */
  private placeToMend(): Point | undefined {
    const { fighters, arena, time } = this.fight;
    const { role, skillCooldown } = this.player;
    if (role !== 'healer' || skillCooldown > 0) return undefined;
    const hurt = mostHurt(fighters);
    if (hurt && hurt.health <= HURT * hurt.stats.health) {
      const under = arena.tileAt(hurt.position.x, hurt.position.z);
      // Someone who has to leave would get nothing out of it.
      if (under && !arena.isFalling(under)) return hurt.position;
    }
    const holes = arena.holes.filter(({ growsAt }) => growsAt - time > SOON_WHOLE);
    const fires = arena.fires.filter(({ endsAt }) => endsAt - time > SOON_WHOLE);
    return nearest([...holes, ...fires].map(middleOf), MIDDLE);
  }

  /** Whether the Warden reels, and they have had the time to see it. */
  private get isOpening(): boolean {
    return this.reelsFrom !== undefined && this.fight.time >= this.reelsFrom + REACTION;
  }

  /** They take a short break now and then, each at a different moment, but not when every hit counts. */
  private isAttacking(): boolean {
    const { fight, seat } = this;
    const isHolding = fight.arena.standingStones.some(({ kind }) => kind === 'hand');
    if (this.isOpening || isHolding || isTimeToFinish(fight)) return true;
    return ((fight.time + seat * ROUND * 0.4) % ROUND) / ROUND < tuning.standIn.attacks;
  }

  private answerAttacks(): Partial<Actions> {
    const { fight, seat, player } = this;
    const { position, role } = player;
    const sheltered = [player, ...fight.fighters].some((one) => shelters(one, position));
    const attacks = attacksOn(fight.warden, seat).filter(({ result }) => !result);
    const landsIn = ({ landsAt }: Attack) => landsAt - fight.time;

    const isGrabbed = attacks.some((one) => one.kind === 'grasp' && landsIn(one) === DODGE && this.willDodge(one.id));
    const move = isGrabbed ? this.wayToDash() : undefined;
    const parry = attacks.some((attack) => {
      const { id, kind } = attack;
      if (landsIn(attack) !== steps(tuning.parry.cue)) return false;
      // Only the tank's parry of a Slam does more than a shield would.
      const isWorthIt = !sheltered || (kind === 'slam' && role === 'tank');
      return isWorthIt && canParry(kind) && hits(attack, position, fight.arena) && this.willParry(id);
    });
    return { parry, ...(move && { move, dash: true }) };
  }

  /** A direction in which they are still on safe ground after a dash. */
  private wayToDash(): Point | undefined {
    const far = this.player.stats.dashLength + SLOW_DOWN;
    return ALL_AROUND.find((way) =>
      [far / 2, far].every((distance) => {
        const tile = this.groundAt(way, distance);
        return tile && this.isSafe(tile);
      }),
    );
  }

  /** `ahead` is what they would hit from here, if that helps. */
  private useSkill(ahead: Goal | undefined): Partial<Actions> {
    const { player } = this;
    const { position, role } = player;
    const toWarden = directionTo(position, MIDDLE);
    // The Bulwark only shelters anyone while it faces the Warden.
    if (player.bulwarkLeft > 0) return { aim: toWarden };
    if (player.skillCooldown > 0) return {};
    switch (role) {
      case 'tank':
        return this.isTimeForBulwark() ? { skill: true, aim: toWarden } : {};
      case 'dps':
        return { skill: ahead !== undefined && this.isTimeForBreaker(ahead) };
      case 'subDps':
        return { skill: ahead !== undefined && this.isTimeForVolley(ahead) };
      case 'healer': {
        const goal = this.placeToMend();
        const aimDistance = goal ? apart(position, goal) : Infinity;
        if (!goal || aimDistance > tuning.mend.distance) return {};
        return { skill: true, aim: directionTo(position, goal), aimDistance };
      }
    }
  }

  /** The same for the second skill, which the tank and the sub-DPS use on what lies along `aim`. */
  private useSecond(aim: Point, ahead: Goal | undefined): Partial<Actions> {
    const { fight, player } = this;
    const { position, role } = player;
    if (player.secondCooldown > 0 || fight.duration < GET_GOING) return {};
    const [first] = secondTargets(player, position, aim, arenaField(fight.arena, fight.isShielded)) ?? [];
    const target = goalsOf(fight).find(({ id }) => id === first);
    switch (role) {
      case 'tank':
        return { second: target !== undefined && this.isTimeForThrow(target) };
      case 'dps':
        return { second: ahead !== undefined && this.isTimeForFrenzy(ahead) };
      case 'subDps':
        return { second: target !== undefined && this.isTimeForWeakSpot(target) };
      case 'healer':
        return { second: this.isTimeForBarrier() };
    }
  }

  /** Whoever has a full meter uses it, unless the team needs them for something else in the next moment. */
  private useSpecial({ kind }: Goal): Partial<Actions> {
    const { fight, player } = this;
    const { role, charge } = player;
    if (charge < 1 || kind === 'hand' || this.markToCarry()) return {};
    const { strikes } = fight.warden;
    const isNeeded = strikes.some(
      (one) =>
        fight.time <= one.landsAt &&
        (one.kind === 'skyfall' || one.kind === 'meteor' || (role === 'tank' && TURNED.includes(one.kind))),
    );
    const wanted = isNeeded ? undefined : this.chooseSpecial();
    const isUseful = wanted && (!isHarmful(wanted) || (!fight.isShielded && fight.healthLeft > WORTH_A_SPECIAL));
    return isUseful ? { special: SPECIALS[role][0] === wanted ? 0 : 1 } : {};
  }

  private chooseSpecial(): SpellKind {
    const { warden, fighters, spells } = this.fight;
    const { role } = this.player;
    const low = fighters.filter(({ stats, health }) => health < BADLY_HURT * stats.health).length;
    switch (role) {
      case 'tank':
        // Time to breathe, for a team that needs it.
        return low > 1 ? 'stoppedClock' : SPECIALS.tank[spells.length % 2]!;
      case 'dps':
        return warden.cracks >= ENOUGH_CRACKS ? 'skycleave' : 'crimsonDomain';
      case 'subDps':
        return SPECIALS.subDps[Math.floor(warden.random() * 2)]!;
      case 'healer':
        return low > 1 || fighters.some(({ health }) => health === 0) ? 'lifewind' : 'zenith';
    }
  }

  /** The tank throws to get the Warden's attention, or when there is room for the cracks. */
  private isTimeForThrow(goal: Goal): boolean {
    const { damage, cracks } = tuning.shieldThrow;
    if (goal.kind !== 'warden') return isWorthHitting(this.fight, goal, damage);
    return this.fight.warden.eyesOn !== this.seat || goal.cracks <= this.fight.mostCracks - cracks;
  }

  private isTimeForFrenzy({ kind }: Goal): boolean {
    if (kind === 'hand') return true;
    if (kind === 'pillar') return !this.fight.isBlastDue;
    return this.isOpening || !this.isOpeningNear(this.player.stats.secondWait);
  }

  private isTimeForWeakSpot({ kind, cracks }: Goal): boolean {
    if (kind === 'pillar') return false;
    if (kind === 'hand') return this.isThere('dps');
    return this.isOpening || (cracks >= ENOUGH_CRACKS && !this.isOpeningNear(this.player.stats.secondWait));
  }

  private isTimeForBarrier(): boolean {
    const { warden, time, fighters } = this.fight;
    const isComing = warden.strikes.some(
      ({ kind, landsAt }) =>
        (kind === 'mark' || kind === 'skyfall' || kind === 'meteor') && time < landsAt && landsAt - time <= SHELTER,
    );
    return isComing || fighters.some((one) => inPlay(one) && one.health < BADLY_HURT * one.stats.health);
  }

  private isTimeForBulwark(): boolean {
    const { warden, arena, time } = this.fight;
    const { x, z } = this.player.position;
    const { breath, gale } = tuning.warden;
    const isSoon = (step: number) => time < step && step - time <= RAISE;
    const under = arena.tileAt(x, z);
    const isThreat = ({ kind, id }: Strike) =>
      (kind === 'slam' && !this.willParry(id)) ||
      (kind === 'breath' && this.willParry(id)) ||
      (kind === 'pillars' && !(under && arena.isCovered(under)));
    if (warden.strikes.some((one) => isSoon(one.landsAt) && isThreat(one))) return true;
    // A wind does its harm from when it begins to blow.
    const blowsAt = ({ landsAt }: Strike) => landsAt - steps(gale.blows);
    if (warden.strikes.some((one) => one.kind === 'gale' && isSoon(blowsAt(one)))) return true;

    // Fire or a wind that is not far off is worth more than a swipe.
    const wait = steps(this.player.stats.skillWait);
    const isNeeded =
      this.fight.untilBigAttack('breath') + steps(breath.warning) <= wait ||
      this.fight.untilBigAttack('gale') + steps(gale.warning - gale.blows) <= wait ||
      warden.strikes.some((one) => (one.kind === 'breath' ? time < one.landsAt : one.kind === 'gale' && time < blowsAt(one)));
    return !isNeeded && warden.attacks.some((attack) => !attack.result && isSoon(attack.landsAt));
  }

  /** The DPS keeps it for the next opening, if that is not far off. */
  private isTimeForBreaker({ kind, health, cracks }: Goal): boolean {
    const { fight } = this;
    const { warden, time } = fight;
    // One blow can free whoever the hand holds.
    if (kind === 'hand') return breakerDamage(cracks) >= health || !this.isThere('subDps');
    // Used before the blast, it is back for the opening. The pillar has to survive it, as cover.
    if (kind === 'pillar') return fight.isBlastDue && cracks > 1 && breakerDamage(cracks) < health;

    const isWorthIt = cracks >= (this.isThere('subDps') ? ENOUGH_CRACKS : 0);
    if (this.isOpening) return isWorthIt || !isReeling(warden, time + LAST_CHANCE);
    return isWorthIt && !this.isOpeningNear(this.player.stats.skillWait);
  }

  /** Whether the tank may make the Warden reel within `seconds` from now. */
  private isOpeningNear(seconds: number): boolean {
    const { fight } = this;
    const { warden, time } = fight;
    // The news of a parry takes a moment too.
    const isUnderWay = warden.strikes.some(
      ({ kind, landsAt }) => TURNED.includes(kind) && time <= landsAt + 2 * REACTION,
    );
    const landsIn = Math.min(
      ...TURNED.map((kind) => fight.untilBigAttack(kind) + steps(tuning.warden[kind].warning)),
    );
    return this.isThere('tank') && (isUnderWay || landsIn < steps(seconds));
  }

  private isTimeForVolley({ kind, cracks }: Goal): boolean {
    if (kind === 'hand') return this.isThere('dps');
    if (kind === 'pillar') return this.fight.isBlastDue && cracks < ENOUGH_CRACKS - 1;
    return cracks < ENOUGH_CRACKS - 1;
  }

  /** Whether the player with a role can do anything at the moment. */
  private isThere(role: Role): boolean {
    return this.fight.fighters.some((one) => roleIn(one.seat) === role && isFree(one));
  }

  private willParry(attack: number): boolean {
    return this.isQuickEnough(attack, tuning.standIn.parries);
  }

  private willDodge(attack: number): boolean {
    return this.isQuickEnough(attack, tuning.standIn.dodges);
  }

  /** Decided by chance, once for each attack. */
  private isQuickEnough(attack: number, chance: number): boolean {
    const { plans } = this;
    if (!plans.has(attack)) plans.set(attack, this.fight.warden.random() < chance);
    return plans.get(attack)!;
  }
}

/** Gives each of some people one of some places, so that their ways together are as short as they can be. `ways` has a row for each of them. */
function shareOut(ways: number[][]): (number | undefined)[] {
  const best = (from: number, taken: number[]): { length: number; places: (number | undefined)[] } => {
    const way = ways[from];
    if (!way) return { length: 0, places: [] };
    const open = way.flatMap((length, place) => (taken.includes(place) ? [] : [{ length, place }]));
    const choices = open.map(({ length, place }) => {
      const rest = best(from + 1, [...taken, place]);
      return { length: length + rest.length, places: [place, ...rest.places] };
    });
    // With more people than places, somebody goes without.
    if (ways.length - from > open.length) {
      const rest = best(from + 1, taken);
      choices.push({ length: rest.length, places: [undefined, ...rest.places] });
    }
    return choices.sort((a, b) => a.length - b.length)[0]!;
  };
  return best(0, []).places;
}
