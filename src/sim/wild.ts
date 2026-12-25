import { type Build, PLAIN } from '../hero/hero';
import { statsOf } from '../hero/stats';
import { steps, tuning } from '../tuning';
import { apart, type Point } from './arena';
import type { PlayerEvent } from './combat';
import { Hunt, type Hunter, type Monster } from './hunt';
import { type Actions, createPlayer, inPlay, type Player, standStill } from './player';
import { type Role, ROLES } from './roles';
import { stepTraveler, type Trail, wildReport } from './travel';
import { type Camp, groundAt, POSTS, SITES } from './world';

const HOME = 'warden';

/** For tests: somebody out in the world, on the same computer as the monsters. */
export class Wanderer {
  readonly player: Player;
  readonly hunter: Hunter;
  readonly trail: Trail;
  readonly events: PlayerEvent[] = [];
  /** What they do on their next step. */
  act: (wanderer: Wanderer) => Partial<Actions> = () => ({});

  constructor(
    readonly wild: Wild,
    readonly role: Role,
    at: Point,
    build: Build = PLAIN,
  ) {
    const seat = ROLES.indexOf(role);
    const { x, z } = SITES[HOME];
    const stats = statsOf(role, build);
    this.player = createPlayer({ x: at.x - x, z: at.z - z }, role, stats);
    this.player.position.y = groundAt(at.x, at.z) ?? 0;
    this.trail = { safe: at };
    this.hunter = { seat, stats, position: at, health: stats.health, guard: 0, guardUntil: 0, isPrey: true, busyAt: -Infinity };
  }

  /** Where they are, counted from the village. */
  get place(): Point {
    const { x, z } = this.player.position;
    return { x: x + SITES[HOME].x, z: z + SITES[HOME].z };
  }

  /** Those that are up, the closest first. */
  get around(): Monster[] {
    return this.wild.hunt.monsters
      .filter(({ mood }) => mood !== 'gone')
      .sort((a, b) => apart(a, this.place) - apart(b, this.place));
  }

  /** The way to a place, as something to aim along. */
  toward(to: Point): Point {
    const far = apart(to, this.place) || 1;
    return { x: (to.x - this.place.x) / far, z: (to.z - this.place.z) / far };
  }

  /** Puts them down somewhere else. */
  putAt(at: Point): void {
    Object.assign(this.player.position, { x: at.x - SITES[HOME].x, y: groundAt(at.x, at.z) ?? 0, z: at.z - SITES[HOME].z });
  }

  step(time: number): void {
    const { player, hunter, trail, wild } = this;
    const { x, z } = SITES[HOME];
    const up = wild.hunt.monsters.filter(({ mood }) => mood !== 'gone');
    const beasts = up.map((one) => ({ ...one, x: one.x - x, z: one.z - z }));
    const attacks = up.flatMap(({ id, attack }) => (attack?.target === hunter.seat ? [{ ...attack, by: id }] : []));
    const engaged = up.some(({ target }) => target === hunter.seat);
    Object.assign(player, { health: hunter.health, guard: hunter.guard });
    const actions = { ...standStill(player.facing), ...this.act(this) };
    const mates = wild.wanderers.filter((one) => one !== this && inPlay(one.player)).map((one) => one.player);
    const events = stepTraveler(player, actions, trail, mates, HOME, { time, beasts, attacks, engaged });
    Object.assign(hunter, { position: this.place, isPrey: inPlay(player) });
    for (const event of events) {
      this.events.push(event);
      const report = wildReport(event, HOME);
      if (report) wild.hunt.settle(hunter, report, wild.hunters);
    }
    // Later in the same step, the rules of the world already say so.
    if (events.some(({ type }) => type === 'woke')) hunter.position = this.place;
  }

  sees<Type extends PlayerEvent['type']>(type: Type) {
    return this.events.filter((event): event is Extract<PlayerEvent, { type: Type }> => event.type === type);
  }
}

/** For tests: the camps and some players among them, without a line in between. */
export class Wild {
  readonly hunt = new Hunt(0);
  readonly wanderers: Wanderer[] = [];

  get hunters(): Hunter[] {
    return this.wanderers.map(({ hunter }) => hunter);
  }

  add(role: Role, at: Point, build?: Build): Wanderer {
    const wanderer = new Wanderer(this, role, at, build);
    this.wanderers.push(wanderer);
    return wanderer;
  }

  run(seconds: number, eachStep = () => {}): this {
    for (let i = 0; i < steps(seconds); i++) {
      const time = this.hunt.time + 1;
      this.hunt.step(time, this.hunters);
      for (const one of this.wanderers) one.step(time);
      eachStep();
    }
    return this;
  }
}

/**
 * For tests: someone who fights one camp, always the closest monster first, and
 * parries this share of all hits. They use their skills whenever they can.
 */
export function fighter({ x, z, id: camp }: Camp, parries: number, random: () => number, skilled = true): Wanderer['act'] {
  const decided = new Map<number, boolean>();
  return (wanderer) => {
    const { player, wild, hunter } = wanderer;
    const nearest = wanderer.around.find(({ id }) => POSTS[id]!.camp === camp);
    if (!nearest) return {};
    const { time } = wild.hunt;
    const { reach } = player.stats;
    const aim = wanderer.toward(nearest);
    const far = apart(nearest, wanderer.place) - tuning.hunt[nearest.kind].radius;
    const press = wild.hunt.monsters.some(({ attack }) => {
      if (!attack || attack.target !== hunter.seat || attack.result) return false;
      if (!decided.has(attack.id)) decided.set(attack.id, random() < parries);
      const left = attack.landsAt - time;
      return decided.get(attack.id)! && left > 0 && left <= steps(0.08);
    });
    // Someone with a bow keeps away, but not so far that the monsters lose interest.
    const wanted = Math.min(reach * 0.8, 9);
    const isFar = apart(wanderer.place, { x, z }) > 14;
    const move = far > wanted ? aim : far < wanted - 4 ? (isFar ? wanderer.toward({ x, z }) : { x: -aim.x, z: -aim.z }) : { x: 0, z: 0 };
    const isClose = far <= reach;
    return { aim, move, attack: isClose, parry: press, skill: skilled && isClose, second: skilled && isClose };
  };
}
