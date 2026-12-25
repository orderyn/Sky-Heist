import { describe, expect, it } from 'vitest';
import { apart, type Point } from '../sim/arena';
import { withoutSpecials } from '../sim/duel';
import { gatePlace, groundAt, isInArena, SITES, toArena, villagePlace } from '../sim/world';
import { tuning } from '../tuning';
import { type Act, goToFight, Network, type Visitor } from './network';

/** Where one person sees another in the world. */
const seen = ({ session }: Visitor, who: string) => {
  const figure = session.team.find(({ name }) => name === who);
  if (!figure) return undefined;
  const { x, z } = SITES[session.boss];
  return { x: figure.at.x + x, z: figure.at.z + z };
};
const walk = (move: Point): Act => () => ({ move });

/** Two people who have come into the world. */
const pair = () => {
  const network = new Network();
  const [first, second] = [network.join('An', { lag: 60 }, false), network.join('Binh', { lag: 120 }, false)];
  for (const { session } of [first, second]) session.enter();
  network.run(0.5);
  return { network, first, second };
};

describe('the world between the fights', () => {
  it('is where everyone starts, and they see each other walk about', () => {
    const { network, first, second } = pair();
    expect(first.session).toMatchObject({ roams: true, fighting: false, standing: 'in' });
    expect(apart(first.session.place, villagePlace(first.session.seat))).toBeLessThan(0.1);
    first.act = walk({ x: 0, z: 1 });
    network.run(1);
    first.act = () => ({});
    network.run(0.5);
    expect(apart(seen(second, 'An')!, first.session.place)).toBeLessThan(0.2);
    // Nobody but people is out there.
    expect(second.session.team).toHaveLength(1);
  });

  it('stays the same when the team turns to another boss', () => {
    const { network, first, second } = pair();
    const before = second.session.place;
    first.session.challenge('storm');
    network.run(0.5);
    expect(second.session.boss).toBe('storm');
    expect(apart(second.session.place, before)).toBeLessThan(0.01);
    expect(apart(seen(first, 'Binh')!, before)).toBeLessThan(0.05);
    expect(second.session.callers.map(({ name }) => name)).toEqual(['An']);
    expect(first.session.waitingFor.map(({ name }) => name)).toEqual(['Binh']);
    expect(first.session.room!.outcome).toBe('waiting');
  });

  it('brings everyone to the island when the fight begins, wherever they are', () => {
    const { network, first, second } = pair();
    first.session.challenge('ember');
    network.run(0.3);
    second.session.join();
    network.run(0.5);
    for (const { session } of [first, second]) {
      expect(session).toMatchObject({ fighting: true, roams: false, boss: 'ember' });
      expect(isInArena(session.me.at)).toBe(true);
      expect(session.team.filter(({ standIn }) => !standIn)).toHaveLength(1);
      for (const { at } of session.team) expect(Math.hypot(at.x, at.z)).toBeLessThan(20);
    }
  });

  it('lets someone who already stands on the island stay where they are', () => {
    const network = new Network();
    const player = network.join('An', { lag: 80 }, false);
    player.session.enter('warden');
    network.run(0.3);
    expect(apart(player.session.place, gatePlace('warden', player.session.seat))).toBeLessThan(0.1);
    expect(player.session.near).toBe('warden');
    player.act = () => ({ move: { x: -1, z: 0 } });
    network.run(2.4);
    const { at } = player.session.me;
    expect(isInArena(at)).toBe(true);
    player.act = () => ({});
    player.session.challenge(player.session.near);
    network.run(0.4);
    expect(player.session.fighting).toBe(true);
    expect(apart(player.session.me.at, at)).toBeLessThan(1.5);
  });

  it('is open again after a fight, with everyone in good health', () => {
    const back = withoutSpecials();
    const { health } = tuning.bosses.warden;
    tuning.bosses.warden.health = 1500;
    const network = new Network();
    const player = network.join('An', { role: 'healer', lag: 40 });
    network.run(1);
    for (let i = 0; i < 60 && player.session.room!.outcome === 'fighting'; i++) network.run(1);
    tuning.bosses.warden.health = health;
    back();
    expect(player.session.room!.outcome).toBe('won');
    player.session.enter();
    network.run(0.5);
    const { session } = player;
    expect(session).toMatchObject({ roams: true, boss: 'warden' });
    expect(session.team).toEqual([]);
    // The win was worth a level, which counts at once.
    expect(session.player.stats.level).toBeGreaterThan(1);
    expect(session.player.health).toBe(session.player.stats.health);
    // The way back to the land is open.
    player.act = () => ({ move: { x: 1, z: 0.0 } });
    const { x, z } = session.place;
    expect(groundAt(x, z)).toBe(0);
    session.travelTo('storm');
    network.run(0.3);
    expect(session.near).toBe('storm');
    session.challenge(session.near);
    network.run(0.4);
    expect(session).toMatchObject({ fighting: true, boss: 'storm', phase: 0 });
    expect(session.room!.warden.health).toBeGreaterThan(tuning.bosses.storm.health - 500);
  });

  it('lets someone who travels while the others fight come in for the stand-in', () => {
    const { network, first, second } = pair();
    first.session.challenge('warden');
    first.session.hurry = true;
    network.run(1);
    expect(first.session.fighting).toBe(true);
    expect(second.session).toMatchObject({ roams: true, fighting: false });
    const stand = second.session.room!.fighters[second.session.seat]!;
    expect(stand.playedBy).toBe('standIn');
    goToFight(second.session);
    network.run(0.3);
    expect(second.session).toMatchObject({ fighting: true, roams: false });
    expect(isInArena(second.session.me.at)).toBe(true);
    expect(toArena('warden', second.session.place)).toMatchObject({ x: expect.closeTo(second.session.me.at.x, 5) });
  });
});
