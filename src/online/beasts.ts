import { mixAngle } from '../math';
import { apart, type Point } from '../sim/arena';
import { fullHealthOf, type Hunt, type Monster, strengthOf, type WildSpell } from '../sim/hunt';
import type { Attack } from '../sim/warden';
import { CAMPS, landAt, type MonsterKind, type Post, POSTS } from '../sim/world';
import { steps } from '../tuning';
import type { HuntUpdate, MonsterUpdate } from './messages';
import { Playback } from './playback';

/** A small monster at the moment it is drawn. Its place counts from the village. */
export interface BeastFigure extends Pick<Monster, 'id' | 'kind' | 'level' | 'x' | 'z' | 'heading' | 'health' | 'cracks'> {
  /** How high the ground is there. */
  y: number;
  fullHealth: number;
  /** The seat of the player it is after. */
  target?: number | undefined;
  isAwake: boolean;
  isDazed: boolean;
  attack?: BeastAttack | undefined;
}

/** What a monster does to someone, and how much of its end has been shown. */
export interface BeastAttack extends Attack {
  by: number;
  ended?: boolean;
  returned?: boolean;
}

/** One that has just been beaten, and whether it was the last of its camp. */
export interface Loss {
  id: number;
  kind: MonsterKind;
  camp: number;
  isLast: boolean;
  at: { x: number; y: number; z: number };
}

/** A monster that moves farther than this in one go was put there. */
const LEAP = 3;

const sitting = ({ id, kind, level, x, z, heading }: Post): BeastFigure => {
  const health = fullHealthOf({ kind, level });
  return { ...{ id, kind, level, x, z, heading, health }, y: landAt(x, z), fullHealth: health, cracks: 0, isAwake: false, isDazed: false };
};

/** The small monsters as one player sees them, a little in the past, like everything that comes from the room. */
export class Beasts {
  /** Every one that is not gone. */
  figures: BeastFigure[] = POSTS.map(sitting);
  attacks: BeastAttack[] = [];
  /** Those that the last update told of for the first time. */
  fresh: BeastAttack[] = [];
  circles: HuntUpdate['circles'] = [];
  spells: WildSpell[] = [];
  weakSpot: HuntUpdate['weakSpot'];
  private readonly awake = new Map<number, Playback<MonsterUpdate>>();
  private gone: number[] | undefined;

  /** Takes in what the room says at `time`, and gives those that have been beaten since the last time. */
  hear({ gone, monsters, circles, spells, weakSpot }: HuntUpdate, time: number, clock: number): Loss[] {
    Object.assign(this, { circles, spells, weakSpot });
    const before = this.gone;
    const heardOf = this.attacks;
    this.gone = gone;
    const isGone = ({ camp, place }: Post, bits = gone) => ((bits[camp] ?? 0) & (1 << place)) > 0;
    const losses = POSTS.filter((post) => before && isGone(post) && !isGone(post, before)).map(({ id, kind, camp }): Loss => {
      const { x, y, z } = this.figures.find((one) => one.id === id) ?? { ...POSTS[id]!, y: 0 };
      const isLast = CAMPS[camp]!.posts.every((post) => isGone(post));
      return { id, kind, camp, isLast, at: { x, y, z } };
    });

    for (const id of [...this.awake.keys()]) if (!monsters.some((one) => one.id === id)) this.awake.delete(id);
    for (const monster of monsters) {
      let playback = this.awake.get(monster.id);
      if (!playback) this.awake.set(monster.id, (playback = new Playback()));
      playback.add(time, monster, clock);
    }
    this.attacks = monsters.flatMap(({ id: by, blow }) => {
      if (!blow) return [];
      const { id, target, landsIn, result } = blow;
      const known = this.attacks.find((one) => one.id === id);
      if (known) {
        known.result ??= result;
        return [known];
      }
      const { kind } = POSTS[by]!;
      const landsAt = Math.floor(time) + landsIn;
      const startsAt = landsAt - steps(strengthOf(kind).warning);
      return [{ id, by, kind: kind === 'mossling' ? 'claw' : 'sling', target, startsAt, landsAt, result }];
    });
    this.fresh = this.attacks.filter((attack) => !heardOf.includes(attack));
    this.figures = POSTS.filter((post) => !isGone(post)).map(
      (post) => this.figures.find(({ id }) => id === post.id) ?? sitting(post),
    );
    return losses;
  }

  /** Works out what to draw at one moment on the shared clock. */
  show(clock: number): void {
    for (const figure of this.figures) {
      const shown = this.awake.get(figure.id)?.at(clock);
      if (!shown) {
        if (figure.isAwake) Object.assign(figure, sitting(POSTS[figure.id]!), { target: undefined, attack: undefined });
        continue;
      }
      const { from, to, portion } = shown;
      const along = apart(from, to) > LEAP ? 0 : portion;
      const [x, z] = [from.x + (to.x - from.x) * along, from.z + (to.z - from.z) * along];
      // Hits show as soon as the room tells of them.
      const { health, cracks, isStunned } = to;
      Object.assign(figure, {
        ...{ x, z, y: landAt(x, z), heading: mixAngle(from.heading, to.heading, portion) },
        ...{ health, cracks, isDazed: isStunned, isAwake: true, target: to.target },
        attack: this.attacks.find(({ by }) => by === figure.id),
      });
    }
  }

  /** How many monsters of a camp are left. */
  leftIn(camp: number): number {
    return this.figures.filter(({ id }) => POSTS[id]!.camp === camp).length;
  }

  /** Those that are close to a place. */
  near(place: Point, reach: number): BeastFigure[] {
    return this.figures.filter((one) => apart(one, place) < reach);
  }
}

/** What the room says about its monsters at `time`. */
export function huntUpdateOf({ gone, awake, circles, spells, weakSpot, time: now }: Hunt, time: number): HuntUpdate {
  const monsters = awake.map(({ id, x, z, heading, health, cracks, target, dazedUntil, attack }): MonsterUpdate => {
    const blow = attack && {
      ...{ id: attack.id, target: attack.target, result: attack.result },
      landsIn: attack.landsAt - Math.floor(time),
    };
    return { id, x, z, heading, health: Math.ceil(health), cracks, target, isStunned: now <= dazedUntil, blow };
  });
  return { gone, monsters, circles, spells, weakSpot };
}

/** What a hunt has to know to carry on from an update. */
export function awakeIn({ monsters }: HuntUpdate, time: number) {
  return monsters.map(({ blow, isStunned: _, ...monster }) => {
    const { kind } = POSTS[monster.id]!;
    const landsAt = Math.floor(time) + (blow?.landsIn ?? 0);
    const attack: Attack | undefined = blow && {
      ...{ id: blow.id, target: blow.target, result: blow.result, landsAt },
      kind: kind === 'mossling' ? 'claw' : 'sling',
      startsAt: landsAt - steps(strengthOf(kind).warning),
    };
    return { ...monster, attack };
  });
}
