import type { Button, Controls } from './controls';

/** A stick pushed less than this far counts as let go, as a share of the whole way. */
const DEAD = 0.14;
/** A finger that presses a button may slip this far before it turns the view, in pixels. */
const SLIP = 9;
/** The left part of the window is for the stick, as a share of its width. */
const STICK_PART = 0.42;

/** After the view was turned by hand, it stays that way for this long, in ms. */
const REST = 500;

/** Otherwise, a long press opens a menu, two taps zoom in, and every tap is also a mouse click. */
const only = (event: Event) => {
  if (event.cancelable) event.preventDefault();
};

/** What one finger is doing. */
interface Finger {
  does: 'steer' | 'turn' | 'press';
  /** Where it went down, and where it was last. */
  from: { x: number; y: number };
  last: { x: number; y: number };
  button?: HTMLElement;
  turns: boolean;
}

/**
 * How far a stick is pushed, up to 1 in any direction, with `reach` as the
 * whole way in pixels.
 */
export function pushOf(right: number, down: number, reach: number): { aside: number; ahead: number } {
  const far = Math.hypot(right, down) / reach;
  if (far < DEAD) return { aside: 0, ahead: 0 };
  // From the edge of the dead part on, it grows from 0, so that slow steps are possible.
  const strength = Math.min(1, (far - DEAD) / (1 - DEAD)) / far;
  return { aside: (right / reach) * strength, ahead: (-down / reach) * strength };
}

/**
 * Plays with the fingers: the left thumb steers, wherever it goes down on the
 * left side, and anything else that slides turns the view, also from a button
 * that is being held.
 */
export class TouchPad {
  private readonly fingers = new Map<number, Finger>();
  private turnedAt = -Infinity;

  constructor(
    pad: HTMLElement,
    private readonly stick: HTMLElement,
    private readonly controls: Controls,
  ) {
    pad.addEventListener('touchstart', only, { passive: false });
    pad.addEventListener('pointerdown', (event) => this.down(event));
    addEventListener('pointermove', (event) => this.move(event));
    for (const end of ['pointerup', 'pointercancel']) addEventListener(end, (event) => this.up((event as PointerEvent).pointerId));
  }

  /** Whether a finger is turning the view, or just did. */
  get isTurning(): boolean {
    return performance.now() - this.turnedAt < REST;
  }

  /** Lets go of everything. */
  reset(): void {
    for (const id of [...this.fingers.keys()]) this.up(id);
  }

  private down(event: PointerEvent): void {
    if (event.pointerType === 'mouse') return;
    event.preventDefault();
    const at = { x: event.clientX, y: event.clientY };
    const button = (event.target as Element).closest<HTMLElement>('[data-button]') ?? undefined;
    const isSteering = [...this.fingers.values()].some(({ does }) => does === 'steer');
    const does = button ? 'press' : at.x < innerWidth * STICK_PART && !isSteering ? 'steer' : 'turn';
    this.fingers.set(event.pointerId, { does, from: at, last: at, turns: does === 'turn', ...(button && { button }) });
    if (button) {
      button.classList.add('down');
      this.controls.push(button.dataset.button as Button);
    }
    if (does === 'steer') this.showStick(at, 0, 0);
  }

  private move({ pointerId, clientX, clientY }: PointerEvent): void {
    const finger = this.fingers.get(pointerId);
    if (!finger) return;
    const { does, from, last } = finger;
    if (does === 'steer') {
      const reach = this.stick.offsetWidth / 2;
      const [right, down] = [clientX - from.x, clientY - from.y];
      const { aside, ahead } = pushOf(right, down, reach);
      this.controls.steer(aside, ahead);
      const fit = Math.min(1, reach / Math.max(1, Math.hypot(right, down)));
      this.showStick(from, right * fit, down * fit);
      return;
    }
    if (!finger.turns) {
      if (Math.hypot(clientX - from.x, clientY - from.y) < SLIP) return;
      finger.turns = true;
    } else {
      this.controls.drag(clientX - last.x, clientY - last.y);
      this.turnedAt = performance.now();
    }
    finger.last = { x: clientX, y: clientY };
  }

  private up(id: number): void {
    const finger = this.fingers.get(id);
    if (!finger) return;
    this.fingers.delete(id);
    if (finger.does === 'steer') {
      this.controls.steer(0, 0);
      this.stick.removeAttribute('style');
      this.stick.classList.remove('down');
    }
    const { button } = finger;
    if (!button) return;
    // Another finger may still hold it.
    if ([...this.fingers.values()].some((one) => one.button === button)) return;
    button.classList.remove('down');
    this.controls.letGo(button.dataset.button as Button);
  }

  private showStick(at: { x: number; y: number }, right: number, down: number): void {
    const { stick } = this;
    stick.classList.add('down');
    Object.assign(stick.style, { left: `${at.x}px`, top: `${at.y}px`, bottom: 'auto', translate: '-50% -50%' });
    stick.style.setProperty('--right', `${right}px`);
    stick.style.setProperty('--down', `${down}px`);
  }
}

/** Calls back when a finger taps `element`, also while other fingers are down, which a click does not. */
export function onTap(element: HTMLElement, act: () => void): void {
  element.addEventListener('touchstart', only, { passive: false });
  element.addEventListener('pointerup', ({ pointerType, clientX, clientY }) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    const isOn = clientX >= left && clientX <= right && clientY >= top && clientY <= bottom;
    if (pointerType !== 'mouse' && isOn) act();
  });
}
