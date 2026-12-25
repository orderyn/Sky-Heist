import { apart, gridToWorld, type Point, type Stone } from './arena';
import { WARDEN } from './combat';
import type { Fight } from './fight';
import type { Role } from './roles';

/** Something to attack: the Warden, a pillar or the hand. */
export interface Goal {
  id: number;
  kind: 'warden' | Stone['kind'];
  at: Point;
  health: number;
  cracks: number;
}

/** Until the blast, the pillars are cover. Stand-ins leave each of them at least this much health. */
const COVER = 200;
/** After it they wear every one of them down to this, and only then break all three. */
const LOW = 48;

/** Everything that can be attacked. The Warden comes first. */
export function goalsOf({ warden, arena }: Fight): Goal[] {
  const { health, cracks } = warden;
  return [
    { id: WARDEN, kind: 'warden', at: { x: 0, z: 0 }, health, cracks },
    ...arena.standingStones.map((stone) => {
      const { id, kind, q, r, health, cracks } = stone;
      return { id, kind, at: gridToWorld(q, r), health, cracks };
    }),
  ];
}

/** Whether all the pillars have to go right now, because they are nearly broken or because one would grow back. */
export function isTimeToFinish({ arena, isBlastDue }: Fight): boolean {
  const pillars = arena.stones.filter(({ kind }) => kind === 'pillar');
  const isBroken = pillars.some(({ goneAt }) => goneAt !== undefined);
  return pillars.length > 0 && !isBlastDue && (isBroken || pillars.every(({ health }) => health <= LOW));
}

/** Whether it helps the team to hit something at the moment, with this much damage or a little. */
export function isWorthHitting(fight: Fight, { kind, health }: Goal, damage = 0): boolean {
  if (kind === 'warden') return !fight.isShielded;
  if (kind === 'hand') return true;
  return health - damage > (fight.isBlastDue ? COVER : LOW) || isTimeToFinish(fight);
}

/** What someone in this place goes for: the hand while it holds a teammate, then the closest pillar, and otherwise the Warden. */
export function chooseGoal(fight: Fight, role: Role, from: Point): Goal {
  const [warden, ...stones] = goalsOf(fight);
  const hand = stones.find(({ kind }) => kind === 'hand');
  // The tank keeps the Warden busy in the meantime.
  if (hand && role !== 'tank') return hand;
  const pillars = stones.filter((one) => one.kind === 'pillar' && isWorthHitting(fight, one));
  return pillars.sort((a, b) => apart(a.at, from) - apart(b.at, from))[0] ?? warden!;
}
