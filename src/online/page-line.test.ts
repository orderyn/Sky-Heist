import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { distanceBetween } from '../math';
import { apart, type Point } from '../sim/arena';
import { middleOf } from '../sim/fight';
import { standStill } from '../sim/player';
import { steps, tuning } from '../tuning';
import { PageLine, type PageRoom, type Peer } from './page-line';
import { Session } from './session';

const FRAME = 1000 / 60;
/** The platform sends what a page tells the others about 30 times a second, and at most 4 KiB of it. */
const SEND_EVERY = 1000 / 30;
const MOST_BYTES = 4096;

/** Pages queue up by the wall clock, so that has to keep pace with the simulated time. */
const START = Date.UTC(2027, 0, 1);
beforeAll(() => void vi.useFakeTimers({ toFake: ['Date'] }));
afterAll(() => void vi.useRealTimers());

/** One open copy of the page. */
class Page implements PageRoom {
  readonly session: Session;
  /** In the background the browser draws no frames. */
  hidden = false;
  closed = false;
  /** Without a connection, the page still sees what the others said before. */
  unplugged = false;
  told: Record<string, unknown> = {};
  changed = false;
  sentAt = 0;
  seen = new Map<string, Peer>();
  largest = 0;
  /** Walks toward the Warden while this is set. */
  attacking = false;
  /** The longest time that passed between two updates from the room, and the times it went back. */
  longestGap = 0;
  wentBack = 0;
  private roomTime = 0;
  private heardAt = 0;

  constructor(
    readonly name: string,
    readonly clockAhead: number,
  ) {
    this.session = new Session(name, new PageLine(this, name));
    this.session.name = name;
  }

  peers(): Peer[] {
    return [...this.seen.values()];
  }

  presence(patch: Record<string, unknown>): Promise<void> {
    const told = Object.entries({ ...this.told, ...patch }).filter(([, value]) => value !== null);
    const text = JSON.stringify(Object.fromEntries(told));
    this.largest = Math.max(this.largest, new TextEncoder().encode(text).length);
    this.told = JSON.parse(text);
    this.changed = true;
    this.seen.set(this.name, { peer: this.name, sameTab: true, presence: this.told });
    return Promise.resolve();
  }

  connected(): boolean {
    return !this.unplugged;
  }

  /** Whether this page runs the room for the others. */
  get runsRoom(): boolean {
    return 'room' in this.told;
  }

  draw(now: number): void {
    const { session } = this;
    const { x, z } = session.player.position;
    const distance = Math.hypot(x, z);
    const inward = { x: -x / distance, z: -z / distance };
    const near = distance < tuning.warden.radius + 1;
    session.advance(now + this.clockAhead, () => ({
      ...standStill(session.player.facing),
      ...(this.attacking && { move: near ? { x: 0, z: 0 } : inward, aim: inward, attack: near }),
    }));
    const time = session.room?.time ?? 0;
    if (time === this.roomTime) return;
    if (time < this.roomTime) this.wentBack += 1;
    if (this.heardAt) this.longestGap = Math.max(this.longestGap, now - this.heardAt);
    this.roomTime = time;
    this.heardAt = now;
  }
}

/** Passes on what the open pages tell each other, in simulated time. */
class Relay {
  now = 0;
  pages: Page[] = [];
  private onTheWay: { due: number; arrive: () => void }[] = [];

  constructor(private readonly delay = 60) {}

  /** A newcomer hears from the others a moment later. */
  open(name: string, hearsAfter = 800): Page {
    const page = new Page(name, 1000 * (this.pages.length + 1) ** 2);
    page.sentAt = this.now;
    void page.presence({});
    for (const other of this.pages) this.pass(other, page, hearsAfter);
    this.pages.push(page);
    return page;
  }

  /** Once the connection is back, everyone hears the latest from each other. */
  plugIn(page: Page): void {
    page.unplugged = false;
    this.send(page);
    for (const other of this.pages) if (other !== page) this.pass(other, page, this.delay);
  }

  /** The others notice after `after` ms that a page is gone. */
  close(page: Page, after = 500): void {
    page.closed = true;
    this.pages = this.pages.filter((one) => one !== page);
    this.onTheWay.push({
      due: this.now + after,
      arrive: () => {
        for (const other of this.pages) other.seen.delete(page.name);
      },
    });
  }

  hide(page: Page): void {
    page.session.stepOut(this.now + page.clockAhead);
    this.send(page);
    page.hidden = true;
  }

  run(seconds: number, eachFrame = () => {}): void {
    for (const until = this.now + seconds * 1000; this.now < until; this.now += FRAME) {
      vi.setSystemTime(START + this.now);
      this.onTheWay.sort((a, b) => a.due - b.due);
      while (this.onTheWay[0] && this.onTheWay[0].due <= this.now) this.onTheWay.shift()!.arrive();
      for (const page of this.pages) {
        if (!page.hidden) page.draw(this.now);
        if (page.changed && this.now - page.sentAt >= SEND_EVERY - 1) this.send(page);
      }
      eachFrame();
    }
  }

  private send(page: Page): void {
    page.changed = false;
    page.sentAt = this.now;
    for (const other of this.pages) if (other !== page) this.pass(page, other, this.delay);
  }

  private pass(from: Page, to: Page, delay: number): void {
    const { name: peer, told: presence } = from;
    if (from.unplugged) return;
    this.onTheWay.push({
      due: this.now + delay,
      arrive: () => {
        if (!to.closed && !to.unplugged) to.seen.set(peer, { peer, sameTab: false, presence });
      },
    });
  }
}

const hosts = ({ pages }: Relay) => pages.filter(({ runsRoom }) => runsRoom).map(({ name }) => name);
/** The names of the other people, in the order of their seats. Stand-ins without a person have none. */
const teamOf = ({ session }: Page) => session.team.map(({ name }) => name).filter(Boolean);
const figureOf = ({ session }: Page, who: string) => session.team.find(({ name }) => name === who);

/** Three pages in one fight, opened one after another. */
function threeInAFight() {
  const relay = new Relay();
  const pages = ['Chi', 'An', 'Binh'].map((name) => {
    const page = relay.open(name);
    page.session.enter();
    relay.run(4);
    return page;
  }) as [Page, Page, Page];
  for (const page of pages) expect(page.session.fighting).toBe(true);
  expect(hosts(relay)).toEqual(['Chi']);
  return { relay, pages };
}

it('puts everyone who has the page open in one fight, which one of them runs', () => {
  const { relay, pages } = threeInAFight();
  expect(pages.map(teamOf)).toEqual([
    ['An', 'Binh'],
    ['Chi', 'Binh'],
    ['An', 'Chi'],
  ]);
  for (const page of pages) page.attacking = true;
  relay.run(5);
  for (const page of pages) page.attacking = false;
  relay.run(1);
  const health = pages.map(({ session }) => session.room!.warden.health);
  expect(new Set(health).size).toBe(1);
  expect(health[0]).toBeLessThan(tuning.phase.wardenHealth - 300);
  for (const { largest, wentBack } of pages) {
    expect(largest).toBeLessThan(MOST_BYTES);
    expect(wentBack).toBe(0);
  }
});

it.each([
  ['closes the page', (relay: Relay, page: Page) => relay.close(page), 600],
  ['goes to the background', (relay: Relay, page: Page) => relay.hide(page), 600],
  ['drops out without a word', (relay: Relay, page: Page) => relay.close(page, 30_000), 3200],
] as const)('carries on when the one who runs the room %s', (_, goAway, longestGap) => {
  const { relay, pages } = threeInAFight();
  const [first, second, third] = pages;
  second.attacking = true;
  relay.run(5);
  const { health } = second.session.room!.warden;
  second.attacking = false;
  relay.run(1);
  const place = { ...second.session.player.position };

  goAway(relay, first);
  relay.run(8);
  expect(hosts(relay)).toEqual(['An']);
  for (const page of [second, third]) {
    expect(page.session).toMatchObject({ standing: 'in', fighting: true });
    expect(page.session.room!.round).toBe(1);
    expect(page.session.room!.warden.health).toBeLessThanOrEqual(health);
    expect(page.session.room!.warden.health).toBeGreaterThan(health - 3000);
    expect(page.longestGap).toBeLessThan(longestGap);
    expect(page.wentBack).toBe(0);
  }
  // A stand-in may have walked into them in the meantime.
  expect(distanceBetween(second.session.player.position, place)).toBeLessThan(0.5);
  // The fight goes on, with new attacks on those who are left.
  const attacks = new Set<number>();
  relay.run(8, () => {
    for (const { startsAt, target } of second.session.attacks) {
      if (target !== 0) attacks.add(startsAt);
    }
  });
  expect(attacks.size).toBeGreaterThan(0);
});

it('goes on with the same red tiles and the same holes on another page', () => {
  const { relay, pages } = threeInAFight();
  const [first, second, third] = pages;
  /** Tells which patches no healer's circle touches in that time. A circle can mend several, even as they break. */
  const runOn = (seconds: number, { session }: Page) => {
    const mended = new Set<number>();
    const reach = tuning.mend.radius + 0.01;
    relay.run(seconds, () => {
      for (const patch of [...session.strikes, ...session.holes]) {
        const covers = (circle: Point) => apart(middleOf(patch), circle) <= reach;
        if (session.circles.some(covers)) mended.add(patch.id);
      }
    });
    return ({ id }: { id: number }) => !mended.has(id);
  };
  const { bigAttacks } = tuning.phase;
  const duration = () => second.session.room!.duration;
  const marks = bigAttacks.find(({ kind }) => kind === 'mark')!;
  while (duration() < steps(marks.at + 2)) relay.run(0.1);
  const coming = second.session.strikes.map(({ id, landsAt }) => {
    const fallsAt = landsAt + steps(tuning.warden.mark.fallsAfter);
    return { id, fallsAt, growsAt: fallsAt + steps(tuning.patch.growsBackAfter) };
  });
  // There is one for everybody who was not down just then.
  expect(coming.length).toBeGreaterThan(1);

  // The page that ran the room is gone when they land, and the ground falls all the same.
  relay.close(first);
  const isLeft = runOn(tuning.warden.mark.warning + 2, second);
  expect(hosts(relay)).toEqual(['An']);
  const { holes } = second.session;
  const times = holes.map(({ id, fallsAt, growsAt }) => ({ id, fallsAt, growsAt }));
  expect(times).toEqual(expect.arrayContaining(coming.filter(isLeft)));
  expect(coming).toEqual(expect.arrayContaining(times));
  const known = third.session.holes;
  expect(known.filter(isLeft)).toEqual(holes.filter(isLeft));

  relay.close(second);
  const isStillLeft = runOn(3, third);
  expect(hosts(relay)).toEqual(['Binh']);
  expect(third.session.holes).toEqual(expect.arrayContaining(known.filter(isStillLeft)));
  expect(known).toEqual(expect.arrayContaining(third.session.holes));
});

it('lets someone come back from the background without taking the room over', () => {
  const { relay, pages } = threeInAFight();
  const [first, second] = pages;
  relay.hide(first);
  relay.run(30);
  expect(figureOf(second, 'Chi')).toMatchObject({ standIn: true });
  const { seat } = first.session;
  first.hidden = false;
  first.session.enter();
  relay.run(2);
  expect(hosts(relay)).toEqual(['An']);
  expect(first.session).toMatchObject({ standing: 'in', me: { seat } });
  expect(figureOf(second, 'Chi')).toMatchObject({ away: false, standIn: false });
  expect(first.session.room!.round).toBe(second.session.room!.round);
});

it('takes someone back into the fight of the others after their connection was gone', () => {
  const { relay, pages } = threeInAFight();
  const [first, second, third] = pages;
  first.unplugged = true;
  second.attacking = true;
  relay.run(6);
  expect(first.session.standing).toBe('lost');
  expect(hosts(relay)).toEqual(['An']);
  expect(figureOf(second, 'Chi')).toMatchObject({ standIn: true });
  const { health } = second.session.room!.warden;
  expect(health).toBeLessThan(first.session.room!.warden.health);

  relay.plugIn(first);
  relay.run(1.5);
  expect(hosts(relay)).toEqual(['An']);
  second.attacking = false;
  relay.run(1);
  for (const { session } of pages) {
    expect(session).toMatchObject({ standing: 'in', fighting: true });
    expect(session.room!.round).toBe(1);
    expect(session.room!.warden.health).toBeLessThan(health);
  }
  expect(teamOf(first).sort()).toEqual(['An', 'Binh']);
  expect(figureOf(third, 'Chi')).toMatchObject({ away: false, standIn: false });
});

it('keeps a fight going when a newcomer is slow to hear of it', () => {
  const relay = new Relay();
  const [first, second] = [relay.open('Chi'), relay.open('Binh')];
  for (const { session } of [first, second]) session.enter();
  relay.run(5);
  relay.close(first);
  relay.run(5);
  const { room } = second.session.room!;
  const slow = relay.open('An', 5000);
  slow.session.enter();
  relay.run(8);
  expect(hosts(relay)).toEqual(['Binh']);
  for (const { session } of [second, slow]) {
    expect(session.room).toMatchObject({ room, round: 1, outcome: 'fighting' });
    expect(session.fighting).toBe(true);
  }
});

it('waits for a connection before it starts a room of its own', () => {
  const relay = new Relay();
  const page = relay.open('An');
  page.unplugged = true;
  relay.run(6);
  expect(page.session.standing).toBe('connecting');
  page.unplugged = false;
  relay.run(3);
  expect(page.session.standing).toBe('in');
});

it('is ready again soon after a very long time in the background', () => {
  const relay = new Relay();
  const page = relay.open('An');
  page.session.enter();
  relay.run(5);
  relay.hide(page);
  relay.now += 12 * 3600 * 1000;
  page.hidden = false;
  const before = performance.now();
  relay.run(4);
  expect(performance.now() - before).toBeLessThan(1000);
  expect(page.session.standing).toBe('in');
});

it('forgets those who closed the page, and keeps those who are in the background', () => {
  const { relay, pages } = threeInAFight();
  const [first, second, third] = pages;
  relay.close(second);
  relay.hide(third);
  relay.run(2 * tuning.online.goneAfter);
  expect(first.session.room!.members.map(({ name }) => name)).toEqual(['Chi', 'Binh']);
});

it('ends up with one room when two pages open at the same moment', () => {
  const relay = new Relay(150);
  const pages = [relay.open('Binh'), relay.open('An')];
  for (const { session } of pages) session.enter();
  relay.run(6);
  expect(hosts(relay)).toEqual(['An']);
  expect(pages.map(teamOf)).toEqual([['An'], ['Binh']]);
  for (const { session } of pages) expect(session.fighting).toBe(true);
});

it('stays within what a page may tell the others, even with a full team and no answers', () => {
  const relay = new Relay(400);
  const pages = ['🦊'.repeat(16), '🐻'.repeat(16), '🐼'.repeat(16), '🐨'.repeat(16)].map((name) => {
    const page = relay.open(name);
    page.session.enter();
    page.attacking = true;
    return page;
  });
  relay.run(40);
  for (const { session, largest } of pages) {
    expect(session.standing).toBe('in');
    expect(largest).toBeLessThan(MOST_BYTES * 0.9);
  }
  expect(pages[0]!.session.lag).toBeGreaterThan(0);
  expect(steps(1)).toBe(60);
});
