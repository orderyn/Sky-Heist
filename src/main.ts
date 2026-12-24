import { Gamepads } from './input/gamepads';
import { Keyboard, LEFT_SIDE, RIGHT_SIDE } from './input/keyboard';
import { mergeActions } from './input/merge';
import { createMovementWorld, respawn } from './sim/world';
import { STEP } from './tuning';
import { Readout } from './view/readout';
import { SceneView } from './view/scene';

const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const world = createMovementWorld();
const player = world.players[0]!;
const view = new SceneView(find<HTMLCanvasElement>('game'), world);
const readout = new Readout(find('readout'), player);
const keyboard = new Keyboard(window);
const gamepads = new Gamepads();

let paused = false;
const setPaused = (value: boolean) => {
  paused = value;
  find('paused').hidden = !value;
};
addEventListener('blur', () => setPaused(true));
addEventListener('focus', () => setPaused(false));
addEventListener('gamepaddisconnected', () => setPaused(true));
addEventListener('gamepadconnected', () => setPaused(false));
addEventListener('pointerdown', () => setPaused(false));
addEventListener('keydown', (event) => {
  if (event.repeat || event.ctrlKey || event.metaKey) return;
  setPaused(false);
  // Test switches for tuning. Both go away once the crown is in the game.
  if (event.code === 'KeyC') player.wearsCrown = !player.wearsCrown;
  if (event.code === 'KeyR') world.players.forEach(respawn);
});

let lastFrame = performance.now();
let unplayed = 0;

function frame(now: number): void {
  // A long stall is dropped rather than played back at speed.
  if (!paused) unplayed += Math.min(now - lastFrame, 100) / 1000;
  lastFrame = now;
  gamepads.poll();

  while (unplayed >= STEP) {
    unplayed -= STEP;
    view.beforeStep();
    world.step([
      mergeActions([keyboard.read(LEFT_SIDE), keyboard.read(RIGHT_SIDE), gamepads.read(0)]),
    ]);
    readout.afterStep();
    keyboard.endStep();
    gamepads.endStep();
  }

  view.draw(unplayed / STEP);
  readout.draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
