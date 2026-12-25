import { amountOf, type Extra, type ExtraValue, type Item, mainOf, type Rarity, type Slot, type Unique, type Worn } from '../hero/gear';
import type { Role } from '../sim/roles';
import { tuning } from '../tuning';

export const RARITY_NAMES: Record<Rarity, string> = { normal: 'Normal', magic: 'Magic', rare: 'Rare', unique: 'Unique' };
/** The styles have the same colors for text. */
export const RARITY_COLORS: Record<Rarity, number> = { normal: 0xe6e9ec, magic: 0x7fa8ff, rare: 0xffe14d, unique: 0xff8a3c };

/** For light, which has to show against a bright sky. */
export const RARITY_GLOWS: Record<Rarity, number> = { normal: 0xffffff, magic: 0x3f78ff, rare: 0xffd000, unique: 0xff5a00 };

export const SLOT_NAMES: Record<Slot, string> = {
  ...{ weapon: 'Weapon', helmet: 'Helmet', armor: 'Armor', boots: 'Boots', ring: 'Ring', amulet: 'Amulet' },
};
const WEAPON_NAMES: Record<Role, string> = { tank: 'Shield', dps: 'Greatsword', subDps: 'Longbow', healer: 'Staff' };

/** Items have another look from each of these levels on. */
const TIERS = [1, 6, 13, 21];
const METALS = ['Rusty', 'Iron', 'Steel', 'Skysteel'];
const WOODS = ['Ash', 'Yew', 'Elder', 'Skywood'];
const KINDS: Record<Exclude<Slot, 'weapon'>, string[]> = {
  helmet: ['Leather Cap', 'Iron Helm', 'Steel Helm', 'Skysteel Helm'],
  armor: ['Padded Coat', 'Chain Mail', 'Plate Armor', 'Skysteel Plate'],
  boots: ['Worn Boots', 'Travel Boots', 'Steel Boots', 'Cloud Boots'],
  ring: ['Copper Ring', 'Silver Ring', 'Gold Ring', 'Star Ring'],
  amulet: ['Bone Amulet', 'Silver Amulet', 'Gold Amulet', 'Star Amulet'],
};

/** Magic items are named after the first thing that they add. */
const AFTER: Record<Extra, string> = {
  ...{ speed: 'Haste', behind: 'the Shadow', cracked: 'Ruin', skill: 'Skill', special: 'Wonder', openings: 'the Hunt' },
  ...{ parry: 'the Duel', first: 'Focus', second: 'Reflexes', haste: 'the Mind', meter: 'Fury', health: 'the Bear' },
  ...{ fire: 'Ashes', falls: 'the Feather', rocks: 'Stone', healed: 'Mercy', reviving: 'Dawn', run: 'the Wind', dash: 'the Swift' },
};

/** Rare items have a name of two words. */
const FIRST = ['Grim', 'Dawn', 'Storm', 'Raven', 'Ember', 'Frost', 'Oath', 'Wraith', 'Sky', 'Thorn', 'Dusk', 'Moon', 'Iron'];
const SECOND: Record<Slot, string[]> = {
  weapon: ['Bite', 'Song', 'Call', 'Vow', 'Wrath'],
  helmet: ['Crown', 'Brow', 'Gaze', 'Veil', 'Visor'],
  armor: ['Shell', 'Ward', 'Hide', 'Shroud', 'Keep'],
  boots: ['Stride', 'Step', 'Track', 'March', 'Spur'],
  ring: ['Loop', 'Band', 'Coil', 'Eye', 'Knot'],
  amulet: ['Heart', 'Charm', 'Locket', 'Tear', 'Star'],
};

const { stoneheart, keepersFist } = tuning.gear.uniques;
const UNIQUE_TEXTS: Record<Unique, { name: string; rules: string[] }> = {
  stoneheart: {
    name: 'Stoneheart',
    rules: ['Nothing can push or throw you.', `Your dash is ${tuning.dash.distance - stoneheart.dash} m shorter.`],
  },
  keepersFist: {
    name: 'Keeper’s Fist',
    rules: [`Rocks that you parry do ${keepersFist.rocks} times as much damage to the boss.`],
  },
};

/** What an item is made of and what it is, without its own name. */
function kindOf({ slot, role, level }: Item): string {
  const tier = TIERS.filter((from) => level >= from).length - 1;
  if (slot !== 'weapon') return KINDS[slot][tier]!;
  const made = role === 'subDps' || role === 'healer' ? WOODS : METALS;
  return `${made[tier]} ${WEAPON_NAMES[role!]}`;
}

export function nameOfItem(item: Item): string {
  const { rarity, extras, unique, id, slot } = item;
  if (unique) return UNIQUE_TEXTS[unique].name;
  if (rarity === 'magic' && extras[0]) return `${kindOf(item)} of ${AFTER[extras[0].kind]}`;
  // The forge changes what a rare item adds, but not its name.
  if (rarity === 'rare') return `${FIRST[(id * 7) % FIRST.length]} ${SECOND[slot][(id * 3) % SECOND[slot].length]}`;
  return kindOf(item);
}

/** The line under the name. */
export function aboutItem(item: Item): string {
  const { rarity, slot, level } = item;
  const what = rarity === 'rare' || rarity === 'unique' ? kindOf(item) : SLOT_NAMES[slot];
  return `${RARITY_NAMES[rarity]} · ${what} · Level ${level}`;
}

/** What it is for. */
export function mainText(item: Item): string {
  const { slot, role } = item;
  const adds = {
    ...{ helmet: 'health', armor: 'health', boots: 'health', ring: 'damage', amulet: 'damage and healing' },
    weapon: role === 'healer' ? 'healing' : 'damage',
  }[slot];
  return `${mainOf(item)}% more ${adds}`;
}

const EXTRA_TEXTS: Record<Extra, (amount: number, onTouch: boolean) => string> = {
  speed: (n) => `${n}% faster attacks`,
  behind: (n) => `${n}% more damage from behind`,
  cracked: (n) => `${n}% more damage to targets with cracks`,
  skill: (n) => `${n}% more damage with skills`,
  special: (n) => `${n}% more damage with special skills`,
  openings: (n) => `${n}% more damage while the boss reels`,
  parry: (n) => `${n / 1000} s more time to parry`,
  first: (n, onTouch) => `${onTouch ? 'Your first skill' : 'E'} is back ${n}% sooner`,
  second: (n, onTouch) => `${onTouch ? 'Your second skill' : 'R'} is back ${n}% sooner`,
  haste: (n, onTouch) => `${onTouch ? 'Both skills' : 'E and R'} are back ${n}% sooner`,
  meter: (n) => `Your special meter fills ${n}% faster`,
  health: (n) => `${n}% more health`,
  fire: (n) => `${n}% less damage from burning ground`,
  falls: (n) => `${n}% less damage from falls`,
  rocks: (n) => `${n}% less damage from rocks`,
  healed: (n) => `Healing gives you ${n}% more health`,
  reviving: (n) => `${n}% faster reviving`,
  run: (n) => `${n}% faster running`,
  dash: (n) => `Your dash is back ${n / 100} s sooner`,
};

export const extraText = (extra: ExtraValue, level: number, onTouch = false) => EXTRA_TEXTS[extra.kind](amountOf(extra, level), onTouch);
export const rulesOf = ({ unique }: Item) => (unique ? UNIQUE_TEXTS[unique].rules : []);

/** All that somebody wears, added up. */
export function sumOfWorn({ damage, healing, health, extras, uniques }: Worn, role: Role, onTouch = false): string[] {
  const line = (amount: number, text: string) => (amount > 0 ? [`${amount}% more ${text}`] : []);
  // Health is what some items are for, and what others add.
  const { health: more, ...others } = extras;
  return [
    ...line(damage, 'damage'),
    ...(role === 'healer' ? line(healing, 'healing') : []),
    ...line(health + more, 'health'),
    ...(Object.keys(others) as (keyof typeof others)[]).flatMap((kind) => (others[kind] > 0 ? [EXTRA_TEXTS[kind](others[kind], onTouch)] : [])),
    ...uniques.flatMap((unique) => UNIQUE_TEXTS[unique].rules),
  ];
}
