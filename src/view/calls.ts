import type { Session } from '../online/session';
import type { Figure } from '../online/teammate';
import { isInHole, ISLANDS, isPartOf, worldToGrid } from '../sim/arena';
import type { Boss } from '../sim/bosses';
import { shelters } from '../sim/combat';
import { type Role, roleIn } from '../sim/roles';
import { isBlowing, isRed, isReeling, type Strike, type StrikeKind, waveAt } from '../sim/warden';
import { STEP, steps, tuning } from '../tuning';
import { canBlockFire, freeRocks } from './danger';
import { BOSS_TEXTS, mention } from './words';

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
/** A wave that is this close, in metres, calls for a jump. */
const JUMP_NOW = tuning.warden.quake.speed * 0.42;
/** Whoever is this far down is on their way off the island, in metres. */
const BELOW = -0.6;
/** Whoever is this far from the boss while the wind blows is close to the edge, in metres. */
const FAR_OUT = 7.5;

const NAMES: Record<StrikeKind, string> = {
  slam: 'Crushing Slam',
  mark: 'Shockmarks',
  pillars: 'Pillars',
  grasp: 'Grasp',
  skyfall: 'Skyfall',
  breath: 'Fire Breath',
  meteor: 'Meteors',
  quake: 'Shockwaves',
  gale: 'Gale',
};

const WITH_MARKS: Record<Role, string> = {
  tank: 'Lead the red tiles to the front edge',
  dps: 'Lead the red tiles to the back edge',
  subDps: 'Lead the red tiles to a far edge',
  healer: 'Lead the red tiles to an edge, then mend a hole',
};

const TO_DODGE = 'Dash when the tile under you turns white';
const TO_CATCH = 'Get ready to stand under one rock each';
const TO_JUMP = 'Jump when a wave reaches you';
const UPWIND = 'Get close to the boss';

const forAll = (job: string): Record<Role, string> => ({ tank: job, dps: job, subDps: job, healer: job });

const BEFORE: Record<StrikeKind, Record<Role, string>> = {
  slam: {
    tank: 'Turn the boss away from your team',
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
  grasp: { ...forAll(TO_DODGE), tank: 'Keep the boss looking at you' },
  skyfall: {
    tank: 'Stand on the island your team can spare',
    dps: 'Join the tank, to share the hit',
    subDps: 'Join the tank, to share the hit',
    healer: 'Join the tank, and save Mend for after it',
  },
  breath: {
    tank: 'Turn the boss away, and save Bulwark for it',
    dps: 'Stay behind the boss, and save Breaker',
    subDps: 'Stay behind the boss, and get five cracks ready',
    healer: 'Stay out of its sight',
  },
  meteor: forAll(TO_CATCH),
  quake: forAll(TO_JUMP),
  gale: { ...forAll(UPWIND), tank: 'Get close to the boss, and save Bulwark for the wind' },
};

/** What each phase after the first brings. */
const NEWS: Record<Boss, string[]> = {
  warden: ['', 'Pillars and a grabbing hand come next', 'The island splits in three'],
  ember: ['', 'Pillars come next, to hide behind', 'The edge of the island falls'],
  storm: ['', 'A strong wind and a grabbing hand come next', 'The island splits in three'],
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
  tank: 'Keep the boss looking away from them',
  dps: 'Break the hand',
  subDps: 'Crack the hand for Breaker',
  healer: 'Keep them alive',
};

type Situation = Pick<
  Session,
  | 'me'
  | 'team'
  | 'fighting'
  | 'boss'
  | 'strikes'
  | 'arena'
  | 'phase'
  | 'changesUntil'
  | 'reelsUntil'
  | 'nextBigAttack'
> &
  Partial<Pick<Session, 'isStopped'>>;

/** What matters comes first. */
const CALLS = [
  whenHeld,
  onBreakingGround,
  onBurningGround,
  whenGrabbedAt,
  inAChange,
  whileReeling,
  whileStopped,
  underAStrike,
  atTheStones,
  soon,
  atAHole,
];

/** Picks what matters the most to a player, if anything does. */
export function callFor(situation: Situation): Call | undefined {
  const { me, fighting } = situation;
  if (!fighting || me.health === 0 || me.state.respawnLeft > 0 || me.state.thrown || me.at.y < BELOW) return undefined;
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
  const loss = tile && arena.losses.find((one) => isDue(one) && isPartOf(tile, one));
  if (loss?.island !== undefined) {
    return islandsLeft(situation) > 0
      ? { mood: 'urgent', title: 'This island is falling', job: 'Get to another one' }
      : { mood: 'urgent', title: 'The last island is falling', job: 'Attack with all you have' };
  }
  const isBreaking = loss || arena.holes.some((hole) => isDue(hole) && isInHole(place, hole));
  if (!isBreaking) return undefined;
  return { mood: 'urgent', title: 'The ground is breaking', job: 'Get off these tiles' };
}

function onBurningGround(situation: Situation): Call | undefined {
  const { arena, me } = situation;
  if (me.at.y > 0 || !arena.isBurning(placeOf(situation))) return undefined;
  return { mood: 'urgent', title: 'You are standing in fire', job: 'Get off the burning ground' };
}

function whenGrabbedAt(situation: Situation): Call | undefined {
  const isMine = ({ kind, follows, lost }: Strike) =>
    kind === 'grasp' && follows === situation.me.seat && !lost;
  if (!coming(situation).some(isMine)) return undefined;
  return { mood: 'urgent', title: 'A hand is coming for you', job: TO_DODGE };
}

function inAChange({ me, phase, changesUntil, boss }: Situation): Call | undefined {
  if (me.time >= changesUntil) return undefined;
  return { mood: 'calm', title: `Phase ${phase + 1}`, job: NEWS[boss][phase]! };
}

function whileReeling(situation: Situation): Call | undefined {
  if (!isReeling(situation, situation.me.time)) return undefined;
  return { mood: 'opening', title: `The ${BOSS_TEXTS[situation.boss].name} is reeling`, job: inAnOpening(situation) };
}

function whileStopped(situation: Situation): Call | undefined {
  if (!situation.isStopped) return undefined;
  return { mood: 'opening', title: 'Time stands still', job: 'Attack with all you have' };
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
  const strikes = coming(situation).filter(({ lost }) => !lost);
  const [strike] = strikes;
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
        !onRed || [me, ...team].some(({ state, stats, at }) => shelters({ ...state, stats, position: at }, me.at));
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
    case 'breath': {
      if (canBlockFire(me)) {
        return { mood: 'urgent', title, job: onRed ? 'Stay, and raise Bulwark against it' : 'Get in front of it with Bulwark' };
      }
      const isSafe = !onRed || team.some(({ state, stats, at }) => shelters({ ...state, stats, position: at }, me.at));
      return { mood: isSafe ? 'calm' : 'urgent', title, job: `${isSafe ? 'Stay' : 'Get'} out of the fire` };
    }
    case 'meteor': {
      const rocks = freeRocks(situation, strikes);
      const isUnder = (rock: Strike) => isRed(placeOf(situation), rock, arena);
      if (rocks.some(isUnder)) return { mood: 'calm', title, job: 'Stay under this one' };
      return rocks.length > 0
        ? { mood: 'urgent', title, job: 'Get under one that nobody has' }
        : { mood: 'calm', title, job: 'Your team has them all' };
    }
    case 'quake': {
      const aways = strikes.map(({ landsAt }) => Math.hypot(me.at.x, me.at.z) - waveAt(landsAt, me.time));
      const away = Math.min(...aways.filter((one) => one > 0));
      if (away === Infinity) return undefined;
      return away <= JUMP_NOW && me.at.y <= 0
        ? { mood: 'urgent', title: 'Jump now', job: 'Clear the wave' }
        : { mood: 'calm', title: NAMES.quake, job: TO_JUMP };
    }
    case 'gale':
      return inTheWind(situation, strike);
  }
}

function inTheWind({ me, team }: Situation, { landsAt }: Strike): Call {
  if (!isBlowing(landsAt, me.time)) {
    const blowsAt = landsAt - steps(tuning.warden.gale.blows);
    const job = BEFORE.gale[roleIn(me.seat)];
    return { mood: 'calm', title: `${NAMES.gale} in ${secondsTo(blowsAt, me.time)}`, job };
  }
  const isSheltered = [me, ...team].some(({ state, stats, at }) => shelters({ ...state, stats, position: at }, me.at));
  if (isSheltered) return { mood: 'calm', title: NAMES.gale, job: 'Stay behind the shield' };
  const mood = Math.hypot(me.at.x, me.at.z) > FAR_OUT ? 'urgent' : 'calm';
  const job = roleIn(me.seat) === 'tank' && me.state.skillCooldown === 0 ? 'Raise Bulwark against it' : 'Run toward the boss';
  return { mood, title: NAMES.gale, job };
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
  const { arena: { holes, fires }, me } = situation;
  const isNews = holes.some(({ fallsAt }) => me.time < fallsAt + NEWS_OF_HOLES);
  if (roleOf(situation) !== 'healer' || !isReady(situation)) return undefined;
  if (!isNews && fires.length > 0) return { mood: 'calm', title: 'Burning ground', job: 'Put it out with Mend' };
  if (!isNews) return undefined;
  const job = `Mend the hole${holes.length > 1 ? ' that matters most' : ''}`;
  return { mood: 'calm', title: 'Broken ground', job };
}
