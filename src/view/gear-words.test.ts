import { expect, it } from 'vitest';
import { extrasFor, type Item, makeUnique, newGear, SLOTS, UNIQUES, unpackGear } from '../hero/gear';
import { ROLES } from '../sim/roles';
import { aboutItem, extraText, mainText, nameOfItem, rulesOf, sumOfWorn } from './gear-words';

it('has a name and a text for every item, on every device', () => {
  for (const slot of SLOTS) {
    for (const role of slot === 'weapon' ? ROLES : [undefined]) {
      for (const level of [1, 6, 13, 30]) {
        for (const rarity of ['normal', 'magic', 'rare'] as const) {
          const extras = rarity === 'normal' ? [] : extrasFor({ slot, role }).slice(0, 4).map((kind) => ({ kind, roll: 4 }));
          const item: Item = { id: level * 7, slot, role, rarity, level, extras };
          const texts = [nameOfItem(item), aboutItem(item), mainText(item), ...extras.flatMap((one) => [extraText(one, level), extraText(one, level, true)])];
          for (const text of texts) expect(text).not.toMatch(/undefined|NaN|\d\.\d{4}/);
          for (const extra of extras) expect(extraText(extra, level, true)).not.toMatch(/\bE\b|\bR\b/);
        }
      }
    }
  }
  for (const unique of UNIQUES) {
    const item = makeUnique(newGear(), unique, 5);
    expect(nameOfItem(item)).toMatch(/^[A-Z]/);
    for (const rule of rulesOf(item)) expect(rule).toMatch(/^[A-Z].*\.$/);
  }
});

it('adds up what somebody wears', () => {
  expect(sumOfWorn(unpackGear(''), 'dps')).toEqual([]);
  const all = sumOfWorn(unpackGear('_'.repeat(40)), 'healer');
  expect(all).toContain('Nothing can push or throw you.');
  expect(all.join()).not.toMatch(/undefined|NaN/);
});
