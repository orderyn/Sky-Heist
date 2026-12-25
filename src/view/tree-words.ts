import { type Keystone, type Large, NODES, type Trait, TRAITS, type TreeNode } from '../hero/tree';
import type { Role } from '../sim/roles';
import { tuning } from '../tuning';

const { large, keystones } = tuning;
const percent = (share: number) => `${Math.round(share * 100)}%`;
/** How much sooner something is over that takes this share of the time. */
const sooner = (share: number) => percent(1 - share);

/** What a small node is called, and what it adds after its number. */
const ADDS: Record<Trait, readonly [name: string, adds: string]> = {
  health: ['Health', 'more health'],
  armor: ['Armor', 'less damage taken'],
  damage: ['Damage', 'more damage'],
  speed: ['Attack speed', 'faster attacks'],
  behind: ['From behind', 'more damage from behind'],
  healing: ['Healing', 'more healing'],
  haste: ['Quick skills', 'faster return of E and R'],
  meter: ['Meter', 'faster special meter'],
  skill: ['Strong skills', 'more damage with E and R'],
  special: ['Special skills', 'more damage with special skills'],
  reach: ['Range', 'longer attack range'],
  stones: ['Stone', 'more damage to pillars and hands'],
  reviving: ['Reviving', 'faster reviving'],
};
const ON_TOUCH: Partial<Record<Trait, string>> = {
  haste: 'faster return of your two skills',
  skill: 'more damage with your two skills',
};

/** The kinds of nodes, which each have a color. */
export const KIND: Record<Trait, 'harm' | 'life' | 'pace'> = {
  ...{ damage: 'harm', behind: 'harm', skill: 'harm', special: 'harm', stones: 'harm', reach: 'harm' },
  ...{ health: 'life', armor: 'life', healing: 'life', reviving: 'life' },
  ...{ speed: 'pace', haste: 'pace', meter: 'pace' },
};

const LARGE: Record<Large, [name: string, text: string]> = {
  wideBulwark: ['Wide Bulwark', `Bulwark is ${large.wideBulwark} m wide instead of ${tuning.bulwark.width}.`],
  thickSkin: ['Thick Skin', `You take ${percent(large.thickSkin)} less damage.`],
  steadyHands: ['Steady Hands', `A missed parry leaves you stuck for ${tuning.parry.missPenalty * large.steadyHands} s instead of ${tuning.parry.missPenalty} s.`],
  heavyShield: ['Heavy Shield', `Shield Throw does ${percent(large.heavyShield)} more damage and makes ${tuning.shieldThrow.cracks + 1} cracks instead of ${tuning.shieldThrow.cracks}.`],
  riposte: ['Second Breath', `Each parry gives you back ${percent(large.riposte)} of your health.`],
  splinter: ['Splinter', 'Breaker leaves one crack behind.'],
  backstab: ['Backstab', `You do ${percent(large.backstab)} more damage from behind, in any role.`],
  quickFeet: ['Quick Feet', `Your dash is back after ${tuning.dash.cooldown * large.quickFeet} s instead of ${tuning.dash.cooldown} s.`],
  longFrenzy: ['Long Frenzy', `Frenzy lasts ${large.longFrenzy} s instead of ${tuning.frenzy.duration} s.`],
  headStart: ['Head Start', `Your special meter is ${percent(large.headStart)} full when a boss fight begins.`],
  fullQuiver: ['Full Quiver', `Volley makes ${tuning.volley.cracks + 1} cracks instead of ${tuning.volley.cracks}.`],
  longArm: ['Long Arm', `Your attacks reach ${percent(large.longArm)} farther.`],
  stonebreaker: ['Stonebreaker', `You do ${percent(large.stonebreaker)} more damage to pillars and hands.`],
  longWeakSpot: ['Deep Mark', `Weak Spot lasts ${large.longWeakSpot} s instead of ${tuning.weakSpot.duration} s.`],
  opportunist: ['Opportunist', `You do ${percent(large.opportunist)} more damage to a boss that reels and to a monster that is stunned.`],
  walkingMend: ['Walking Mend', 'The circle of Mend goes with you.'],
  helpingHand: ['Helping Hand', 'You get teammates back up twice as fast.'],
  openHeart: ['Open Heart', `All healing gives you ${percent(large.openHeart)} more.`],
  strongBarrier: ['Strong Barrier', `Barrier takes ${large.strongBarrier} damage instead of ${tuning.barrier.amount}.`],
  coolFeet: ['Cool Feet', 'Burning ground hurts you half as much.'],
  swift: ['Swift', `E and R are back ${percent(large.swift)} faster.`],
  rhythm: ['Rhythm', `A parry fills your special meter ${percent(large.rhythm)} more.`],
  grit: ['Grit', `${percent(large.grit)} more health.`],
  focus: ['Focus', `Special skills do ${percent(large.focus)} more damage.`],
};
const LARGE_ON_TOUCH: Partial<Record<Large, string>> = { swift: `Your two skills are back ${percent(large.swift)} faster.` };

const KEYSTONES: Record<Keystone, [name: string, gain: string, price: string]> = {
  unmoved: [
    'Unmoved',
    `When you parry a Slam as the tank, the boss reels for ${keystones.unmoved.reeling} s instead of ${tuning.warden.reeling.duration} s.`,
    'A missed parry leaves you stuck twice as long.',
  ],
  glassBlade: ['Glass Blade', `${percent(keystones.glassBlade.damage - 1)} more damage.`, `${sooner(keystones.glassBlade.health)} less health.`],
  deepCracks: [
    'Deep Cracks',
    `Every target can have ${keystones.deepCracks.most} cracks instead of ${tuning.mostCracks}, for the whole team.`,
    `Your ordinary attacks do ${sooner(keystones.deepCracks.hits)} less damage.`,
  ],
  borrowedLight: ['Borrowed Light', 'Your orbs heal twice as much.', 'Nothing that you do heals yourself.'],
  twoSteps: [
    'Two Steps',
    'You can dash twice in a row.',
    `Each dash takes ${keystones.twoSteps.wait} s to come back instead of ${tuning.dash.cooldown} s.`,
  ],
  perfectTiming: ['Perfect Timing', 'A parry fills your special meter twice as much.', 'Skills and blocks do not fill it any more.'],
  lastStand: [
    'Last Stand',
    'Once in each boss fight, a hit that would take you down leaves you at 1 health.',
    'Your teammates need twice as long to get you back up.',
  ],
  quietHeart: ['Quiet Heart', `${percent(keystones.quietHeart.health - 1)} more health.`, 'Your special meter fills half as fast.'],
};

/** What the parts of the tree are good for. */
export const PART_TEXTS: Record<Role, string> = {
  tank: 'Health and parrying',
  dps: 'Damage and speed',
  healer: 'Healing and reviving',
  subDps: 'Range and cracks',
};

export interface NodeText {
  name: string;
  gain: string;
  /** What a keystone takes for it. */
  price?: string;
  /** Why it does nothing for this role. */
  warning?: string;
}

const isTrait = (gives: TreeNode['gives']): gives is Trait => gives in TRAITS;

/** What a node is called and does, for somebody in this role who has these nodes. */
export function textOf({ gives, only }: TreeNode, role: Role, taken: readonly number[], onTouch = false): NodeText {
  const warning = warningFor(gives, only, role, taken);
  const rest = warning === undefined ? {} : { warning };
  if (isTrait(gives)) {
    const [name, text] = ADDS[gives];
    const adds = (onTouch && ON_TOUCH[gives]) || text;
    return { name, gain: `${TRAITS[gives]}% ${adds}.`, ...rest };
  }
  if (gives in KEYSTONES) {
    const [name, gain, price] = KEYSTONES[gives as Keystone];
    return { name, gain, price, ...rest };
  }
  const [name, gain] = LARGE[gives as Large];
  return { name, gain: (onTouch && LARGE_ON_TOUCH[gives as Large]) || gain, ...rest };
}

const NAMES: Record<Role, string> = { tank: 'the tank', dps: 'the DPS', subDps: 'the Sub-DPS', healer: 'the healer' };

function warningFor(gives: TreeNode['gives'], only: Role | undefined, role: Role, taken: readonly number[]): string | undefined {
  if (only && only !== role) return `This only helps ${NAMES[only]}. For you, it is just a step on the way.`;
  if ((gives === 'healing' || gives === 'borrowedLight') && role !== 'healer') return 'Only the healer heals. For you, it is just a step on the way.';
  if (gives === 'unmoved' && role !== 'tank') return 'Only the tank can parry a Slam.';
  const strikesFromBehind = role === 'dps' || taken.some((id) => NODES[id]!.gives === 'backstab');
  if (gives === 'behind' && !strikesFromBehind) return 'This only counts together with Backstab, or for the DPS.';
  return undefined;
}

/** Everything that the small nodes add up to, and the names of the others. */
export function sumOf(taken: readonly number[], onTouch = false): string[] {
  const nodes = taken.map((id) => NODES[id]!);
  const sums = (Object.keys(TRAITS) as Trait[]).flatMap((trait) => {
    const count = nodes.filter(({ gives }) => gives === trait).length;
    return count > 0 ? [`${count * TRAITS[trait]}% ${(onTouch && ON_TOUCH[trait]) || ADDS[trait][1]}`] : [];
  });
  return [...sums, ...nodes.filter(({ size }) => size !== 'small').map((node) => textOf(node, 'tank', []).name)];
}
