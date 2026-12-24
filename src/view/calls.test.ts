import { describe, expect, test } from 'vitest';
import { gridToWorld } from '../sim/arena';
import { createPlayer } from '../sim/player';
import { type Role, ROLES, roleIn } from '../sim/roles';
import type { Strike } from '../sim/warden';
import { steps } from '../tuning';
import { callFor } from './calls';

type Situation = Parameters<typeof callFor>[0];

/** Someone at one of the tiles in the middle of a fight, with nothing going on. */
function situation(role: Role, tile = { q: 4, r: 0 }): Situation {
  const seat = ROLES.indexOf(role);
  const { x, z } = gridToWorld(tile.q, tile.r);
  const at = { x, y: 0, z };
  const me = {
    seat,
    name: '',
    health: 100,
    revival: 0,
    away: false,
    standIn: false,
    state: createPlayer(at, roleIn(seat)),
    at,
    time: 1000,
    sinceAttack: Infinity,
    sinceSkill: Infinity,
  };
  return { me, fighting: true, strikes: [], holes: [], reelsUntil: -Infinity, nextBigAttack: undefined };
}

const strike = (kind: Strike['kind'], landsAt: number): Strike => {
  return { id: 1, kind, q: 4, r: 0, startsAt: 900, landsAt, results: [] };
};
const hole = { id: 1, q: 4, r: 0, fallsAt: 1060, growsAt: 2000 };
const jobs = (change: Partial<Situation>, tile?: { q: number; r: number }) =>
  ROLES.map((role) => callFor({ ...situation(role, tile), ...change })?.job);

describe('what the screen asks of a player', () => {
  test('nothing while nothing is going on, or once they are down or have fallen', () => {
    expect(callFor(situation('tank'))).toBeUndefined();
    const nextBigAttack = { kind: 'slam', seconds: 3 } as const;
    const { me, ...rest } = situation('tank');
    expect(callFor({ ...rest, me, nextBigAttack })).toBeDefined();
    expect(callFor({ ...rest, me: { ...me, health: 0 }, nextBigAttack })).toBeUndefined();
    const fallen = { ...me, state: { ...me.state, respawnLeft: 60 } };
    expect(callFor({ ...rest, me: fallen, nextBigAttack })).toBeUndefined();
    expect(callFor({ ...rest, me, nextBigAttack, fighting: false })).toBeUndefined();
  });

  test('a big attack is announced six seconds ahead, with a job for each role', () => {
    const slamIn = (seconds: number) => ({ nextBigAttack: { kind: 'slam', seconds } as const });
    expect(callFor({ ...situation('dps'), ...slamIn(6.1) })).toBeUndefined();
    expect(callFor({ ...situation('dps'), ...slamIn(4.2) })?.title).toBe('Crushing Slam in 5');
    expect(new Set(jobs(slamIn(3))).size).toBe(4);
    expect(new Set(jobs({ nextBigAttack: { kind: 'mark', seconds: 3 } })).size).toBe(4);
  });

  test('during a Slam the tank has to be on the red tiles, and the others off them', () => {
    const strikes = [strike('slam', 1050)];
    const off = 'Get off the red';
    expect(jobs({ strikes })).toEqual(['Stay on the red and parry', off, off, off]);
    const stay = 'Stay off the red';
    expect(jobs({ strikes }, { q: -4, r: 0 })).toEqual(['Get on the red and parry', stay, stay, stay]);
    expect(callFor({ ...situation('dps'), strikes })?.mood).toBe('urgent');
    expect(callFor({ ...situation('dps', { q: -4, r: 0 }), strikes })?.mood).toBe('calm');
  });

  test('while the Warden reels, a DPS is told to use Breaker if it is ready', () => {
    const { me, ...rest } = situation('dps');
    const reelsUntil = 1100;
    expect(callFor({ ...rest, me, reelsUntil })).toMatchObject({
      mood: 'opening',
      job: 'Use Breaker now, from behind',
    });
    const spent = { ...me, state: { ...me.state, skillCooldown: 60 } };
    expect(callFor({ ...rest, me: spent, reelsUntil })?.job).toContain('50% more damage');
  });

  test('getting off breaking ground comes before everything else', () => {
    const urgent = { holes: [hole], strikes: [strike('mark', 1050)], reelsUntil: 1100 };
    expect(jobs(urgent)).toEqual(ROLES.map(() => 'Get off these tiles'));
    expect(jobs(urgent, { q: -4, r: 0 })).not.toContain('Get off these tiles');
  });

  test('only a healer who can mend is told of holes, and not for long', () => {
    const far = { q: -4, r: 0 };
    expect(jobs({ holes: [hole] }, far)).toEqual([undefined, undefined, undefined, 'Mend the hole']);
    const two = [hole, { ...hole, id: 2, q: 0, r: 4 }];
    expect(jobs({ holes: two }, far)[3]).toBe('Mend the hole that matters most');
    const old = { ...hole, fallsAt: 1000 - steps(6) };
    expect(jobs({ holes: [old] }, far)[3]).toBeUndefined();
    const { me, ...rest } = situation('healer', far);
    const spent = { ...me, state: { ...me.state, skillCooldown: 60 } };
    expect(callFor({ ...rest, me: spent, holes: [hole] })).toBeUndefined();
  });
});
