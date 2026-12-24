import { describe, expect, it } from 'vitest';
import { PIECES, pitchOf, readBar } from './score';

describe('the score', () => {
  it('knows the pitch of a note', () => {
    expect(pitchOf('A4')).toBeCloseTo(440);
    expect(pitchOf('A3')).toBeCloseTo(220);
    expect(pitchOf('C#4')).toBeCloseTo(pitchOf('C4') * 2 ** (1 / 12));
    expect(pitchOf('Bb3')).toBeCloseTo(pitchOf('A3') * 2 ** (1 / 12));
    expect(() => pitchOf('H4')).toThrow();
  });

  it('reads a bar with a rest', () => {
    const notes = readBar('A4:2 -:3 D5:3');
    expect(notes.map(({ at, length }) => [at, length])).toEqual([[0, 2], [5, 3]]);
  });

  describe.each(Object.entries(PIECES))('%s', (_, piece) => {
    it('has a full bar of the tune for each chord', () => {
      expect(piece.tune).toHaveLength(piece.chords.length);
      for (const bar of piece.tune!) {
        const last = readBar(bar).at(-1)!;
        const total = bar.split(' ').reduce((sum, word) => sum + Number(word.split(':')[1]), 0);
        expect(total).toBe(8);
        expect(last.at + last.length).toBeLessThanOrEqual(8);
      }
    });

    it('has notes in every chord for whoever plays it', () => {
      for (const chord of piece.chords) {
        for (const note of chord) expect(pitchOf(note)).toBeGreaterThan(0);
        for (const step of [...(piece.harp ?? []), ...(piece.strings ?? [])]) expect(chord[step]).toBeDefined();
      }
      expect([undefined, 8]).toContain(piece.harp?.length);
      expect([undefined, 16]).toContain(piece.strings?.length);
    });

    it('has 16 steps in every line of the drums', () => {
      for (const line of [piece.drum, piece.snare, piece.hat, piece.bass]) {
        if (line !== undefined) expect(line).toMatch(/^[1-9.]{16}$/);
      }
    });
  });
});
