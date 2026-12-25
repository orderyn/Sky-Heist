import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { distanceBetween } from '../math';
import { createArena, tilesApart, worldToGrid } from '../sim/arena';
import { BOSSES } from '../sim/bosses';
import { WARDEN } from '../sim/combat';
import { withoutSpecials } from '../sim/duel';
import { fullHealth, type Role, ROLES, TEAM_SIZE } from '../sim/roles';
import { distanceFromWarden, isRed } from '../sim/warden';
import { steps, tuning } from '../tuning';
import { readPlayerUpdate, readRoomUpdate } from './messages';
import { type Act, goToFight, Network, type Visitor } from './network';

// The special skills have tests of their own.
afterAll(withoutSpecials());

const { cutOffAfter, goneAfter } = tuning.online;
const WARDEN_HEALTH = tuning.bosses.warden.health;

/** The direction from someone to the Warden. */
const inward = ({ session }: Visitor) => {
  const { x, z } = session.player.position;
  const distance = Math.hypot(x, z);
  return { x: -x / distance, z: -z / distance };
};

/** Walks up to the Warden and attacks it. */
const attack: Act = (visitor) => {
  const near = distanceFromWarden(visitor.session.player.position) < 1;
  const aim = inward(visitor);
  return { move: near ? { x: 0, z: 0 } : aim, aim, attack: near };
};

/** Runs around the Warden. */
const circle: Act = ({ session }) => {
  const { x, z } = session.player.position;
  const distance = Math.hypot(x, z);
  return { move: { x: -z / distance, z: x / distance } };
};

const names = ({ session }: Visitor) => session.room!.members.map(({ name }) => name);
const outcome = ({ session }: Visitor) => session.room!.outcome;
/** How one person sees another. */
const figureOf = ({ session }: Visitor, who: string) => session.team.find(({ name }) => name === who);

describe('joining', () => {
  it('starts the fight at once for someone alone, and lets others join it', () => {
    const network = new Network();
    const first = network.join('An');
    network.run(0.5);
    expect(first.session.standing).toBe('in');
    expect(outcome(first)).toBe('fighting');
    expect(first.sees('began')).toHaveLength(1);

    const second = network.join('Binh', { lag: 80 });
    network.run(0.5);
    expect(second.session).toMatchObject({ standing: 'in', fighting: true });
    expect(figureOf(first, 'Binh')).toMatchObject({ away: false, standIn: false });
    expect(figureOf(second, 'An')).toMatchObject({ away: false, standIn: false });
  });

  it('waits until everyone who is there is ready', () => {
    const network = new Network();
    const [first, second] = [network.join('An', {}, false), network.join('Binh', {}, false)];
    network.run(1);
    goToFight(first.session);
    network.run(5);
    expect(outcome(first)).toBe('waiting');
    expect(first.session.waitingFor).toMatchObject([{ name: 'Binh' }]);
    // Someone on the team screen is not on the island yet.
    expect(first.session.team).toEqual([]);
    goToFight(second.session);
    network.run(0.3);
    expect(outcome(first)).toBe('fighting');
    expect(first.session.waitingFor).toEqual([]);
  });

  it('starts without someone who is not ready when a player will not wait', () => {
    const network = new Network();
    const [first, second] = [network.join('An', {}, false), network.join('Binh', {}, false)];
    network.run(1);
    first.session.hurry = true;
    network.run(1);
    expect(outcome(first)).toBe('waiting');
    goToFight(first.session);
    network.run(0.3);
    expect(outcome(first)).toBe('fighting');
    expect(first.session).toMatchObject({ fighting: true, hurry: false });
    expect(second.session.fighting).toBe(false);
    goToFight(second.session);
    network.run(0.3);
    expect(second.session.fighting).toBe(true);
  });

  it('gives everyone a place of their own, and turns a fifth player away until there is room', () => {
    const network = new Network();
    const team = ['An', 'Binh', 'Chi', 'Dung'].map((name) => network.join(name));
    network.run(0.5);
    const places = team.map(({ session }) => session.player.position);
    for (const [i, place] of places.entries()) {
      for (const other of places.slice(i + 1)) {
        expect(distanceBetween(place, other)).toBeGreaterThan(3.9);
      }
    }

    const fifth = network.join('Em');
    network.run(2);
    expect(fifth.session.standing).toBe('full');
    expect(names(team[0]!)).toHaveLength(TEAM_SIZE);
    network.room.leave('Binh');
    team[1]!.unplugged = true;
    network.run(0.3);
    expect(fifth.session).toMatchObject({ standing: 'in', me: { seat: team[1]!.session.seat } });
  });

  it('cleans up names, and makes one up for someone without', () => {
    const network = new Network();
    const player = network.join('x');
    for (const [given, shown] of [
      ['', 'Player 2'],
      ['  \u202e\u0000 ', 'Player 2'],
      ['An\n\tNguyễn', 'An Nguyễn'],
      ['A name that goes on and on', 'A name that goes'],
      ['🦊🦊🦊🦊🦊🦊🦊🦊🦊🦊🦊🦊🦊🦊🦊🦊🦊🦊', '🦊'.repeat(16)],
    ] as const) {
      player.session.name = given;
      network.run(0.2);
      expect(names(player)).toEqual([shown]);
    }
  });
});

describe('sharing a fight', () => {
  // These are about swipes and rocks, so the big attacks stay out of it.
  const { phases } = tuning.bosses.warden;
  beforeAll(() => void (tuning.bosses.warden.phases = [{ until: 0, round: 1, bigAttacks: [] }]));
  afterAll(() => void (tuning.bosses.warden.phases = phases));

  it('counts every hit once, even when messages get lost', () => {
    const network = new Network();
    const team = network.joinAll(
      { lag: 20 },
      { lag: 150, jitter: 30, loss: 0.1 },
      { lag: 80, loss: 0.3 },
    );
    for (const player of team) player.act = attack;
    network.run(8);
    for (const player of team) player.act = () => ({});
    network.run(1);

    const attacks = team.map((player) => player.sees('attacked', player.session.seat));
    for (const own of attacks) expect(own.length).toBeGreaterThan(8);
    let damage = 0;
    for (const { target, behind, seat } of attacks.flat()) {
      const bonus = behind ? tuning.behind.bonus : 0;
      if (target === WARDEN) damage += tuning.roles[ROLES[seat]!].damage * (1 + bonus);
    }
    for (const { session } of team) expect(WARDEN_HEALTH - session.room!.warden.health).toBe(damage);
    // Everyone sees the others attack as often as they did.
    const seen = team[0].sees('attacked', 2).length;
    expect(seen / attacks[2]!.length).toBeGreaterThan(0.85);
    expect(seen).toBeLessThanOrEqual(attacks[2]!.length);
  });

  it('shows teammates exactly where they were a moment ago', () => {
    const network = new Network();
    const [runner, watcher] = [
      network.join('An', { lag: 100, jitter: 20 }),
      network.join('Binh', { lag: 60, jitter: 20 }),
    ];
    runner.act = circle;
    const trail = new Map<number, { x: number; y: number; z: number }>();
    const errors: number[] = [];
    const delays: number[] = [];
    let last = { ...runner.session.player.position };
    const jumps: number[] = [];
    network.run(20, () => {
      const { me } = runner.session;
      trail.set(Math.round(me.time), { ...me.at });
      const figure = figureOf(watcher, 'An');
      if (!figure || network.now < 2000) return;
      const then = trail.get(Math.round(figure.time));
      if (then) errors.push(distanceBetween(figure.at, then));
      delays.push(me.time - figure.time);
      jumps.push(distanceBetween(figure.at, last));
      last = { ...figure.at };
    });
    expect(errors.length).toBeGreaterThan(900);
    expect(Math.max(...errors)).toBeLessThan(0.2);
    expect(Math.max(...delays)).toBeLessThan(steps(0.3));
    // It moves smoothly: never much farther in one frame than a runner gets.
    expect(Math.max(...jumps.slice(1))).toBeLessThan((2 * tuning.run.speed) / 60);
  });

  it('shows someone who joins late as promptly as everyone else', () => {
    const network = new Network();
    const first = network.join('An', { lag: 60 });
    network.run(20);
    const second = network.join('Binh', { lag: 60 });
    second.act = circle;
    network.run(0.5);
    const behind: number[] = [];
    network.run(3, () => {
      for (const [viewer, other] of [[first, second], [second, first]] as const) {
        behind.push(other.session.me.time - figureOf(viewer, other.id)!.time);
      }
    });
    expect(Math.max(...behind)).toBeLessThan(steps(0.2));
  });

  it.each([
    ['a short stall', 0.12, 0.1],
    ['a long stall', 0.8, 9],
  ])('is prompt again soon after %s in the connection', (_, stall, recovery) => {
    const network = new Network();
    const [runner, watcher] = [network.join('An', { lag: 60 }), network.join('Binh', { lag: 60 })];
    runner.act = circle;
    const behind = () => runner.session.me.time - figureOf(watcher, 'An')!.time;
    network.run(5);
    expect(behind()).toBeLessThan(steps(0.2));
    watcher.stalled = true;
    network.run(stall);
    expect(behind()).toBeGreaterThan(steps(0.15));
    watcher.stalled = false;
    network.run(recovery);
    expect(behind()).toBeLessThan(steps(0.2));
  });

  it('shows everyone the same Warden and the same attacks', () => {
    const network = new Network();
    const team = [
      network.join('An', { lag: 20 }),
      network.join('Binh', { lag: 200, jitter: 40 }),
    ];
    team[0]!.act = circle;
    const headings = team.map(() => new Map<number, number>());
    const attacks = team.map(() => new Map<number, object>());
    network.run(30, () => {
      if (network.now < 2000) return;
      for (const [i, { session }] of team.entries()) {
        headings[i]!.set(Math.round(session.me.time), session.heading);
        for (const { id, kind, target, startsAt, landsAt } of session.attacks) {
          attacks[i]!.set(id, { kind, target, startsAt, landsAt });
        }
      }
    });
    // The two see it at slightly different moments, so allow for how far it turns in 0.2 s.
    const most = (tuning.warden.turnPerSecond * 0.2 * Math.PI) / 180;
    for (const [time, heading] of headings[0]!) {
      const other = headings[1]!.get(time);
      if (other !== undefined) expect(Math.abs(Math.sin(heading - other))).toBeLessThan(most);
    }
    expect(attacks[0]!.size).toBeGreaterThan(5);
    expect(attacks[0]).toEqual(attacks[1]);
  });

  it('shows how attacks on the others ended', () => {
    const network = new Network();
    const [first, second] = network.joinAll({}, { lag: 50 }, { lag: 90 }).slice(1) as Visitor[];
    // One parries every rock on time, and the others never do.
    first!.act = ({ session: { me, attacks } }) => ({
      parry: attacks.some(({ target, landsAt, result }) => {
        const left = landsAt - me.time;
        return target === me.seat && !result && left < 6 && left > 0;
      }),
    });
    network.run(60);
    for (const viewer of [first!, second!]) {
      const parried = viewer.sees('parried', 1).length;
      expect(parried).toBeGreaterThan(2);
      expect(viewer.sees('rockReturned', 1)).toHaveLength(parried);
      expect(viewer.sees('hurt', 1)).toEqual([]);
      expect(viewer.sees('hurt', 2).length).toBeGreaterThan(1);
      expect(viewer.sees('parried', 2)).toEqual([]);
    }
    const damage = first!.sees('parried').length * tuning.warden.rock.returnDamage;
    expect(WARDEN_HEALTH - first!.session.room!.warden.health).toBe(damage);
  });

  it('keeps a player’s own health right while the news of a hit is under way', () => {
    const network = new Network();
    const [, player] = network.joinAll({}, { lag: 300 });
    let lowest = Infinity;
    network.run(20, () => {
      const { health } = player.session.player;
      // It never bounces back to what it was before a hit.
      expect(health).toBeLessThanOrEqual(lowest);
      lowest = health;
    });
    expect(player.sees('hurt', 1).length).toBeGreaterThan(1);
  });

  it('shows everyone what a Breaker did, and who is down or back up', () => {
    const network = new Network();
    const [tank, dps, archer, healer] = network.joinAll({ lag: 30 }, { lag: 150 }, { lag: 80 });
    archer.act = () => ({ attack: true, aim: inward(archer) });
    network.run(4);
    archer.act = () => ({});
    const cracks = archer.session.room!.warden.cracks;
    expect(cracks).toBeGreaterThan(0);
    dps.act = (visitor) => ({ ...attack(visitor), attack: false, skill: true });
    network.run(2);
    const { damage, damagePerCrack } = tuning.breaker;
    for (const viewer of [tank, dps, archer, healer]) {
      const [broke, ...more] = viewer.sees('broke');
      expect(more).toEqual([]);
      expect([1, 1.5].map((bonus) => bonus * (damage + cracks * damagePerCrack))).toContain(
        broke!.damage,
      );
      expect(viewer.sees('skill', dps.session.seat).length).toBe(1);
    }

    // The DPS keeps getting hit until they are down. Then the tank runs up to them.
    dps.act = (visitor) => ({ ...attack(visitor), attack: false });
    for (let i = 0; i < 60 && dps.session.me.health > 0; i++) network.run(0.5);
    network.run(0.5);
    expect(dps.session.me.health).toBe(0);
    tank.act = () => {
      const [from, to] = [tank.session.me.at, dps.session.me.at];
      const left = distanceBetween(from, to);
      return left < 1.2
        ? {}
        : { move: { x: (to.x - from.x) / left, z: (to.z - from.z) / left } };
    };
    for (let i = 0; i < 20 && dps.session.me.health === 0; i++) network.run(0.5);
    network.run(0.5);
    for (const viewer of [tank, dps, archer, healer]) {
      expect(viewer.sees('down', dps.session.seat)).toHaveLength(1);
      expect(viewer.sees('revived', dps.session.seat)).toHaveLength(1);
    }
  });

  it('shows everyone the second skills, and what they do for the team', () => {
    const network = new Network();
    const lags = [{ lag: 30 }, { lag: 150 }, { lag: 80 }, { lag: 250 }] as const;
    const team = network.joinAll(...lags);
    const [tank, dps, archer, healer] = team;
    const once = (visitor: Visitor) => ({ ...attack(visitor), attack: false, second: true });
    network.run(3);
    archer.act = (visitor) => ({ ...once(visitor), move: { x: 0, z: 0 } });
    tank.act = healer.act = () => ({ second: true });
    network.run(1);
    for (const viewer of team) {
      const { player, weakSpot, room, isShielded } = viewer.session;
      for (const { session } of [tank, archer, healer]) {
        const [seen, ...more] = viewer.sees('second', session.seat);
        expect(more).toEqual([]);
        expect(seen).toMatchObject({ targets: session === healer.session ? [] : [WARDEN] });
      }
      expect(isShielded).toBe(false);
      expect(weakSpot).toBe(WARDEN);
      expect(player.guard).toBe(tuning.barrier.amount);
      expect(room!.fighters.map(({ guard }) => guard)).toEqual(team.map(() => tuning.barrier.amount));
    }
    // It never comes back after a hit, not even before the room has heard of that.
    let least: number = tuning.barrier.amount;
    network.run(5, () => {
      const { guard } = dps.session.player;
      expect(guard).toBeLessThanOrEqual(least);
      least = guard;
    });
    dps.act = attack;
    network.run(3);
    dps.act = () => ({});
    network.run(1);
    for (const { session } of team) expect(session.weakSpot).toBeUndefined();

    // Everybody sees each of the faster attacks.
    const count = (viewer: Visitor) => viewer.sees('attacked', dps.session.seat).length;
    const before = team.map(count);
    dps.act = (visitor) => ({ ...attack(visitor), second: true });
    network.run(tuning.frenzy.duration);
    dps.act = () => ({});
    network.run(1);
    const [own, ...others] = [dps, tank, archer, healer].map((viewer) => count(viewer) - before[team.indexOf(viewer)]!);
    expect(own).toBeGreaterThan((1.8 * tuning.frenzy.duration) / tuning.roles.dps.interval);
    for (const seen of others) expect(Math.abs(seen - own!)).toBeLessThanOrEqual(1);
  });
});

describe('big attacks', () => {
  /** When each kind turns the tiles red and when it lands, in seconds since the fight began. */
  const timesOf = (kind: 'slam' | 'mark') => {
    const { at } = tuning.bosses.warden.phases[0]!.bigAttacks.find((one) => one.kind === kind)!;
    return { red: at, lands: at + tuning.warden[kind].warning };
  };
  const [slam, mark] = [timesOf('slam'), timesOf('mark')];
  /** Nobody is worn down by what this is not about. */
  const harmless = (...kinds: ('swipe' | 'rock' | 'slam' | 'mark')[]) => {
    for (const kind of kinds) tuning.warden[kind].damage = 0;
  };
  const before = structuredClone(tuning.warden);
  afterEach(() => void Object.assign(tuning.warden, structuredClone(before)));

  const lags = [{ lag: 20 }, { lag: 150, jitter: 30 }, { lag: 80, loss: 0.05 }, { lag: 250 }];
  const time = (visitor: Visitor) => visitor.session.me.time;
  const cellOf = ({ session }: Visitor) => worldToGrid(session.me.at.x, session.me.at.z);
  /** Runs along a wide circle, past the ground that a Slam breaks. */
  const patrol: Act = (visitor) => {
    const { x, z } = visitor.session.player.position;
    const [distance, speed] = [Math.hypot(x, z), 0.6];
    const inOrOut = (15.4 - distance) * 0.5;
    const move = { x: (-z + x * inOrOut) / distance, z: (x + z * inOrOut) / distance };
    return { move: { x: move.x * speed, z: move.z * speed } };
  };

  it('land in the same places for everyone, and break the same ground at the same moment', () => {
    harmless('swipe', 'rock', 'slam', 'mark');
    const network = new Network();
    const team = network.joinAll(...lags);
    const fallen = team.map(() => new Map<number, object>());
    const wrong: string[] = [];
    network.run(40, () => {
      for (const [i, viewer] of team.entries()) {
        for (const { id, q, r, fallsAt, growsAt } of viewer.session.arena.holes) {
          if (time(viewer) < fallsAt) continue;
          const hole = { q, r, fallsAt, growsAt };
          // Once it has fallen, it stays the same.
          const known = fallen[i]!.get(id);
          if (known && JSON.stringify(known) !== JSON.stringify(hole)) wrong.push(`${i}: ${id}`);
          fallen[i]!.set(id, hole);
        }
      }
    });
    expect(wrong).toEqual([]);
    expect(fallen[0]!.size).toBe(5);
    for (const [i, viewer] of team.entries()) {
      expect(fallen[i]).toEqual(fallen[0]);
      expect(viewer.sees('landed').map(({ kind }) => kind)).toEqual(
        ['slam', 'mark', 'mark', 'mark', 'mark'],
      );
      // Everyone stood still, so the ground broke under each of them, and for some more than once.
      const { player, seat } = viewer.session;
      const falls = viewer.sees('fell', seat).length;
      expect(falls).toBeGreaterThan(0);
      expect(player.health).toBe(fullHealth(seat) - falls * tuning.fall.damage);
    }
  });

  it('follow a player to where they see themselves, however late the others hear of it', () => {
    harmless('swipe', 'rock', 'slam', 'mark');
    const network = new Network();
    // The one whom the Warden watches gets no Shockmark.
    const [watcher, runner] = network.joinAll({ lag: 100 }, { lag: 300, jitter: 40 });
    runner.act = patrol;
    const trail = new Map<number, { q: number; r: number }>();
    const markOf = ({ session }: Visitor) => session.strikes.find(({ follows }) => follows === 1);
    network.run(mark.lands + 0.1, () => {
      trail.set(Math.round(time(runner)), cellOf(runner));
      for (const viewer of [runner, watcher]) {
        const strike = markOf(viewer);
        if (!strike || time(viewer) >= strike.landsAt - 1) continue;
        // The red tiles go with the player as this person sees them.
        const figure = viewer === runner ? runner.session.me : figureOf(watcher, 'Binh')!;
        expect(tilesApart(strike, worldToGrid(figure.at.x, figure.at.z))).toBe(0);
      }
    });
    const { id, landsAt } = markOf(runner)!;
    network.run(1);
    const last = [landsAt - 1, landsAt].map((step) => trail.get(step)!);
    for (const viewer of [runner, watcher]) {
      const hole = viewer.session.arena.holes.find((one) => one.id === id)!;
      expect(last.map((place) => tilesApart(hole, place))).toContain(0);
    }
  });

  it('open the Warden up for everyone when the tank parries a Slam', () => {
    harmless('swipe', 'rock');
    const network = new Network();
    const team = network.joinAll({ lag: 300 }, { lag: 150 }, { lag: 80 }, { lag: 20 });
    const [tank] = team;
    // The tank stands in front, and the others behind.
    const goTo = (x: number, z: number): Act => ({ session }) => {
      const { position } = session.player;
      const [dx, dz] = [x - position.x, z - position.z];
      const left = Math.hypot(dx, dz);
      return { move: left < 0.3 ? { x: 0, z: 0 } : { x: dx / left, z: dz / left } };
    };
    const [front, ...back] = [goTo(4, 0), goTo(-1, 9), goTo(-5, 9), goTo(1, -9)] as const;
    team.slice(1).forEach((visitor, i) => (visitor.act = back[i]!));
    tank.act = (visitor) => ({
      ...front(visitor),
      parry: visitor.session.attacks.some(({ kind, target, landsAt, result }) => {
        const left = landsAt - visitor.session.me.time;
        return kind === 'slam' && target === 0 && !result && left < 6 && left > 0;
      }),
    });
    const parriedAt: number[] = [];
    const opened = team.map((): number[] => []);
    let fell = 0;
    network.run(slam.lands + 3, () => {
      for (const [i, viewer] of team.entries()) {
        if (viewer === tank && viewer.sees('parried', 0).length > parriedAt.length) {
          parriedAt.push(time(viewer));
        }
        if (viewer.sees('reeling').length > opened[i]!.length) opened[i]!.push(time(viewer));
        fell += viewer.session.arena.holes.filter(({ fallsAt }) => fallsAt <= time(viewer)).length;
      }
    });
    expect(parriedAt).toHaveLength(1);
    // The tank sees it at once, and the others as soon as the news gets to them.
    expect(opened[0]).toEqual(parriedAt);
    for (const moments of opened) {
      expect(moments).toHaveLength(1);
      expect(moments[0]! - parriedAt[0]!).toBeLessThan(steps(0.4));
    }
    expect(fell).toBe(0);
    for (const { session } of team) {
      expect(session.room!.openings).toEqual({ won: 1, total: 1 });
      expect(session.arena.holes).toEqual([]);
      expect(session.player.health).toBe(fullHealth(session.seat));
    }
    // It ends for everyone too.
    network.run(2.5);
    for (const { session } of team) expect(session.reelsUntil).toBeLessThan(session.me.time);
  });

  it('leave a player alone who opened a menu before the tiles turned red', () => {
    harmless('swipe', 'rock');
    const network = new Network();
    const team = network.joinAll({ lag: 60 }, { lag: 60 }, { lag: 60 }, { lag: 60 });
    network.run(slam.red - 0.5);
    // Everybody does, except for whoever the Warden is looking at.
    const looksAt = ({ session: { me, heading } }: Visitor) =>
      Math.cos(Math.atan2(me.at.z, me.at.x) - heading);
    const [watched, ...away] = [...team].sort((a, b) => looksAt(b) - looksAt(a));
    for (const { session, clockAhead } of away) session.stepOut(network.now + clockAhead);
    network.run(1.2);
    const [strike] = watched!.session.strikes;
    expect(team.filter((one) => isRed(cellOf(one), strike!, createArena())).length).toBeGreaterThan(1);
    network.run(1);
    const hurt = watched!.sees('hurt').filter(({ attack: { kind } }) => kind === 'slam');
    expect(hurt).toMatchObject([{ seat: watched!.session.seat }]);
  });

  it('are gone when a new fight begins', () => {
    const network = new Network();
    const [first, second] = [network.join('An', { role: 'dps' }), network.join('Binh', { lag: 90 })];
    network.run(mark.lands + 2.5);
    expect(first.session.arena.holes.length).toBeGreaterThan(0);
    network.room.leave('An');
    network.room.leave('Binh');
    network.run(0.2);
    for (const { session } of [first, second]) goToFight(session);
    network.run(1);
    for (const { session } of [first, second]) {
      expect(session).toMatchObject({ fighting: true, strikes: [], reelsUntil: -Infinity });
      expect(session.arena).toMatchObject({ holes: [], losses: [], stones: [] });
    }
  });
});

describe('roles', () => {
  const roleOf = ({ session }: Visitor): Role => session.player.role;
  const playedBy = ({ session }: Visitor) =>
    session.room!.fighters.map(({ playedBy: who }) => who);

  it('go to whoever asks first, and the next one gets a free one', () => {
    const network = new Network();
    const first = network.join('An', { role: 'healer' });
    network.run(0.2);
    const second = network.join('Binh', { role: 'healer' });
    network.run(0.2);
    expect([first, second].map(roleOf)).toEqual(['healer', 'tank']);
    expect(first.session.player.health).toBe(fullHealth(3));
    expect(second.session.player.health).toBe(fullHealth(0));
  });

  it('can be swapped with someone who is not ready, but not taken from someone who is', () => {
    const network = new Network();
    const first = network.join('An', { role: 'tank', lag: 100 }, false);
    const second = network.join('Binh', { role: 'dps', lag: 60 }, false);
    network.run(1);
    first.session.pickRole(ROLES.indexOf('dps'));
    network.run(0.5);
    expect([first, second].map(roleOf)).toEqual(['dps', 'tank']);
    goToFight(second.session);
    network.run(0.5);
    first.session.pickRole(ROLES.indexOf('tank'));
    network.run(0.5);
    expect([first, second].map(roleOf)).toEqual(['dps', 'tank']);
    // A free one can always be taken, also by someone who is ready.
    second.session.pickRole(ROLES.indexOf('subDps'));
    network.run(0.5);
    expect([first, second].map(roleOf)).toEqual(['dps', 'subDps']);
    expect(second.session.me.health).toBe(fullHealth(2));
    goToFight(first.session);
    network.run(0.5);
    expect(playedBy(first)).toEqual(['standIn', 'person', 'person', 'standIn']);
  });

  it('stay as they are during a fight, except for someone who is not in it yet', () => {
    const network = new Network();
    const first = network.join('An', { role: 'dps' });
    network.run(1);
    const second = network.join('Binh', { role: 'tank' }, false);
    network.run(1);
    for (const seat of [0, 2]) first.session.pickRole(seat);
    second.session.pickRole(1);
    network.run(0.5);
    expect([first, second].map(roleOf)).toEqual(['dps', 'tank']);
    second.session.pickRole(3);
    network.run(0.5);
    expect(roleOf(second)).toBe('healer');
    goToFight(second.session);
    network.run(0.5);
    expect(playedBy(first)).toEqual(['standIn', 'person', 'standIn', 'person']);
  });
});

describe('the boss', () => {
  afterEach(() => void (tuning.bosses.warden.health = WARDEN_HEALTH));
  const bossesOf = (...visitors: Visitor[]) => visitors.map(({ session }) => [session.boss, session.nextBoss]);

  it('is the one that the first player likes, until someone picks another, and shows before the fight', () => {
    const network = new Network();
    const first = network.join('An', { lag: 80 }, false);
    first.session.pickBoss('ember');
    expect(first.session.nextBoss).toBe('ember');
    network.run(0.5);
    // What the next one had last time does not count here.
    const second = network.join('Binh', { lag: 150 }, false);
    second.session.pickBoss('storm');
    network.run(0.5);
    expect(bossesOf(first, second)).toEqual([['ember', 'ember'], ['ember', 'ember']]);
    second.session.pickBoss('storm');
    expect(second.session.nextBoss).toBe('storm');
    network.run(0.5);
    expect(bossesOf(first, second)).toEqual([['storm', 'storm'], ['storm', 'storm']]);
    expect(first.session.room!.warden.fullHealth).toBe(tuning.bosses.storm.health);
  });

  it('stays during a fight, and the one that is picked after it comes next', () => {
    // One that is over soon.
    tuning.bosses.warden.health = 1000;
    const network = new Network();
    const [player, other] = [network.join('An', { lag: 60 }), network.join('Binh', { lag: 90 })];
    network.run(1);
    expect(outcome(player)).toBe('fighting');
    player.session.pickBoss('ember');
    network.run(0.5);
    expect(bossesOf(player, other)).toEqual([['warden', 'warden'], ['warden', 'warden']]);

    for (const visitor of [player, other]) visitor.act = attack;
    for (let i = 0; i < 60 && outcome(player) === 'fighting'; i++) network.run(1);
    network.run(0.5);
    expect(outcome(player)).toBe('won');
    other.session.pickBoss('ember');
    network.run(0.5);
    // The one they have beaten is still there.
    expect(bossesOf(player, other)).toEqual([['warden', 'ember'], ['warden', 'ember']]);
    for (const { session } of [player, other]) goToFight(session);
    network.run(1);
    expect(bossesOf(player, other)).toEqual([['ember', 'ember'], ['ember', 'ember']]);
    expect(outcome(player)).toBe('fighting');
  });
});

describe('stand-ins', () => {
  const awayFor = (network: Network, { session, clockAhead }: Visitor, seconds: number) => {
    session.stepOut(network.now + clockAhead);
    network.run(seconds);
  };

  it('play the roles that nobody has, from the start of the first fight', () => {
    const network = new Network();
    const player = network.join('An', { role: 'healer', lag: 60 }, false);
    network.run(1);
    expect(player.session.team).toEqual([]);
    goToFight(player.session);
    network.run(5);
    expect(player.session.team).toMatchObject(
      [0, 1, 2].map((seat) => ({ seat, name: '', standIn: true, away: false })),
    );
    expect(player.sees('attacked', 1).length).toBeGreaterThan(3);
    expect(player.session.room!.warden.health).toBeLessThan(WARDEN_HEALTH);
  });

  it('take over from someone who is in a menu for a while, and hand back at once', () => {
    const network = new Network();
    const [first, second] = [
      network.join('An', { role: 'subDps', lag: 60 }),
      network.join('Binh', { role: 'dps', lag: 100 }),
    ];
    network.run(3);
    awayFor(network, second, tuning.online.standInAfter - 0.5);
    expect(figureOf(first, 'Binh')).toMatchObject({ away: true, standIn: false });
    network.run(4);
    expect(figureOf(first, 'Binh')).toMatchObject({ away: false, standIn: true });
    // The one who is away sees the stand-in fight in their place.
    expect(second.session.me).toMatchObject({ standIn: true, name: 'Binh' });
    expect(distanceFromWarden(second.session.me.at)).toBeLessThan(3);

    const { at, health } = second.session.me;
    goToFight(second.session);
    network.run(0.1);
    expect(second.session.me.standIn).toBe(false);
    expect(distanceBetween(second.session.me.at, at)).toBeLessThan(1.5);
    expect(Math.abs(second.session.me.health - health)).toBeLessThan(50);
    network.run(0.4);
    expect(figureOf(first, 'Binh')).toMatchObject({ away: false, standIn: false });
    expect(distanceBetween(figureOf(first, 'Binh')!.at, at)).toBeLessThan(1.5);
  });

  it('hand their place in the fight to someone who joins later', () => {
    const network = new Network();
    const first = network.join('An', { role: 'dps', lag: 40 });
    network.run(10);
    const second = network.join('Binh', { role: 'tank', lag: 80 }, false);
    network.run(1);
    const { at } = second.session.me;
    expect(second.session.me.standIn).toBe(true);
    goToFight(second.session);
    network.run(0.3);
    expect(second.session.fighting).toBe(true);
    expect(distanceBetween(second.session.me.at, at)).toBeLessThan(1.5);
    expect(distanceFromWarden(second.session.me.at)).toBeLessThan(3);
    expect(figureOf(first, 'Binh')).toMatchObject({ standIn: false });
  });

  it('do not fight on by themselves: the fight waits for the last player', () => {
    const network = new Network();
    const player = network.join('An', { role: 'tank', lag: 40 });
    network.run(6);
    awayFor(network, player, 0.5);
    const { warden, duration, fighters } = player.session.room!;
    network.run(30);
    expect(player.session.room).toMatchObject({ outcome: 'fighting', duration, attacks: [] });
    expect(player.session.room!.warden.health).toBe(warden.health);
    expect(player.session.room!.fighters.map(({ health }) => health)).toEqual(
      fighters.map(({ health }) => health),
    );
    goToFight(player.session);
    network.run(3);
    expect(player.session.room!.warden.health).toBeLessThan(warden.health);
  });
});

describe('the end of a fight', () => {
  it('comes for everyone, and the next one starts when all want it', () => {
    const network = new Network();
    const team = [network.join('An', { lag: 40 }), network.join('Binh', { lag: 100 })];
    for (const player of team) player.act = attack;
    network.run(1);
    for (let seconds = 0; seconds < 600 && outcome(team[0]!) === 'fighting'; seconds++) {
      network.run(1);
    }
    const ended = outcome(team[0]!) as 'won' | 'lost';
    network.run(1);
    for (const player of team) {
      expect(player.sees(ended)).toHaveLength(1);
      expect(player.session.fighting).toBe(false);
      expect(player.session.room!.duration).toBe(team[0]!.session.room!.duration);
    }

    goToFight(team[0]!.session);
    network.run(1);
    expect(outcome(team[0]!)).toBe(ended);
    expect(team[0]!.session.waitingFor).toMatchObject([{ name: 'Binh' }]);
    expect(team[0]!.session.player.health).toBe(team[0]!.session.player.stats.health);
    goToFight(team[1]!.session);
    network.run(0.5);
    for (const player of team) {
      expect(outcome(player)).toBe('fighting');
      expect(player.session.room!.warden.health).toBeGreaterThan(WARDEN_HEALTH - 500);
      expect(player.session.tally.swipe.total).toBe(0);
    }
  });
});

describe('trouble', () => {
  it('keeps the place of a player who drops out for a while', () => {
    const network = new Network();
    const [first, second] = [network.join('An', { lag: 40 }), network.join('Binh', { lag: 40 })];
    network.run(2);
    second.unplugged = true;
    network.run(cutOffAfter + 0.5);
    expect(figureOf(first, 'Binh')).toMatchObject({ standIn: true });
    expect(second.session.standing).toBe('lost');
    expect(second.session.fighting).toBe(false);

    network.run(10);
    second.unplugged = false;
    network.run(1);
    expect(second.session).toMatchObject({ standing: 'in', fighting: true, me: { seat: 0 } });
    expect(figureOf(first, 'Binh')).toMatchObject({ away: false, standIn: false });
    // They carry on where the stand-in was.
    expect(distanceFromWarden(second.session.me.at)).toBeLessThan(3);
  });

  it('lets go of a player who stays away', () => {
    const network = new Network();
    const [first, second] = [network.join('An'), network.join('Binh')];
    network.run(2);
    second.unplugged = true;
    network.run(goneAfter + 1);
    expect(names(first)).toEqual(['An']);
    expect(figureOf(first, 'Binh')).toBeUndefined();
    // They can still come back later, as if they were new.
    second.unplugged = false;
    network.run(1);
    expect(names(first)).toEqual(['An', 'Binh']);
    expect(second.session.fighting).toBe(true);
  });

  it('gives the place of a player who is cut off to someone new when the team is full', () => {
    const network = new Network();
    const team = ['An', 'Binh', 'Chi', 'Dung'].map((name) => network.join(name));
    network.run(1);
    const { seat } = team[2]!.session;
    team[2]!.unplugged = true;
    network.run(cutOffAfter + 0.5);
    const fifth = network.join('Em');
    network.run(0.5);
    expect(fifth.session).toMatchObject({ standing: 'in', me: { seat } });
    expect(names(fifth)).toEqual(['An', 'Binh', 'Dung', 'Em']);
  });

  it('does not wait for someone who is cut off', () => {
    const network = new Network();
    const [first, second] = [network.join('An', {}, false), network.join('Binh', {}, false)];
    network.run(1);
    goToFight(first.session);
    second.unplugged = true;
    network.run(cutOffAfter - 0.5);
    expect(outcome(first)).toBe('waiting');
    network.run(1);
    expect(outcome(first)).toBe('fighting');
  });

  it('does not hurt a player whose page froze', () => {
    const network = new Network();
    const player = network.join('An', { lag: 60 });
    network.run(3);
    player.frozen = true;
    network.run(2.5);
    player.frozen = false;
    network.run(0.1);
    expect(player.sees('hurt').length).toBeLessThanOrEqual(1);
    const time = player.session.me.time;
    network.run(1);
    expect(player.session.me.time - time).toBeCloseTo(steps(1), -1);
  });

  it('goes on with a new fight when the server restarts', () => {
    const network = new Network();
    const [first, second] = [network.join('An', { lag: 50 }), network.join('Binh', { lag: 50 })];
    first.act = attack;
    network.run(10);
    const seats = [first, second].map(({ session }) => session.seat);
    expect(first.session.room!.warden.health).toBeLessThan(WARDEN_HEALTH - 200);
    network.restart();
    first.act = () => ({});
    network.run(1);
    for (const { session } of [first, second]) {
      expect(session).toMatchObject({ standing: 'in', fighting: true });
      expect(session.room!.warden.health).toBeGreaterThan(WARDEN_HEALTH - 200);
      expect(session.room!.duration).toBeLessThan(steps(1.2));
    }
    expect([first, second].map(({ session }) => session.seat)).toEqual(seats);
    // They see each other move again.
    const before = { ...first.session.me.at };
    first.act = circle;
    network.run(1);
    const { at } = figureOf(second, 'An')!;
    expect(distanceBetween(at, first.session.me.at)).toBeLessThan(2);
    expect(distanceBetween(at, before)).toBeGreaterThan(2);
  });

  it('ignores messages that make no sense', () => {
    const network = new Network();
    const player = network.join('An');
    network.run(1);
    const { room } = network;
    const good = {
      name: 'x',
      pick: { number: 0, seat: 1 },
      bossPick: { number: 0, boss: 'ember' },
      room: 0,
      round: 0,
      wants: 1,
      hurry: false,
      away: false,
      roams: false,
      sentAt: 1e9,
      time: 5,
      build: [1, '', ''],
      practice: false,
      state: [0, 0, 5, 0, 0, 0, 0, 1, 0, 'A'.repeat(22)],
      reports: [],
    };
    // Messages go without the names of their fields.
    const packed = ({ pick, bossPick, reports, ...rest }: Record<string, any>) => {
      const list = Array.isArray(reports) ? reports.map(({ number, report }) => [number, report]) : reports;
      const { name, room, round, wants, hurry, away, roams, build, practice, sentAt, time, state } = rest;
      const picks = [pick && [pick.number, pick.seat], bossPick && [bossPick.number, BOSSES.indexOf(bossPick.boss)]];
      return [name, ...picks, room, round, wants, ...[hurry, away, roams].map(Number), build, Number(practice), sentAt, time, state, list, null];
    };
    expect(readPlayerUpdate(packed(good))).toBeDefined();
    const wrong: Record<string, any>[] = [
      { ...good, name: 7 },
      { ...good, name: 'x'.repeat(101) },
      { ...good, pick: undefined },
      { ...good, pick: { number: 1, seat: 4 } },
      { ...good, bossPick: undefined },
      { ...good, bossPick: { number: 1, boss: 'dragon' } },
      { ...good, wants: -1 },
      { ...good, build: undefined },
      { ...good, build: [31, '', ''] },
      { ...good, build: [1, ''] },
      { ...good, build: [1, 'x'.repeat(30), ''] },
      { ...good, build: [1, '', 'x'.repeat(40)] },
      { ...good, wants: '1' },
      { ...good, sentAt: Infinity },
      { ...good, state: undefined },
      { ...good, state: [1, 2, 3] },
      { ...good, state: good.state.map(() => Number.NaN) },
      { ...good, state: good.state.map(() => null) },
      { ...good, state: [...good.state, 0] },
      { ...good, state: [...good.state.slice(0, -1), 'A'.repeat(21)] },
      { ...good, state: [...good.state.slice(0, -1), '!'.repeat(22)] },
      { ...good, reports: 'all' },
      { ...good, reports: [{ number: 1, report: { type: 'win' } }] },
      { ...good, reports: [{ number: 1, report: { type: 'answer', attack: 1 } }] },
      { ...good, reports: [{ number: 1, report: { type: 'hit', behind: true } }] },
      { ...good, reports: [{ number: 1, report: { type: 'skill', targets: [], behind: true } }] },
      { ...good, reports: [{ number: 1, report: { type: 'skill', targets: Array(99).fill(1), behind: true, spot: { x: 0, z: 0 } } }] },
      { ...good, reports: [{ number: 1, report: { type: 'second', targets: [1, 2] } }] },
      { ...good, reports: Array(1000).fill({ number: 1, report: { type: 'fell' } }) },
    ];
    const bad: unknown[] = [undefined, null, 7, 'hello', [], {}, good, packed(good).slice(1), ...wrong.map(packed)];
    for (const message of bad) {
      expect(readPlayerUpdate(message), JSON.stringify(message)).toBeUndefined();
      room.receive('stranger', message, network.now);
      expect(readRoomUpdate(message)).toBeUndefined();
    }
    network.run(1);
    expect(names(player)).toEqual(['An']);
  });
});
