import type { Session } from '../online/session';
import type { Point } from '../sim/arena';
import { type Boss, BOSSES } from '../sim/bosses';
import { ARENA_RADIUS, coastAt, LAKE, LANDMARKS, RIVER, ROADS, SITES, type Thing, THINGS } from '../sim/world';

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
