import type { Actions } from '../sim/player';

/** Button numbers in the browser's standard gamepad layout. */
const BUTTONS = { jump: 0, shove: 2, dash: 7 } as const;
type Button = keyof typeof BUTTONS;

const DEAD_ZONE = 0.2;

export class Gamepads {
  private readonly held = new Map<string, boolean>();
  private readonly pressed = new Set<string>();

  /** Call once per frame. Browsers only report gamepads when asked. */
  poll(): void {
    for (const pad of navigator.getGamepads()) {
      if (!pad) continue;
      for (const button of Object.keys(BUTTONS) as Button[]) {
        const id = `${pad.index}:${button}`;
        const down = pad.buttons[BUTTONS[button]]?.pressed ?? false;
        if (down && !this.held.get(id)) this.pressed.add(id);
        this.held.set(id, down);
      }
    }
  }

  read(index: number): Actions {
    const pad = navigator.getGamepads()[index];
    return {
      move: pad ? readStick(pad.axes[0] ?? 0, pad.axes[1] ?? 0) : { x: 0, z: 0 },
      jump: this.pressed.has(`${index}:jump`),
      dash: this.pressed.has(`${index}:dash`),
      shove: this.pressed.has(`${index}:shove`),
    };
  }

  /** Call after each simulation step that used `read`. */
  endStep(): void {
    this.pressed.clear();
  }
}

/** Ignores a resting stick, then ramps up from zero so slow movement is possible. */
function readStick(x: number, y: number): Actions['move'] {
  const length = Math.hypot(x, y);
  if (length < DEAD_ZONE) return { x: 0, z: 0 };
  const strength = Math.min(1, (length - DEAD_ZONE) / (1 - DEAD_ZONE));
  return { x: (x / length) * strength, z: (y / length) * strength };
}
