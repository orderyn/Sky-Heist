import type { Session } from '../online/session';
import { apart, type Point } from '../sim/arena';
import { type Boss, BOSSES } from '../sim/bosses';
import { ARENA_RADIUS, CAMPS, CLEARING, coastAt, FORGE, LAKE, LANDMARKS, RIVER, ROADS, SITES, type Thing, THINGS } from '../sim/world';

/** The picture of the land reaches this far to each side of the village, in metres, with this many pixels. */
const REACH = 215;
const SIZE = 1024;

const COLORS = {
  land: '#8cc26a',
  shore: '#5d7a45',
  water: '#4fa9d8',
  road: '#d9b983',
  paving: '#c3bda9',
  leaf: '#4f9440',
  pine: '#2f6b45',
  house: '#c4492f',
  stone: '#8d877c',
  arena: '#a9c795',
  bridge: '#8a5d3a',
  camp: '#b08a5e',
  tent: '#ff8a3c',
  empty: '#6f7a80',
  forge: '#ffe6b8',
  beast: '#e8372a',
  edge: '#1b2530',
} as const;
export const BOSS_COLORS: Record<Boss, string> = { warden: '#58c8f0', ember: '#ff7a2a', storm: '#a78bff' };

/** The whole land from above. It never changes, so it is drawn only once. */
let picture: HTMLCanvasElement | undefined;

function drawLand(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext('2d')!;
  const scale = SIZE / 2 / REACH;
  context.setTransform(scale, 0, 0, scale, SIZE / 2, SIZE / 2);
  context.lineCap = context.lineJoin = 'round';
  const line = (points: readonly Point[], width: number, color: string) => {
    context.beginPath();
    for (const [i, { x, z }] of points.entries()) i === 0 ? context.moveTo(x, z) : context.lineTo(x, z);
    context.lineWidth = width;
    context.strokeStyle = color;
    context.stroke();
  };
  const disc = ({ x, z }: Point, radius: number, color: string) => {
    context.beginPath();
    context.arc(x, z, radius, 0, Math.PI * 2);
    context.fillStyle = color;
    context.fill();
  };

  for (const boss of BOSSES) {
    const { way, from, to } = SITES[boss];
    line([from, to].map((far) => ({ x: way.x * far, z: way.z * far })), 5, COLORS.bridge);
    disc(SITES[boss], ARENA_RADIUS, COLORS.arena);
  }
  context.beginPath();
  for (let i = 0; i < 240; i++) {
    const angle = (i / 240) * Math.PI * 2;
    const far = coastAt(angle);
    context.lineTo(Math.cos(angle) * far, Math.sin(angle) * far);
  }
  context.closePath();
  context.fillStyle = COLORS.land;
  context.fill();
  context.lineWidth = 2.5;
  context.strokeStyle = COLORS.shore;
  context.stroke();
  context.save();
  context.clip();
  line(RIVER, 8, COLORS.water);
  disc(LAKE, LAKE.radius, COLORS.water);
  context.restore();
  for (const boss of BOSSES) line(ROADS[boss], 5, COLORS.road);
  disc(LANDMARKS.village, 9, COLORS.paving);
  for (const camp of CAMPS) disc(camp, CLEARING - 0.6, COLORS.camp);
  const box = ({ x, z, turn, across, along }: Thing, color: string) => {
    context.save();
    context.translate(x, z);
    context.rotate(turn);
    context.fillStyle = color;
    context.fillRect(-across!, -along!, 2 * across!, 2 * along!);
    context.restore();
  };
  for (const thing of THINGS) {
    const { kind } = thing;
    if (kind === 'leaf' || kind === 'pine') disc(thing, thing.height * 0.27, COLORS[kind]);
    if (kind === 'house' || kind === 'wall') box(thing, kind === 'house' ? COLORS.house : COLORS.stone);
    if (kind === 'tower' || kind === 'column') disc(thing, thing.radius + 0.4, COLORS.stone);
    if (kind === 'mill') disc(thing, 3.6, COLORS.house);
  }
  return canvas;
}

/** Draws the land, with the place of the player in the middle of the map. `context` counts from there, in metres. */
export function drawWorld(context: CanvasRenderingContext2D, { place }: Session): void {
  picture ??= drawLand();
  context.drawImage(picture, -REACH - place.x, -REACH - place.z, 2 * REACH, 2 * REACH);
}

/** The outline of a tent, in pixels from its middle. */
const TENT = [[0, -7], [7.5, 5.5], [2, 5.5], [0, 1], [-2, 5.5], [-7.5, 5.5]] as const;

/** The outline of an anvil. */
const ANVIL = [[-8, -5], [7, -5], [7, -2], [2.5, 0], [2.5, 2.5], [5.5, 5.5], [-5.5, 5.5], [-2.5, 2.5], [-2.5, 0], [-5, -1.5]] as const;

/** An anvil marks the forge. Tents mark the camps, gray ones where nobody is left, and dots mark the monsters. The map is `size` pixels wide, and `place` leads from the world to it. */
export function drawCamps(
  context: CanvasRenderingContext2D,
  { beasts, leftIn, place: here }: CampPicture,
  reach: number,
  size: number,
  place: (at: Point) => [number, number],
): void {
  // On a phone, the map is small.
  const unit = Math.min(1, size / 150);
  const sign = (at: Point, outline: readonly (readonly [number, number])[], color: string) => {
    if (apart(at, here) > reach + 12) return;
    const [x, y] = place(at);
    context.beginPath();
    for (const [across, down] of outline) context.lineTo(x + across * unit, y + down * unit);
    context.closePath();
    context.lineJoin = 'round';
    context.lineWidth = 3 * unit;
    context.strokeStyle = COLORS.edge;
    context.stroke();
    context.fillStyle = color;
    context.fill();
  };
  sign(FORGE.oven, ANVIL, COLORS.forge);
  for (const camp of CAMPS) sign(camp, TENT, leftIn(camp.id) > 0 ? COLORS.tent : COLORS.empty);
  for (const beast of beasts) {
    // Those that sleep around the fire would only hide the tent.
    if (!beast.isAwake || apart(beast, here) > reach) continue;
    const [x, y] = place(beast);
    context.beginPath();
    context.arc(x, y, 3 * unit, 0, Math.PI * 2);
    context.fillStyle = COLORS.beast;
    context.fill();
    context.lineWidth = 1;
    context.strokeStyle = '#fff';
    context.stroke();
  }
}

interface CampPicture extends Pick<Session, 'beasts' | 'place'> {
  leftIn(camp: number): number;
}
