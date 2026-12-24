import { describe, expect, test } from 'vitest';
import type { Figure } from '../online/teammate';
import { type Arena, type Cell, createArena, gridToWorld, PILLARS, type Stone } from '../sim/arena';
import { createPlayer, type PlayerState } from '../sim/player';
import { type Role, ROLES, roleIn } from '../sim/roles';
import type { Strike } from '../sim/warden';
import { steps, tuning } from '../tuning';
import { callFor } from './calls';

type Situation = Parameters<typeof callFor>[0];

const NOW = 1000;
/** On the first island, and on the second. */
const HERE = { q: 4, r: 0 };
const THERE = { q: -4, r: 4 };
const [TANK, DPS, SUB_DPS, HEALER] = [0, 1, 2, 3];

function figure(seat: number, tile: Cell, state: Partial<PlayerState> = {}, name = ''): Figure {
  const at = { ...gridToWorld(tile.q, tile.r), y: 0 };
  return {
    seat,
    name,
    health: 100,
    revival: 0,
    away: false,
    standIn: false,
    state: { ...createPlayer(at, roleIn(seat)), ...state },
    at,
    time: NOW,
    sinceAttack: Infinity,
    sinceSkill: Infinity,
  };
}

/** Someone at one of the tiles in the middle of a fight, with nothing going on. */
function situation(role: Role, tile: Cell = HERE, state?: Partial<PlayerState>): Situation {
  const seat = ROLES.indexOf(role);
  const others = [TANK, DPS, SUB_DPS, HEALER].filter((one) => one !== seat);
  return {
    me: figure(seat, tile, state),
    team: others.map((one) => figure(one, { q: 0, r: -4 })),
    fighting: true,
    strikes: [],
    arena: ground(),
    phase: 0,
    changesUntil: -Infinity,
    reelsUntil: -Infinity,
    nextBigAttack: undefined,
  };
}

const ground = (change: Partial<Pick<Arena, 'holes' | 'losses' | 'stones'>> = {}) =>
  Object.assign(createArena(), { time: NOW }, change);

const strike = (kind: Strike['kind'], landsIn: number, change: Partial<Strike> = {}): Strike => {
  return { id: 1, kind, ...HERE, startsAt: NOW - 1, landsAt: NOW + steps(landsIn), results: [], ...change };
};
const next = (kind: Strike['kind'], seconds: number) => ({ nextBigAttack: { kind, seconds } });
const hole = { id: 1, ...HERE, fallsAt: NOW + 60, growsAt: NOW + 1200 };
const pillars = (...goneFor: (number | undefined)[]) =>
  PILLARS.map((cell, index): Stone => {
    const gone = goneFor[index];
    const goneAt = gone === undefined ? {} : { goneAt: NOW - steps(gone) };
    return { id: 5 + index, kind: 'pillar', ...cell, risesAt: 500, health: 250, cracks: 0, ...goneAt };
  });

const calls = (change: Partial<Situation>, tile?: Cell) =>
  ROLES.map((role) => callFor({ ...situation(role, tile), ...change }));
const jobs = (change: Partial<Situation>, tile?: Cell) => calls(change, tile).map((call) => call?.job);

describe('what the screen asks of a player', () => {
  test('nothing while nothing is going on, or once they are down or have fallen', () => {
    expect(callFor(situation('tank'))).toBeUndefined();
    const soon = next('slam', 3);
    const { me, ...rest } = situation('tank');
    expect(callFor({ ...rest, me, ...soon })).toBeDefined();
    expect(callFor({ ...rest, me: { ...me, health: 0 }, ...soon })).toBeUndefined();
    expect(callFor({ ...situation('tank', HERE, { respawnLeft: 60 }), ...soon })).toBeUndefined();
    expect(callFor({ ...situation('tank', HERE, { thrown: true }), ...soon })).toBeUndefined();
    expect(callFor({ ...rest, me, ...soon, fighting: false })).toBeUndefined();
  });

  test('a big attack is announced six seconds ahead, with a job for each role', () => {
    expect(callFor({ ...situation('dps'), ...next('slam', 6.1) })).toBeUndefined();
    expect(callFor({ ...situation('dps'), ...next('slam', 4.2) })?.title).toBe('Crushing Slam in 5');
    for (const kind of ['slam', 'mark', 'pillars'] as const) {
      expect(new Set(jobs(next(kind, 3))).size).toBe(4);
    }
    // The hand only comes for one of the other three.
    const dodge = 'Dash when the tile under you turns white';
    expect(jobs(next('grasp', 3))).toEqual(['Keep the Warden looking at you', dodge, dodge, dodge]);
  });

  test('during a Slam the tank has to be on the red tiles, and the others off them', () => {
    const strikes = [strike('slam', 1)];
    const off = 'Get off the red';
    expect(jobs({ strikes })).toEqual(['Stay on the red and parry', off, off, off]);
    const stay = 'Stay off the red';
    expect(jobs({ strikes }, THERE)).toEqual(['Get on the red and parry', stay, stay, stay]);
    expect(callFor({ ...situation('dps'), strikes })?.mood).toBe('urgent');
    expect(callFor({ ...situation('dps', THERE), strikes })?.mood).toBe('calm');
  });

  test('while the Warden reels, a DPS is told to use Breaker if it is ready', () => {
    const reelsUntil = NOW + 100;
    expect(callFor({ ...situation('dps'), reelsUntil })).toMatchObject({
      mood: 'opening',
      job: 'Use Breaker now, from behind',
    });
    const spent = situation('dps', HERE, { skillCooldown: 60 });
    expect(callFor({ ...spent, reelsUntil })?.job).toContain('50% more damage');
  });

  test('getting off breaking ground comes before everything else', () => {
    const arena = ground({ holes: [hole] });
    const urgent = { arena, strikes: [strike('mark', 1)], reelsUntil: NOW + 100 };
    expect(jobs(urgent)).toEqual(ROLES.map(() => 'Get off these tiles'));
    expect(jobs(urgent, THERE)).not.toContain('Get off these tiles');
  });

  test('only a healer who can mend is told of holes, and not for long', () => {
    const one = { arena: ground({ holes: [hole] }) };
    expect(jobs(one, THERE)).toEqual([undefined, undefined, undefined, 'Mend the hole']);
    const two = { arena: ground({ holes: [hole, { ...hole, id: 2, q: 0, r: 4 }] }) };
    expect(jobs(two, THERE)[HEALER!]).toBe('Mend the hole that matters most');
    const old = { arena: ground({ holes: [{ ...hole, fallsAt: NOW - steps(6) }] }) };
    expect(jobs(old, THERE)[HEALER!]).toBeUndefined();
    expect(callFor({ ...situation('healer', THERE, { skillCooldown: 60 }), ...one })).toBeUndefined();
  });

  describe('in phase 2', () => {
    /** Straight behind the second of the pillars, as seen from the Warden, and next to it. */
    const COVER = { q: -5, r: 0 };

    test('what comes next as the phase begins', () => {
      const call = callFor({ ...situation('dps'), phase: 1, changesUntil: NOW + 60 });
      const job = 'Pillars and a grabbing hand come next';
      expect(call).toEqual({ mood: 'calm', title: 'Phase 2', job });
      expect(callFor({ ...situation('dps'), phase: 1, changesUntil: NOW })).toBeUndefined();
    });

    test('to get behind a pillar before the blast, unless they are or the tank shields them', () => {
      const blast = { phase: 1, strikes: [strike('pillars', 4.5, { q: 0, r: 0 })] };
      const arena = ground({ stones: pillars() });
      for (const call of calls({ ...blast, arena })) {
        expect(call).toMatchObject({ mood: 'urgent', title: 'Blast in 5' });
        expect(call!.job).toContain('Get behind a pillar');
      }
      const inCover = calls({ ...blast, arena }, COVER);
      expect(inCover.every((call) => call?.mood === 'calm')).toBe(true);
      expect(new Set(inCover.map((call) => call?.job)).size).toBe(4);

      const { team, ...rest } = situation('dps');
      const tank = figure(TANK!, { q: 3, r: 0 }, { bulwarkLeft: 60, facing: { x: -1, z: 0 } });
      const shielded = { ...rest, ...blast, arena, team: [tank, ...team.slice(1)] };
      expect(callFor(shielded)?.mood).toBe('calm');
    });

    test('to break all the pillars together, and how long they have once one is broken', () => {
      const [all] = calls({ phase: 1, arena: ground({ stones: pillars() }) });
      expect(all).toMatchObject({ mood: 'calm', title: 'Break all three pillars together' });
      const [two] = calls({ phase: 1, arena: ground({ stones: pillars(1.5) }) });
      expect(two).toMatchObject({ mood: 'urgent', title: 'Break the other two in 5' });
      const [last] = calls({ phase: 1, arena: ground({ stones: pillars(3, 5.5) }) });
      expect(last?.title).toBe('Break the last one in 1');
      expect(new Set(jobs({ phase: 1, arena: ground({ stones: pillars() }) })).size).toBe(4);
    });

    test('to dash away from the hand, and the others to be ready to break it', () => {
      const strikes = [strike('grasp', 0.8, { follows: DPS })];
      const team = [figure(DPS!, HERE, {}, 'An')];
      expect(callFor({ ...situation('dps'), strikes })).toMatchObject({
        mood: 'urgent',
        title: 'A hand is coming for you',
        job: 'Dash when the tile under you turns white',
      });
      expect(callFor({ ...situation('healer', THERE), strikes, team })).toMatchObject({
        title: 'A hand is coming for An',
        job: 'Keep them alive',
      });
      // It is over once they have dashed off.
      const missed = [strike('grasp', 0.2, { follows: DPS, lost: true })];
      expect(callFor({ ...situation('dps'), strikes: missed })).toBeUndefined();
      expect(callFor({ ...situation('healer', THERE), strikes: missed, team })).toBeUndefined();
    });

    test('to free whoever the hand holds, and that one how long the team has for it', () => {
      const hand = (holds: number): Stone => {
        return { id: 1, kind: 'hand', ...HERE, risesAt: NOW - steps(2), health: 240, cracks: 0, holds };
      };
      const held = situation('subDps', HERE, { heldLeft: steps(6) });
      expect(callFor({ ...held, arena: ground({ stones: [hand(SUB_DPS!)] }) })).toMatchObject({
        title: 'A hand has caught you',
        job: 'Your team has 6 s to break it',
      });

      const freeing = (role: Role, caught: number) =>
        callFor({
          ...situation(role, THERE),
          arena: ground({ stones: [hand(caught)] }),
          team: [figure(caught, HERE)],
        });
      expect(freeing('dps', SUB_DPS!)).toMatchObject({ title: 'Free the Sub-DPS in 6', job: 'Break the hand' });
      expect(freeing('subDps', HEALER!)?.job).toBe('Crack the hand for Breaker');
      // There is no Breaker without the DPS.
      expect(freeing('subDps', DPS!)?.job).toBe('Break the hand');
      expect(freeing('tank', DPS!)?.job).toBe('Keep the Warden looking away from them');
    });
  });

  describe('in phase 3', () => {
    const last = tuning.phases.length - 1;
    const lost = (...islands: number[]) => islands.map((island) => ({ island, fallsAt: NOW - 100 }));

    test('that the island splits, and to get off the ground in between', () => {
      const arena = ground({ losses: [{ fallsAt: NOW + 60 }] });
      const split = { phase: last, changesUntil: NOW + 60, arena };
      expect(calls(split)[DPS!]).toMatchObject({ title: 'Phase 3', job: 'The island splits in three' });
      expect(jobs(split, { q: 0, r: 4 })).toEqual(ROLES.map(() => 'Get off these tiles'));
    });

    test('to gather for a Skyfall', () => {
      const strikes = [strike('skyfall', 3.2)];
      expect(calls({ phase: last, strikes })[DPS!]).toMatchObject({
        mood: 'calm',
        title: 'Skyfall in 4',
        job: 'Stay to share the hit',
      });
      expect(calls({ phase: last, strikes }, THERE)[DPS!]).toMatchObject({
        mood: 'urgent',
        job: 'Get to the island with the arrows',
      });
      expect(new Set(jobs({ phase: last, ...next('skyfall', 3) })).size).toBe(3);
    });

    test('to leave an island that is falling, or to give it all they have on the last one', () => {
      const falling = { island: 0, fallsAt: NOW + 60 };
      const [some] = calls({ phase: last, arena: ground({ losses: [falling] }) });
      expect(some).toMatchObject({ mood: 'urgent', title: 'This island is falling', job: 'Get to another one' });
      const [none] = calls({ phase: last, arena: ground({ losses: [falling, ...lost(1, 2)] }) });
      expect(none).toMatchObject({ title: 'The last island is falling', job: 'Attack with all you have' });
      const only = { phase: last, arena: ground({ losses: lost(1, 2) }) };
      expect(jobs({ ...only, ...next('skyfall', 3) })[HEALER!]).toContain('It takes the last island');
      expect(jobs({ ...only, strikes: [strike('skyfall', 3)] })[HEALER!]).toContain('attack with all you have');
    });
  });
});
