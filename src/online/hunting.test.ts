import { describe, expect, it } from 'vitest';
import { scatter } from '../random';
import { apart, type Point } from '../sim/arena';
import type { Role } from '../sim/roles';
import { type Camp, CAMPS, groundAt, POSTS, toArena, villagePlace } from '../sim/world';
import { steps, tuning } from '../tuning';
import type { BeastFigure } from './beasts';
import { readRoomUpdate } from './messages';
import { type Act, type Connection, goToFight, Network, type Visitor } from './network';
import { Room } from './room';

const { hunt } = tuning;
const FIRST = CAMPS[0]!;
const LAST = CAMPS[7]!;

function putAt({ session }: Visitor, { x, z }: Point): void {
  const at = toArena(session.boss, { x, z });
  Object.assign(session.player.position, { ...at, y: groundAt(x, z) ?? 0 });
}

/** Somebody out in the world, a few metres from a camp. */
function visit(network: Network, id: string, role: Role, connection: Connection = {}, camp: Camp = FIRST, far = 10) {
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
      expect(slain.map(({ isLast }) => isLast)).toEqual([false, false, false, true]);
      expect(player.sees('parried').length).toBeGreaterThan(0);
      expect(player.sees('hurt')).toEqual([]);
      network.run(1);
      // The room and the player agree in the end.
      expect(lifeOf(network, 'An').health).toBe(100);
      expect(player.session.player.health).toBe(100);
    }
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
