/** Sharper than this costs more than it shows on a laptop's own graphics. */
const LEVELS = [1.5, 1.25, 1, 0.8, 0.65];
/** How many frames to look at before a change, and how long one may take, in seconds. */
const FRAMES = 90;
const SLOW = 1 / 50;
/** A change that makes less difference than this was not worth it. */
const WORTH_IT = 0.92;

/**
 * Decides how many pixels to draw for each one in the page. It starts as sharp
 * as the screen, and draws fewer when the frames take too long.
 */
export class Sharpness {
  private readonly levels: number[];
  private level = 0;
  private frames: number[] = [];
  /** How long a frame took before the last change. */
  private before: number | undefined;
  private isSettled = false;

  constructor(screen: number) {
    this.levels = [Math.min(screen, LEVELS[0]!), ...LEVELS.filter((level) => level < Math.min(screen, LEVELS[0]!))];
  }

  get ratio(): number {
    return this.levels[this.level]!;
  }

  /** Call for every frame with how long the last one took, in seconds. Says whether `ratio` has changed. */
  look(elapsed: number): boolean {
    if (this.isSettled || elapsed === 0) return false;
    this.frames.push(elapsed);
    if (this.frames.length < FRAMES) return false;
    const { before } = this;
    const usual = this.frames.sort((a, b) => a - b)[FRAMES >> 1]!;
    this.frames = [];
    // Something else holds the frames up, so the picture may as well be sharp.
    if (before !== undefined && usual > before * WORTH_IT) {
      this.isSettled = true;
      this.level -= 1;
      return true;
    }
    this.before = undefined;
    if (usual < SLOW || this.level === this.levels.length - 1) return false;
    this.before = usual;
    this.level += 1;
    return true;
  }
}
