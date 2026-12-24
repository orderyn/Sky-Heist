import type { Controls } from './controls';

const STORAGE_KEY = 'mouse-speed';

/** Ties a slider to the mouse speed, and remembers it for the next visit. */
export function connectMouseSpeed(slider: HTMLInputElement, controls: Controls): void {
  // Each whole number on the slider doubles the speed, so both ends are equally fine to adjust.
  const apply = () => (controls.mouseSpeed = 2 ** slider.valueAsNumber);
  // Some browsers let a page store nothing, which is no reason to stop the game.
  try {
    slider.value = localStorage.getItem(STORAGE_KEY) ?? slider.value;
  } catch {}
  slider.addEventListener('input', () => {
    apply();
    try {
      localStorage.setItem(STORAGE_KEY, slider.value);
    } catch {}
  });
  apply();
}
