import type { Session } from '../online/session';
import type { Figure } from '../online/teammate';
import { isInHole, ISLANDS, worldToGrid } from '../sim/arena';
import { shelters } from '../sim/combat';
import { type Role, roleIn } from '../sim/roles';
import { isRed, isReeling, type Strike, type StrikeKind } from '../sim/warden';
import { STEP, steps, tuning } from '../tuning';
import { mention } from './words';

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

const NAMES: Record<StrikeKind, string> = {
  slam: 'Crushing Slam',
  mark: 'Shockmarks',
  pillars: 'Pillars',
  grasp: 'Grasp',
  skyfall: 'Skyfall',
};

const WITH_MARKS: Record<Role, string> = {
  tank: 'Lead the red tiles to the front edge',
  dps: 'Lead the red tiles to the back edge',
  subDps: 'Lead the red tiles to a far edge',
  healer: 'Lead the red tiles to an edge, then mend a hole',
};

const TO_DODGE = 'Dash when the tile under you turns white';

const BEFORE: Record<StrikeKind, Record<Role, string>> = {
  slam: {
    tank: 'Turn the Warden away from your team',
    dps: 'Save Breaker for right after it',
    subDps: 'Get five cracks ready',
    healer: 'Keep the tank above 100 health',
  },
  mark: WITH_MARKS,
  pillars: {
    tank: 'Hide behind one, and shelter whoever cannot',
    dps: 'Hide behind one, and save Breaker for later',
    subDps: 'Hide behind one, and save Volley for later',
    healer: 'Hide behind one, and heal while you wait',
  },
  grasp: { tank: 'Keep the Warden looking at you', dps: TO_DODGE, subDps: TO_DODGE, healer: TO_DODGE },
  skyfall: {
    tank: 'Stand on the island your team can spare',
    dps: 'Join the tank, to share the hit',
    subDps: 'Join the tank, to share the hit',
    healer: 'Join the tank, and save Mend for after it',
  },
};

const IN_COVER: Record<Role, string> = {
  tank: 'Raise Bulwark for anyone without cover',
  dps: 'Weaken your pillar, but do not break it yet',
  subDps: 'Weaken all three, but break none yet',
  healer: 'Stay in cover, and heal your team',
};

const AT_PILLARS: Record<Role, string> = {
  tank: 'Take one of them with the healer',
  dps: 'Finish one with Breaker',
  subDps: 'Crack all three with Volley',
  healer: 'Take one of them with the tank',
};

const TO_THE_RESCUE: Record<Role, string> = {
  tank: 'Keep the Warden looking away from them',
  dps: 'Break the hand',
  subDps: 'Crack the hand for Breaker',
  healer: 'Keep them alive',
};

type Situation = Pick<
  Session,
  | 'me'
  | 'team'
  | 'fighting'
  | 'strikes'
  | 'arena'
  | 'phase'
  | 'changesUntil'
  | 'reelsUntil'
  | 'nextBigAttack'
>;

/** What matters comes first. */
const CALLS = [
  whenHeld,
  onBreakingGround,
  whenGrabbedAt,
  inAChange,
  whileReeling,
  underAStrike,
  atTheStones,
  soon,
  atAHole,
];

/** Picks what matters the most to a player, if anything does. */
export function callFor(situation: Situation): Call | undefined {
  const { me, fighting } = situation;
  if (!fighting || me.health === 0 || me.state.respawnLeft > 0 || me.state.thrown) return undefined;
  for (const find of CALLS) {
    const call = find(situation);
    if (call) return call;
  }
  return undefined;
}

/** Whole seconds until a step on the clock, never less than one. */
const secondsTo = (step: number, time: number) => Math.max(1, Math.ceil((step - time) * STEP));

const roleOf = ({ me }: Situation) => roleIn(me.seat);
const placeOf = ({ me }: Situation) => worldToGrid(me.at.x, me.at.z);
const isReady = ({ me }: Situation) => me.state.skillCooldown === 0;
const isSecondReady = ({ me }: Situation) => me.state.secondCooldown === 0;

/** The big attacks whose tiles are red right now. */
const coming = ({ strikes, me: { time } }: Situation) =>
  strikes.filter(({ startsAt, landsAt }) => startsAt <= time && time < landsAt);

/** How many islands have not fallen and are not about to. */
const islandsLeft = ({ arena }: Situation) =>
  ISLANDS.filter((_, island) => !arena.losses.some((loss) => loss.island === island)).length;
const isLastIsland = (situation: Situation) => islandsLeft(situation) === 1;

function whenHeld({ me }: Situation): Call | undefined {
  const { heldLeft } = me.state;
  if (heldLeft === 0) return undefined;
  const job = `Your team has ${secondsTo(heldLeft, 0)} s to break it`;
  return { mood: 'urgent', title: 'A hand has caught you', job };
}

function onBreakingGround(situation: Situation): Call | undefined {
  const { arena, me } = situation;
  const place = placeOf(situation);
  const isDue = ({ fallsAt }: { fallsAt: number }) => me.time < fallsAt;
  const tile = arena.standing(place.q, place.r);
  const loss = tile && arena.losses.find((one) => isDue(one) && one.island === tile.island);
  if (loss?.island !== undefined) {
    return islandsLeft(situation) > 0
      ? { mood: 'urgent', title: 'This island is falling', job: 'Get to another one' }
      : { mood: 'urgent', title: 'The last island is falling', job: 'Attack with all you have' };
  }
  const isBreaking = loss || arena.holes.some((hole) => isDue(hole) && isInHole(place, hole));
  if (!isBreaking) return undefined;
  return { mood: 'urgent', title: 'The ground is breaking', job: 'Get off these tiles' };
}

function whenGrabbedAt(situation: Situation): Call | undefined {
  const isMine = ({ kind, follows, lost }: Strike) =>
    kind === 'grasp' && follows === situation.me.seat && !lost;
  if (!coming(situation).some(isMine)) return undefined;
  return { mood: 'urgent', title: 'A hand is coming for you', job: TO_DODGE };
}

function inAChange({ me, phase, changesUntil }: Situation): Call | undefined {
  if (me.time >= changesUntil) return undefined;
  const { splits } = tuning.phases[phase]!;
  const job = splits ? 'The island splits in three' : 'Pillars and a grabbing hand come next';
  return { mood: 'calm', title: `Phase ${phase + 1}`, job };
}

function whileReeling(situation: Situation): Call | undefined {
  if (!isReeling(situation, situation.me.time)) return undefined;
  return { mood: 'opening', title: 'The Warden is reeling', job: inAnOpening(situation) };
}

/** What someone can add while it lasts. */
function inAnOpening(situation: Situation): string {
  const role = roleOf(situation);
  if (role === 'subDps' && isSecondReady(situation)) return 'Use Weak Spot now';
  if (role === 'dps' && isReady(situation)) return 'Use Breaker now, from behind';
  if (role === 'dps' && isSecondReady(situation)) return 'Use Frenzy now, from behind';
  return `Every hit does ${tuning.warden.reeling.bonus * 100}% more damage`;
}

function underAStrike(situation: Situation): Call | undefined {
  const { me, team, arena } = situation;
  const [strike] = coming(situation).filter(({ lost }) => !lost);
  if (!strike) return undefined;
  const role = roleOf(situation);
  const onRed = isRed(placeOf(situation), strike, arena);
  const title = `${NAMES[strike.kind]} in ${secondsTo(strike.landsAt, me.time)}`;
  switch (strike.kind) {
    case 'mark':
      return { mood: 'urgent', title: NAMES.mark, job: WITH_MARKS[role] };
    case 'slam': {
      const stays = role === 'tank';
      const job = `${onRed === stays ? 'Stay' : 'Get'} ${stays ? 'on the red and parry' : 'off the red'}`;
      return { mood: onRed || stays ? 'urgent' : 'calm', title: NAMES.slam, job };
    }
    case 'pillars': {
      const isSafe =
        !onRed || [me, ...team].some(({ state, at }) => shelters({ ...state, position: at }, me.at));
      const cover = role === 'tank' ? 'Get behind a pillar, or raise Bulwark' : 'Get behind a pillar';
      const blast = title.replace(NAMES.pillars, 'Blast');
      return isSafe
        ? { mood: 'calm', title: blast, job: IN_COVER[role] }
        : { mood: 'urgent', title: blast, job: cover };
    }
    case 'grasp': {
      const caught = team.find(({ seat }) => seat === strike.follows);
      return caught && rescue(caught, role, `A hand is coming for ${mention(caught)}`);
    }
    case 'skyfall': {
      if (!onRed) return { mood: 'urgent', title, job: 'Get to the island with the arrows' };
      const isLast = isLastIsland(situation);
      const help = isSecondReady(situation) ? ', and use Barrier now' : ', then use Mend';
      const then = isLast ? ', and attack with all you have' : role === 'healer' ? help : '';
      return { mood: 'calm', title, job: `Stay to share the hit${then}` };
    }
  }
}

/** What everyone does about a teammate whom the hand holds or is about to. */
function rescue(caught: Figure, role: Role, title: string): Call {
  // Without the DPS, there is no Breaker for the cracks.
  const breaks = role === 'subDps' && roleIn(caught.seat) === 'dps';
  return { mood: 'urgent', title, job: TO_THE_RESCUE[breaks ? 'dps' : role] };
}

function atTheStones(situation: Situation): Call | undefined {
  const { arena, team, me } = situation;
  const role = roleOf(situation);
  const hand = arena.standingStones.find(({ kind }) => kind === 'hand');
  const caught = hand && team.find(({ seat }) => seat === hand.holds);
  if (caught) {
    const thrownAt = hand.risesAt + steps(tuning.warden.grasp.holds);
    return rescue(caught, role, `Free ${mention(caught)} in ${secondsTo(thrownAt, me.time)}`);
  }
  if (!arena.hasPillar) return undefined;
  const job = AT_PILLARS[role];
  const broken = arena.stones.flatMap(({ kind, goneAt }) => (kind === 'pillar' ? (goneAt ?? []) : []));
  if (broken.length === 0) return { mood: 'calm', title: 'Break all three pillars together', job };
  const growsAt = Math.min(...broken) + steps(tuning.warden.pillars.growsBackAfter);
  const others = broken.length === 1 ? 'the other two' : 'the last one';
  return { mood: 'urgent', title: `Break ${others} in ${secondsTo(growsAt, me.time)}`, job };
}

function soon(situation: Situation): Call | undefined {
  const { nextBigAttack: next } = situation;
  if (!next || next.seconds > AHEAD) return undefined;
  const { kind, seconds } = next;
  const job =
    kind === 'skyfall' && isLastIsland(situation)
      ? 'It takes the last island, so attack with all you have'
      : BEFORE[kind][roleOf(situation)];
  return { mood: 'calm', title: `${NAMES[kind]} in ${Math.max(1, Math.ceil(seconds))}`, job };
}

function atAHole(situation: Situation): Call | undefined {
  const { arena: { holes }, me } = situation;
  const isNews = holes.some(({ fallsAt }) => me.time < fallsAt + NEWS_OF_HOLES);
  if (roleOf(situation) !== 'healer' || !isReady(situation) || !isNews) return undefined;
  const job = `Mend the hole${holes.length > 1 ? ' that matters most' : ''}`;
  return { mood: 'calm', title: 'Broken ground', job };
}
