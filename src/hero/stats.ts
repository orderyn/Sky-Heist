import type { Role } from '../sim/roles';
import { tuning } from '../tuning';
import { type Build, mostNodes, PLAIN } from './hero';
import { isWhole, type Keystone, type Large, NODES, type Trait, TRAITS, unpackTree } from './tree';

/**
 * Everything about a player that depends on their role, their level and their
 * skill tree. Times are in seconds. What is not in here is the same for
 * everyone.
 */
export interface Stats {
  readonly role: Role;
  readonly level: number;
  health: number;
  /** These multiply what they do, and what is done to them. */
  damage: number;
  /** For ordinary attacks, for both skills, and for special skills, on top of `damage`. */
  hits: number;
  skills: number;
  specials: number;
  /** Against pillars and the hand, and against whatever cannot defend itself. */
  stones: number;
  openings: number;
  healing: number;
  /** What the healer's orbs give back, on top of `healing`. */
  orbs: number;
  taken: number;
  healed: number;
  fire: number;

  interval: number;
  reach: number;
  skillWait: number;
  secondWait: number;
  parryWindow: number;
  missPenalty: number;
  /** A dash comes back after this long, and they can save up this many. */
  dashWait: number;
  dashes: number;
  /** How much more damage they do from behind. */
  behind: number;

  /** What fills their meter, and how full it is when a fight begins. */
  charge: { hit: number; parry: number; block: number; skill: number };
  headStart: number;

  bulwarkWidth: number;
  throwCracks: number;
  /** How long the boss reels when they stand up to it. */
  reeling: number;
  /** The share of their health that a parry gives them back. */
  parryHeals: number;
  /** How many cracks a Breaker leaves. */
  keptCracks: number;
  frenzy: number;
  volleyCracks: number;
  weakSpot: number;
  barrier: number;
  mendFollows: boolean;
  /** Nothing that they do heals themselves. */
  selfless: boolean;
  /** How fast they get others up, and how long it takes others to get them up. */
  reviving: number;
  revival: number;
  /** How many cracks a target can have while they are around. */
  mostCracks: number;
  /** Once a fight, a hit cannot take them down. */
  lastStand: boolean;
}

function add({ level, tree }: Build, role: Role): Stats {
  const taken = unpackTree(tree);
  // Whatever does not fit together counts for nothing.
  const nodes = taken.length <= mostNodes(level) && isWhole(role, taken) ? taken.map((id) => NODES[id]!) : [];
  const has = (gift: Large | Keystone) => nodes.some(({ gives, only }) => gives === gift && (!only || only === role));
  /** How much all the small nodes of a kind add, as a share. */
  const sum = (trait: Trait) => (nodes.filter(({ gives }) => gives === trait).length * TRAITS[trait]) / 100;
  const { large, keystones, levels } = tuning;
  const base = tuning.roles[role];
  const grown = 1 + levels.growth.hero * (level - 1);
  const pick = (gift: Large | Keystone, yes: number, no = 1) => (has(gift) ? yes : no);

  const wait = 1 / ((1 + sum('haste')) * pick('swift', 1 + large.swift));
  const meter = (1 + sum('meter')) * pick('quietHeart', keystones.quietHeart.meter);
  const { charge } = tuning;
  const isTiming = has('perfectTiming');
  const behind = (role === 'dps' ? tuning.behind.bonus : 0) + pick('backstab', large.backstab, 0);
  return {
    ...{ role, level },
    health: Math.round(
      base.health *
        grown *
        (1 + sum('health') + pick('grit', large.grit, 0)) *
        pick('glassBlade', keystones.glassBlade.health) *
        pick('quietHeart', keystones.quietHeart.health),
    ),
    damage: grown * (1 + sum('damage')) * pick('glassBlade', keystones.glassBlade.damage),
    hits: pick('deepCracks', keystones.deepCracks.hits),
    // The tank's Bulwark does no damage, so this is all about the Shield Throw.
    skills: (1 + sum('skill')) * pick('heavyShield', 1 + large.heavyShield),
    specials: 1 + sum('special') + pick('focus', large.focus, 0),
    stones: 1 + sum('stones') + pick('stonebreaker', large.stonebreaker, 0),
    openings: 1 + pick('opportunist', large.opportunist, 0),
    healing: grown * (1 + sum('healing')),
    orbs: pick('borrowedLight', keystones.borrowedLight.orbs),
    taken: (1 - sum('armor')) * pick('thickSkin', 1 - large.thickSkin),
    healed: pick('openHeart', 1 + large.openHeart),
    fire: pick('coolFeet', large.coolFeet),

    interval: base.interval / (1 + sum('speed')),
    reach: base.reach * (1 + sum('reach') + pick('longArm', large.longArm, 0)),
    skillWait: base.skillWait * wait,
    secondWait: base.secondWait * wait,
    parryWindow: base.parryWindow,
    missPenalty: tuning.parry.missPenalty * pick('steadyHands', large.steadyHands) * pick('unmoved', keystones.unmoved.missed),
    dashWait: pick('twoSteps', keystones.twoSteps.wait, tuning.dash.cooldown) * pick('quickFeet', large.quickFeet),
    dashes: pick('twoSteps', 2),
    behind: behind > 0 ? behind + sum('behind') : 0,

    charge: {
      hit: charge.hit[role] * meter,
      parry: charge.parry * meter * pick('rhythm', 1 + large.rhythm) * (isTiming ? keystones.perfectTiming.parry : 1),
      block: isTiming ? 0 : charge.block * meter,
      skill: isTiming ? 0 : charge.skill * meter,
    },
    headStart: pick('headStart', large.headStart, 0),

    bulwarkWidth: pick('wideBulwark', large.wideBulwark, tuning.bulwark.width),
    throwCracks: tuning.shieldThrow.cracks + pick('heavyShield', 1, 0),
    reeling: pick('unmoved', keystones.unmoved.reeling, tuning.warden.reeling.duration),
    parryHeals: pick('riposte', large.riposte, 0),
    keptCracks: pick('splinter', 1, 0),
    frenzy: pick('longFrenzy', large.longFrenzy, tuning.frenzy.duration),
    volleyCracks: tuning.volley.cracks + pick('fullQuiver', 1, 0),
    weakSpot: pick('longWeakSpot', large.longWeakSpot, tuning.weakSpot.duration),
    barrier: pick('strongBarrier', large.strongBarrier, tuning.barrier.amount) * grown * (1 + sum('healing')),
    mendFollows: has('walkingMend'),
    selfless: has('borrowedLight'),
    reviving: (1 + sum('reviving')) * pick('helpingHand', large.helpingHand),
    revival: pick('lastStand', keystones.lastStand.revival),
    mostCracks: pick('deepCracks', keystones.deepCracks.most, tuning.mostCracks),
    lastStand: has('lastStand'),
  };
}

const known = new Map<string, Stats>();
/** Enough for everyone who plays at the same time. */
const MOST_KNOWN = 2000;

/** For tests that change the tuning after somebody has already used it. */
export const forgetStats = () => known.clear();

/** What somebody with this level and these nodes can do. The same build always gives the same object. */
export function statsOf(role: Role, build: Build = PLAIN): Stats {
  const key = `${role} ${build.level} ${build.tree}`;
  let stats = known.get(key);
  if (!stats) {
    if (known.size >= MOST_KNOWN) known.clear();
    known.set(key, (stats = add(build, role)));
  }
  return stats;
}
