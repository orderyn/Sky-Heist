import { describe, expect, it } from 'vitest';
import { distanceBetween } from '../math';
import { distanceFromWarden } from '../sim/warden';
import { steps, tuning } from '../tuning';
import { readPlayerUpdate, readRoomUpdate } from './messages';
import { type Act, Network, type Visitor } from './network';

const { teamSize, cutOffAfter, goneAfter } = tuning.online;

/** Walks up to the Warden and swings at it. */
const attack: Act = ({ session }) => {
  const { x, z } = session.player.position;
  const distance = Math.hypot(x, z);
  const near = distanceFromWarden({ x, z }) < 1;
  const inward = { x: -x / distance, z: -z / distance };
  return { move: near ? { x: 0, z: 0 } : inward, aim: inward, attack: near };
};

/** Runs around the Warden. */
const circle: Act = ({ session }) => {
  const { x, z } = session.player.position;
  const distance = Math.hypot(x, z);
  return { move: { x: -z / distance, z: x / distance } };
};

const names = ({ session }: Visitor) => session.room!.members.map(({ name }) => name);
const outcome = ({ session }: Visitor) => session.room!.outcome;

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
    expect(first.session.team).toMatchObject([{ name: 'Binh', seat: 1, health: tuning.health }]);
    expect(second.session.team).toMatchObject([{ name: 'An', seat: 0 }]);
    expect(first.session.room!.warden.fullHealth).toBe(2 * tuning.untilRoles.wardenHealth);
  });

  it('waits until everyone who is there is ready', () => {
    const network = new Network();
    const [first, second] = [network.join('An', {}, false), network.join('Binh', {}, false)];
    network.run(1);
    first.session.enter();
    network.run(5);
    expect(outcome(first)).toBe('waiting');
    expect(first.session.waitingFor).toMatchObject([{ name: 'Binh' }]);
    // Someone on the team screen is not on the island yet.
    expect(first.session.team).toEqual([]);
    second.session.enter();
    network.run(0.3);
    expect(outcome(first)).toBe('fighting');
    expect(first.session.room!.warden.fullHealth).toBe(2 * tuning.untilRoles.wardenHealth);
    expect(first.session.waitingFor).toEqual([]);
  });

  it('starts without someone who is not ready when a player will not wait', () => {
    const network = new Network();
    const [first, second] = [network.join('An', {}, false), network.join('Binh', {}, false)];
    network.run(1);
    first.session.hurry = true;
    network.run(1);
    expect(outcome(first)).toBe('waiting');
    first.session.enter();
    network.run(0.3);
    expect(outcome(first)).toBe('fighting');
    expect(first.session).toMatchObject({ fighting: true, hurry: false });
    expect(second.session.fighting).toBe(false);
    second.session.enter();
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
    expect(names(team[0]!)).toHaveLength(teamSize);
    network.room.leave('Binh');
    team[1]!.unplugged = true;
    network.run(0.3);
    expect(fifth.session).toMatchObject({ standing: 'in', me: { seat: 1 } });
  });

  it('cleans up names, and makes one up for someone without', () => {
    const network = new Network();
    const player = network.join('x');
    for (const [given, shown] of [
      ['', 'Player 1'],
      ['  \u202e\u0000 ', 'Player 1'],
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
  it('counts every hit once, even when messages get lost', () => {
    const network = new Network();
    const team = [
      network.join('An', { lag: 20 }),
      network.join('Binh', { lag: 150, jitter: 30, loss: 0.1 }),
      network.join('Chi', { lag: 80, loss: 0.3 }),
    ];
    for (const player of team) player.act = attack;
    network.run(8);
    for (const player of team) player.act = () => ({});
    network.run(1);

    const hits = team.map((player) => player.sees('swing', player.session.me.seat));
    for (const own of hits) expect(own.length).toBeGreaterThan(10);
    const damage = hits.flat().filter(({ hit }) => hit).length * tuning.attack.damage;
    for (const { session } of team) {
      const { health, fullHealth } = session.room!.warden;
      expect(fullHealth - health).toBe(damage);
    }
    // Everyone sees the others swing as often as they did.
    const seen = team[0]!.sees('swing', 2).length;
    expect(seen / hits[2]!.length).toBeGreaterThan(0.9);
    expect(seen).toBeLessThanOrEqual(hits[2]!.length);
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
      const [figure] = watcher.session.team;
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
        behind.push(other.session.me.time - viewer.session.team[0]!.time);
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
    const behind = () => runner.session.me.time - watcher.session.team[0]!.time;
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
    const [first, second] = [network.join('An', { lag: 50 }), network.join('Binh', { lag: 90 })];
    // One parries every rock on time, and the other never does.
    first.act = ({ session: { me, attacks } }) => ({
      parry: attacks.some(({ target, landsAt, result }) => {
        const left = landsAt - me.time;
        return target === me.seat && !result && left < 6 && left > 0;
      }),
    });
    network.run(40);
    for (const viewer of [first, second]) {
      const parried = viewer.sees('parried', 0).length;
      expect(parried).toBeGreaterThan(2);
      expect(viewer.sees('rockReturned', 0)).toHaveLength(parried);
      expect(viewer.sees('hurt', 0)).toEqual([]);
      expect(viewer.sees('hurt', 1).length).toBeGreaterThan(2);
      expect(viewer.sees('parried', 1)).toEqual([]);
    }
    const { health, fullHealth } = first.session.room!.warden;
    const { returnDamage } = tuning.warden.rock;
    expect(fullHealth - health).toBe(first.sees('parried').length * returnDamage);
  });

  it('keeps a player’s own health right while the news of a hit is under way', () => {
    const network = new Network();
    const player = network.join('An', { lag: 300 });
    let lowest = Infinity;
    let highestAfterHit = 0;
    network.run(12, () => {
      const { health } = player.session.player;
      if (health < lowest) {
        lowest = health;
        highestAfterHit = 0;
      } else highestAfterHit = Math.max(highestAfterHit, health);
    });
    expect(player.sees('hurt').length).toBeGreaterThan(1);
    // Health never bounces back to what it was before a hit. It only heals.
    const { healing } = tuning.untilRoles;
    expect(highestAfterHit - lowest).toBeLessThan(healing * tuning.warden.rock.interval * 1.3);
  });
});

describe('the end of a fight', () => {
  it('comes for everyone, and the next one starts when all want it', () => {
    const network = new Network();
    const team = [network.join('An', { lag: 40 }), network.join('Binh', { lag: 100 })];
    for (const player of team) player.act = attack;
    network.run(1);
    for (let seconds = 0; seconds < 300 && outcome(team[0]!) === 'fighting'; seconds++) {
      network.run(1);
    }
    const ended = outcome(team[0]!) as 'won' | 'lost';
    network.run(1);
    for (const player of team) {
      expect(player.sees(ended)).toHaveLength(1);
      expect(player.session.fighting).toBe(false);
      expect(player.session.room!.duration).toBe(team[0]!.session.room!.duration);
    }

    team[0]!.session.enter();
    network.run(1);
    expect(outcome(team[0]!)).toBe(ended);
    expect(team[0]!.session.waitingFor).toMatchObject([{ name: 'Binh' }]);
    expect(team[0]!.session.player.health).toBe(tuning.health);
    team[1]!.session.enter();
    network.run(0.5);
    for (const player of team) {
      expect(outcome(player)).toBe('fighting');
      expect(player.session.room!.warden.health).toBeGreaterThan(
        2 * tuning.untilRoles.wardenHealth - 500,
      );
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
    expect(first.session.team).toMatchObject([{ name: 'Binh', away: true }]);
    expect(second.session.standing).toBe('lost');
    expect(second.session.fighting).toBe(false);

    network.run(10);
    second.unplugged = false;
    network.run(1);
    expect(second.session).toMatchObject({ standing: 'in', fighting: true, me: { seat: 1 } });
    expect(first.session.team).toMatchObject([{ name: 'Binh', away: false }]);
  });

  it('lets go of a player who stays away', () => {
    const network = new Network();
    const [first, second] = [network.join('An'), network.join('Binh')];
    network.run(2);
    second.unplugged = true;
    network.run(goneAfter + 1);
    expect(names(first)).toEqual(['An']);
    expect(first.session.team).toEqual([]);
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
    team[2]!.unplugged = true;
    network.run(cutOffAfter + 0.5);
    const fifth = network.join('Em');
    network.run(0.5);
    expect(fifth.session).toMatchObject({ standing: 'in', me: { seat: 2 } });
    expect(names(fifth)).toEqual(['An', 'Binh', 'Dung', 'Em']);
  });

  it('does not wait for someone who is cut off', () => {
    const network = new Network();
    const [first, second] = [network.join('An', {}, false), network.join('Binh', {}, false)];
    network.run(1);
    first.session.enter();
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
    const { room } = first.session;
    expect(room!.warden.health).toBeLessThan(room!.warden.fullHealth);
    network.restart();
    first.act = () => ({});
    network.run(1);
    for (const { session } of [first, second]) {
      expect(session).toMatchObject({ standing: 'in', fighting: true, attacks: [] });
      const { health, fullHealth } = session.room!.warden;
      expect(health).toBe(fullHealth);
      expect(session.team).toHaveLength(1);
    }
    // They see each other move again.
    first.act = circle;
    network.run(2);
    const { at } = second.session.team[0]!;
    expect(distanceBetween(at, first.session.me.at)).toBeLessThan(2);
    expect(distanceBetween(at, { x: 10, y: 0, z: 0 })).toBeGreaterThan(3);
  });

  it('ignores messages that make no sense', () => {
    const network = new Network();
    const player = network.join('An');
    network.run(1);
    const { room } = network;
    const good = {
      name: 'x',
      room: 0,
      round: 0,
      wants: 1,
      hurry: false,
      away: false,
      sentAt: 1e9,
      time: 5,
      state: [0, 0, 5, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0],
      reports: [],
    };
    expect(readPlayerUpdate(good)).toBeDefined();
    const bad: unknown[] = [
      undefined,
      null,
      7,
      'hello',
      [],
      {},
      { ...good, name: 7 },
      { ...good, name: 'x'.repeat(101) },
      { ...good, wants: -1 },
      { ...good, wants: '1' },
      { ...good, sentAt: Infinity },
      { ...good, state: undefined },
      { ...good, state: [1, 2, 3] },
      { ...good, state: good.state.map(() => Number.NaN) },
      { ...good, state: good.state.map(() => null) },
      { ...good, state: [...good.state, 0] },
      { ...good, reports: 'all' },
      { ...good, reports: [{ number: 1, report: { type: 'win' } }] },
      { ...good, reports: [{ number: 1, report: { type: 'answer', attack: 1 } }] },
      { ...good, reports: Array(1000).fill({ number: 1, report: { type: 'hit' } }) },
    ];
    for (const message of bad) {
      expect(readPlayerUpdate(message), JSON.stringify(message)).toBeUndefined();
      room.receive('stranger', message, network.now);
      expect(readRoomUpdate(message)).toBeUndefined();
    }
    network.run(1);
    expect(names(player)).toEqual(['An']);
  });
});
