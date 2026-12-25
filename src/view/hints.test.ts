import { beforeEach, describe, expect, it, vi } from 'vitest';
import { figure, ground, HERE, hole } from './test-figures';
import { Hints } from './hints';

const kept = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => kept.set(key, value),
});
beforeEach(() => kept.clear());

type Situation = Parameters<Hints['update']>[0];
const [DPS, HEALER] = [1, 3];
const situation = (seat = DPS, change: Partial<Situation> = {}): Situation => ({
  me: figure(seat, HERE),
  fighting: true,
  room: undefined,
  arena: ground(),
  strikes: [],
  ...change,
});

/** Lets some seconds go by and returns the keys of the last hint. */
function wait(hints: Hints, seconds: number, now = situation(), isCalm = true) {
  let hint = hints.update(now, isCalm, 0);
  for (let i = 0; i < seconds * 10; i++) hint = hints.update(now, isCalm, 0.1);
  return hint?.keys.join('');
}
const attacked = { type: 'attacked', seat: DPS, target: 0, behind: false } as const;
const parried = { type: 'parried', seat: DPS } as Parameters<Hints['react']>[0];

describe('hints for a new player', () => {
  it('come one after another, once the last one is learned', () => {
    const hints = new Hints();
    expect(wait(hints, 2)).toBe('WASD');
    const running = figure(DPS, HERE, { velocity: { x: 7, y: 0, z: 0 } });
    wait(hints, 1, situation(DPS, { me: running }));
    expect(wait(hints, 0.5)).toBeUndefined();
    expect(wait(hints, 2)).toBe('left');
    hints.react(attacked);
    expect(wait(hints, 2)).toBe('Shift');
    hints.move({ figure: running, kind: 'dashed' });
    expect(wait(hints, 2)).toBe('E');
    hints.react({ type: 'skill', seat: DPS, targets: [], behind: false, spot: { x: 0, z: 0 } });
    expect(wait(hints, 2)).toBe('R');
    hints.react({ type: 'second', seat: DPS, targets: [] });
    expect(wait(hints, 2)).toBeUndefined();
  });

  it('do not come back on the next visit', () => {
    const first = new Hints();
    first.react(attacked);
    first.move({ figure: figure(DPS, HERE), kind: 'dashed' });
    kept.set('learned', `${kept.get('learned')} move`);
    expect(wait(new Hints(), 2, situation(HEALER))).toBe('E');
  });

  it('wait while there is something more urgent', () => {
    expect(wait(new Hints(), 2, situation(), false)).toBeUndefined();
  });

  it('go on to the next one when a player leaves one alone', () => {
    expect(wait(new Hints(), 20)).toBe('left');
  });

  it('teach a jump only when there is something to jump over', () => {
    kept.set('learned', 'move attack dash skill second');
    expect(wait(new Hints(), 2)).toBeUndefined();
    expect(wait(new Hints(), 2, situation(DPS, { arena: ground({ holes: [hole] }) }))).toBe('Space');
  });

  it('name something to touch for every key', () => {
    const lessons = ['move', 'travel', 'special', 'attack', 'dash', 'skill', 'second', 'jump', 'ping'];
    for (const lesson of lessons.filter((one) => one !== 'travel')) {
      kept.set('learned', lessons.filter((one) => one !== lesson).join(' '));
      const me = figure(DPS, HERE);
      me.state.charge = lesson === 'special' ? 1 : 0;
      const members = [{}, {}] as never;
      const now = situation(DPS, { me, arena: ground({ holes: [hole] }), room: { members } as never });
      const hints = new Hints();
      wait(hints, 1.5, now);
      const hint = hints.update(now, true, 0.1);
      expect(hint?.buttons.length, lesson).toBeGreaterThan(0);
      expect(hint?.touchText ?? hint?.text).not.toMatch(/mouse|press/i);
    }
  });

  it('say which button parries for the first three parries', () => {
    const hints = new Hints();
    for (let i = 0; i < 2; i++) hints.react(parried);
    expect(hints.teachesParry).toBe(true);
    hints.react(parried);
    expect(hints.teachesParry).toBe(false);
    expect(new Hints().teachesParry).toBe(false);
  });
});
