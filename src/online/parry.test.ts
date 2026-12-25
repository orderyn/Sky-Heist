import { describe, expect, it } from 'vitest';
import { type Attack, distanceFromWarden } from '../sim/warden';
import { tuning } from '../tuning';
import { type Act, type Connection, Network, parryLikeAPerson } from './network';

// Nobody loses health here, so that one fight can go on for long.
tuning.bosses.warden.health = 1e9;
tuning.bosses.warden.phases = [{ until: 0, round: 34.5, bigAttacks: [{ kind: 'slam', at: 8 }] }];
for (const kind of ['swipe', 'rock', 'slam'] as const) tuning.warden[kind].damage = 0;
// The tank gets the most swipes, but the others have the least time to parry.
tuning.roles.tank.parryWindow = tuning.roles.dps.parryWindow;

/** Walks up to the Warden, keeps its attention and parries everything that comes. */
function standFast(): Act {
  const parry = parryLikeAPerson();
  return (visitor) => {
    const { x, z } = visitor.session.player.position;
    const distance = Math.hypot(x, z);
    const near = distanceFromWarden({ x, z }) < 1;
    const inward = { x: -x / distance, z: -z / distance };
    return { ...parry(visitor), move: near ? { x: 0, z: 0 } : inward, aim: inward, attack: true };
  };
}

/**
 * A tank fights for twenty minutes next to three stand-ins. Gives the share of
 * hits they parried, and how late they first saw an attack.
 */
function fightOn(connection: Connection) {
  const network = new Network();
  const player = network.join('An', { ...connection, role: 'tank' });
  player.act = standFast();
  const seen = new Set<Attack>();
  let latest = -Infinity;
  network.run(20 * 60, () => {
    const { session } = player;
    for (const attack of session.attacks) {
      if (seen.has(attack)) continue;
      seen.add(attack);
      latest = Math.max(latest, session.me.time - attack.startsAt);
    }
  });
  const { tally, room } = player.session;
  const { swipe, rock } = tally;
  const hits = swipe.total + rock.total;
  return { share: (swipe.parried + rock.parried) / hits, hits, latest, slams: room!.openings };
}

describe('parrying over a network', () => {
  const without = fightOn({ lag: 0 });

  // Each of these plays out twenty minutes of fighting, which a busy machine needs a while for.
  it.each([
    { lag: 60, jitter: 10 },
    { lag: 150 },
    { lag: 150, jitter: 40 },
    { lag: 150, jitter: 20, loss: 0.05 },
  ])('works as often as without lag: %o', (connection) => {
    const { share, hits, latest, slams } = fightOn(connection);
    expect(hits).toBeGreaterThan(300);
    expect(without.share).toBeGreaterThan(0.7);
    expect(Math.abs(share - without.share)).toBeLessThan(0.05);
    // The same goes for the Slams, of which there are far fewer.
    expect(slams.total).toBeGreaterThan(30);
    expect(Math.abs(slams.won - without.slams.won)).toBeLessThan(0.2 * slams.total);
    // Every attack is known before its ring starts to close, so nobody loses any of the warning.
    if (!connection.loss) expect(latest).toBeLessThanOrEqual(0);
  });
});
