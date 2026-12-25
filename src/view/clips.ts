import { Quaternion, Vector3 } from 'three';
import { clamp01 } from '../math';

export type People = typeof import('../assets/people');
export type ClipName = keyof People['CLIPS'];

/** How all the bones of a person are turned, each as seen from the bone it hangs from, and where the hips are. */
export class Pose {
  readonly turns: Quaternion[];
  readonly hips = new Vector3();

  constructor(bones: number) {
    this.turns = Array.from({ length: bones }, () => new Quaternion());
  }

  copy(from: Pose): this {
    this.hips.copy(from.hips);
    this.turns.forEach((turn, bone) => turn.copy(from.turns[bone]!));
    return this;
  }
}

interface Clip {
  length: number;
  frames: number;
  /** Where the numbers of each bone begin, and whether there is more than one frame of them. */
  tracks: { at: number; moves: boolean }[];
  turns: Int16Array;
  hips: Float32Array;
}

/** The numbers that belong to the clips and the body. */
export function unpack({ DATA }: Pick<People, 'DATA'>): ArrayBuffer {
  return Uint8Array.from(atob(DATA), (letter) => letter.charCodeAt(0)).buffer;
}

/** Recorded movements, which can be looked up at any moment. */
export class Clips {
  private readonly clips = new Map<ClipName, Clip>();

  constructor({ CLIPS }: Pick<People, 'CLIPS'>, data: ArrayBuffer) {
    for (const [name, { length, frames, moving, turns, hips }] of Object.entries(CLIPS)) {
      let at = 0;
      const tracks = [...moving].map((one) => {
        const track = { at, moves: one === '1' };
        at += 4 * (track.moves ? frames : 1);
        return track;
      });
      this.clips.set(name as ClipName, {
        length,
        frames,
        tracks,
        turns: new Int16Array(data, turns, at),
        hips: new Float32Array(data, hips, 3 * frames),
      });
    }
  }

  /** In seconds. */
  lengthOf(name: ClipName): number {
    return this.clips.get(name)!.length;
  }

  /** Puts a pose into what a clip shows `time` seconds after its start. Before and after it, that is its first and its last frame. */
  read(name: ClipName, time: number, into: Pose): Pose {
    const { length, frames, tracks, turns, hips } = this.clips.get(name)!;
    const along = clamp01(time / length) * (frames - 1);
    const frame = Math.min(frames - 2, Math.floor(along));
    const portion = along - frame;
    tracks.forEach(({ at, moves }, bone) => {
      const turn = into.turns[bone]!;
      const from = at + (moves ? 4 * frame : 0);
      const part = (i: number) => {
        const one = turns[from + i]!;
        return moves ? one + (turns[from + 4 + i]! - one) * portion : one;
      };
      turn.set(part(0), part(1), part(2), part(3)).normalize();
    });
    const part = (i: number) => hips[3 * frame + i]! + (hips[3 * frame + 3 + i]! - hips[3 * frame + i]!) * portion;
    into.hips.set(part(0), part(1), part(2));
    return into;
  }

  /** The same for a clip that starts over at its end. */
  loop(name: ClipName, time: number, into: Pose): Pose {
    const { length } = this.clips.get(name)!;
    return this.read(name, ((time % length) + length) % length, into);
  }
}
