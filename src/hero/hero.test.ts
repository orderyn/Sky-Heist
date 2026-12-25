import { describe, expect, it } from 'vitest';
import { scatter } from '../random';
import { BOSSES } from '../sim/bosses';
import { ROLES } from '../sim/roles';
import { tuning } from '../tuning';
import { buildOf, changeTree, type Hero, learn, levelOf, mostNodes, newHero, noteWin, pointsLeft, pointsOf, readHero } from './hero';
import { experienceFor, fromBoss, fromMonster, levelAt, MOST_EXPERIENCE, progressAt } from './levels';
import { statsOf } from './stats';
import { canGiveBack, isWhole, type Keystone, LINKS, NODES, PACKED_TREE, packTree, STARTS, unpackTree, wayTo } from './tree';

const nodeOf = (gives: string) => NODES.find((node) => node.gives === gives)!.id;

describe('the skill tree', () => {
  it('has 88 small nodes, 24 large ones and 8 keystones', () => {
    const count = (size: string) => NODES.filter((node) => node.size === size).length;
    expect([NODES.length, count('small'), count('large'), count('keystone')]).toEqual([120, 88, 24, 8]);
    expect(NODES.every(({ id }, i) => id === i)).toBe(true);
    // Every large node and every keystone is there once.
    const special = NODES.filter(({ size }) => size !== 'small').map(({ gives }) => gives);
    expect(new Set(special).size).toBe(special.length);
  });

  it('gives every role two large nodes of its own, and leaves the others to everyone', () => {
    for (const role of ROLES) expect(NODES.filter(({ only }) => only === role)).toHaveLength(2);
    expect(NODES.filter(({ only, size }) => only && size !== 'large')).toEqual([]);
  });

  it('lets every role get to every node, and to its own keystone with 7 points', () => {
    const own: Record<string, Keystone> = { tank: 'unmoved', dps: 'glassBlade', subDps: 'deepCracks', healer: 'borrowedLight' };
    for (const role of ROLES) {
      for (const { id } of NODES) {
        const way = wayTo(role, [], id);
        expect(way.at(-1)).toBe(id);
        expect(isWhole(role, way)).toBe(true);
        // Even the farthest one takes about half of all points.
        expect(way.length).toBeLessThanOrEqual(16);
      }
      expect(wayTo(role, [], nodeOf(own[role]!)).length).toBeLessThanOrEqual(7);
    }
  });

  it('has nodes that lie apart, with short links that are all different', () => {
    for (const a of NODES) for (const b of NODES) if (a.id < b.id) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(24);
    for (const [a, b] of LINKS) expect(Math.hypot(NODES[a]!.x - NODES[b]!.x, NODES[a]!.y - NODES[b]!.y)).toBeLessThan(70);
    expect(new Set(LINKS.map((pair) => [...pair].sort((a, b) => a - b).join())).size).toBe(LINKS.length);
  });

  it('takes the shortest way on from the nodes one has', () => {
    const [first] = STARTS.tank;
    expect(wayTo('tank', [], first!)).toEqual([first]);
    expect(wayTo('tank', [first!], first!)).toEqual([]);
    const far = wayTo('tank', [], nodeOf('glassBlade'));
    for (let done = 0; done < far.length; done++) {
      expect(wayTo('tank', far.slice(0, done), far.at(-1)!)).toHaveLength(far.length - done);
    }
  });

  it('gives back only what does not hold up the rest', () => {
    const way = wayTo('healer', [], nodeOf('borrowedLight'));
    expect(way.map((id) => canGiveBack('healer', way, id))).toEqual(way.map((_, i) => i === way.length - 1));
    expect(isWhole('healer', way.slice(1))).toBe(false);
    expect(isWhole('dps', way)).toBe(false);
    expect(isWhole('healer', [...way, way[0]!])).toBe(false);
    expect(isWhole('healer', [...way, 500])).toBe(false);
  });

  it('fits into a few letters and comes back the same', () => {
    const random = scatter(3);
    for (let i = 0; i < 50; i++) {
      const nodes = NODES.map(({ id }) => id).filter(() => random() < 0.3);
      expect(unpackTree(packTree(nodes))).toEqual(nodes);
    }
    expect(packTree(NODES.map(({ id }) => id))).toHaveLength(PACKED_TREE);
    expect(packTree([])).toBe('');
    expect(unpackTree('<b>')).toEqual(unpackTree('AbA'));
  });
});

describe('levels', () => {
  it('take 4 minutes at first and 2 more each time, among monsters of the same level', () => {
    for (let level = 1; level < 30; level++) {
      const minutes = experienceFor(level) / fromMonster(level, level) / tuning.levels.hunting.perMinute;
      expect(minutes).toBeGreaterThan(2 + 2 * level - 0.4);
      expect(minutes).toBeLessThan(2 + 2 * level + 0.4);
    }
  });

  it('go from 1 to 30 and no further', () => {
    expect(levelAt(0)).toBe(1);
    expect(levelAt(experienceFor(1) - 1)).toBe(1);
    expect(levelAt(experienceFor(1))).toBe(2);
    expect(progressAt(experienceFor(1) + 5)).toEqual({ level: 2, done: 5, needed: experienceFor(2) });
    expect(levelAt(MOST_EXPERIENCE - 1)).toBe(29);
    expect(progressAt(MOST_EXPERIENCE)).toEqual({ level: 30, done: 0, needed: 0 });
    const hero = newHero();
    expect(learn(hero, 1e9)).toBe(29);
    expect(hero.experience).toBe(MOST_EXPERIENCE);
  });

  it('learn half as much from 5 levels below, and nothing from 10', () => {
    expect([5, 6, 9, 10, 11].map((level) => fromMonster(level, 1))).toEqual([10, 5, 5, 5, 0]);
    expect(fromMonster(1, 6)).toBe(15);
  });

  it('count a win as much as 10 minutes among monsters', () => {
    expect(fromBoss(5, 'warden')).toBe(10 * tuning.levels.hunting.perMinute * fromMonster(5, 5));
    expect(fromBoss(10, 'warden')).toBe(fromBoss(5, 'warden') / 2);
    expect(fromBoss(15, 'warden')).toBe(0);
    expect(fromBoss(1, 'storm')).toBeGreaterThan(fromBoss(1, 'ember'));
  });
});

describe('a hero', () => {
  const grown = (level: number): Hero => ({ ...newHero(), experience: progressTo(level) });
  const progressTo = (level: number) => {
    let sum = 0;
    for (let one = 1; one < level; one++) sum += experienceFor(one);
    return sum;
  };

  it('has 32 points at level 30 with every boss beaten', () => {
    const hero = grown(30);
    expect(levelOf(hero)).toBe(30);
    for (const boss of BOSSES) expect([noteWin(hero, boss), noteWin(hero, boss)]).toEqual([true, false]);
    expect(pointsOf(hero)).toBe(32);
    expect(mostNodes(30)).toBe(32);
  });

  it('has a tree for each role, and as many points for each', () => {
    const hero = grown(4);
    const [first, second] = STARTS.dps;
    expect(changeTree(hero, 'dps', [first!, second!])).toBe(true);
    expect(ROLES.map((role) => pointsLeft(hero, role)).sort()).toEqual([1, 3, 3, 3]);
    expect(changeTree(hero, 'dps', wayTo('dps', [], nodeOf('glassBlade')))).toBe(false);
    expect(changeTree(hero, 'tank', [first!])).toBe(false);
    expect(hero.trees.dps).toEqual([first, second]);
  });

  it('comes back as it was stored, and starts a tree over that does not fit', () => {
    const hero = grown(8);
    hero.beaten.push('warden');
    changeTree(hero, 'tank', wayTo('tank', [], nodeOf('unmoved')));
    expect(readHero(JSON.parse(JSON.stringify(hero)))).toEqual(hero);
    const cheat = { ...hero, trees: { ...hero.trees, dps: wayTo('dps', [], nodeOf('unmoved')) } };
    expect(readHero(cheat)?.trees).toEqual({ ...hero.trees, dps: [] });
    for (const wrong of [undefined, 3, {}, { ...hero, experience: -1 }, { ...hero, beaten: ['dragon'] }]) expect(readHero(wrong)).toBeUndefined();
  });
});

describe('the stats', () => {
  it('are the numbers of the role at level 1 without a tree', () => {
    for (const role of ROLES) {
      const { health, interval, reach, skillWait, secondWait, parryWindow } = tuning.roles[role];
      expect(statsOf(role)).toMatchObject({ health, interval, reach, skillWait, secondWait, parryWindow });
      expect(statsOf(role)).toMatchObject({ damage: 1, hits: 1, healing: 1, taken: 1, dashWait: 2, dashes: 1, mostCracks: 5 });
    }
    expect(statsOf('dps').behind).toBe(0.5);
    expect(statsOf('subDps').behind).toBe(0);
  });

  it('grow by 2% with each level', () => {
    expect(statsOf('dps', { level: 30, tree: '', gear: '' })).toMatchObject({ health: 158, damage: 1.58, healing: 1.58 });
  });

  const withNode = (role: (typeof ROLES)[number], gives: string) =>
    statsOf(role, { level: 30, tree: packTree(wayTo(role, [], nodeOf(gives))), gear: '' });

  it('follow the keystones', () => {
    expect(withNode('tank', 'unmoved')).toMatchObject({ reeling: 6, missPenalty: 1 });
    expect(withNode('subDps', 'deepCracks')).toMatchObject({ mostCracks: 7, hits: 0.75 });
    expect(withNode('dps', 'twoSteps')).toMatchObject({ dashes: 2, dashWait: 3 });
    expect(withNode('tank', 'perfectTiming').charge).toMatchObject({ block: 0, skill: 0 });
    expect(withNode('healer', 'borrowedLight')).toMatchObject({ orbs: 2, selfless: true });
    expect(withNode('dps', 'lastStand')).toMatchObject({ lastStand: true, revival: 2 });
  });

  it('give the large nodes of a role to nobody else', () => {
    expect(withNode('tank', 'wideBulwark').bulwarkWidth).toBe(6);
    expect(withNode('dps', 'wideBulwark').bulwarkWidth).toBe(4);
    expect(withNode('subDps', 'backstab').behind).toBeCloseTo(0.25, 1);
  });

  it('ignore a tree with too many nodes, or with one that hangs in the air', () => {
    const way = wayTo('dps', [], nodeOf('glassBlade'));
    expect(statsOf('dps', { level: 1, tree: packTree(way), gear: '' })).toMatchObject({ damage: 1, health: 100 });
    expect(statsOf('dps', { level: 30, tree: packTree(way.slice(1)), gear: '' }).damage).toBeCloseTo(1.58);
  });

  it('never let a dash come back in less than 1.2 s', () => {
    // Everything at once, which nobody has the points for.
    for (const role of ROLES) {
      const hero = grownFully(role);
      expect(statsOf(role, buildOf(hero, role)).dashWait).toBeGreaterThanOrEqual(1.2);
    }
  });
  const grownFully = (role: (typeof ROLES)[number]) => {
    const hero = newHero();
    learn(hero, 1e9);
    for (const boss of BOSSES) noteWin(hero, boss);
    changeTree(hero, role, wayTo(role, [], nodeOf('quickFeet')));
    return hero;
  };
});
