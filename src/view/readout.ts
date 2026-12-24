import type { Player } from '../sim/player';
import { tuning } from '../tuning';

/** The tuning panel: live numbers for the controlled player. */
export class Readout {
  private takeoff: { x: number; z: number } | undefined;
  private lastJump = 0;

  constructor(
    private readonly element: HTMLElement,
    private readonly player: Player,
  ) {}

  /** Call after each simulation step. */
  afterStep(): void {
    const { grounded, position, velocity, respawnLeft } = this.player;
    if (respawnLeft > 0) {
      this.takeoff = undefined;
    } else if (!grounded) {
      this.takeoff ??= {
        x: position.x - velocity.x / tuning.stepsPerSecond,
        z: position.z - velocity.z / tuning.stepsPerSecond,
      };
    } else if (this.takeoff) {
      this.lastJump = Math.hypot(position.x - this.takeoff.x, position.z - this.takeoff.z);
      this.takeoff = undefined;
    }
  }

  draw(): void {
    const { velocity, dashCooldown, shoveCooldown, wearsCrown, respawnLeft } = this.player;
    const wait = (left: number) =>
      left === 0 ? 'ready' : `${(left / tuning.stepsPerSecond).toFixed(1)} s`;
    const rows = [
      ['Speed', `${Math.hypot(velocity.x, velocity.z).toFixed(1)} m/s`],
      ['Last jump', `${this.lastJump.toFixed(1)} m`],
      ['Dash', wait(dashCooldown)],
      ['Shove', wait(shoveCooldown)],
      ['Crown', wearsCrown ? 'on' : 'off'],
      ['Respawn', respawnLeft === 0 ? '-' : wait(respawnLeft)],
    ];
    this.element.textContent = rows.map(([name, value]) => `${name!.padEnd(10)}${value}`).join('\n');
  }
}
