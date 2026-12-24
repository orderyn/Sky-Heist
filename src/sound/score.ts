/** A piece of music that repeats. */
export interface Piece {
  /** Beats a minute. */
  tempo: number;
  /** One chord for each bar: its lowest note first, then the others. */
  chords: string[][];
  /** The tune, a bar for each chord. A note has its length in eighths after a colon, and `-` is a rest. */
  tune?: string[];
  tuneOn?: 'horn' | 'bell';
  /** Which steps of the chord a harp or the strings play, an eighth or a sixteenth each. */
  harp?: number[];
  strings?: number[];
  /** Drums, 16 steps to a bar, where a bigger number is a harder hit. */
  drum?: string;
  snare?: string;
  hat?: string;
  /** How loud and how bright the long chords are. */
  pad: number;
  bright: number;
  bass?: string;
}

export type PieceName = 'menu' | 'one' | 'two' | 'three' | 'won' | 'lost';

export const PIECES: Record<PieceName, Piece> = {
  menu: {
    tempo: 74,
    chords: [['D2', 'A3', 'D4', 'F4'], ['Bb1', 'F3', 'D4', 'F4'], ['F2', 'A3', 'C4', 'F4'], ['C2', 'G3', 'C4', 'E4']],
    tune: ['A4:4 F5:4', 'D5:6 -:2', 'C5:4 A4:4', 'G4:6 -:2'],
    tuneOn: 'bell',
    harp: [0, 1, 2, 3, 2, 1, 2, 1],
    pad: 0.8,
    bright: 620,
  },
  one: {
    tempo: 104,
    chords: [
      ['D2', 'A3', 'D4', 'F4'],
      ['D2', 'A3', 'D4', 'F4'],
      ['Bb1', 'Bb3', 'D4', 'F4'],
      ['C2', 'G3', 'C4', 'E4'],
      ['D2', 'A3', 'D4', 'F4'],
      ['F2', 'A3', 'C4', 'F4'],
      ['G2', 'G3', 'B3', 'D4'],
      ['A1', 'A3', 'C#4', 'E4'],
    ],
    tune: ['A4:3 D5:3 E5:2', 'F5:4 E5:2 D5:2', 'D5:3 C5:3 Bb4:2', 'C5:6 G4:2', 'A4:3 D5:3 F5:2', 'A5:4 G5:2 F5:2', 'G5:3 F5:3 D5:2', 'E5:8'],
    tuneOn: 'horn',
    harp: [1, 2, 3, 2, 1, 2, 3, 2],
    drum: '9.....4.7.....3.',
    hat: '..2...2...2...3.',
    bass: '9.....5.7...5...',
    pad: 0.7,
    bright: 900,
  },
  two: {
    tempo: 116,
    chords: [
      ['D2', 'A3', 'D4', 'F4'],
      ['Bb1', 'Bb3', 'D4', 'F4'],
      ['G1', 'G3', 'Bb3', 'D4'],
      ['A1', 'A3', 'C#4', 'E4'],
      ['D2', 'A3', 'D4', 'F4'],
      ['Bb1', 'Bb3', 'D4', 'F4'],
      ['Eb2', 'G3', 'Bb3', 'Eb4'],
      ['A1', 'A3', 'C#4', 'E4'],
    ],
    tune: ['D5:2 D5:1 E5:1 F5:4', 'F5:2 E5:1 D5:1 Bb4:4', 'G4:2 Bb4:2 D5:4', 'C#5:4 E5:4', 'A5:3 G5:1 F5:4', 'D5:3 F5:1 Bb5:4', 'Bb5:2 G5:2 Eb5:4', 'E5:4 C#5:4'],
    tuneOn: 'horn',
    strings: [1, 1, 2, 1, 3, 1, 2, 1, 1, 1, 2, 1, 3, 2, 1, 2],
    drum: '9..5..5.8..5..46',
    snare: '....6.......7..3',
    hat: '3.2.3.2.3.2.3.32',
    bass: '9..6..6.8..6..6.',
    pad: 0.6,
    bright: 1100,
  },
  three: {
    tempo: 132,
    chords: [
      ['D2', 'A3', 'D4', 'F4'],
      ['C2', 'G3', 'C4', 'E4'],
      ['Bb1', 'Bb3', 'D4', 'F4'],
      ['A1', 'A3', 'C#4', 'E4'],
      ['D2', 'A3', 'D4', 'F4'],
      ['F2', 'A3', 'C4', 'F4'],
      ['G1', 'G3', 'Bb3', 'D4'],
      ['A1', 'A3', 'C#4', 'E4'],
    ],
    tune: ['D5:1 D5:1 F5:2 A5:4', 'G5:2 E5:2 C5:4', 'D5:1 D5:1 F5:2 Bb5:4', 'A5:2 G5:2 E5:2 C#5:2', 'D5:1 E5:1 F5:2 D6:4', 'C6:3 A5:1 F5:4', 'Bb5:2 A5:2 G5:2 F5:2', 'E5:4 C#5:4'],
    tuneOn: 'horn',
    strings: [1, 2, 3, 2, 1, 2, 3, 2, 1, 2, 3, 2, 3, 2, 3, 2],
    drum: '9.6.4.8.9.6.8.66',
    snare: '....8..3....8.45',
    hat: '4.3.4.3.4.3.4.43',
    bass: '9.7.9.7.9.7.9.7.',
    pad: 0.75,
    bright: 1500,
  },
  won: {
    tempo: 88,
    chords: [['D2', 'A3', 'D4', 'F#4'], ['G1', 'G3', 'B3', 'D4'], ['A1', 'A3', 'C#4', 'E4'], ['D2', 'A3', 'D4', 'F#4']],
    tune: ['A4:2 D5:2 F#5:4', 'G5:3 F#5:1 D5:4', 'E5:2 F#5:2 A5:4', 'D5:8'],
    tuneOn: 'horn',
    harp: [1, 2, 3, 2, 1, 2, 3, 2],
    drum: '7.......5.......',
    pad: 0.9,
    bright: 1100,
  },
  lost: {
    tempo: 60,
    chords: [['D2', 'A3', 'D4', 'F4'], ['G1', 'G3', 'Bb3', 'D4']],
    tune: ['F4:4 E4:4', 'D4:8'],
    tuneOn: 'bell',
    pad: 0.8,
    bright: 420,
  },
};

const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** The pitch of a note such as `Bb3`, in hertz. */
export function pitchOf(note: string): number {
  const [, letter, sign, octave] = /^([A-G])([#b]?)(\d)$/.exec(note) ?? [];
  if (!letter) throw new Error(`There is no note ${note}`);
  const step = STEPS[letter]! + (sign === '#' ? 1 : sign === 'b' ? -1 : 0) + 12 * (Number(octave) + 1);
  return 440 * 2 ** ((step - 69) / 12);
}

/** The notes of one bar of a tune, with where they start and how long they last, in eighths. */
export function readBar(bar: string): { pitch: number; at: number; length: number }[] {
  let at = 0;
  return bar.split(' ').flatMap((word) => {
    const [note, length] = word.split(':') as [string, string];
    const start = at;
    at += Number(length);
    return note === '-' ? [] : [{ pitch: pitchOf(note), at: start, length: Number(length) }];
  });
}
