import { Controls } from './input/controls';
import { connectMouseSpeed } from './input/mouse-speed';
import { capturePointer } from './input/pointer';
import { createSoloFight } from './sim/fight';
import { STEP } from './tuning';
import { Display, find, type ScreenName } from './view/display';
import { SceneView } from './view/scene';

/** How long the end of a fight stays in view before the results, in seconds. */
const RESULTS_AFTER = { won: 3, lost: 1.5 };

const canvas = find<HTMLCanvasElement>('game');
let fight = createSoloFight();
const scene = new SceneView(canvas, fight);
const display = new Display();
const controls = new Controls();

let playing = false;
let overFor = 0;

const facePlayer = () => controls.face(fight.players[0]!.facing);

async function play(): Promise<void> {
  // Without the capture the game still works, but the mouse can run out of room.
  const captured = await capturePointer(canvas);
  if (fight.outcome !== 'fighting') {
    fight = createSoloFight();
    scene.show(fight);
    facePlayer();
    overFor = 0;
  }
  find('no-capture').hidden = captured;
  display.hideScreen();
  controls.listen(true);
  playing = true;
}

function stop(screen: ScreenName): void {
  if (!playing) return;
  playing = false;
  controls.listen(false);
  if (document.pointerLockElement) document.exitPointerLock();
  display.showScreen(screen, fight);
}

display.onPlay(play);
connectMouseSpeed(find('mouse-speed'), controls);
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement) stop('paused');
});
addEventListener('blur', () => stop('paused'));
addEventListener('keydown', (event) => {
  // With the mouse captured, the browser handles Esc itself.
  if (event.code === 'Escape') stop('paused');
});

let lastFrame = performance.now();
let unplayed = 0;

function frame(now: number): void {
  // A long stall is dropped rather than played back at speed.
  const elapsed = Math.min(now - lastFrame, 100) / 1000;
  lastFrame = now;
  if (playing) unplayed += elapsed;

  while (unplayed >= STEP) {
    unplayed -= STEP;
    scene.beforeStep();
    fight.step([controls.read()]);
    controls.endStep();
    for (const event of fight.events) {
      if (event.type === 'returned') facePlayer();
      scene.react(event);
      display.react(event);
    }
  }

  scene.draw(unplayed / STEP, controls.look, display.menuWidth, elapsed);
  display.draw(fight);

  if (playing && fight.outcome !== 'fighting') {
    overFor += elapsed;
    if (overFor >= RESULTS_AFTER[fight.outcome]) stop(fight.outcome);
  }
  requestAnimationFrame(frame);
}

facePlayer();
display.showScreen('start', fight);
requestAnimationFrame(frame);
