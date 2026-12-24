import { describe, expect, it } from 'vitest';
import { apart, gridToWorld, PILLARS, type Point } from '../sim/arena';
import { WARDEN } from '../sim/combat';
import { standStill } from '../sim/player';
import { figure, ground, HERE } from '../view/test-figures';
import { Network } from './network';
import { pointAt } from './pings';

const from = gridToWorld(HERE.q, HERE.r);
const IN = { x: -1, z: 0 };
const OUT = { x: 1, z: 0 };
const pointing = (aim: Point, aimDistance: number) => ({ ...standStill(aim), aim, aimDistance });

describe('pointing', () => {
  it('goes to a spot on the ground', () => {
    const { x, z, target, about } = pointAt(from, pointing({ x: 0, z: 1 }, 3), ground(), []);
    expect(apart({ x, z }, { x: from.x, z: from.z + 3 })).toBeLessThan(0.01);
    expect([target, about]).toEqual([undefined, undefined]);
  });

  it('goes to the Warden, however far up the player looks', () => {
    expect(pointAt(from, pointing(IN, Infinity), ground(), [])).toEqual({ target: WARDEN, x: 0, z: 0 });
    expect(pointAt(from, pointing(IN, 2), ground(), []).target).toBeUndefined();
  });

  it('goes to a pillar in front of the Warden', () => {
    const [cell] = PILLARS;
    const pillar = { id: 7, kind: 'pillar' as const, ...cell!, risesAt: 0, health: 1, cracks: 0 };
    const at = gridToWorld(cell!.q, cell!.r);
    const far = { x: at.x * 2, z: at.z * 2 };
    const length = Math.hypot(at.x, at.z);
    const aim = { x: -at.x / length, z: -at.z / length };
    expect(pointAt(far, pointing(aim, Infinity), ground({ stones: [pillar] }), []).target).toBe(7);
  });

  it('goes to a teammate', () => {
    const mate = figure(3, { q: 4, r: 1 });
    const [x, z] = [mate.at.x - from.x, mate.at.z - from.z];
    const distance = Math.hypot(x, z);
    const aim = { x: x / distance, z: z / distance };
    expect(pointAt(from, pointing(aim, distance), ground(), [mate])).toMatchObject({ about: 3 });
  });

  it('stays on the ground when the player aims past its edge', () => {
    const { x, z } = pointAt(from, pointing(OUT, Infinity), ground(), []);
    expect(ground().tileAt(x, z)).toBeDefined();
    expect(x).toBeGreaterThan(from.x);
  });
});

describe('pings', () => {
  it('reach everyone once, and show for a few seconds', () => {
    const network = new Network();
    const [first, second] = [network.join('An'), network.join('Binh', { lag: 80 })];
    network.run(1);
    const { x, z } = first.session.player.position;
    const distance = Math.hypot(x, z);
    first.session.pointOut(pointing({ x: -x / distance, z: -z / distance }, Infinity));
    // Too soon after the first one.
    first.session.pointOut(pointing(OUT, 2));
    network.run(1);
    const { seat } = first.session;
    for (const { session } of [first, second]) {
      expect(session.pings).toMatchObject([{ seat, ping: { target: WARDEN } }]);
    }
    expect(first.sees('pinged')).toHaveLength(1);
    expect(second.sees('pinged')).toMatchObject([{ seat }]);

    network.run(5);
    expect(first.session.pings).toEqual([]);
    expect(second.session.pings).toEqual([]);
    const third = network.join('Chi');
    network.run(1);
    expect(third.sees('pinged')).toEqual([]);
  });
});
