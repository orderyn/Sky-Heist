import { mixAngle } from '../math';
import type { Point } from '../sim/arena';
import type { Actions } from '../sim/player';
import { radians, tuning } from '../tuning';
import type { Look } from '../view/camera';
import { aimDistance } from './aim';
import { device } from './device';

export type Button =
  | 'forward'
  | 'back'
  | 'left'
  | 'right'
  | 'jump'
  | 'dash'
  | 'attack'
  | 'skill'
  | 'second'
  | 'firstSpecial'
  | 'secondSpecial'
  | 'parry';

/** Keys go by their place on the keyboard, so the layout works in any language. */
const BUTTONS: Record<string, Button> = {
  KeyW: 'forward',
  KeyS: 'back',
  KeyA: 'left',
  KeyD: 'right',
  Space: 'jump',
  KeyE: 'skill',
  KeyR: 'second',
  KeyF: 'firstSpecial',
  KeyG: 'secondSpecial',
  ShiftLeft: 'dash',
  ShiftRight: 'dash',
  Mouse0: 'attack',
  Mouse2: 'parry',
};

/** One player's mouse and keyboard, or their fingers. */
export class Controls {
  readonly look: Look = { turn: 0, tilt: radians(tuning.camera.tilt) };
  /** How fast the mouse or a finger turns the view, where 1 is the normal speed. */
  speed = 1;

  private listening = false;
  private readonly held = new Set<Button>();
  /** Buttons that went down since the last simulation step, so quick taps are never lost. */
  private readonly pressed = new Set<Button>();
  /** How far the stick on a touchscreen is pushed, up to 1 in any direction. */
  private stick = { aside: 0, ahead: 0 };

  constructor() {
    addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (this.press(event.code, event.repeat)) event.preventDefault();
    });
    addEventListener('keyup', (event) => this.release(event.code));
    // Mouse events rather than pointer events, which leave out a second button.
    addEventListener('mousedown', (event) => {
      // Browsers also send these for a tap.
      if (!device.byTouch && this.press(`Mouse${event.button}`)) event.preventDefault();
    });
    addEventListener('mouseup', (event) => this.release(`Mouse${event.button}`));
    addEventListener('contextmenu', (event) => {
      if (this.listening) event.preventDefault();
    });
    addEventListener('mousemove', (event) => {
      if (!device.byTouch) this.turn(event.movementX, event.movementY, tuning.camera.turnPerPixel);
    });
  }

  /** Starts or stops taking input. Menus need the keys to work as usual. */
  listen(listening: boolean): void {
    this.listening = listening;
    this.held.clear();
    this.pressed.clear();
    this.stick = { aside: 0, ahead: 0 };
  }

  /** A finger goes down on a button. */
  push(button: Button): void {
    if (!this.listening) return;
    this.held.add(button);
    this.pressed.add(button);
  }

  letGo(button: Button): void {
    this.held.delete(button);
  }

  /** The stick moves, up to 1 in any direction. */
  steer(aside: number, ahead: number): void {
    if (this.listening) this.stick = { aside, ahead };
  }

  /** A finger slides over the view, by this many pixels. */
  drag(right: number, down: number): void {
    this.turn(right, down, tuning.touch.turnPerPixel);
  }

  get isAttacking(): boolean {
    return this.held.has('attack');
  }

  /** Points the view along `direction`, at its normal tilt. */
  face(direction: Point): void {
    this.look.turn = Math.atan2(direction.z, direction.x);
    this.look.tilt = radians(tuning.camera.tilt);
  }

  /** Turns the view toward `direction`, over about a second at the usual `rate`. */
  easeTo(direction: Point, elapsed: number, rate = 4): void {
    const turn = Math.atan2(direction.z, direction.x);
    this.look.turn = mixAngle(this.look.turn, turn, 1 - Math.exp(-rate * elapsed));
  }

  read(): Actions {
    const { held, pressed, stick } = this;
    const aim = { x: Math.cos(this.look.turn), z: Math.sin(this.look.turn) };
    const ahead = Number(held.has('forward')) - Number(held.has('back')) + stick.ahead;
    const aside = Number(held.has('right')) - Number(held.has('left')) + stick.aside;
    return {
      move: { x: aim.x * ahead - aim.z * aside, z: aim.z * ahead + aim.x * aside },
      aim,
      aimDistance: aimDistance(this.look.tilt),
      attack: held.has('attack') || pressed.has('attack'),
      skill: pressed.has('skill'),
      second: pressed.has('second'),
      special: pressed.has('firstSpecial') ? 0 : pressed.has('secondSpecial') ? 1 : undefined,
      parry: pressed.has('parry'),
      jump: pressed.has('jump'),
      dash: pressed.has('dash'),
      ...(device.byTouch && { helped: true }),
    };
  }

  /** Call after each simulation step that used `read`. */
  endStep(): void {
    this.pressed.clear();
  }

  private press(code: string, repeat = false): boolean {
    const button = BUTTONS[code];
    if (!this.listening || !button) return false;
    if (!repeat) {
      this.held.add(button);
      this.pressed.add(button);
    }
    return true;
  }

  private release(code: string): void {
    const button = BUTTONS[code];
    if (button) this.held.delete(button);
  }

  private turn(right: number, down: number, turnPerPixel: number): void {
    if (!this.listening) return;
    const { minTilt, maxTilt } = tuning.camera;
    const perPixel = radians(turnPerPixel) * this.speed;
    this.look.turn += right * perPixel;
    this.look.tilt = Math.max(
      radians(minTilt),
      Math.min(radians(maxTilt), this.look.tilt + down * perPixel),
    );
  }
}
