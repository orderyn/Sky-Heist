import { describe, expect, it } from 'vitest';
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

  it('builds outer islands of 19 tiles with a 4 m gap between neighbours', () => {
    const arena = new Arena([
      { q: 0, r: 0, rings: 2 },
      { q: 7, r: 0, rings: 2 },
    ]);
    expect(arena.tiles).toHaveLength(38);
    expect(arena.tileAt(4.99, 0)).toBeDefined();
    expect(arena.tileAt(5.01, 0)).toBeUndefined();
    expect(arena.tileAt(8.99, 0)).toBeUndefined();
    expect(arena.tileAt(9.01, 0)).toBeDefined();
  });

  it('keeps a body beside the rock and stops it moving inward', () => {
    const arena = new Arena([{ q: 0, r: 0, rings: 0 }]);
    const position = { x: 0.9, z: 0 };
    const velocity = { x: -5, z: 2 };
    arena.pushOut(position, velocity, 0.4);
    expect(position.x).toBeCloseTo(1.4);
    expect(velocity.x).toBeCloseTo(0);
    expect(velocity.z).toBeCloseTo(2);
  });
});
