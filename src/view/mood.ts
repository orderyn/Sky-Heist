import { Color, type ColorRepresentation } from 'three';

/** The colors of the sky and the light, which change with each phase of the fight. */
export interface Mood {
  /** From straight up, down to the horizon, and on to the clouds below. Far things fade into `haze`. */
  top: Color;
  middle: Color;
  horizon: Color;
  haze: Color;
  below: Color;
  glow: Color;
  cloudTop: Color;
  cloudFoot: Color;
  sun: Color;
  fromAbove: Color;
  fromBelow: Color;
  /** What glows on the Warden. */
  aura: Color;
  /** How strong the sunlight and the light of the sky are, and how many stars show. */
  bright: number;
  soft: number;
  stars: number;
}

type Name = { [K in keyof Mood]: Mood[K] extends Color ? K : never }[keyof Mood];
type Paints = Record<Name, ColorRepresentation> & Pick<Mood, 'bright' | 'soft' | 'stars'>;

const NAMES = [
  'top',
  'middle',
  'horizon',
  'haze',
  'below',
  'glow',
  'cloudTop',
  'cloudFoot',
  'sun',
  'fromAbove',
  'fromBelow',
  'aura',
] as const satisfies Name[];

const mood = (paints: Paints): Mood => {
  const colors = Object.fromEntries(NAMES.map((name) => [name, new Color(paints[name])]));
  return { ...paints, ...colors } as Mood;
};

/** A clear morning, a storm that gathers, and a burning evening. */
const PHASES: Mood[] = [
  mood({
    top: 0x2f7fc4, middle: 0x6fb9e6, horizon: 0xe9f6fb, haze: 0xcbe5f2, below: 0xa9d2e8, glow: 0xfff0c2,
    cloudTop: 0xffffff, cloudFoot: 0xb4d3e6, sun: 0xfff1d6, fromAbove: 0xe2f2ff, fromBelow: 0x93826a, aura: 0x58e0ff,
    bright: 2.75, soft: 1.5, stars: 0,
  }),
  mood({
    top: 0x3c4a8c, middle: 0x8a7fbd, horizon: 0xf6cfa4, haze: 0xc9b4c6, below: 0x9a8fb4, glow: 0xffc27a,
    cloudTop: 0xffe3c4, cloudFoot: 0x8a7ea8, sun: 0xffe0ae, fromAbove: 0xdcd6fa, fromBelow: 0x92796a, aura: 0xbd8cff,
    bright: 2.7, soft: 1.5, stars: 0.15,
  }),
  mood({
    top: 0x1a1a45, middle: 0x6b2f63, horizon: 0xff9150, haze: 0xb0607a, below: 0x5c2f55, glow: 0xff7a3a,
    cloudTop: 0xff9a68, cloudFoot: 0x4d2a55, sun: 0xffc792, fromAbove: 0xd9c2ea, fromBelow: 0x8a6262, aura: 0xff4d33,
    bright: 2.75, soft: 1.55, stars: 1,
  }),
];

/** The light after the Warden has fallen. */
const VICTORY = mood({
  top: 0x3f8ed0, middle: 0x9fd0ee, horizon: 0xfff2cf, haze: 0xe8e6d2, below: 0xc6dbe0, glow: 0xffe08a,
  cloudTop: 0xfffaf0, cloudFoot: 0xcfd4da, sun: 0xffedc4, fromAbove: 0xf2f4ff, fromBelow: 0xa08d6c, aura: 0x33434c,
  bright: 2.9, soft: 1.6, stars: 0,
});

/** The mood of the moment. It moves on slowly. */
export class Moods {
  readonly now: Mood = mood(PHASES[0]!);
  /** How far the fight was a frame ago. The victory comes after the last phase. */
  private stage = 0;

  /** Moves toward the mood of the fight, or right back to the first one when a new fight begins. */
  update(phase: number, beaten: boolean, elapsed: number): Mood {
    const stage = beaten ? PHASES.length : phase;
    const portion = stage < this.stage ? 1 : 1 - Math.exp(-1.1 * elapsed);
    this.stage = stage;
    const to = PHASES[stage] ?? VICTORY;
    const { now } = this;
    for (const name of NAMES) now[name].lerp(to[name], portion);
    for (const name of ['bright', 'soft', 'stars'] as const) now[name] += (to[name] - now[name]) * portion;
    return now;
  }
}
