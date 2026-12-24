import type { Actions } from '../sim/player';

/** Physical key positions, so the layout works on any keyboard language. */
export interface KeyBindings {
  up: string;
  down: string;
  left: string;
  right: string;
  jump: string;
  dash: string;
  shove: string;
}

export const LEFT_SIDE: KeyBindings = {
  up: 'KeyW',
  down: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  jump: 'Space',
  dash: 'KeyF',
  shove: 'KeyG',
};

export const RIGHT_SIDE: KeyBindings = {
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  jump: 'Slash',
  dash: 'Period',
  shove: 'Comma',
};

export class Keyboard {
  private readonly held = new Set<string>();
  /** Keys that went down since the last simulation step, so quick taps are never lost. */
  private readonly pressed = new Set<string>();

  constructor(target: Window) {
    const bound = new Set([...Object.values(LEFT_SIDE), ...Object.values(RIGHT_SIDE)]);
    target.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      // Stops Space and the arrows scrolling, and / opening quick find.
      if (bound.has(event.code)) event.preventDefault();
      if (event.repeat) return;
      this.held.add(event.code);
      this.pressed.add(event.code);
    });
    target.addEventListener('keyup', (event) => this.held.delete(event.code));
    target.addEventListener('blur', () => {
      this.held.clear();
      this.pressed.clear();
    });
  }

  read(keys: KeyBindings): Actions {
    const axis = (negative: string, positive: string) =>
      Number(this.held.has(positive)) - Number(this.held.has(negative));
    return {
      move: { x: axis(keys.left, keys.right), z: axis(keys.up, keys.down) },
      jump: this.pressed.has(keys.jump),
      dash: this.pressed.has(keys.dash),
      shove: this.pressed.has(keys.shove),
    };
  }

  /** Call after each simulation step that used `read`. */
  endStep(): void {
    this.pressed.clear();
  }
}
