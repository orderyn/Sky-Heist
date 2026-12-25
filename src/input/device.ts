/** Whether fingers are the main way to use this device, as on a phone or a tablet. */
export const isPhone = globalThis.matchMedia?.('(pointer: coarse)').matches ?? false;

/** How the player plays right now. A laptop can have both, so whatever they used last counts. */
export const device = { byTouch: isPhone };

/** Keeps `device` up to date, and marks the page so that it shows the right buttons and texts. */
export function watchDevice(): void {
  const mark = () => document.documentElement.classList.toggle('touch', device.byTouch);
  const look = ({ pointerType }: PointerEvent) => {
    device.byTouch = pointerType === 'touch';
    mark();
  };
  addEventListener('pointerdown', look, true);
  mark();
}

/** Fills the whole screen, sideways, where the browser lets a page do that. An iPhone does not. */
export async function fillScreen(): Promise<void> {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    await (screen.orientation as ScreenOrientation & { lock(way: string): Promise<void> }).lock('landscape');
  } catch {
    // The game also works in a part of the screen.
  }
}
