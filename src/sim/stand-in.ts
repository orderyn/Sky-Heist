import { scatter } from '../random';
import { radians, steps, tuning } from '../tuning';
import { type Point, startingPlace } from './arena';
import { stepBeside } from './beside';
import { reaches, shelters } from './combat';
import { type Fight, type Fighter, mostHurt } from './fight';
import { type Actions, createPlayer, inPlay, type Player, standStill } from './player';
import { fullHealth, type Role, roleIn } from './roles';
import type { Attack } from './warden';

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
/** A stand-in attacks for a while and then takes a break, once in this time. */
const ROUND = steps(2.5);
/** The tank raises the Bulwark this long before a hit. */
const RAISE = steps(0.3);
/** Mend is for someone with less than this share of their health. */
const HURT = 0.65;
/** Breaker is worth its wait with this many cracks. Volley fills up fewer than that. */
const ENOUGH_CRACKS = 4;

const directionTo = (from: Point, to: Point): Point => {
  const [x, z] = [to.x - from.x, to.z - from.z];
  const distance = Math.hypot(x, z) || 1;
  return { x: x / distance, z: z / distance };
};
const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const MIDDLE: Point = { x: 0, z: 0 };

/** Plays one role by a simple script, for a role that nobody picked or whose player is gone for a while. */
export class StandIn {
  private readonly player: Player;
  private walking = false;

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
    return {
      ...standStill(directionTo(player.position, MIDDLE)),
      move: this.walk(),
      attack: this.isAttacking(),
      ...this.answerAttacks(),
      ...this.useSkill(),
    };
  }

  /** Someone who is down comes first. Otherwise everyone has their own place around the Warden. */
  private walk(): Point {
    const { fighters, warden } = this.fight;
    const down = fighters.find(({ health, respawnLeft }) => health === 0 && respawnLeft === 0);
    if (down && this.isNextToHelp(down)) return this.walkTo(down.position, BESIDE, BESIDE);
    const { angle, distance } = POSTS[this.player.role];
    const bearing = warden.heading + radians(angle);
    const out = tuning.warden.radius + distance;
    return this.walkTo({ x: Math.cos(bearing) * out, z: Math.sin(bearing) * out }, FAR, CLOSE);
  }

  /** One stand-in goes to help: the healer if they can, or else the nearest. */
  private isNextToHelp({ position }: Fighter): boolean {
    const free = this.fight.fighters.filter((one) => one.playedBy === 'standIn' && inPlay(one));
    const healer = free.find(({ seat }) => roleIn(seat) === 'healer');
    const [nearest] = free.sort((a, b) => apart(a.position, position) - apart(b.position, position));
    return (healer ?? nearest)?.seat === this.seat;
  }

  /** The way to go, which leads around the Warden if it stands in between. */
  private walkTo(goal: Point, far: number, close: number): Point {
    const { position } = this.player;
    const left = apart(position, goal);
    this.walking = left > (this.walking ? close : far);
    if (!this.walking) return MIDDLE;

    const straight = directionTo(position, goal);
    const toClosest = -(position.x * straight.x + position.z * straight.z);
    const closest = {
      x: position.x + straight.x * toClosest,
      z: position.z + straight.z * toClosest,
    };
    const clear = tuning.warden.radius + 2 * tuning.body.radius;
    const blocked = toClosest > 0 && toClosest < left && apart(closest, MIDDLE) < clear;
    if (!blocked) return straight;
    const side = Math.sign(position.x * goal.z - position.z * goal.x) || 1;
    const out = directionTo(MIDDLE, position);
    return { x: -out.z * side, z: out.x * side };
  }

  /** They take a short break now and then, each at a different moment. */
  private isAttacking(): boolean {
    const { time } = this.fight;
    return ((time + this.seat * ROUND * 0.4) % ROUND) / ROUND < tuning.standIn.attacks;
  }

  private answerAttacks(): Partial<Actions> {
    const { fight, seat, player } = this;
    const sheltered = [player, ...fight.fighters].some((one) => shelters(one, player.position));
    const parry = fight.warden.attacks.some(
      ({ id, target, result, landsAt }) =>
        target === seat &&
        !result &&
        landsAt - fight.time === steps(tuning.parry.cue) &&
        isParried(id),
    );
    return { parry: parry && !sheltered };
  }

  private useSkill(): Partial<Actions> {
    const { fight, player } = this;
    const { warden, fighters, time } = fight;
    if (player.skillCooldown > 0) return {};
    const { position, role } = player;
    const aim = directionTo(position, MIDDLE);
    switch (role) {
      case 'tank': {
        const coming = ({ result, landsAt }: Attack) => !result && landsAt - time <= RAISE;
        return { skill: warden.attacks.some(coming) };
      }
      case 'dps': {
        const hasHelp = fighters.some((one) => roleIn(one.seat) === 'subDps' && inPlay(one));
        const worthIt = warden.cracks >= (hasHelp ? ENOUGH_CRACKS : 0);
        return { skill: worthIt && reaches(position, aim, tuning.roles.dps.reach) };
      }
      case 'subDps':
        return { skill: warden.cracks < ENOUGH_CRACKS - 1 };
      case 'healer': {
        const hurt = mostHurt(fighters);
        if (!hurt || hurt.health > HURT * fullHealth(hurt.seat)) return {};
        const aimDistance = apart(position, hurt.position);
        return { skill: true, aim: directionTo(position, hurt.position), aimDistance };
      }
    }
  }
}

/** Decided by chance, but the same for every step on which it is asked. */
function isParried(attack: number): boolean {
  const random = scatter(attack);
  // The first number is always small for a small seed.
  random();
  return random() < tuning.standIn.parries;
}
