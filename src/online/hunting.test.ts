import { describe, expect, it } from 'vitest';
import { plainGear } from '../hero/gear';
import { newHero } from '../hero/hero';
import { experienceFor, fromBoss, fromMonster } from '../hero/levels';
import { statsOf } from '../hero/stats';
import { NODES, wayTo } from '../hero/tree';
import { scatter } from '../random';
import { apart, type Point } from '../sim/arena';
import { type Role, roleIn } from '../sim/roles';
import { type Camp, CAMPS, groundAt, POSTS, toArena, villagePlace } from '../sim/world';
import { steps, tuning } from '../tuning';
import { fullHealthOf } from '../sim/hunt';
import type { BeastFigure } from './beasts';
import { readRoomUpdate } from './messages';
import { type Act, type Connection, goToFight, type Joining, Network, type Visitor } from './network';
import { Room } from './room';

const { hunt } = tuning;
const FIRST = CAMPS[0]!;
const LAST = CAMPS[7]!;

function putAt({ session }: Visitor, { x, z }: Point): void {
  const at = toArena(session.boss, { x, z });
  Object.assign(session.player.position, { ...at, y: groundAt(x, z) ?? 0 });
}

/** Somebody out in the world, a few metres from a camp. */
function visit(network: Network, id: string, role: Role, connection: Joining = {}, camp: Camp = FIRST, far = 10) {
  const visitor = network.join(id, { ...connection, role }, false);
  visitor.session.enter();
  network.run(0.5);
  putAt(visitor, { x: camp.x, z: camp.z - far });
  return visitor;
}

const nearest = ({ session }: Visitor): BeastFigure | undefined =>
  [...session.beasts].sort((a, b) => apart(a, session.place) - apart(b, session.place))[0];
const toward = ({ session: { place } }: Visitor, to: Point): Point => {
  const far = apart(place, to) || 1;
  return { x: (to.x - place.x) / far, z: (to.z - place.z) / far };
};

/** Goes for the closest monster, and parries everything just in time if asked to. */
const fight = (parries: boolean): Act => (visitor) => {
  const { session } = visitor;
  const beast = nearest(visitor);
  if (!beast || session.player.health === 0) return {};
  const { reach } = tuning.roles[session.player.role];
  const aim = toward(visitor, beast);
  const isClose = apart(beast, session.place) - 0.5 < Math.min(reach * 0.8, 9);
  const parry =
    parries &&
    session.beastAttacks.some(({ target, result, landsAt }) => {
      const left = landsAt - session.me.time;
      return target === session.seat && !result && left > 0 && left <= steps(0.08);
    });
  return { aim, move: isClose ? { x: 0, z: 0 } : aim, attack: isClose, parry };
};
/** Parries and does nothing else. */
const onlyParry: Act = (visitor) => ({ parry: fight(true)(visitor).parry! });

const inRoom = (network: Network) => readRoomUpdate(network.room.update(network.now))!;
const lifeOf = (network: Network, id: string) => inRoom(network).members.find((member) => member.id === id)!;

const LINES: Connection[] = [{}, { lag: 150, jitter: 30 }, { lag: 80, jitter: 20, loss: 0.1 }];

describe('hunting online', () => {
  it('is the same for a player with lag as for one without: they clear a camp and nothing is taken back', () => {
    for (const connection of LINES) {
      const network = new Network();
      const player = visit(network, 'An', 'dps', connection);
      player.act = fight(true);
      let clears = 0;
      while (player.session.leftIn(0) > 0 && clears++ < 60) network.run(0.5);
      expect(player.session.leftIn(0)).toBe(0);
      const slain = player.sees('slain');
      expect(slain.map(({ id }) => id).sort()).toEqual([0, 1, 2, 3]);
      // Every hit shows its damage once, over the monster, and every monster what it was worth.
      const dealt = player.sees('dealt');
      const most = CAMPS[0]!.posts.reduce((sum, post) => sum + fullHealthOf(post), 0);
      const all = dealt.reduce((sum, { damage }) => sum + damage, 0);
      expect(all).toBeGreaterThanOrEqual(most);
      expect(all).toBeLessThan(most + 4 * hunt.slinger.returnDamage);
      expect(dealt.every(({ at }) => at !== undefined)).toBe(true);
      const learned = player.sees('learned').reduce((sum, { experience }) => sum + experience, 0);
      expect(slain.reduce((sum, { experience }) => sum + experience, 0)).toBe(learned);
      expect(learned).toBeGreaterThan(0);
      expect(player.sees('parried').length).toBeGreaterThan(0);
      expect(player.sees('hurt')).toEqual([]);
      network.run(1);
      // The room and the player agree in the end.
      expect(lifeOf(network, 'An').health).toBe(100);
      expect(player.session.player.health).toBe(100);
    }
  });

  it('shows each hit once, also when an update had no space for it', () => {
    const network = new Network();
    const player = visit(network, 'An', 'dps');
    const { room } = network;
    const update = room.update.bind(room);
    let count = 0;
    room.update = (now) => update(now, count++ % 3 === 0);
    player.act = fight(true);
    let clears = 0;
    while (player.session.leftIn(0) > 0 && clears++ < 60) network.run(0.5);
    const all = player.sees('dealt').reduce((sum, { damage }) => sum + damage, 0);
    const most = FIRST.posts.reduce((sum, post) => sum + fullHealthOf(post), 0);
    // The last blow may be the one that comes too late to find its monster.
    expect(all).toBeGreaterThan(most * 0.7);
    expect(all).toBeLessThan(most + 4 * hunt.slinger.returnDamage);
  });

  it('hurts whoever stands still, and the player and the room agree about it', () => {
    for (const connection of LINES) {
      const network = new Network();
      const player = visit(network, 'An', 'tank', connection, FIRST, 6);
      network.run(4);
      expect(player.session.engaged).toBe(true);
      expect(player.session.hunting).toBe(true);
      const hurt = player.sees('hurt');
      expect(hurt.length).toBeGreaterThan(1);
      expect(player.session.player.health).toBe(200 - hurt.length * hunt.mossling.damage);
      putAt(player, villagePlace(0));
      network.run(1);
      // Their health is on its way up again, and the player hears of that a moment later.
      expect(Math.abs(lifeOf(network, 'An').health - player.session.player.health)).toBeLessThan(6);
      network.run(12);
      expect(player.session.player.health).toBe(200);
      expect(player.session).toMatchObject({ engaged: false, hunting: false });
    }
  });

  it('brings back whoever goes down, once, in the village and in good health', () => {
    for (const connection of LINES) {
      const network = new Network();
      const player = visit(network, 'An', 'dps', connection, LAST, 0);
      const friend = visit(network, 'Binh', 'tank', connection, FIRST, 40);
      let least = 100;
      for (let i = 0; i < 30 && least > 0; i++) {
        network.run(0.5);
        least = player.session.player.health;
      }
      expect(least).toBe(0);
      expect(player.sees('down')).toHaveLength(1);
      network.run(0.5);
      expect(friend.sees('down', 1)).toHaveLength(1);
      network.run(hunt.downFor + 0.5);
      expect(player.sees('woke')).toHaveLength(1);
      expect(apart(player.session.place, villagePlace(1))).toBeLessThan(0.5);
      expect(player.session.player.health).toBe(100);
      network.run(2);
      expect(player.session.player.health).toBe(100);
      expect(lifeOf(network, 'An').health).toBe(100);
      expect(player.sees('down')).toHaveLength(1);
    }
  });

  it('shows everyone the same monsters, and what they do to the others', () => {
    const network = new Network();
    const player = visit(network, 'An', 'healer', { lag: 60 }, CAMPS[1], 9);
    const friend = visit(network, 'Binh', 'dps', { lag: 140 }, CAMPS[1], 14);
    player.act = onlyParry;
    for (let i = 0; i < 40 && !friend.sees('rockReturned').length; i++) network.run(0.5);
    const places = (visitor: Visitor) => visitor.session.beasts.filter(({ isAwake }) => isAwake);
    expect(places(player).length).toBeGreaterThan(2);
    for (const beast of places(player)) {
      const same = friend.session.beasts.find(({ id }) => id === beast.id)!;
      expect(apart(same, beast)).toBeLessThan(1.5);
    }
    const seat = player.session.seat;
    expect(friend.sees('parried', seat).length).toBeGreaterThan(0);
    const [returned] = friend.sees('rockReturned', seat);
    expect(POSTS[returned!.by!]!.kind).toBe('slinger');
    // The friend keeps out of it, but sees where the healer hits.
    player.act = fight(true);
    network.run(3);
    expect(friend.sees('attacked', seat).length).toBeGreaterThan(0);
    expect(friend.sees('hurt')).toEqual([]);
  });

  it('lets one player hunt while the others fight a boss, and take their health to neither', () => {
    const network = new Network();
    const player = visit(network, 'An', 'dps', { lag: 60 }, LAST, 3);
    const other = network.join('Binh', { role: 'tank' });
    other.session.hurry = true;
    network.run(4);
    expect(other.session.fighting).toBe(true);
    expect(player.session).toMatchObject({ roams: true, hunting: true });
    expect(player.session.player.health).toBeLessThan(100);
    const before = lifeOf(network, 'An').health;
    expect(before).toBeLessThan(100);
    goToFight(player.session);
    network.run(0.4);
    expect(player.session).toMatchObject({ roams: false, fighting: true, hunting: false });
    expect(player.session.player.charge).toBeLessThan(0.1);
    expect(player.session.player.health).toBeGreaterThan(80);
  });

  it('lets a special skill clear a camp, for everyone to see', () => {
    for (const connection of LINES) {
      const network = new Network();
      const player = visit(network, 'An', 'dps', connection, LAST, 14);
      const friend = visit(network, 'Binh', 'healer', { lag: 100 }, LAST, 34);
      player.session.player.charge = 1;
      player.act = (visitor) => ({ aim: toward(visitor, LAST), special: visitor.sees('special').length ? undefined : 0 });
      network.run(1);
      expect(player.sees('special')).toHaveLength(1);
      const [seen] = friend.sees('spell');
      expect(seen).toMatchObject({ seat: 1, kind: player.sees('special')[0]!.kind });
      expect(friend.session.spells).toHaveLength(1);
      network.run(7);
      expect(player.session.leftIn(7)).toBe(0);
      expect(friend.session.leftIn(7)).toBe(0);
      expect(friend.sees('slain')).toHaveLength(7);
    }
  });

  it('leaves F for the challenge in front of a boss, until a monster comes', () => {
    const network = new Network();
    const player = network.join('An', { role: 'dps' }, false);
    for (const boss of ['warden', 'ember', 'storm'] as const) {
      player.session.enter(boss);
      network.run(3);
      expect(player.session.near).toBe(boss);
      expect(player.session.hunting).toBe(false);
    }
    // One that follows a player to the bridge is more urgent.
    putAt(player, { x: CAMPS[6]!.x, z: CAMPS[6]!.z + 9 });
    network.run(1);
    expect(player.session.engaged && player.session.hunting).toBe(true);
  });

  it('goes on after the player who runs the room has left', () => {
    const network = new Network();
    const player = visit(network, 'An', 'tank', {}, FIRST, 6);
    player.act = fight(false);
    while (player.session.leftIn(0) > 2) network.run(0.2);
    const before = inRoom(network);
    const resumed = readRoomUpdate(JSON.parse(JSON.stringify(network.room.update(network.now))))!;
    network.room = Room.resume(resumed, 0, network.now, scatter(4));
    const after = inRoom(network);
    expect(after.hunt.gone).toEqual(before.hunt.gone);
    expect(after.hunt.monsters.map(({ id }) => id)).toEqual(before.hunt.monsters.map(({ id }) => id));
    expect(after.members[0]!.health).toBe(before.members[0]!.health);
    while (player.session.leftIn(0) > 0) network.run(0.2);
    network.run(0.1);
    expect(player.sees('slain')).toHaveLength(4);
  });
});

describe('learning', () => {
  /** A hero of some level who has all points left. */
  const grown = (level: number) => {
    const hero = newHero();
    for (let one = 1; one < level; one++) hero.experience += experienceFor(one);
    return hero;
  };
  const inFight = (network: Network, seat: number) => statsOf(roleIn(seat), inRoom(network).fighters[seat]!.build);

  it('comes from every monster within 40 m, for everybody there and in full', () => {
    const network = new Network();
    const near = visit(network, 'An', 'dps', { lag: 80 });
    const helper = visit(network, 'Binh', 'tank', {}, FIRST, 14);
    const far = visit(network, 'Chi', 'healer', {}, LAST, 60);
    near.act = fight(true);
    helper.act = onlyParry;
    let clears = 0;
    while (near.session.leftIn(0) > 0 && clears++ < 60) network.run(0.5);
    network.run(1);
    const all = 4 * fromMonster(1, 1);
    expect([near, helper, far].map(({ session }) => session.hero.experience)).toEqual([all, all, 0]);
    expect(near.sees('learned').reduce((sum, { experience }) => sum + experience, 0)).toBe(all);
    expect(near.sees('leveled')).toEqual([]);
  });

  it('gets somebody to the next level, which everybody sees', () => {
    const network = new Network();
    const hero = grown(2);
    hero.experience -= 5;
    const player = visit(network, 'An', 'dps');
    Object.assign(player.session.hero, hero);
    const friend = visit(network, 'Binh', 'tank', {}, FIRST, 12);
    network.run(0.5);
    player.act = fight(true);
    network.run(8);
    expect(player.sees('leveled')).toMatchObject([{ level: 2 }]);
    expect(friend.sees('leveled')).toMatchObject([{ seat: player.session.seat, level: 2 }]);
    expect(player.session.me.stats.health).toBe(102);
  });

  it('counts a win for everyone who walked there, and gives a point for the first one', () => {
    const { health } = tuning.bosses.warden;
    tuning.bosses.warden.health = 1500;
    const network = new Network();
    const [walks, practices] = [network.join('An', { role: 'dps' }), network.join('Binh', { role: 'subDps' }, false)];
    practices.session.enter('warden');
    practices.session.challenge();
    network.run(1);
    for (const player of [walks, practices]) player.act = () => ({ attack: true, aim: { x: -1, z: 0 } });
    for (let i = 0; i < 180 && walks.sees('won').length === 0; i++) network.run(1);
    network.run(1);
    tuning.bosses.warden.health = health;
    expect(walks.session.hero).toMatchObject({ experience: fromBoss(1, 'warden'), beaten: ['warden'] });
    expect(walks.sees('mastered')).toMatchObject([{ boss: 'warden' }]);
    expect(practices.session.hero).toEqual(newHero());
  });

  it('makes no difference in a fight for practice', () => {
    for (const isPractice of [false, true]) {
      const network = new Network();
      const hero = grown(20);
      hero.trees.dps = wayTo('dps', [], NODES.find(({ gives }) => gives === 'glassBlade')!.id);
      const player = network.join('An', { role: 'dps', hero }, false);
      player.session.enter(isPractice ? 'warden' : undefined);
      player.session.challenge();
      network.run(2);
      const stats = inFight(network, player.session.seat);
      expect(stats.damage > 1.4).toBe(!isPractice);
      expect(player.session.player.stats).toBe(stats);
      // The stand-ins are as good as the players are on average, in normal items and without a tree.
      const ordinary = statsOf('tank', { level: 20, tree: '', gear: plainGear('tank', 20) }).health;
      expect(inFight(network, 0).health).toBe(isPractice ? 200 : ordinary);
      expect(ordinary).toBeGreaterThan(200 * (1 + 19 * 0.02));
    }
  });
});

describe('what monsters drop', () => {
  /** Beats the first camp, with this much luck, and stands still then. */
  const clear = (network: Network, luck: () => number) => {
    const player = visit(network, 'An', 'dps', { luck });
    player.act = fight(true);
    let rounds = 0;
    while (player.session.leftIn(0) > 0 && rounds++ < 120) network.run(0.5);
    player.act = () => ({});
    network.run(1);
    return player;
  };

  it('lies on the ground until the player walks over it, and is put on where nothing was', () => {
    const network = new Network();
    const friend = visit(network, 'Binh', 'healer', {}, LAST);
    const player = clear(network, () => 0.05);
    const dropped = player.sees('dropped');
    expect(dropped).toHaveLength(4);
    const { session } = player;
    expect(dropped[0]!.drop.item).toMatchObject({ slot: 'weapon', role: 'dps', rarity: 'normal', level: 1 });
    for (const drop of [...session.drops]) {
      putAt(player, drop);
      network.run(0.2);
    }
    expect(session.drops).toEqual([]);
    expect(player.sees('found').map(({ kept }) => kept).sort()).toEqual(['bag', 'bag', 'bag', 'worn']);
    expect(session.hero.gear.worn).toHaveLength(1);
    // Everyone gets to know how strong that makes them.
    network.run(0.5);
    const { damage } = session.player.stats;
    expect(damage).toBeGreaterThan(1);
    expect(friend.session.team.find(({ seat }) => seat === session.seat)!.stats.damage).toBeCloseTo(damage);
  });

  it('is gone after three minutes', () => {
    const network = new Network();
    const player = clear(network, () => 0.05);
    const { session } = player;
    putAt(player, villagePlace(0));
    session.player.position.x += 40;
    const waiting = session.drops.length;
    expect(waiting).toBeGreaterThan(0);
    network.run(tuning.gear.drops.lasts);
    expect(session.drops).toEqual([]);
  });

  it('is nothing without luck', () => {
    const player = clear(new Network(), () => 0.1);
    expect(player.sees('dropped')).toEqual([]);
    expect(player.session.hero.gear).toEqual(newHero().gear);
  });
});
