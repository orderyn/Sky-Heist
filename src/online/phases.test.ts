import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { apart, gridToWorld, ISLANDS, islandOf, PILLARS, type Point, worldToGrid } from '../sim/arena';
import { withoutSpecials } from '../sim/duel';
import { middleOf } from '../sim/fight';
import { fullHealth } from '../sim/roles';
import type { StrikeKind } from '../sim/warden';
import { STEP, steps, tuning } from '../tuning';
import { readRoomUpdate } from './messages';
import { type Act, type Connection, goToFight, Network, type Visitor } from './network';
import type { SessionEvent } from './session';

// The special skills have tests of their own.
afterAll(withoutSpecials());

const { phases } = tuning.bosses.warden;
const before = structuredClone(tuning.warden);
const { health } = tuning.bosses.warden;
afterEach(() => {
  Object.assign(tuning.bosses.warden, { health, phases });
  Object.assign(tuning.warden, structuredClone(before));
});

/** Every fight is nothing but this attack, so many seconds after it began. */
const only = (kind: StrikeKind, at: number) => {
  tuning.bosses.warden.phases = [{ until: 0, round: 1000, bigAttacks: [{ kind, at }] }];
};
/** Swipes and rocks hurt nobody here, because this is not about them. */
const spare = () => {
  tuning.warden.swipe.damage = tuning.warden.rock.damage = 0;
};

const LAGS: [Connection, Connection, Connection, Connection] = [
  { lag: 20 },
  { lag: 150, jitter: 30 },
  { lag: 80, loss: 0.05 },
  { lag: 250 },
];
const [FIRST, SECOND, THIRD] = PILLARS.map(({ q, r }) => gridToWorld(q, r)) as [Point, Point, Point];

const time = ({ session }: Visitor) => session.me.time;
const roomOf = ({ session }: Visitor) => session.room!;
const cellOf = ({ session }: Visitor) => worldToGrid(session.me.at.x, session.me.at.z);
/** Several times as far from the middle, the same way. */
const outward = ({ x, z }: Point, times: number) => ({ x: x * times, z: z * times });

const towards = ({ session }: Visitor, to: Point) => {
  const { x, z } = session.player.position;
  const left = Math.hypot(to.x - x, to.z - z) || 1;
  return { x: (to.x - x) / left, z: (to.z - z) / left };
};

/** Walks to a place, around the Warden if that is in between, and stays there. */
const goTo = (to: Point): Act => (visitor) => {
  const { x, z } = visitor.session.player.position;
  const distance = Math.hypot(x, z);
  const [across, along] = [(x * to.z - z * to.x) / distance, (x * to.x + z * to.z) / distance];
  const isBeyond = Math.atan2(Math.abs(across), along) > 1;
  if (isBeyond) {
    const [side, out] = [Math.sign(across) || 1, (9 - distance) * 0.5];
    return { move: { x: (-z * side + x * out) / distance, z: (x * side + z * out) / distance } };
  }
  const way = towards(visitor, to);
  const speed = Math.min(1, apart({ x, z }, to) * 2);
  return { move: { x: way.x * speed, z: way.z * speed } };
};
/** The same, and hits what is in this place as long as `now` says so. */
const hitFrom = (from: Point, target: Point, now: () => boolean): Act => (visitor) => ({
  ...goTo(from)(visitor),
  aim: towards(visitor, target),
  attack: now(),
});

/** Notes when each of the team sees something happen, in steps on their own clock. */
const watch = <Type extends SessionEvent['type']>(team: Visitor[], type: Type) => {
  const seen = team.map((): number[] => []);
  const look = () => {
    for (const [i, viewer] of team.entries()) {
      const count = viewer.sees(type).length;
      while (seen[i]!.length < count) seen[i]!.push(time(viewer));
    }
  };
  return { seen, look };
};

/** How far apart the moments are at which they saw it, in steps. */
const spread = (moments: number[]) => Math.max(...moments) - Math.min(...moments);

describe('the pillars', () => {
  /** Everyone goes behind one, and starts to hit it when they are told to. */
  const inCover = () => {
    spare();
    only('pillars', 2);
    tuning.warden.pillars.health = 100;
    const network = new Network();
    const team = network.joinAll(...LAGS);
    let hitting = false;
    const pillars = [SECOND, FIRST, THIRD, FIRST];
    for (const [i, visitor] of team.entries()) {
      visitor.act = hitFrom(outward(pillars[i]!, 1.35), pillars[i]!, () => hitting);
    }
    return { network, team, start: () => void (hitting = true) };
  };
  const blastAt = 2 + tuning.warden.pillars.warning;

  it('rise, hide the team from the blast, and break for everyone alike', () => {
    const { network, team, start } = inCover();
    const [rose, gone, reeling] = [watch(team, 'rose'), watch(team, 'gone'), watch(team, 'reeling')];
    const whileShielded = new Set<number>();
    const look = () => {
      for (const one of [rose, gone, reeling]) one.look();
      for (const viewer of team) if (viewer.session.isShielded) whileShielded.add(roomOf(viewer).warden.health);
    };
    network.run(blastAt + 1, look);
    for (const [i, viewer] of team.entries()) {
      expect(viewer.sees('rose').map(({ kind, at }) => ({ kind, at }))).toEqual(
        [FIRST, SECOND, THIRD].map((at) => ({ kind: 'pillar', at })),
      );
      expect(spread(rose.seen.map(([moment]) => moment!))).toBeLessThan(steps(0.15));
      expect(viewer.sees('landed')).toMatchObject([{ kind: 'pillars' }]);
      expect(viewer.sees('hurt').filter(({ attack }) => attack.kind === 'pillars')).toEqual([]);
      expect(viewer.session.player.health).toBe(fullHealth(i));
      expect(viewer.session.isShielded).toBe(true);
      expect(viewer.session.arena.stones.map((stone) => stone.health)).toEqual([50, 50, 50]);
      // The phase waits for them, so nothing else is coming.
      expect(viewer.session.nextBigAttack).toBeUndefined();
    }

    start();
    network.run(5, look);
    for (const viewer of team) {
      expect(viewer.sees('gone')).toHaveLength(3);
      expect(viewer.sees('gone').every(({ broken }) => broken)).toBe(true);
      expect(viewer.sees('reeling')).toHaveLength(1);
      expect(viewer.session.isShielded).toBe(false);
    }
    expect(whileShielded).toEqual(new Set([tuning.bosses.warden.health]));
    expect(spread(reeling.seen.map(([moment]) => moment!))).toBeLessThan(steps(0.3));
    // The last blow and the news of it come together.
    for (const [i] of team.entries()) {
      expect(Math.abs(reeling.seen[i]![0]! - gone.seen[i]![2]!)).toBeLessThan(steps(0.1));
    }
  });

  it('cover whoever is behind one on their own screen when the blast comes, and nobody else', () => {
    const { network, team } = inCover();
    const [tank, dps, archer, healer] = team;
    const blast = ({ session }: Visitor) => session.strikes.find(({ kind }) => kind === 'pillars')!.landsAt;
    // One gets there at the last moment, and one runs off just before.
    const [behind, beside] = [outward(FIRST, 1.6), { x: 8, z: 3.5 }];
    const late = (visitor: Visitor) => (blast(visitor) ?? Infinity) - time(visitor);
    network.run(blastAt - 3);
    for (const [visitor, from, to] of [[dps, beside, behind], [healer, behind, beside]] as const) {
      const run = apart(from, to) / tuning.run.speed;
      visitor.act = (one) => goTo(late(one) > steps(run * 0.75) ? from : to)(one);
    }
    const hidden: boolean[][] = [[], []];
    network.run(3.5, () => {
      for (const [i, visitor] of [dps, healer].entries()) {
        const { q, r } = cellOf(visitor);
        if (Math.abs(late(visitor)) <= 1) hidden[i]!.push(q === 0 && r > 3);
      }
    });
    const hit = [dps, healer].map((visitor) => visitor.sees('hurt', visitor.session.seat).length > 0);
    expect(hit).toEqual(hidden.map((moments) => !moments.at(-1)));
    network.run(0.5);
    for (const viewer of team) {
      expect(viewer.sees('hurt', tank.session.seat)).toEqual([]);
      expect(viewer.sees('hurt', archer.session.seat)).toEqual([]);
      for (const [i, seat] of [1, 3].entries()) {
        const hurt = viewer.sees('hurt', seat).filter(({ attack }) => attack.kind === 'pillars');
        expect(hurt).toHaveLength(Number(hit[i]));
        expect(roomOf(viewer).fighters[seat]!.health).toBe(hit[i] ? 10 : 100);
      }
    }
  });
});

describe('the Grasp', () => {
  /** Runs until the tile under someone turns red, and says who. */
  const grab = (connections: Connection[], seed?: number) => {
    spare();
    only('grasp', 3);
    const network = new Network(seed);
    const team = network.joinAll(...connections);
    network.run(3 + tuning.warden.grasp.warning / 2);
    const { follows, landsAt, id } = team[0].session.strikes[0]!;
    const victim = team[follows!]!;
    const friends = team.filter((one) => one !== victim);
    const hand = ({ session }: Visitor) => session.arena.stones.find((stone) => stone.id === id);
    return { network, team, victim, friends, landsAt, hand };
  };
  const slowest = [{ lag: 20 }, { lag: 300, jitter: 40 }, { lag: 300, loss: 0.2 }, { lag: 250, jitter: 60 }];

  it('holds someone on every screen until the team has broken the hand', () => {
    tuning.warden.grasp.health = 100;
    const { network, team, victim, friends, hand } = grab(slowest);
    network.run(1.5);
    const { seat } = victim.session;
    const middle = middleOf(cellOf(victim));
    for (const viewer of team) {
      expect(hand(viewer)).toMatchObject({ holds: seat, kind: 'hand' });
      expect(viewer.sees('rose')).toMatchObject([{ kind: 'hand', at: middle }]);
      expect(viewer.session.nextBigAttack).toBeUndefined();
      const at = viewer === victim ? viewer.session.me.at : viewer.session.team.find((one) => one.seat === seat)!.at;
      expect(apart(at, middle)).toBeLessThan(0.01);
    }
    victim.act = goTo({ x: 9, z: 0 });
    for (const [i, friend] of friends.entries()) {
      const angle = i * 2;
      const place = { x: middle.x + Math.cos(angle) * 1.8, z: middle.z + Math.sin(angle) * 1.8 };
      friend.act = hitFrom(place, middle, () => true);
    }
    let [freedAt, brokenAt] = [Infinity, Infinity];
    network.run(6, () => {
      if (victim.session.player.heldLeft === 0) freedAt = Math.min(freedAt, time(victim));
      const { stones } = readRoomUpdate(network.room.update(network.now))!;
      brokenAt = Math.min(brokenAt, stones[0]?.goneAt ?? Infinity);
    });
    // They can go as soon as the news gets to them, and not before.
    expect(freedAt).toBeGreaterThanOrEqual(brokenAt);
    expect(freedAt - brokenAt).toBeLessThan(steps(0.35));
    expect(victim.sees('thrown')).toEqual([]);
    expect(apart(victim.session.me.at, middle)).toBeGreaterThan(1);
    for (const viewer of team) {
      expect(viewer.sees('gone')).toMatchObject([{ kind: 'hand', broken: true }]);
      expect(roomOf(viewer).fighters[seat]!.health).toBe(roomOf(victim).fighters[seat]!.health);
    }
  });

  it.each([1, 2, 3])('throws someone off after 8 s that nobody helps, whatever the connection does (%i)', (seed) => {
    const { network, team, victim, landsAt } = grab(slowest, seed);
    const { seat } = victim.session;
    let shortest = Infinity;
    network.run(8, () => {
      const { heldLeft } = victim.session.player;
      if (time(victim) >= landsAt && heldLeft === 0) shortest = Math.min(shortest, time(victim) - landsAt);
    });
    network.run(1.5);
    // No late message may set them free before.
    expect(shortest === Infinity || shortest >= steps(tuning.warden.grasp.holds) - 1).toBe(true);
    expect(victim.sees('thrown')).toHaveLength(1);
    network.run(5);
    for (const viewer of team) {
      expect(viewer.sees('gone')).toMatchObject([{ kind: 'hand', broken: false }]);
      expect(viewer.session.arena.stones).toEqual([]);
      // 80 for the hand and 30 for the fall are more than most have.
      expect(roomOf(viewer).fighters[seat]!.health).toBe(0);
    }
    expect(victim.sees('fell', seat)).toHaveLength(1);
    expect(victim.sees('returned', seat).length).toBeGreaterThan(0);
  });

  it('misses someone who dashes off in time on their own screen, and closes on the tile they left', () => {
    const { network, team, victim, landsAt } = grab(slowest);
    const from = middleOf(cellOf(victim));
    victim.act = (visitor) => ({ aim: { x: 0, z: 1 }, dash: time(visitor) >= landsAt - 8 });
    network.run(2);
    for (const viewer of team) {
      expect(viewer.sees('landed')).toMatchObject([{ kind: 'grasp', at: from }]);
      expect(viewer.sees('rose')).toEqual([]);
      expect(viewer.sees('hurt').filter(({ attack }) => attack.kind === 'grasp')).toEqual([]);
      expect(viewer.session.nextBigAttack).toBeDefined();
    }
    expect(apart(victim.session.me.at, from)).toBeGreaterThan(3);
  });

  it('goes on holding someone while a stand-in plays for them, and when they come back', () => {
    tuning.warden.grasp.drain = 0;
    const { network, victim, friends } = grab([{ lag: 60 }, { lag: 60 }, { lag: 60 }, { lag: 60 }]);
    network.run(1);
    const place = { ...victim.session.me.at };
    victim.session.stepOut(network.now + victim.clockAhead);
    network.run(4.5);
    const { seat } = victim.session;
    const seen = friends[0]!.session.team.find((one) => one.seat === seat)!;
    expect(seen.standIn).toBe(true);
    expect(apart(seen.at, place)).toBeLessThan(0.01);
    expect(seen.state.heldLeft).toBeGreaterThan(0);
    goToFight(victim.session);
    victim.act = goTo({ x: 9, z: 0 });
    network.run(0.5);
    expect(victim.session.me.standIn).toBe(false);
    expect(apart(victim.session.me.at, place)).toBeLessThan(0.01);
    network.run(3.5);
    expect(victim.sees('thrown')).toHaveLength(1);
  });
});

describe('Skyfall', () => {
  /** Runs until it is known where the rock will fall, and says which way that is. */
  const coming = () => {
    spare();
    only('skyfall', 2);
    const network = new Network();
    const team = network.joinAll(...LAGS);
    network.run(3);
    const strike = team[0].session.strikes[0]!;
    const island = islandOf(strike)!;
    const [there, elsewhere] = [island, (island + 1) % 3].map((i) => gridToWorld(ISLANDS[i]!.q, ISLANDS[i]!.r));
    return { network, team, island, there: there!, elsewhere: elsewhere!, landsAt: strike.landsAt };
  };

  it('splits its damage between those who are there on their own screens', () => {
    const { network, team, island, there, elsewhere } = coming();
    const [away, ...group] = team;
    for (const [i, visitor] of group.entries()) visitor.act = goTo({ x: there.x + i - 1, z: there.z });
    away.act = goTo(elsewhere);
    network.run(5 + 1);
    const { shared } = tuning.warden.skyfall;
    for (const viewer of team) {
      expect(viewer.sees('landed')).toMatchObject([{ kind: 'skyfall' }]);
      expect(viewer.sees('shared')).toMatchObject([{ seats: [1, 2, 3], share: shared / 3 }]);
      expect(roomOf(viewer).fighters.map(({ health }) => health)).toEqual([200, 20, 20, 20]);
      expect(viewer.session.player.health).toBe(viewer === away ? 200 : 20);
      expect(islandOf(cellOf(viewer))).toBe(viewer === away ? (island + 1) % 3 : island);
    }
  });

  it('hits everyone when nobody is there, and takes the island away for all at once', () => {
    const { network, team, island, elsewhere, landsAt } = coming();
    for (const visitor of team) visitor.act = goTo(elsewhere);
    const split = watch(team, 'split');
    network.run(5 + 1, split.look);
    for (const [seat, viewer] of team.entries()) {
      expect(viewer.sees('shared')).toMatchObject([{ seats: [], share: 80 }]);
      expect(viewer.session.player.health).toBe(fullHealth(seat) - 80);
      expect(viewer.sees('split')).toEqual([]);
    }
    network.run(3, split.look);
    const fallsAt = landsAt + steps(tuning.warden.skyfall.fallsAfter);
    for (const [i, viewer] of team.entries()) {
      expect(viewer.session.arena.losses).toEqual([{ island, fallsAt }]);
      expect(viewer.sees('split')).toMatchObject([{ island }]);
      expect(Math.abs(split.seen[i]![0]! - fallsAt)).toBeLessThanOrEqual(2);
      expect(viewer.sees('fell')).toEqual([]);
    }
  });
});

describe('the phases', () => {
  /** Three short ones, in which nobody is hurt. */
  const quick = () => {
    spare();
    tuning.warden.slam.damage = tuning.warden.mark.damage = 0;
    tuning.bosses.warden.health = 3000;
    tuning.bosses.warden.phases = [
      { until: 0.7, round: 1000, bigAttacks: [{ kind: 'slam', at: 1.5 }] },
      { until: 0.35, round: 1000, bigAttacks: [{ kind: 'mark', at: 3 }] },
      { until: 0, splits: true, round: 1000, bigAttacks: [{ kind: 'slam', at: 3 }] },
    ];
    const network = new Network();
    const team = network.joinAll(...LAGS);
    return { network, team };
  };
  /** Stands on one of the islands and hits the Warden from there. */
  const fromIsland = (seat: number): Act => {
    const { x, z } = gridToWorld(ISLANDS[seat % 3]!.q, ISLANDS[seat % 3]!.r);
    const near = seat < 2 ? 0.3 : 0.6;
    return hitFrom({ x: x * near, z: z * near + (seat === 3 ? 1 : 0) }, { x: 0, z: 0 }, () => true);
  };

  it('change for everyone at the same moment, with whole ground and a Warden that nothing hurts', () => {
    const { network, team } = quick();
    for (const [seat, visitor] of team.entries()) visitor.act = fromIsland(seat);
    const [phase, split] = [watch(team, 'phase'), watch(team, 'split')];
    const wrong: string[] = [];
    const starts = team.map(() => new Set<number>());
    network.run(60, () => {
      phase.look();
      split.look();
      for (const [i, viewer] of team.entries()) {
        const { room, strikes, arena, phase: which, changesUntil } = viewer.session;
        if (!room || room.outcome !== 'fighting') continue;
        for (const { startsAt } of strikes) starts[i]!.add(startsAt);
        if (time(viewer) >= changesUntil - 1) continue;
        const goal = tuning.bosses.warden.phases[which - 1]!.until * tuning.bosses.warden.health;
        if (room.warden.health !== goal) wrong.push(`${i}: ${room.warden.health}`);
        const isHit = strikes.some(({ landsAt }) => landsAt > time(viewer));
        if (isHit || arena.holes.length > 0) wrong.push(`${i}: attacks`);
        if (!viewer.session.isShielded) wrong.push(`${i}: no shield`);
      }
    });
    expect(wrong).toEqual([]);
    for (const [i, viewer] of team.entries()) {
      expect(viewer.sees('phase').map((event) => event.phase)).toEqual([1, 2]);
      expect(viewer.sees('split')).toEqual([{ type: 'split' }]);
      expect(viewer.sees('won')).toHaveLength(1);
      expect(starts[i]).toEqual(starts[0]);
      // The ground between the islands goes as the last phase begins.
      const change = steps(tuning.phaseChange);
      expect(Math.abs(split.seen[i]![0]! - phase.seen[i]![1]! - change)).toBeLessThan(steps(0.3));
    }
    for (const which of [0, 1]) {
      expect(spread(phase.seen.map((moments) => moments[which]!))).toBeLessThan(steps(0.3));
    }
  });

  it('let everyone know when the next big attack begins, also while the ground changes', () => {
    const { network, team } = quick();
    for (const [seat, visitor] of team.entries()) visitor.act = fromIsland(seat);
    const said = team.map(() => [] as { phase: number; at: number }[]);
    const begun = new Map<number, number>();
    network.run(40, () => {
      for (const [i, viewer] of team.entries()) {
        const { nextBigAttack: next, phase, strikes } = viewer.session;
        if (next && next.seconds < 100) said[i]!.push({ phase, at: time(viewer) + next.seconds / STEP });
        for (const { startsAt } of strikes) begun.set(phase, startsAt);
      }
    });
    expect([...begun.keys()]).toEqual([0, 1, 2]);
    for (const guesses of said) {
      expect(new Set(guesses.map(({ phase }) => phase)).size).toBe(3);
      for (const { phase, at } of guesses) expect(Math.abs(at - begun.get(phase)!)).toBeLessThan(4);
    }
  });

  it('are there for someone who joins in the middle of the last one, without the noise of what is over', () => {
    const { network, team } = quick();
    const [first, second, third, last] = team;
    for (const [seat, visitor] of team.entries()) visitor.act = fromIsland(seat);
    last.act = () => ({});
    last.unplugged = true;
    while (first.session.phase < 2) network.run(0.5);
    network.room.leave(last.id);
    for (const visitor of [first, second, third]) visitor.act = goTo(gridToWorld(4, 0));
    network.run(tuning.phaseChange + 1);
    last.events.length = 0;
    last.unplugged = false;
    network.run(2);
    expect(last.session).toMatchObject({ standing: 'in', phase: 2, fighting: true });
    expect(last.session.arena.losses).toEqual(first.session.arena.losses);
    for (const type of ['phase', 'split', 'rose'] as const) expect(last.sees(type)).toEqual([]);
  });
});

describe('a whole fight', () => {
  it('never sends a message that the others cannot read', () => {
    tuning.bosses.warden.health = 26_000;
    const network = new Network();
    // The stand-ins get far enough on their own.
    const player = network.join('An', { role: 'tank' });
    network.run(1);
    const phasesSeen = new Set<number>();
    const kinds = new Set<StrikeKind>();
    while (player.session.room!.outcome === 'fighting') {
      network.run(1, () => {
        const message = JSON.parse(JSON.stringify(network.room.update(network.now)));
        const update = readRoomUpdate(message);
        if (!update) throw new Error(JSON.stringify(message));
        phasesSeen.add(update.phase);
        for (const { kind } of update.strikes) kinds.add(kind);
      });
    }
    expect(phasesSeen).toEqual(new Set([0, 1, 2]));
    expect(kinds).toEqual(new Set(['slam', 'mark', 'pillars', 'grasp', 'skyfall']));
    expect(player.session.standing).toBe('in');
  });
});

describe('fire and burning rocks', () => {
  it('are the same for everyone, whatever their connection', () => {
    spare();
    only('meteor', 2);
    const network = new Network();
    const team = network.joinAll(...LAGS);
    network.run(3.5);
    const rocks = team[0].session.strikes.map(({ q, r }) => gridToWorld(q, r));
    expect(rocks).toHaveLength(4);
    // Nobody takes the last one.
    for (const [i, visitor] of team.entries()) visitor.act = goTo(rocks[Math.min(i, 2)]!);
    network.run(6);
    for (const viewer of team) {
      const shared = viewer.sees('shared');
      expect(shared).toEqual([{ type: 'shared', kind: 'meteor', seats: [], share: tuning.warden.meteor.missed }]);
      const [last] = rocks.slice(-1);
      const { arena } = viewer.session;
      expect(rocks.map(({ x, z }) => arena.isBurning(worldToGrid(x, z)))).toEqual([false, false, false, true]);
      expect(arena.fires.map(({ q, r }) => ({ q, r }))).toEqual([worldToGrid(last!.x, last!.z)]);
      const { meteor } = tuning.warden;
      const took = fullHealth(viewer.session.me.seat) - viewer.session.player.health;
      expect(took).toBe(meteor.missed + meteor.damage);
    }
  });
});
