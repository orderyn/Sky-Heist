import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { PACKED_GEAR } from '../hero/gear';
import { PACKED_TREE } from '../hero/tree';
import { distanceBetween } from '../math';
import { scatter } from '../random';
import { apart, type Point } from '../sim/arena';
import { MOST_TARGETS } from '../sim/combat';
import { middleOf } from '../sim/fight';
import { createPlayer, standStill } from '../sim/player';
import { steps, tuning } from '../tuning';
import {
  packPlayerUpdate,
  packRoomUpdate,
  type PlayerUpdate,
  readPlayerUpdate,
  readRoomUpdate,
  type RoomUpdate,
} from './messages';
import { Network, goToFight } from './network';
import { PageLine, type PageRoom, type Peer, shortName } from './page-line';
import { Room } from './room';
import { Session } from './session';

const FRAME = 1000 / 60;
/** The platform sends what a page tells the others about 30 times a second, and at most 4 KiB of it. */
const SEND_EVERY = 1000 / 30;
const MOST_BYTES = 4096;

/** Pages queue up by the wall clock, so that has to keep pace with the simulated time. */
const START = Date.UTC(2027, 0, 1);
beforeAll(() => void vi.useFakeTimers({ toFake: ['Date'] }));
afterAll(() => void vi.useRealTimers());

const { phases } = tuning.bosses.warden;
const { health: wardenHealth } = tuning.bosses.warden;
const { pillars, swipe, rock } = tuning.warden;
afterEach(() => {
  Object.assign(tuning.bosses.warden, { health: wardenHealth, phases });
  Object.assign(tuning.warden, { pillars, swipe, rock });
});

const bytesIn = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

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
    this.session = new Session(shortName(name), new PageLine(this, name));
    this.session.name = name;
  }

  peers(): Peer[] {
    return [...this.seen.values()];
  }

  presence(patch: Record<string, unknown>): Promise<void> {
    const told = Object.entries({ ...this.told, ...patch }).filter(([, value]) => value !== null);
    const text = JSON.stringify(Object.fromEntries(told));
    this.largest = Math.max(this.largest, bytesIn(this.told));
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
    goToFight(page.session);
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
  expect(health[0]).toBeLessThan(tuning.bosses.warden.health - 300);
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
      for (const patch of [...session.strikes, ...session.arena.holes]) {
        const covers = (circle: Point) => apart(middleOf(patch), circle) <= reach;
        if (session.circles.some(covers)) mended.add(patch.id);
      }
    });
    return ({ id }: { id: number }) => !mended.has(id);
  };
  const { bigAttacks } = tuning.bosses.warden.phases[0]!;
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
  const { holes } = second.session.arena;
  const times = holes.map(({ id, fallsAt, growsAt }) => ({ id, fallsAt, growsAt }));
  expect(times).toEqual(expect.arrayContaining(coming.filter(isLeft)));
  expect(coming).toEqual(expect.arrayContaining(times));
  const known = third.session.arena.holes;
  expect(known.filter(isLeft)).toEqual(holes.filter(isLeft));

  relay.close(second);
  const isStillLeft = runOn(3, third);
  expect(hosts(relay)).toEqual(['Binh']);
  expect(third.session.arena.holes).toEqual(expect.arrayContaining(known.filter(isStillLeft)));
  expect(known).toEqual(expect.arrayContaining(third.session.arena.holes));
});

it('goes on with the same phase, the same pillars and the same islands on another page', () => {
  tuning.bosses.warden.health = 1000;
  // Two of the four stand still, so nobody is hurt, or the others might not last until the end.
  tuning.warden.pillars = { ...pillars, health: 60, damage: 0 };
  tuning.warden.swipe = { ...swipe, damage: 0 };
  tuning.warden.rock = { ...rock, damage: 0 };
  tuning.bosses.warden.phases = [
    { until: 0.9, round: 1000, bigAttacks: [] },
    { until: 0, splits: true, round: 1000, bigAttacks: [{ kind: 'pillars', at: 1 }] },
  ];
  const { relay, pages } = threeInAFight();
  const [first, second, third] = pages;
  second.attacking = true;
  while (second.session.phase === 0) relay.run(0.1);
  second.attacking = false;
  relay.run(tuning.phaseChange + 3);
  const { stones, losses } = second.session.arena;
  const { health } = second.session.room!.warden;
  expect(stones).toHaveLength(3);
  expect(losses).toHaveLength(1);

  relay.close(first);
  relay.run(2);
  expect(hosts(relay)).toEqual(['An']);
  for (const { session } of [second, third]) {
    expect(session).toMatchObject({ phase: 1, isShielded: true });
    expect(session.arena.losses).toEqual(losses);
    expect(session.arena.stones.map(({ id }) => id)).toEqual(stones.map(({ id }) => id));
    expect(session.room!.warden.health).toBe(health);
  }
  // The stand-ins have only just begun to break them.
  const isShielded = () => third.session.isShielded;
  for (let i = 0; i < 300 && isShielded(); i++) relay.run(0.1);
  expect(isShielded()).toBe(false);
  expect(third.session.reelsUntil).toBe(second.session.reelsUntil);
  expect(third.session.reelsUntil).toBeGreaterThan(third.session.me.time);
});

it('can carry on at any moment of a fight without losing any of it', () => {
  tuning.bosses.warden.health = 16_000;
  const network = new Network();
  const player = network.join('An', { role: 'tank' });
  network.run(1);
  while (player.session.room!.outcome === 'fighting') {
    network.run(1.3);
    const { now, room } = network;
    const hear = (from: Room) => readRoomUpdate(JSON.parse(JSON.stringify(from.update(now))))!;
    const update = hear(room);
    const resumed = hear(Room.resume(update, 0, now, scatter(1)));
    const members = update.members.map((member) => ({ ...member, held: 0 }));
    expect(resumed).toEqual({ ...update, members });
  }
  expect(player.session.phase).toBe(2);
});

it('has space for the busiest moment there can be, with the longest names', () => {
  const time = 999_999;
  const at = { q: -6, r: -6 };
  const name = '\u{1f98a}'.repeat(16);
  const BIG = { level: 30, tree: '_'.repeat(PACKED_TREE), gear: '_'.repeat(PACKED_GEAR) };
  const state = createPlayer({ x: -10.123, z: -10.123 }, 'dps');
  Object.assign(state.velocity, { x: -12.34, y: -12.34, z: -12.34 });
  Object.assign(state, { attackCooldown: 24, skillCooldown: 600, secondCooldown: 1200, bulwarkLeft: 300, respawnLeft: 180 });
  const update: RoomUpdate = {
    room: 2 ** 32,
    time: time + 0.12,
    boss: 'warden',
    nextBoss: 'warden',
    round: 99,
    outcome: 'fighting',
    duration: time,
    phase: 2,
    clock: time,
    changesUntil: time,
    warden: { health: 49_999.5, fullHealth: 50_000, cracks: 7, heading: -12.3456, reelsUntil: time },
    attacks: Array(5).fill({ id: 9999, kind: 'swipe', target: 3, startsAt: time, landsAt: time, result: 'avoided' }),
    strikes: Array(4).fill({
      ...{ id: 9999, kind: 'skyfall', ...at, follows: 3, startsAt: time, landsAt: time, share: 80 },
      results: Array(4).fill('avoided'),
    }),
    holes: Array(6).fill({ id: 9999, ...at, fallsAt: time, growsAt: time }),
    losses: Array(4).fill({ island: 2, fallsAt: time }),
    fires: Array(6).fill({ id: 9999, ...at, startsAt: time, endsAt: time }),
    stones: Array(4).fill({
      ...{ id: 9999, kind: 'pillar', ...at, risesAt: time, health: 499.5, cracks: 7, goneAt: time, holds: 3 },
    }),
    openings: { won: 99, total: 99 },
    circles: Array(2).fill({ id: 99, by: 3, follows: false, x: -12.34, z: -12.34, endsAt: time }),
    lastBreak: { id: 99, seat: 1, target: 9999, damage: 1350 },
    weakSpot: { target: 9999, until: time },
    spells: Array(4).fill({ id: 99, kind: 'crimsonDomain', seat: 3, startsAt: time, dealt: 1234.5 }),
    // There may be no space left for these, and then they follow a moment later.
    hits: { last: 99_999, dealt: [] },
    members: Array(4).fill({
      ...{ id: shortName('01234567-89ab-cdef-0123-456789abcdef'), name, seat: 3, picked: 99, bossPicked: 99, wants: 99 },
      ...{ away: false, roams: false, cutOff: false, health: 499.9, guard: 139.9, earned: 999_999, heard: 9999, echo: 12_345_678.9, held: 1234.5 },
      ping: { time, x: -12.3, z: -12.3, target: 9999, about: 3 },
    }),
    fighters: Array(4).fill({
      ...{ health: 499.99, guard: 139.9, guardUntil: time, revival: 0.12, lastStand: false, build: BIG },
      ...{ playedBy: 'standIn', time, state },
    }),
    // As many small monsters as can be awake, while some of the team hunt and the others fight.
    hunt: {
      gone: Array(8).fill(127),
      monsters: Array.from({ length: tuning.hunt.mostAwake }, (_, i) => ({
        ...{ id: 24 + i, x: -123.4, z: -123.4, heading: -3.1, health: 120, cracks: 7, target: 3, isStunned: false },
        blow: { id: 9999, target: 3, landsIn: -66, result: 'avoided' },
      })),
      circles: [{ id: 9999, by: 3, follows: false, x: -123.45, z: -123.45, endsAt: time }],
      spells: [],
      weakSpot: { target: 1_000_043, until: time },
    },
  };
  const spot = { x: -1.2345678901234567, z: -1.2345678901234567 };
  const player: PlayerUpdate = {
    ...{ name, pick: { number: 99, seat: 3 }, bossPick: { number: 99, boss: 'warden' as const } },
    ...{ room: 2 ** 32, round: 99, wants: 99, hurry: false, away: false, roams: false, build: BIG, practice: false },
    ...{ sentAt: 12_345_678.9, time, state },
    // A skill that hits a whole camp and all that has been told of it, and a few hits after it.
    reports: [
      { number: 9999, report: { type: 'skill', targets: Array(MOST_TARGETS).fill(1_000_043), behind: false, spot } },
      ...Array(3).fill({ number: 9999, report: { type: 'hit', target: 1_000_043, behind: false } }),
    ],
    ping: { time, x: -12.3, z: -12.3, target: 9999, about: 3 },
  };
  const [packedRoom, packedPlayer] = [packRoomUpdate(update), packPlayerUpdate(player)];
  expect(readRoomUpdate(packedRoom)).toMatchObject({ stones: update.stones, strikes: update.strikes });
  expect(readRoomUpdate(packedRoom)!.members[0]!.ping).toEqual(update.members[0]!.ping);
  const heard = readPlayerUpdate(packedPlayer)!;
  expect(heard.ping).toEqual(player.ping);
  expect(heard.reports.slice(1)).toEqual(player.reports.slice(1));
  expect(heard.reports[0]).toMatchObject({ report: { targets: Array(MOST_TARGETS).fill(1_000_043), spot: { x: -1.23, z: -1.23 } } });
  expect(bytesIn({ ticket: START, player: packedPlayer, room: packedRoom })).toBeLessThan(MOST_BYTES);
});

it('lets someone come back from the background without taking the room over', () => {
  const { relay, pages } = threeInAFight();
  const [first, second] = pages;
  relay.hide(first);
  relay.run(30);
  expect(figureOf(second, 'Chi')).toMatchObject({ standIn: true });
  const { seat } = first.session;
  first.hidden = false;
  goToFight(first.session);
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
  for (const { session } of [first, second]) goToFight(session);
  relay.run(5);
  relay.close(first);
  relay.run(5);
  const { room } = second.session.room!;
  const slow = relay.open('An', 5000);
  goToFight(slow.session);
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
  goToFight(page.session);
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
  for (const { session } of pages) goToFight(session);
  relay.run(6);
  expect(hosts(relay)).toEqual(['An']);
  expect(pages.map(teamOf)).toEqual([['An'], ['Binh']]);
  for (const { session } of pages) expect(session.fighting).toBe(true);
});

it('stays within what a page may tell the others, even with a full team and no answers', () => {
  const relay = new Relay(400);
  const pages = ['🦊'.repeat(16), '🐻'.repeat(16), '🐼'.repeat(16), '🐨'.repeat(16)].map((name) => {
    const page = relay.open(name);
    goToFight(page.session);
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
