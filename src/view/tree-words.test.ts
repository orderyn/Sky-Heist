import { expect, it } from 'vitest';
import { NODES } from '../hero/tree';
import { ROLES } from '../sim/roles';
import { sumOf, textOf } from './tree-words';

it('says what every node does, for every role and on every device', () => {
  for (const node of NODES) {
    for (const role of ROLES) {
      for (const onTouch of [false, true]) {
        const { name, gain, price } = textOf(node, role, [], onTouch);
        expect(name).toMatch(/^[A-Z]/);
        for (const text of [gain, ...(node.size === 'keystone' ? [price] : [])]) {
          expect(text).toMatch(/^.{10,}\.$/);
          expect(text).not.toMatch(/undefined|NaN|\d\.\d{3}/);
        }
        // There are no such keys on a phone.
        if (onTouch) expect(gain).not.toMatch(/\bE\b|\bR\b/);
      }
    }
  }
});

it('warns about a node that does nothing for a role', () => {
  const node = (gives: string) => NODES.find((one) => one.gives === gives)!;
  expect(textOf(node('longFrenzy'), 'healer', []).warning).toContain('only helps the DPS');
  expect(textOf(node('longFrenzy'), 'dps', []).warning).toBeUndefined();
  expect(textOf(node('behind'), 'tank', []).warning).toContain('Backstab');
  expect(textOf(node('behind'), 'tank', [node('backstab').id]).warning).toBeUndefined();
});

it('adds up the small nodes', () => {
  const damage = NODES.filter(({ gives }) => gives === 'damage').slice(0, 3);
  const [large] = NODES.filter(({ gives }) => gives === 'swift');
  expect(sumOf([...damage, large!].map(({ id }) => id))).toEqual(['12% more damage', 'Swift']);
});
