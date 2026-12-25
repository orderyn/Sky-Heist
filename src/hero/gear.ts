import { attempt, type Check, flag, list, oneOf, optional, shape, whole } from '../online/checks';
import type { Boss } from '../sim/bosses';
import { type Role, ROLES } from '../sim/roles';
import { tuning } from '../tuning';
import { LETTERS } from './letters';

const { gear: numbers, levels } = tuning;

/** Where an item is worn. */
export const SLOTS = ['weapon', 'helmet', 'armor', 'boots', 'ring', 'amulet'] as const;
export type Slot = (typeof SLOTS)[number];

export const RARITIES = ['normal', 'magic', 'rare', 'unique'] as const;
export type Rarity = (typeof RARITIES)[number];

/** What an item can have on top of what it is for. */
export type Extra = keyof typeof numbers.extras;
const EXTRAS = Object.keys(numbers.extras) as Extra[];

/** Items with a rule of their own. */
export const UNIQUES = ['stoneheart', 'keepersFist'] as const;
export type Unique = (typeof UNIQUES)[number];
/** Who drops each of them, and where it is worn. */
export const UNIQUE_ITEMS: Record<Unique, { slot: Exclude<Slot, 'weapon'>; from: Boss }> = {
  stoneheart: { slot: 'armor', from: 'warden' },
  keepersFist: { slot: 'ring', from: 'warden' },
};

/** The worst roll is 0, and the best is this. */
const BEST_ROLL = 9;

export interface ExtraValue {
  kind: Extra;
  /** How good it is for its level. */
  roll: number;
}

export interface Item {
  /** Sets it apart from everything else that the hero has. */
  id: number;
  slot: Slot;
  /** A weapon belongs to one role. */
  role?: Role | undefined;
  rarity: Rarity;
  level: number;
  extras: ExtraValue[];
  unique?: Unique | undefined;
}

/** All that a hero has. */
export interface Gear {
  /** One item for each slot, and a weapon for each role. */
  worn: Item[];
  /** The newest comes last. */
  bag: Item[];
  shards: number;
  /** Normal and magic items turn into shards as soon as they drop. */
  breaks: boolean;
  /** Wins over bosses since the last unique item. */
  dry: number;
  /** The number of the next item. */
  next: number;
  /** Goes up with every change, so that old news can be told from new. */
  changes: number;
}

export const newGear = (): Gear => ({ worn: [], bag: [], shards: 0, breaks: false, dry: 0, next: 1, changes: 0 });

/* What an item is good for */

/** How far a level is on the way to the last one, from 0 to 1. */
const along = (level: number) => (level - 1) / (levels.most - 1);

/** What an item is for, in percent. */
export const mainOf = ({ slot, level }: Pick<Item, 'slot' | 'level'>) =>
  Math.max(1, Math.round(numbers.main[slot] * (numbers.first.main + (1 - numbers.first.main) * along(level))));

/** How much an extra value is, in percent, or in ms for a parry and in hundredths of a second for a dash. */
export const amountOf = ({ kind, roll }: ExtraValue, level: number) => {
  const best = numbers.extras[kind] * (numbers.first.extra + (1 - numbers.first.extra) * along(level));
  return Math.max(1, Math.round(best * (numbers.worst + ((1 - numbers.worst) * roll) / BEST_ROLL)));
};

const FOR_WEAPONS: Record<Role, Extra[]> = {
  tank: ['speed', 'cracked', 'skill', 'special', 'openings', 'meter'],
  dps: ['speed', 'behind', 'cracked', 'skill', 'special', 'openings'],
  subDps: ['speed', 'cracked', 'special', 'openings', 'meter', 'haste'],
  healer: ['speed', 'haste', 'meter', 'special', 'cracked', 'reviving'],
};
const FOR_OTHERS: Record<Exclude<Slot, 'weapon'>, Extra[]> = {
  helmet: ['parry', 'first', 'second', 'health', 'meter', 'rocks'],
  armor: ['fire', 'falls', 'rocks', 'health', 'healed', 'reviving'],
  boots: ['run', 'dash', 'health', 'falls', 'fire', 'healed'],
  ring: ['meter', 'openings', 'cracked', 'skill', 'special', 'healed'],
  amulet: ['haste', 'reviving', 'meter', 'healed', 'health', 'special'],
};
/** What an item in some slot can have besides what it is for. */
export const extrasFor = ({ slot, role }: Pick<Item, 'slot' | 'role'>): readonly Extra[] =>
  slot === 'weapon' ? FOR_WEAPONS[role!] : FOR_OTHERS[slot];

/** Roughly how good an item is, to compare two for the same slot. */
export function worthOf(item: Item): number {
  const extras = item.extras.map((extra) => (6 * amountOf(extra, item.level)) / numbers.extras[extra.kind]);
  return mainOf(item) + extras.reduce((sum, one) => sum + one, 0) + (item.unique ? 10 : 0);
}

/* How items come into the world */

const pick = <T>(from: readonly T[], random: () => number): T => from[Math.min(from.length - 1, Math.floor(random() * from.length))]!;

const newExtra = (item: Pick<Item, 'slot' | 'role'>, others: readonly ExtraValue[], random: () => number): ExtraValue => ({
  kind: pick(extrasFor(item).filter((kind) => others.every((other) => other.kind !== kind)), random),
  roll: Math.floor(random() * (BEST_ROLL + 1)),
});

/** Makes an item for somebody in some role. Without a slot, it can be for any. */
export function makeItem(
  gear: Gear,
  { role, level, rarity, slot }: { role: Role; level: number; rarity: Rarity; slot?: Slot },
  random: () => number,
): Item {
  const where = slot ?? pick(SLOTS, random);
  const owner = random() < numbers.drops.ownWeapon ? role : pick(ROLES, random);
  const item: Item = { id: gear.next++, slot: where, ...(where === 'weapon' && { role: owner }), rarity, level, extras: [] };
  const { least, most } = numbers.rarities[rarity];
  const count = least + Math.floor(random() * (most - least + 1));
  for (let i = 0; i < count; i++) item.extras.push(newExtra(item, item.extras, random));
  return item;
}

export const makeUnique = (gear: Gear, unique: Unique, level: number): Item => ({
  ...{ id: gear.next++, slot: UNIQUE_ITEMS[unique].slot, rarity: 'unique', level, extras: [], unique },
});

/** How rare something is that a monster or a boss drops. */
export function rollRarity(random: () => number): Rarity {
  let left = random();
  return RARITIES.find((rarity) => (left -= numbers.rarities[rarity].share) < 0) ?? 'normal';
}

/** What a win over a boss brings to one hero. At least one of the items is rare. */
export function treasureOf(gear: Gear, { boss, role, level }: { boss: Boss; role: Role; level: number }, random: () => number): Item[] {
  const items = Array.from({ length: numbers.boss.items }, (_, i) =>
    makeItem(gear, { role, level, rarity: i === 0 ? 'rare' : rollRarity(random) }, random),
  );
  const uniques = UNIQUES.filter((one) => UNIQUE_ITEMS[one].from === boss);
  if (uniques.length === 0) return items;
  if (random() < numbers.boss.unique || gear.dry >= numbers.boss.sureAfter) {
    gear.dry = 0;
    // One that the hero does not have yet comes first.
    const has = (unique: Unique) => [...gear.worn, ...gear.bag].some((item) => item.unique === unique);
    const missing = uniques.filter((unique) => !has(unique));
    items.push(makeUnique(gear, pick(missing.length > 0 ? missing : uniques, random), level));
  } else gear.dry += 1;
  return items;
}

/* What a hero does with them */

const isSamePlace = (a: Item, b: Pick<Item, 'slot' | 'role'>) => a.slot === b.slot && a.role === b.role;
/** What the hero wears where an item would go. */
export const wornLike = ({ worn }: Gear, item: Pick<Item, 'slot' | 'role'>) => worn.find((one) => isSamePlace(one, item));
/** What somebody wears in some role. */
export const wornBy = ({ worn }: Gear, role: Role) => worn.filter((one) => one.role === undefined || one.role === role);

/** Even what a boss drops only fits up to here. */
const BURSTING = 2 * numbers.bag;

/** What became of an item: it is worn right away where nothing was, or goes in the bag, or there is no space. */
export type Kept = 'worn' | 'bag' | 'broken' | 'full';

const shardsFor = ({ rarity }: Item) => numbers.rarities[rarity].shards;

/** Only these can be broken many at a time, so that nobody loses a rare one by mistake. */
export const isPlain = ({ rarity }: Item) => rarity === 'normal' || rarity === 'magic';
export const breaksAtOnce = ({ breaks }: Gear, item: Item) => breaks && isPlain(item);

/** Gives a hero an item. What a boss drops fits in any case. */
export function keep(gear: Gear, item: Item, isFromBoss = false): Kept {
  const isWorn = !wornLike(gear, item);
  if (breaksAtOnce(gear, item) || (isFromBoss && !isWorn && gear.bag.length >= BURSTING)) gear.shards += shardsFor(item);
  else if (isWorn) gear.worn.push(item);
  else if (isFromBoss || gear.bag.length < numbers.bag) gear.bag.push(item);
  else return 'full';
  gear.changes += 1;
  return breaksAtOnce(gear, item) ? 'broken' : isWorn ? 'worn' : gear.bag.includes(item) ? 'bag' : 'broken';
}

/** What a player can ask for. `item` is its number, and `extra` the place of an extra value on it. */
export type GearChange =
  | { act: 'wear' | 'takeOff' | 'break' | 'add' | 'raise'; item: number }
  | { act: 'swap'; item: number; extra: number }
  /** Breaks all normal and magic items in the bag. */
  | { act: 'clear' }
  | { act: 'automatic'; on: boolean };

/** Does what a player asks for, or says that it cannot be done. `level` is that of the hero. */
export function changeGear(gear: Gear, level: number, change: GearChange, random: () => number): boolean {
  const isDone = apply(gear, level, change, random);
  if (isDone) gear.changes += 1;
  return isDone;
}

function apply(gear: Gear, level: number, change: GearChange, random: () => number): boolean {
  const { worn, bag } = gear;
  if (change.act === 'automatic') {
    gear.breaks = change.on;
    return true;
  }
  if (change.act === 'clear') {
    const plain = bag.filter(isPlain);
    gear.bag = bag.filter((one) => !plain.includes(one));
    gear.shards += plain.reduce((sum, one) => sum + shardsFor(one), 0);
    return plain.length > 0;
  }
  const inBag = bag.find(({ id }) => id === change.item);
  const item = inBag ?? worn.find(({ id }) => id === change.item);
  if (!item) return false;
  const pay = (price: number) => {
    if (gear.shards < price) return false;
    gear.shards -= price;
    return true;
  };
  switch (change.act) {
    case 'wear': {
      if (!inBag) return false;
      const before = wornLike(gear, item);
      // The two change places.
      if (before) bag[bag.indexOf(item)] = before;
      else bag.splice(bag.indexOf(item), 1);
      gear.worn = [...worn.filter((one) => one !== before), item];
      return true;
    }
    case 'takeOff':
      if (inBag || bag.length >= numbers.bag) return false;
      gear.worn = worn.filter((one) => one !== item);
      bag.push(item);
      return true;
    case 'break':
      if (!inBag) return false;
      bag.splice(bag.indexOf(item), 1);
      gear.shards += shardsFor(item);
      return true;
    case 'swap': {
      if (!item.extras[change.extra] || !pay(numbers.forge.swap)) return false;
      const others = item.extras.filter((_, i) => i !== change.extra);
      item.extras[change.extra] = newExtra(item, others, random);
      return true;
    }
    case 'add':
      if (item.extras.length >= numbers.rarities[item.rarity].most || !pay(numbers.forge.add)) return false;
      item.extras.push(newExtra(item, item.extras, random));
      return true;
    case 'raise':
      if (item.level >= level || !pay(numbers.forge.raise)) return false;
      item.level = level;
      return true;
  }
}

/* How it is stored and sent */

const number = whole(0, Number.MAX_SAFE_INTEGER);
const fields = shape<Item>({
  id: number,
  slot: oneOf(...SLOTS),
  role: optional(oneOf(...ROLES)),
  rarity: oneOf(...RARITIES),
  level: whole(1, levels.most),
  extras: list(shape<ExtraValue>({ kind: oneOf(...EXTRAS), roll: whole(0, BEST_ROLL) }), 4),
  unique: optional(oneOf(...UNIQUES)),
});

export const readItem: Check<Item> = (value) => {
  const { role, unique, ...item } = fields(value);
  const { slot, rarity, extras } = item;
  const isWeapon = slot === 'weapon';
  const can = isWeapon && !role ? [] : extrasFor({ slot, role });
  const kinds = extras.map(({ kind }) => kind);
  const isWhole =
    isWeapon === (role !== undefined) &&
    (rarity === 'unique') === (unique !== undefined) &&
    (!unique || UNIQUE_ITEMS[unique].slot === slot) &&
    kinds.every((kind) => can.includes(kind)) &&
    new Set(kinds).size === kinds.length &&
    kinds.length <= numbers.rarities[rarity].most;
  if (!isWhole) throw new TypeError();
  return { ...item, ...(role && { role }), ...(unique && { unique }) };
};

/** Two items for the same place or with the same number make no sense. */
export const readGear: Check<Gear> = (value) => {
  const gear = shape<Gear>({
    worn: list(readItem, SLOTS.length + ROLES.length),
    bag: list(readItem, BURSTING + 1),
    shards: number,
    breaks: flag,
    dry: number,
    next: number,
    changes: number,
  })(value);
  const all = [...gear.worn, ...gear.bag];
  const places = gear.worn.map(({ slot, role }) => `${slot} ${role}`);
  if (new Set(places).size !== places.length || new Set(all.map(({ id }) => id)).size !== all.length) throw new TypeError();
  gear.next = Math.max(gear.next, 1, ...all.map(({ id }) => id + 1));
  return gear;
};

const readAct = shape({ act: oneOf('wear', 'takeOff', 'break', 'add', 'raise', 'swap', 'clear', 'automatic') });
export function readChange(value: unknown): GearChange | undefined {
  return attempt((from): GearChange => {
    const { act } = readAct(from);
    if (act === 'clear') return { act };
    if (act === 'automatic') return { act, ...shape({ on: flag })(from) };
    const { item } = shape({ item: number })(from);
    return act === 'swap' ? { act, item, ...shape({ extra: whole(0, 3) })(from) } : { act, item };
  }, value);
}

/* What it all adds up to */

/** Everything that somebody wears, added up. That is all that a fight has to know. */
export interface Worn {
  /** How rare their weapon is, which makes it glow, or nothing without one. */
  weapon: Rarity | undefined;
  uniques: Unique[];
  /** What the items are for, in percent. */
  damage: number;
  healing: number;
  health: number;
  extras: Record<Extra, number>;
}

const SUMS = ['damage', 'healing', 'health'] as const;
const NOTHING = Object.fromEntries(EXTRAS.map((kind) => [kind, 0])) as Record<Extra, number>;

function sumOf(items: Item[]): Worn {
  const worn: Worn = { weapon: undefined, uniques: [], damage: 0, healing: 0, health: 0, extras: { ...NOTHING } };
  for (const item of items) {
    const { slot, role, rarity, unique, extras, level } = item;
    const main = mainOf(item);
    if (slot === 'weapon') worn.weapon = rarity;
    if (slot === 'ring' || slot === 'amulet' || (slot === 'weapon' && role !== 'healer')) worn.damage += main;
    if (slot === 'amulet' || (slot === 'weapon' && role === 'healer')) worn.healing += main;
    if (slot === 'helmet' || slot === 'armor' || slot === 'boots') worn.health += main;
    if (unique) worn.uniques.push(unique);
    for (const extra of extras) worn.extras[extra.kind] += amountOf(extra, level);
  }
  return worn;
}

const TOP = LETTERS.length - 1;
/** The longest that packed equipment gets: a letter for each sum. */
export const PACKED_GEAR = 2 + SUMS.length + EXTRAS.length;

/** Writes what somebody wears in some role as a few letters. */
export function packGear(gear: Gear, role: Role): string {
  return pack(sumOf(wornBy(gear, role)));
}

function pack({ weapon, uniques, extras, ...sums }: Worn): string {
  const values = [
    weapon ? 1 + RARITIES.indexOf(weapon) : 0,
    uniques.reduce((bits, unique) => bits | (1 << UNIQUES.indexOf(unique)), 0),
    ...SUMS.map((sum) => sums[sum]),
    ...EXTRAS.map((kind) => extras[kind]),
  ];
  return values.map((value) => LETTERS[Math.min(TOP, value)]).join('').replace(/A+$/, '');
}

/** What everything of a kind can add up to at the most. */
const MOST = (() => {
  const best = (level: number, role: Role): Worn =>
    sumOf(SLOTS.map((slot) => ({ id: 0, slot, ...(slot === 'weapon' && { role }), rarity: 'rare', level, extras: extrasFor({ slot, role }).map((kind) => ({ kind, roll: BEST_ROLL })) })));
  const all = ROLES.map((role) => best(levels.most, role));
  const most = (of: (worn: Worn) => number) => Math.max(...all.map(of));
  return [RARITIES.length, 2 ** UNIQUES.length - 1, ...SUMS.map((sum) => most((worn) => worn[sum])), ...EXTRAS.map((kind) => most((worn) => worn.extras[kind]))];
})();

/** Reads it again. More than there can be counts as the most. */
export function unpackGear(packed: string): Worn {
  const values = MOST.map((most, place) => Math.min(most, Math.max(0, LETTERS.indexOf(packed[place] ?? 'A'))));
  const [weapon, bits, damage, healing, health, ...extras] = values as [number, number, number, number, number, ...number[]];
  return {
    ...{ weapon: RARITIES[weapon - 1], damage, healing, health },
    uniques: UNIQUES.filter((_, i) => bits & (1 << i)),
    extras: Object.fromEntries(EXTRAS.map((kind, i) => [kind, extras[i]!])) as Record<Extra, number>,
  };
}

/** Normal items of some level, which is what stand-ins wear. Nobody has anything at the first level. */
export function plainGear(role: Role, level: number): string {
  if (level === 1) return '';
  return pack(sumOf(SLOTS.map((slot) => ({ id: 0, slot, ...(slot === 'weapon' && { role }), rarity: 'normal', level, extras: [] }))));
}
