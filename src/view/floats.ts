import type { Place } from '../math';
import { find } from './dom';
import type { Spot } from './scene';

/** Gives the place on screen that is `height` metres above somewhere. */
type SpotOf = (at: Place, height?: number) => Spot;

/** What a sign that flies up looks like: ordinary damage, a lot of it, or experience. */
export type FloatKind = 'hit' | 'strong' | 'learned';

interface Float {
  sign: HTMLElement;
  at: Place;
  height: number;
  lift: number;
  /** How far it is moved aside, in pixels. */
  aside: number;
  until: number;
}

/** How long each kind lasts, in ms. The styles say the same. */
const LASTS: Record<FloatKind, number> = { hit: 900, strong: 1300, learned: 2050 };
/** How far each kind starts above the place, in pixels, so that they do not hide each other. */
const LIFT: Record<FloatKind, number> = { hit: 0, strong: 26, learned: 30 };
/** Signs that come one after another go to these places beside each other, in pixels, so that all of them can be read. */
const ASIDE = [0, 34, -30, 16, -46, 48, -14];
/** With more than this many, the oldest ones go. */
const MOST = 40;

/** Harder hits have larger numbers, but not so large that they hide the fight. */
export const sizeOf = (damage: number) => Math.round(Math.min(58, Math.max(19, 8 + 5 * Math.log2(Math.max(1, damage)))));

/** Small signs that fly up from a place in the world and stay over it when the view turns. */
export class Floats {
  private readonly root = find('floats');
  private floats: Float[] = [];
  private count = 0;

  add(kind: FloatKind, text: string, at: Place, height: number, size: number): void {
    const sign = document.createElement('p');
    const words = document.createElement('span');
    words.textContent = text;
    sign.className = kind;
    sign.style.setProperty('--size', String(size));
    sign.append(words);
    this.root.append(sign);
    const aside = kind === 'learned' ? 0 : ASIDE[this.count++ % ASIDE.length]!;
    this.floats.push({ sign, at: { ...at }, height, lift: LIFT[kind], aside, until: performance.now() + LASTS[kind] });
    if (this.floats.length > MOST) this.floats.shift()!.sign.remove();
  }

  draw(spotOf: SpotOf): void {
    const now = performance.now();
    this.floats = this.floats.filter(({ sign, at, height, lift, aside, until }) => {
      if (now >= until) {
        sign.remove();
        return false;
      }
      const { x, y, inView } = spotOf(at, height);
      sign.hidden = !inView;
      if (inView) sign.style.translate = `calc(${x + aside}px - 50%) calc(${y - lift}px - 100%)`;
      return true;
    });
  }
}
