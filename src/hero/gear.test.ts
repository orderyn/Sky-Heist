import { describe, expect, it } from 'vitest';
import { scatter } from '../random';
import { ROLES, type Role } from '../sim/roles';
import { tuning } from '../tuning';
import {
  amountOf,
  changeGear,
  type Extra,
  extrasFor,
  type Gear,
  type Item,
  keep,
  mainOf,
  makeItem,
  makeUnique,
  newGear,
  PACKED_GEAR,
  packGear,
  plainGear,
  type Rarity,
  readChange,
  readGear,
  rollRarity,
  SLOTS,
  type Slot,
  treasureOf,
  unpackGear,
  wornBy,
} from './gear';
import { type Build, buildOf, changeTree, learn, levelOf, newHero, readHero } from './hero';
import { MOST_EXPERIENCE } from './levels';
import { statsOf } from './stats';
import { STARTS } from './tree';

const { rarities, forge, drops, extras: best } = tuning.gear;
const make = (gear: Gear, slot: Slot, rarity: Rarity = 'normal', level = 10, role: Role = 'dps', random = scatter(7)) => {
  const item = makeItem(gear, { role, level, rarity, slot }, random);
  if (slot === 'weapon') Object.assign(item, { role, extras: item.extras.filter(({ kind }) => extrasFor({ slot, role }).includes(kind)) });
  return item;
};
/** A hero of the last level in the best items that there are, with the first four extra values that `likes` names. */
const dressed = (role: Role, likes: Extra[]): Build => {
  const gear = newGear();
  for (const slot of SLOTS) {
    const kinds = [...extrasFor({ slot, role })].sort((a, b) => Number(likes.includes(b)) - Number(likes.includes(a)));
    const extras = kinds.slice(0, 4).map((kind) => ({ kind, roll: 5 }));
    gear.worn.push({ id: gear.next++, slot, ...(slot === 'weapon' && { role }), rarity: 'rare', level: 30, extras });
  }
  return { level: 30, tree: '', gear: packGear(gear, role) };
};

describe('items', () => {
  it('have as many extra values as their rarity allows, all of them different and fit for their slot', () => {
    const random = scatter(1);
    const gear = newGear();
    for (let i = 0; i < 2000; i++) {
      const rarity = rollRarity(random);
      const item = makeItem(gear, { role: 'tank', level: 1 + (i % 30), rarity }, random);
      const { least, most } = rarities[rarity];
      expect(item.extras.length).toBeGreaterThanOrEqual(least);
      expect(item.extras.length).toBeLessThanOrEqual(most);
      expect(new Set(item.extras.map(({ kind }) => kind)).size).toBe(item.extras.length);
      for (const { kind } of item.extras) expect(extrasFor(item)).toContain(kind);
      expect(item.slot === 'weapon').toBe(item.role !== undefined);
    }
    // There is always another value that the forge can give.
    for (const slot of SLOTS) for (const role of ROLES) expect(extrasFor({ slot, role }).length).toBeGreaterThan(4);
  });

  it('are normal in 60%, magic in 32% and rare in 8% of all cases, and never unique', () => {
    const random = scatter(2);
    const count = { normal: 0, magic: 0, rare: 0, unique: 0 };
    for (let i = 0; i < 20_000; i++) count[rollRarity(random)] += 1;
    expect(count.normal / 20_000).toBeCloseTo(0.6, 1);
    expect(count.magic / 20_000).toBeCloseTo(0.32, 1);
    expect(count.rare / 20_000).toBeCloseTo(0.08, 1);
    expect(count.unique).toBe(0);
  });

  it('get better with their level, up to the most that a slot can have', () => {
    for (const slot of SLOTS) {
      let before = 0;
      for (let level = 1; level <= 30; level++) {
        const main = mainOf({ slot, level });
        expect(main).toBeGreaterThanOrEqual(before);
        before = main;
      }
      expect(before).toBe(tuning.gear.main[slot]);
    }
    for (const kind of Object.keys(best) as Extra[]) {
      expect(amountOf({ kind, roll: 9 }, 30)).toBe(best[kind]);
      expect(amountOf({ kind, roll: 0 }, 1)).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('a win over a boss', () => {
  it('brings two items, the first of them rare', () => {
    const random = scatter(3);
    for (let i = 0; i < 200; i++) {
      const items = treasureOf(newGear(), { boss: 'ember', role: 'healer', level: 12 }, random);
      expect(items).toHaveLength(2);
      expect(items[0]!.rarity).toBe('rare');
    }
  });

  it('also brings a unique item one time in eight, and surely the twelfth time', () => {
    const random = scatter(4);
    const waits: number[] = [];
    const gear = newGear();
    for (let wins = 1, i = 0; i < 8000; i++, wins++) {
      const [, , third] = treasureOf(gear, { boss: 'warden', role: 'dps', level: 5 }, random);
      if (!third) continue;
      expect(third.rarity).toBe('unique');
      waits.push(wins);
      wins = 0;
    }
    expect(Math.max(...waits)).toBe(12);
    expect(waits.filter((wait) => wait === 1).length / waits.length).toBeCloseTo(1 / 8, 1);
  });

  it('brings the unique item that is still missing first', () => {
    const gear = newGear();
    keep(gear, makeUnique(gear, 'stoneheart', 5), true);
    gear.dry = 11;
    expect(treasureOf(gear, { boss: 'warden', role: 'dps', level: 5 }, () => 0.5)[2]?.unique).toBe('keepersFist');
  });
});

describe('the bag', () => {
  it('puts on what goes where nothing is, and keeps the rest until it is full', () => {
    const gear = newGear();
    expect(keep(gear, make(gear, 'boots'))).toBe('worn');
    for (let i = 0; i < 24; i++) expect(keep(gear, make(gear, 'boots'))).toBe('bag');
    expect(keep(gear, make(gear, 'boots'))).toBe('full');
    expect(gear.bag).toHaveLength(24);
    // Nobody loses what a boss drops.
    expect(keep(gear, make(gear, 'boots', 'rare'), true)).toBe('bag');
    expect(gear.shards).toBe(0);
  });

  it('has a weapon for each role', () => {
    const gear = newGear();
    for (const role of ROLES) expect(keep(gear, make(gear, 'weapon', 'magic', 10, role))).toBe('worn');
    for (const role of ROLES) expect(wornBy(gear, role).map((item) => item.role)).toEqual([role]);
  });

  it('breaks normal and magic items at once if the player wants that, but nothing better', () => {
    const gear = newGear();
    changeGear(gear, 10, { act: 'automatic', on: true }, Math.random);
    expect(keep(gear, make(gear, 'ring', 'normal'))).toBe('broken');
    expect(keep(gear, make(gear, 'ring', 'magic'))).toBe('broken');
    expect(gear.shards).toBe(3);
    expect(keep(gear, make(gear, 'ring', 'rare'))).toBe('worn');
  });

  it('swaps an item with the one that is worn, and gives shards for a broken one', () => {
    const gear = newGear();
    const [old, better] = [make(gear, 'helmet'), make(gear, 'helmet', 'rare')];
    keep(gear, old);
    keep(gear, better);
    const act = (act: 'wear' | 'break' | 'takeOff', { id }: Item) => changeGear(gear, 10, { act, item: id }, Math.random);
    expect(act('wear', better)).toBe(true);
    expect([gear.worn, gear.bag]).toEqual([[better], [old]]);
    // What is worn cannot be broken by mistake.
    expect(act('break', better)).toBe(false);
    expect(act('break', old)).toBe(true);
    expect([gear.bag, gear.shards]).toEqual([[], 1]);
    expect(act('takeOff', better)).toBe(true);
    expect([gear.worn, gear.bag]).toEqual([[], [better]]);
    expect(act('break', old)).toBe(false);
    for (const [rarity, shards] of [['normal', 1], ['magic', 2], ['rare', 6]] as const) {
      gear.shards = 0;
      const item = make(gear, 'boots', rarity);
      gear.bag.push(item);
      act('break', item);
      expect(gear.shards).toBe(shards);
    }
    const unique = makeUnique(gear, 'stoneheart', 5);
    gear.bag.push(unique);
    act('break', unique);
    expect(gear.shards).toBe(26);
  });

  it('breaks all that is plain in one go', () => {
    const gear = newGear();
    for (const rarity of ['normal', 'normal', 'magic', 'rare'] as const) gear.bag.push(make(gear, 'ring', rarity));
    expect(changeGear(gear, 10, { act: 'clear' }, Math.random)).toBe(true);
    expect([gear.bag.length, gear.shards]).toEqual([1, 4]);
    expect(changeGear(gear, 10, { act: 'clear' }, Math.random)).toBe(false);
  });
});

describe('the forge', () => {
  const withOne = (rarity: Rarity, shards: number) => {
    const gear = newGear();
    const item = make(gear, 'ring', rarity, 5);
    gear.worn.push(item);
    gear.shards = shards;
    return { gear, item };
  };

  it('swaps an extra value for 6 shards and leaves the others', () => {
    const { gear, item } = withOne('rare', 6);
    const [first, ...others] = structuredClone(item.extras);
    // Anything else than the best roll of the last kind would do.
    expect(changeGear(gear, 9, { act: 'swap', item: item.id, extra: 0 }, () => 0.999)).toBe(true);
    expect(gear.shards).toBe(0);
    expect(item.extras.slice(1)).toEqual(others);
    expect(item.extras[0]).not.toEqual(first);
    expect(new Set(item.extras.map(({ kind }) => kind)).size).toBe(item.extras.length);
    expect(changeGear(gear, 9, { act: 'swap', item: item.id, extra: 0 }, Math.random)).toBe(false);
  });

  it('adds one for 10 shards, up to the most for its rarity', () => {
    for (const [rarity, most] of [['normal', 0], ['magic', 2], ['rare', 4]] as const) {
      const { gear, item } = withOne(rarity, 100);
      while (changeGear(gear, 9, { act: 'add', item: item.id }, Math.random));
      expect(item.extras).toHaveLength(most);
      expect((100 - gear.shards) % forge.add).toBe(0);
    }
  });

  it('raises an item to the level of the hero for 15 shards', () => {
    const { gear, item } = withOne('normal', 30);
    expect(changeGear(gear, 9, { act: 'raise', item: item.id }, Math.random)).toBe(true);
    expect([item.level, gear.shards]).toEqual([9, 15]);
    expect(changeGear(gear, 9, { act: 'raise', item: item.id }, Math.random)).toBe(false);
    expect(gear.shards).toBe(15);
  });

  it('understands only what makes sense', () => {
    expect(readChange({ act: 'swap', item: 3, extra: 1, more: 5 })).toEqual({ act: 'swap', item: 3, extra: 1 });
    expect(readChange({ act: 'clear' })).toEqual({ act: 'clear' });
    for (const wrong of [undefined, {}, { act: 'steal' }, { act: 'wear' }, { act: 'swap', item: 1, extra: 9 }, { act: 'automatic', on: 1 }]) {
      expect(readChange(wrong)).toBeUndefined();
    }
  });
});

describe('what equipment does', () => {
  it('makes a hero about 1.7 times as strong and 1.5 times as healthy at the last level', () => {
    for (const role of ROLES) {
      const [bare, full] = [statsOf(role, { level: 30, tree: '', gear: '' }), statsOf(role, dressed(role, ['speed', 'health', 'cracked', 'openings', 'haste']))];
      expect(full.health / bare.health).toBeGreaterThan(1.4);
      expect(full.health / bare.health).toBeLessThan(1.6);
      const [strong, times] = role === 'healer' ? [full.healing / bare.healing, bare.interval / full.interval] : [full.damage / bare.damage, bare.interval / full.interval];
      expect(strong * times * (role === 'healer' ? 1 : full.cracked)).toBeGreaterThan(1.4);
      expect(strong * times * full.cracked).toBeLessThan(1.95);
    }
  });

  it('never adds more than 0.03 s to a parry, and never brings a dash back in less than 1.2 s', () => {
    for (const role of ROLES) {
      const stats = statsOf(role, { level: 30, tree: '', gear: '_'.repeat(PACKED_GEAR) });
      expect(stats.parryWindow).toBeCloseTo(tuning.roles[role].parryWindow + 0.03);
      expect(stats.dashWait).toBeGreaterThanOrEqual(1.2);
      expect(stats.run).toBeCloseTo(1.1);
    }
  });

  it('comes through the letters that are sent as it was', () => {
    const random = scatter(5);
    const gear = newGear();
    for (const slot of SLOTS) gear.worn.push(make(gear, slot, 'rare', 30, 'subDps', random));
    const worn = unpackGear(packGear(gear, 'subDps'));
    expect(worn.weapon).toBe('rare');
    expect(worn.damage).toBe(26 + 14 + 10);
    expect(worn.health).toBe(12 + 20 + 10);
    for (const kind of Object.keys(best) as Extra[]) {
      const sum = gear.worn.flatMap((item) => item.extras.filter((one) => one.kind === kind).map((one) => amountOf(one, item.level)));
      expect(worn.extras[kind]).toBe(sum.reduce((a, b) => a + b, 0));
    }
    // The weapon of another role stays in the bag, so to speak.
    expect(unpackGear(packGear(gear, 'tank'))).toMatchObject({ weapon: undefined, damage: 24 });
    expect(packGear(newGear(), 'dps')).toBe('');
    expect(unpackGear('<>?!')).toMatchObject({ damage: 0 });
  });

  it('gives stand-ins normal items, and none at the first level', () => {
    expect(plainGear('tank', 1)).toBe('');
    expect(unpackGear(plainGear('tank', 30))).toMatchObject({ weapon: 'normal', damage: 50, health: 42, uniques: [] });
  });

  it('gives the two unique items of the Warden their rules', () => {
    const gear = newGear();
    gear.worn.push(makeUnique(gear, 'stoneheart', 5), makeUnique(gear, 'keepersFist', 5));
    const stats = statsOf('dps', { level: 5, tree: '', gear: packGear(gear, 'dps') });
    expect(stats).toMatchObject({ steady: true, dashLength: tuning.dash.distance - 1, returned: 3 });
    expect(statsOf('dps')).toMatchObject({ steady: false, dashLength: tuning.dash.distance, returned: 1 });
  });
});

describe('a hero with items', () => {
  const rich = () => {
    const hero = newHero();
    const random = scatter(9);
    learn(hero, MOST_EXPERIENCE / 4);
    const level = levelOf(hero);
    for (let i = 0; i < 40; i++) keep(hero.gear, makeItem(hero.gear, { role: ROLES[i % 4]!, level, rarity: rollRarity(random) }, random));
    keep(hero.gear, makeUnique(hero.gear, 'keepersFist', level), true);
    return hero;
  };

  it('comes back as it was stored', () => {
    const hero = rich();
    expect(hero.gear.bag.length).toBe(25);
    expect(readHero(JSON.parse(JSON.stringify(hero)))).toEqual(hero);
    expect(JSON.stringify({ hero }).length).toBeLessThan(16_000);
    for (const role of ROLES) expect(buildOf(hero, role).gear.length).toBeLessThanOrEqual(PACKED_GEAR);
  });

  it('goes on without items if it is from before there were any, or if they make no sense', () => {
    const { gear, ...older } = rich();
    expect(readHero(older)?.gear).toEqual(newGear());
    expect(readHero({ ...older, gear: { ...gear, shards: -5 } })).toEqual({ ...older, gear: newGear() });
    const [first] = gear.worn;
    for (const wrong of [{ worn: [first, first] }, { worn: [{ ...first, role: 'cook' }] }, { bag: [{ ...first, rarity: 'normal', extras: [{ kind: 'run', roll: 3 }] }] }]) {
      expect(() => readGear({ ...gear, ...wrong })).toThrow();
    }
  });

  it('never has an item above its own level', () => {
    const hero = rich();
    hero.gear.worn[0]!.level = 30;
    expect(readHero(hero)!.gear.worn[0]!.level).toBe(levelOf(hero));
  });

  it('pays 2 shards for each node that it takes back after level 10, and nothing before', () => {
    const [a, b] = STARTS.dps;
    const young = newHero();
    learn(young, 3000);
    expect(levelOf(young)).toBeLessThanOrEqual(10);
    changeTree(young, 'dps', [a!, b!]);
    expect(changeTree(young, 'dps', [])).toBe(true);
    const hero = rich();
    expect(levelOf(hero)).toBeGreaterThan(10);
    hero.gear.shards = 3;
    expect(changeTree(hero, 'dps', [a!, b!])).toBe(true);
    expect(changeTree(hero, 'dps', [])).toBe(false);
    expect(changeTree(hero, 'dps', [a!])).toBe(true);
    expect(hero.gear.shards).toBe(1);
  });
});

it('drops one item for every ten small monsters', () => expect(drops.chance).toBe(0.1));
