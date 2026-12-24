import { describe, expect, it } from 'vitest';
import { tuning } from '../tuning';
import { Arena, gridToWorld, worldToGrid } from './arena';

describe('arena', () => {
  it('finds the tile under any point on it', () => {
    for (let q = -4; q <= 4; q++) {
      for (let r = -4; r <= 4; r++) {
        const { x, z } = gridToWorld(q, r);
        for (let i = 0; i < 12; i++) {
          const angle = (i * Math.PI) / 6;
          const found = worldToGrid(x + 0.99 * Math.cos(angle), z + 0.99 * Math.sin(angle));
          expect([found.q + 0, found.r + 0]).toEqual([q, r]);
        }
      }
    }
  });

  it('builds the island in the design doc: 120 tiles, 26 m across, around the Warden', () => {
    const arena = new Arena({ ...tuning.island, core: tuning.warden.radius });
    expect(arena.tiles).toHaveLength(120);
    expect(arena.tileAt(12.99, 0)).toBeDefined();
    expect(arena.tileAt(13.01, 0)).toBeUndefined();
    expect(arena.tileAt(0, 0)).toBeUndefined();
    // Everywhere a player can stand next to the Warden has ground under it.
    for (let degree = 0; degree < 360; degree++) {
      const angle = (degree * Math.PI) / 180;
      const closest = tuning.warden.radius + tuning.body.radius;
      expect(arena.tileAt(closest * Math.cos(angle), closest * Math.sin(angle))).toBeDefined();
    }
  });

  it('keeps a body beside the rock and stops it moving inward', () => {
    const arena = new Arena({ firstRing: 0, lastRing: 0, core: 0 });
    const position = { x: 0.9, z: 0 };
    const velocity = { x: -5, z: 2 };
    arena.pushOutOfTiles(position, velocity, 0.4);
    expect(position.x).toBeCloseTo(1.4);
    expect(velocity.x).toBeCloseTo(0);
    expect(velocity.z).toBeCloseTo(2);
  });
});
