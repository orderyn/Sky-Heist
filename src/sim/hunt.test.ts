import { describe, expect, it } from 'vitest';
import { scatter } from '../random';
import { STEP, steps, tuning } from '../tuning';
import { apart, type Point } from './arena';
import { fullHealthOf, type Monster, powerOf, targetOf } from './hunt';
import { fullHealth, ROLES } from './roles';
import { SPECIALS } from './specials';
import { fighter, Wild, type Wanderer } from './wild';
import { CAMPS, CLEARING, gapToRoad, gatePlace, isDry, landAt, LANDMARKS, POSTS, THINGS, villagePlace } from './world';

const { hunt } = tuning;
const FIRST = CAMPS[0]!;
const LAST = CAMPS[7]!;
const beside = ({ x, z }: Point, far: number) => ({ x: x + far, z });
const monstersOf = (wild: Wild, camp = FIRST) => camp.posts.map(({ id }) => wild.hunt.monsters[id]!);
const isCleared = (wild: Wild, camp = FIRST) => monstersOf(wild, camp).every(({ mood }) => mood === 'gone');

/** Somebody next to the only monster that is left of a camp. */
function pair(role: (typeof ROLES)[number], kind: Monster['kind'], camp = CAMPS[6]!) {
  const wild = new Wild();
  const monster = monstersOf(wild, camp).find((one) => one.kind === kind)!;
  for (const one of wild.hunt.monsters) if (one !== monster) one.mood = 'gone';
  const wanderer = wild.add(role, beside(monster, 1.6));
  const strike: Wanderer['act'] = (one) => ({ aim: one.toward(monster), attack: true });
  return { wild, monster, wanderer, strike };
}
/** Parries whatever comes, just in time. */
const parry: Wanderer['act'] = ({ wild, hunter }) => ({
  parry: wild.hunt.monsters.some(({ attack }) => attack?.target === hunter.seat && !attack.result && attack.landsAt - wild.hunt.time === 4),
});

describe('the camps', () => {
  it('line the road to the Warden, with four to seven monsters in each and a clear place to fight', () => {
    expect(CAMPS).toHaveLength(8);
    for (const camp of CAMPS) {
      expect(camp.posts.length).toBeGreaterThanOrEqual(4);
      expect(camp.posts.length).toBeLessThanOrEqual(7);
      for (const thing of THINGS) expect(apart(thing, camp)).toBeGreaterThan(CLEARING);
      for (const other of CAMPS) if (other !== camp) expect(apart(camp, other)).toBeGreaterThan(2 * CLEARING + 8);
      for (const { x, z } of camp.posts) {
        expect(isDry({ x, z })).toBe(true);
        expect(Math.abs(landAt(x, z) - landAt(camp.x, camp.z))).toBeLessThan(1.5);
      }
    }
    expect(POSTS.map(({ id }) => id)).toEqual(POSTS.map((_, i) => i));
  });

  it('leave everyone alone on the road, in the village and at the bridge', () => {
    const safe = [...ROLES.map((_, seat) => villagePlace(seat)), ...ROLES.map((_, seat) => gatePlace('warden', seat))];
    for (const post of POSTS) {
      expect(gapToRoad(post)).toBeGreaterThan(hunt.notice + 2);
      expect(Math.hypot(post.x, post.z)).toBeGreaterThan(LANDMARKS.village.radius + hunt.notice);
      for (const place of safe) expect(apart(post, place)).toBeGreaterThan(hunt.notice + 2);
    }
  });

  it('notice somebody who comes close, and give up when they are far away', () => {
    const wild = new Wild();
    const wanderer = wild.add('tank', beside(FIRST, 22));
    wild.run(2);
    expect(wild.hunt.awake).toEqual([]);
    wanderer.putAt(beside(FIRST, 9));
    wild.run(1);
    expect(wild.hunt.awake.length).toBeGreaterThan(1);
    wanderer.putAt(beside(FIRST, hunt.leash + 2));
    wild.run(8);
    expect(wild.hunt.awake).toEqual([]);
    for (const { id, x, z } of FIRST.posts) expect(wild.hunt.monsters[id]).toMatchObject({ x, z, mood: 'rests' });
  });

  it('come to help when somebody shoots at one of them from afar, and heal once they are back', () => {
    const wild = new Wild();
    const wanderer = wild.add('subDps', beside(FIRST, 15.5));
    const [target] = monstersOf(wild).sort((a, b) => b.x - a.x);
    wanderer.act = (one) => ({ aim: one.toward(target!), attack: true });
    wild.run(0.1);
    expect(monstersOf(wild).every(({ mood }) => mood === 'hunts')).toBe(true);
    expect(target!.health).toBe(hunt.mossling.health - tuning.roles.subDps.damage * hunt.might.subDps);
    wanderer.act = () => ({});
    wanderer.putAt(villagePlace(2));
    wild.run(8);
    expect(target).toMatchObject({ mood: 'rests', health: hunt.mossling.health, cracks: 0 });
  });

  it('never have more than 20 awake', () => {
    const wild = new Wild();
    for (const [i, role] of ROLES.entries()) wild.add(role, beside(CAMPS[4 + i]!, 4));
    let most = 0;
    wild.run(4, () => (most = Math.max(most, wild.hunt.awake.length)));
    expect(most).toBe(hunt.mostAwake);
  });

  it('come back one by one after a while, also with somebody in their camp, but not right on top of them', () => {
    const wild = new Wild();
    const wanderer = wild.add('dps', beside(FIRST, 9));
    wanderer.act = fighter(FIRST, 1, scatter(3));
    while (!isCleared(wild)) wild.run(0.5);
    expect(wild.hunt.gone).toEqual([15, 0, 0, 0, 0, 0, 0, 0]);
    wanderer.act = () => ({});
    const [post] = FIRST.posts;
    wanderer.putAt(post!);
    const backAt = monstersOf(wild).map((one) => one.backAt);
    expect(new Set(backAt).size).toBeGreaterThan(1);
    wild.run((Math.min(...backAt) - wild.hunt.time) * STEP - 0.1);
    expect(isCleared(wild)).toBe(true);
    wild.run((Math.max(...backAt) - wild.hunt.time) * STEP + 0.1);
    expect(wild.hunt.gone[0]).toBe(1 << post!.place);
    wanderer.putAt(villagePlace(1));
    wild.run(20);
    expect(wild.hunt.gone[0]).toBe(0);
    expect(monstersOf(wild).every(({ health }) => health === hunt.mossling.health)).toBe(true);
  });

  it('never get stuck behind a tree on the way to somebody or back', () => {
    for (const camp of CAMPS) {
      const wild = new Wild();
      const wanderer = wild.add('tank', beside(camp, 6));
      wild.run(0.5);
      for (const angle of [1, 3, 5]) {
        wanderer.hunter.health = 200;
        wanderer.putAt({ x: camp.x + 20 * Math.cos(angle), z: camp.z + 20 * Math.sin(angle) });
        wild.run(7);
        for (const one of wild.hunt.awake) {
          if (one.mood === 'hunts') expect(apart(one, wanderer.place)).toBeLessThan(hunt.slinger.starts);
        }
      }
      wanderer.putAt(villagePlace(0));
      wild.run(9);
      expect(wild.hunt.awake).toEqual([]);
    }
  });
});

describe('a fight with small monsters', () => {
  it('takes every role 2 to 3 seconds for a Mossling, without any skill', () => {
    for (const role of ROLES) {
      const { wild, monster, wanderer, strike } = pair(role, 'mossling');
      wanderer.act = strike;
      let seconds = 0;
      while (monster.mood !== 'gone' && seconds < 10) {
        wild.run(STEP);
        seconds += STEP;
      }
      expect(seconds, role).toBeGreaterThan(1.4);
      expect(seconds, role).toBeLessThan(3);
    }
  });

  it('hurts whoever does not parry, and dazes a Mossling whose swipe is parried', () => {
    const { wild, monster, wanderer } = pair('dps', 'mossling');
    wild.run(2);
    const [hurt] = wanderer.sees('hurt');
    expect(hurt!.attack.kind).toBe('claw');
    expect(wanderer.hunter.health).toBeCloseTo(100 - hunt.mossling.damage * powerOf(monster.level));
    expect(wanderer.player.charge).toBe(0);
    wanderer.act = parry;
    while (wanderer.sees('parried').length === 0) wild.run(STEP);
    expect(wanderer.hunter.health).toBeCloseTo(100 - hunt.mossling.damage * powerOf(monster.level));
    expect(monster.dazedUntil).toBeGreaterThan(wild.hunt.time + steps(1));
    expect(wanderer.player.charge).toBeCloseTo(tuning.charge.parry);
  });

  it('can be dodged by getting out of the way of a swipe, but not of a rock', () => {
    for (const [kind, result] of [['mossling', 'avoided'], ['slinger', 'hurt']] as const) {
      const { wild, monster, wanderer } = pair('dps', kind);
      while (!monster.attack) wild.run(STEP);
      const { landsAt } = monster.attack;
      const { x, z } = monster;
      wild.run((landsAt - steps(0.2) - wild.hunt.time) * STEP);
      wanderer.putAt({ x: x + 4, z });
      wild.run(0.3);
      expect(wanderer.sees(result)).toHaveLength(1);
    }
  });

  it('sends a parried rock back at the Slinger', () => {
    const { wild, monster, wanderer } = pair('healer', 'slinger');
    wanderer.putAt(beside(monster, 9));
    wanderer.act = parry;
    while (wanderer.sees('parried').length === 0) wild.run(STEP);
    expect(monster.health).toBe(fullHealthOf(monster));
    wild.run(hunt.slinger.returnTime + 0.05);
    expect(monster.health).toBe(fullHealthOf(monster) - hunt.slinger.returnDamage);
  });

  it('spaces out the hits on one player, however many monsters there are', () => {
    const wild = new Wild();
    const wanderer = wild.add('tank', LAST);
    wild.run(8, () => (wanderer.hunter.health = 200));
    const times = [...wanderer.sees('hurt'), ...wanderer.sees('avoided')].map(({ attack }) => attack.landsAt).sort((a, b) => a - b);
    expect(times.length).toBeGreaterThan(5);
    for (const [i, time] of times.slice(1).entries()) expect(time - times[i]!).toBeGreaterThanOrEqual(steps(hunt.spacing));
  });

  it('is slower on foot while something is after the player', () => {
    const { wild, wanderer } = pair('dps', 'mossling');
    wild.run(0.2);
    const speed = () => Math.hypot(wanderer.player.velocity.x, wanderer.player.velocity.z);
    wanderer.act = () => ({ move: { x: 1, z: 0 } });
    wild.run(0.5);
    expect(speed()).toBeCloseTo(tuning.run.speed);
  });

  it('puts whoever goes down back in the village, in full health', () => {
    const { wild, wanderer } = pair('dps', 'mossling');
    wanderer.hunter.health = 5;
    while (wanderer.hunter.health > 0) wild.run(STEP);
    wild.run(1);
    expect(wanderer.hunter.health).toBe(0);
    expect(wild.hunt.awake.every(({ mood }) => mood === 'returns')).toBe(true);
    wild.run(hunt.downFor);
    expect(wanderer.sees('woke')).toHaveLength(1);
    expect(apart(wanderer.place, villagePlace(1))).toBeLessThan(0.5);
    expect(wanderer.hunter.health).toBe(100);
  });

  it('lets players get their health back once it is over', () => {
    const wild = new Wild();
    const wanderer = wild.add('dps', { x: -85, z: 6 });
    wanderer.hunter.health = 40;
    wanderer.hunter.busyAt = 0;
    wild.run(hunt.rest.after);
    expect(wanderer.hunter.health).toBeCloseTo(40);
    wild.run(1 / hunt.rest.share);
    expect(wanderer.hunter.health).toBe(100);
  });

  it('can be won against the first camp without a single parry, and against the last one by parrying', () => {
    for (const role of ROLES) {
      for (const [camp, parries] of [[FIRST, 0], [LAST, 0.75]] as const) {
        const wild = new Wild();
        const wanderer = wild.add(role, beside(camp, 13));
        wanderer.act = fighter(camp, parries, scatter(5), parries > 0);
        for (let i = 0; i < 120 && !isCleared(wild, camp); i++) wild.run(0.5);
        expect(isCleared(wild, camp), `${role} ${camp.id}`).toBe(true);
        expect(wanderer.sees('woke')).toEqual([]);
      }
    }
  });
});

describe('the skills out in the world', () => {
  it('can clear a whole camp with one special skill, which holds the monsters until then', () => {
    for (const role of ROLES) {
      const kinds = SPECIALS[role].flatMap((kind, i) => (kind === 'lifewind' || kind === 'stoppedClock' ? [] : [[kind, i as 0 | 1] as const]));
      for (const [kind, choice] of kinds) {
        const wild = new Wild();
        const wanderer = wild.add(role, { x: LAST.x, z: LAST.z - 14 });
        wanderer.player.charge = 1;
        wanderer.act = (one) => ({ aim: one.toward(LAST), special: choice });
        wild.run(STEP);
        expect(wanderer.sees('special')[0]).toMatchObject({ kind });
        wild.run(8);
        expect(isCleared(wild, LAST), kind).toBe(true);
        expect(wanderer.hunter.health).toBe(fullHealth(wanderer.hunter.seat));
        expect(wild.hunt.spells.every(({ dealt }) => dealt > 0)).toBe(true);
      }
    }
  });

  it('keeps the meter when there is nothing in reach of a special skill', () => {
    const wild = new Wild();
    const wanderer = wild.add('dps', villagePlace(1));
    wanderer.player.charge = 1;
    wanderer.act = () => ({ special: 0 });
    wild.run(STEP);
    expect(wanderer.sees('outOfReach')).toHaveLength(1);
    expect(wanderer.player.charge).toBe(1);
  });

  it('stops time for a camp', () => {
    const wild = new Wild();
    const wanderer = wild.add('tank', beside(LAST, 5));
    wanderer.player.charge = 1;
    wanderer.act = (one) => ({ aim: one.toward(LAST), special: 1 });
    wild.run(tuning.specials.stoppedClock.to);
    expect(wanderer.sees('hurt')).toEqual([]);
    wild.run(3);
    expect(wanderer.sees('hurt').length).toBeGreaterThan(0);
  });

  it('hits a whole group with a Volley, and a single monster hard with a Breaker', () => {
    const wild = new Wild();
    const archer = wild.add('subDps', beside(LAST, 13));
    archer.act = (one) => ({ aim: one.toward(LAST), skill: true });
    wild.run(STEP);
    expect(archer.sees('skill')[0]!.targets.length).toBeGreaterThan(4);
    expect(monstersOf(wild, LAST).filter(({ cracks }) => cracks === tuning.volley.cracks).length).toBeGreaterThan(4);

    const { wild: other, monster, wanderer } = pair('dps', 'mossling');
    monster.health = 119;
    monster.cracks = 1;
    wanderer.act = (one) => ({ aim: one.toward(monster), skill: true });
    other.run(STEP);
    expect(monster.mood).toBe('gone');
    expect(wanderer.sees('skill')[0]!.targets).toEqual([targetOf(monster.id)]);
  });

  it('lets a Bulwark take the hits, and draws the monsters to the tank', () => {
    const { wild, monster, wanderer } = pair('tank', 'mossling');
    const friend = wild.add('dps', beside(monster, 3.2));
    monster.mood = 'hunts';
    monster.target = 1;
    wanderer.act = (one) => ({ aim: one.toward(monster), skill: one.sees('skill').length === 0 });
    wild.run(0.1);
    expect(monster.target).toBe(0);
    wild.run(2);
    expect(wanderer.sees('blocked').length).toBeGreaterThan(0);
    expect(friend.sees('hurt')).toEqual([]);
    expect(wanderer.hunter.health).toBe(200);
  });

  it('lets a healer heal themselves and their friends', () => {
    const { wild, wanderer, strike } = pair('healer', 'mossling');
    const friend = wild.add('dps', beside(wanderer.place, 5));
    Object.assign(friend.hunter, { health: 50, busyAt: 0 });
    wanderer.act = strike;
    wild.run(0.1);
    expect(friend.hunter.health).toBe(50 + tuning.orbHealing);
    wanderer.hunter.health = 20;
    wanderer.act = () => ({ skill: true, second: true, aimDistance: 0 });
    wild.run(0.1);
    expect(friend.hunter.guard).toBe(tuning.barrier.amount);
    wanderer.act = () => ({});
    wild.run(3);
    expect(wanderer.hunter.health).toBeGreaterThan(40);
  });
});
