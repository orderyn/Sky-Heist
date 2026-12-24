import type { Session } from '../online/session';
import { isInHole, worldToGrid } from '../sim/arena';
import { type Role, roleIn } from '../sim/roles';
import { isRed, isReeling, type StrikeKind } from '../sim/warden';
import { steps, tuning } from '../tuning';

/** What a player has to know about the big attacks right now, and their part in it. */
export interface Call {
  /** `opening` is the moment to attack. */
  mood: 'calm' | 'urgent' | 'opening';
  title: string;
  job: string;
}

/** A big attack is announced this long before the tiles turn red, in seconds. */
const AHEAD = 6;
/** A healer is told of broken ground until this long after it has fallen. */
const NEWS_OF_HOLES = steps(6);

const NAMES: Record<StrikeKind, string> = { slam: 'Crushing Slam', mark: 'Shockmarks' };

const BEFORE_SLAM: Record<Role, string> = {
  tank: 'Turn the Warden away from your team',
  dps: 'Save Breaker for right after it',
  subDps: 'Get five cracks ready',
  healer: 'Keep the tank above 100 health',
};

const WITH_MARKS: Record<Role, string> = {
  tank: 'Lead the red tiles to the front edge',
  dps: 'Lead the red tiles to the back edge',
  subDps: 'Lead the red tiles to a far edge',
  healer: 'Lead the red tiles to an edge, then mend a hole',
};

type Situation = Pick<
  Session,
  'me' | 'fighting' | 'strikes' | 'holes' | 'reelsUntil' | 'nextBigAttack'
>;

/** Picks what matters the most to a player, if anything does. */
export function callFor(situation: Situation): Call | undefined {
  const { me, fighting, strikes, holes, nextBigAttack: next } = situation;
  const { time, state } = me;
  if (!fighting || me.health === 0 || state.respawnLeft > 0) return undefined;
  const role = roleIn(me.seat);
  const place = worldToGrid(me.at.x, me.at.z);
  const isReady = state.skillCooldown === 0;

  if (holes.some((hole) => time < hole.fallsAt && isInHole(place, hole))) {
    return { mood: 'urgent', title: 'The ground is breaking', job: 'Get off these tiles' };
  }

  if (isReeling(situation, time)) {
    const job =
      role === 'dps' && isReady
        ? 'Use Breaker now, from behind'
        : `Every hit does ${tuning.warden.reeling.bonus * 100}% more damage`;
    return { mood: 'opening', title: 'The Warden is reeling', job };
  }

  const strike = strikes.find(({ startsAt, landsAt }) => startsAt <= time && time < landsAt);
  if (strike?.kind === 'mark') {
    return { mood: 'urgent', title: NAMES.mark, job: WITH_MARKS[role] };
  }
  if (strike) {
    const onRed = isRed(place, 'slam', strike);
    const stays = role === 'tank';
    const mood = onRed || stays ? 'urgent' : 'calm';
    const job = `${onRed === stays ? 'Stay' : 'Get'} ${stays ? 'on the red and parry' : 'off the red'}`;
    return { mood, title: NAMES.slam, job };
  }

  if (next && next.seconds <= AHEAD) {
    const { kind, seconds } = next;
    const title = `${NAMES[kind]} in ${Math.max(1, Math.ceil(seconds))}`;
    return { mood: 'calm', title, job: (kind === 'slam' ? BEFORE_SLAM : WITH_MARKS)[role] };
  }

  if (role === 'healer' && isReady && holes.some(({ fallsAt }) => time < fallsAt + NEWS_OF_HOLES)) {
    const job = `Mend the hole${holes.length > 1 ? ' that matters most' : ''}`;
    return { mood: 'calm', title: 'Broken ground', job };
  }
  return undefined;
}
