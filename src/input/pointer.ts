/** Chrome refuses to capture the mouse for about a second after Esc, so keep asking for a bit longer. */
const KEEP_ASKING_FOR = 1800;
const ASK_AGAIN_AFTER = 150;

/**
 * Hides the mouse pointer and keeps it inside the game, so that the mouse can
 * turn the view without end. Call it from a click. Gives false if the browser
 * refuses, or does not answer.
 */
export function capturePointer(canvas: HTMLCanvasElement): Promise<boolean> {
  if (!canvas.requestPointerLock) return Promise.resolve(false);

  return new Promise((resolve) => {
    let nextTry = 0;
    const finish = () => {
      clearTimeout(nextTry);
      clearTimeout(deadline);
      document.removeEventListener('pointerlockchange', changed);
      document.removeEventListener('pointerlockerror', refused);
      resolve(document.pointerLockElement === canvas);
    };
    const changed = () => {
      if (document.pointerLockElement === canvas) finish();
    };
    const refused = () => (nextTry = window.setTimeout(ask, ASK_AGAIN_AFTER));
    // Browsers report a refusal through the event. Newer ones also reject a promise.
    const ask = () => void Promise.resolve(canvas.requestPointerLock()).catch(() => {});

    const deadline = window.setTimeout(finish, KEEP_ASKING_FOR);
    document.addEventListener('pointerlockchange', changed);
    document.addEventListener('pointerlockerror', refused);
    ask();
  });
}
