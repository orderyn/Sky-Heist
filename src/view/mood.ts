import { Color, type ColorRepresentation } from 'three';
import type { Boss } from '../sim/bosses';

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
  /** Things this far away are lost in the haze, in metres. */
  far: number;
}

type Name = { [K in keyof Mood]: Mood[K] extends Color ? K : never }[keyof Mood];
type Paints = Record<Name, ColorRepresentation> & Pick<Mood, 'bright' | 'soft' | 'stars'> & Partial<Pick<Mood, 'far'>>;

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
  return { far: 330, ...paints, ...colors } as Mood;
};

/** The sky over each boss, phase by phase. */
const SKIES: Record<Boss, Mood[]> = {
  // A clear morning, a storm that gathers, and a burning evening.
  warden: [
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
  ],
  // A dusty noon, smoke, and a night that is lit from below.
  ember: [
    mood({
      top: 0x5c86b4, middle: 0xd9b78f, horizon: 0xffe3ae, haze: 0xe9c89d, below: 0xc48f66, glow: 0xffd890,
      cloudTop: 0xfff0d8, cloudFoot: 0xcc9f7c, sun: 0xffe2b4, fromAbove: 0xffe8d0, fromBelow: 0x9a6e4e, aura: 0xff8a2a,
      bright: 2.75, soft: 1.5, stars: 0,
    }),
    mood({
      top: 0x4a3a48, middle: 0x9c5a4a, horizon: 0xffa860, haze: 0xb8785c, below: 0x6d4038, glow: 0xff9040,
      cloudTop: 0xe89a70, cloudFoot: 0x5a3a3e, sun: 0xffcf98, fromAbove: 0xe8cdc4, fromBelow: 0x8c5a44, aura: 0xff6a1a,
      bright: 2.7, soft: 1.5, stars: 0.1,
    }),
    mood({
      top: 0x100d1e, middle: 0x3c1a24, horizon: 0xb23a1c, haze: 0x66332f, below: 0x5a2018, glow: 0xff5a20,
      cloudTop: 0xa84a30, cloudFoot: 0x2a1620, sun: 0xffb888, fromAbove: 0xc9b4c2, fromBelow: 0x9a5038, aura: 0xff3a10,
      bright: 2.6, soft: 1.65, stars: 1,
    }),
  ],
  // High clouds, dark ones, and a night full of lightning.
  storm: [
    mood({
      top: 0x3a6a80, middle: 0x7fa9b4, horizon: 0xd9e8e4, haze: 0xb2cbd0, below: 0x86a7b2, glow: 0xe8f4e8,
      cloudTop: 0xe6eeee, cloudFoot: 0x7e98a4, sun: 0xf4f2e0, fromAbove: 0xdceef2, fromBelow: 0x7c7c70, aura: 0x66ffe0,
      bright: 2.6, soft: 1.55, stars: 0,
    }),
    mood({
      top: 0x22364e, middle: 0x4e6a86, horizon: 0xa9c4cc, haze: 0x7d96a6, below: 0x465c72, glow: 0xcfe6ff,
      cloudTop: 0x9eb2c0, cloudFoot: 0x3a4a5e, sun: 0xdfeaff, fromAbove: 0xc8dcf2, fromBelow: 0x6a7076, aura: 0x7fb8ff,
      bright: 2.55, soft: 1.65, stars: 0,
    }),
    mood({
      top: 0x0c1030, middle: 0x2a2a66, horizon: 0x7a7ae0, haze: 0x4c4c8e, below: 0x24244e, glow: 0xb8a8ff,
      cloudTop: 0x7c74c0, cloudFoot: 0x201f48, sun: 0xd4d8ff, fromAbove: 0xbcc4f4, fromBelow: 0x6a6688, aura: 0xb48cff,
      bright: 2.55, soft: 1.75, stars: 0.8,
    }),
  ],
};

/** The light after the Warden has fallen. */
const VICTORY = mood({
  top: 0x3f8ed0, middle: 0x9fd0ee, horizon: 0xfff2cf, haze: 0xe8e6d2, below: 0xc6dbe0, glow: 0xffe08a,
  cloudTop: 0xfffaf0, cloudFoot: 0xcfd4da, sun: 0xffedc4, fromAbove: 0xf2f4ff, fromBelow: 0xa08d6c, aura: 0x33434c,
  bright: 2.9, soft: 1.6, stars: 0,
});

/** A bright day out in the world, far from any boss. */
const MEADOW = mood({
  top: 0x1f78cc, middle: 0x5fb4ea, horizon: 0xd8f0fb, haze: 0xb7dcf0, below: 0x9ccbe6, glow: 0xfff4cc,
  cloudTop: 0xffffff, cloudFoot: 0xbdd8ea, sun: 0xfff0cf, fromAbove: 0xd8ecff, fromBelow: 0x8c9a5c, aura: 0x58e0ff,
  bright: 3, soft: 1.55, stars: 0, far: 470,
});

/** The mood of the moment. It moves on slowly. */
export class Moods {
  readonly now: Mood = mood(SKIES.warden[0]!);
  /** How far the fight was a frame ago. The victory comes after the last phase. */
  private stage = 0;
  private boss: Boss | undefined = 'warden';

  /** Moves toward the mood of the fight, or right to the first one when the fight begins anew. Without a boss, it is that of the meadows. */
  update(boss: Boss | undefined, phase: number, beaten: boolean, elapsed: number): Mood {
    const sky = boss ? SKIES[boss] : [MEADOW];
    const stage = !boss ? 0 : beaten ? sky.length : phase;
    const isNew = boss === this.boss && stage < this.stage;
    const portion = isNew ? 1 : 1 - Math.exp(-1.1 * elapsed);
    this.stage = stage;
    this.boss = boss;
    const to = sky[stage] ?? VICTORY;
    const { now } = this;
    for (const name of NAMES) now[name].lerp(to[name], portion);
    for (const name of ['bright', 'soft', 'stars', 'far'] as const) now[name] += (to[name] - now[name]) * portion;
    return now;
  }
}
