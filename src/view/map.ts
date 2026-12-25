import { placeOf } from '../online/pings';
import type { Session } from '../online/session';
import type { Figure } from '../online/teammate';
import { isInHole, isPartOf, type Point } from '../sim/arena';
import { middleOf } from '../sim/fight';
import { type Role, ROLES, roleIn } from '../sim/roles';
import { isRed, waveAt } from '../sim/warden';
import { SITES, toArena } from '../sim/world';
import { BOSSES } from '../sim/bosses';
import { tuning } from '../tuning';
import { BOSS_COLORS, drawCamps, drawWorld } from './world-map';

/** The island from its middle to the edge of the map, in metres. */
const REACH = 19.8;
/** Out in the world, the map shows more. */
const FAR_REACH = 78;
/** The signs of the bosses stay this far from the edge of the map, in pixels. */
const MARGIN = 15;
/** The map is drawn again this often, in seconds. */
const PAUSE = 1 / 30;
const CORNER = tuning.tile.width / Math.sqrt(3);

const COLORS = {
  ground: '#a9c795',
  red: '#ff4f40',
  breaking: '#8d4a35',
  burning: '#ff9d2e',
  wave: '#ffffff',
  edge: '#2a3a2c',
  warden: '#3b3a40',
  eyes: '#ffb347',
  pillar: '#bfe0ff',
  hand: '#d9b3ff',
  mend: 'rgb(120 255 190 / 0.45)',
  down: '#ff3b2d',
};

type Icon = { path: Path2D; stroke: number }[];

/** The island as seen from above, turned so that the player always looks up. */
export class SmallMap {
  private readonly context: CanvasRenderingContext2D;
  private readonly icons: Record<Role, Icon>;
  private readonly colors: { badge: string; seat: string }[];
  private wait = 0;
  private age = 0;
  private size = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.context = canvas.getContext('2d')!;
    this.icons = Object.fromEntries(ROLES.map((role) => [role, iconOf(role)])) as Record<Role, Icon>;
    this.colors = ROLES.map((_, seat) => {
      const sample = document.createElement('i');
      sample.dataset.seat = String(seat);
      document.body.append(sample);
      const style = getComputedStyle(sample);
      const colors = { badge: style.getPropertyValue('--badge'), seat: style.getPropertyValue('--seat') };
      sample.remove();
      return colors;
    });
  }

  /** `turn` is the angle that the player looks along. */
  draw(session: Session, turn: number, elapsed: number): void {
    this.age += elapsed;
    this.wait -= elapsed;
    if (this.wait > 0) return;
    this.wait = Math.max(0, this.wait + PAUSE);
    const { context, canvas } = this;
    const ratio = Math.min(2, devicePixelRatio);
    const size = Math.round(canvas.clientWidth * ratio);
    if (size === 0) return;
    if (size !== this.size) this.size = canvas.width = canvas.height = size;

    const { roams, me: { at: middle } } = session;
    const scale = size / 2 / (roams ? FAR_REACH : REACH);
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, size, size);
    // The way the player looks goes up, and what is to their right goes right.
    const [cos, sin] = [Math.cos(turn) * scale, Math.sin(turn) * scale];
    context.setTransform(-sin, -cos, cos, -sin, size / 2, size / 2);
    if (roams) drawWorld(context, session);
    else {
      this.drawGround(session);
      this.drawWarden(session.heading);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const place = (at: Point): [number, number] => {
      const [x, z] = roams ? [at.x - middle.x, at.z - middle.z] : [at.x, at.z];
      return [(size / 2 - x * sin + z * cos) / ratio, (size / 2 - x * cos - z * sin) / ratio];
    };
    if (roams) {
      const picture = { beasts: session.beasts, place: session.place, leftIn: (camp: number) => session.leftIn(camp) };
      drawCamps(context, picture, FAR_REACH, size / ratio, (at) => place(toArena(session.boss, at)));
      this.drawBosses(session, place, size / ratio);
    }
    this.drawPeople(session, place);
    this.drawPings(session, place);
  }

  private drawGround({ arena, strikes, circles, me: { time } }: Session): void {
    const { context } = this;
    const red = strikes.filter(({ startsAt, landsAt, lost }) => startsAt <= time && time < landsAt && !lost);
    const breaking = arena.holes.filter(({ fallsAt }) => time < fallsAt);
    const losing = arena.losses.filter(({ fallsAt }) => time < fallsAt);
    const paths = { ground: new Path2D(), red: new Path2D(), breaking: new Path2D(), burning: new Path2D() };
    for (const tile of arena.tiles) {
      if (!arena.standing(tile.q, tile.r)) continue;
      const kind = red.some((strike) => isRed(tile, strike, arena))
        ? 'red'
        : breaking.some((hole) => isInHole(tile, hole)) || losing.some((loss) => isPartOf(tile, loss))
          ? 'breaking'
          : arena.isBurning(tile)
            ? 'burning'
            : 'ground';
      for (let i = 0; i < 6; i++) {
        const angle = ((i + 0.5) * Math.PI) / 3;
        const [x, z] = [tile.x + Math.cos(angle) * CORNER, tile.z + Math.sin(angle) * CORNER];
        if (i === 0) paths[kind].moveTo(x, z);
        else paths[kind].lineTo(x, z);
      }
      paths[kind].closePath();
    }
    context.lineWidth = 0.16;
    context.strokeStyle = COLORS.edge;
    for (const kind of ['ground', 'burning', 'breaking', 'red'] as const) {
      context.fillStyle = COLORS[kind];
      context.fill(paths[kind]);
      context.stroke(paths[kind]);
    }
    for (const { kind, landsAt } of red) {
      const far = waveAt(landsAt, time);
      if (kind === 'quake' && far > tuning.warden.radius) this.ring(0, 0, far, COLORS.wave, 0.7);
    }
    context.lineWidth = 0.16;
    context.strokeStyle = COLORS.edge;
    context.fillStyle = COLORS.mend;
    for (const { x, z } of circles) this.disc(x, z, tuning.mend.radius);
    for (const stone of arena.standingStones) {
      const { x, z } = middleOf(stone);
      context.fillStyle = COLORS[stone.kind];
      this.disc(x, z, 0.85);
      context.stroke();
    }
  }

  private drawWarden(heading: number): void {
    const { context } = this;
    const { radius } = tuning.warden;
    context.fillStyle = COLORS.warden;
    this.disc(0, 0, radius);
    const at = (angle: number, far: number): [number, number] => [Math.cos(angle) * far, Math.sin(angle) * far];
    context.fillStyle = COLORS.eyes;
    context.beginPath();
    context.moveTo(...at(heading, radius * 1.35));
    context.lineTo(...at(heading + 0.62, radius * 0.86));
    context.lineTo(...at(heading, radius * 0.45));
    context.lineTo(...at(heading - 0.62, radius * 0.86));
    context.fill();
  }

  /** Those off the map are at its edge, so that everyone knows the way. */
  private drawBosses({ boss: home, room }: Session, place: (at: Point) => [number, number], size: number): void {
    const { context } = this;
    for (const [i, boss] of BOSSES.entries()) {
      const [x, y] = place(toArena(home, SITES[boss])).map((at) => at - size / 2) as [number, number];
      const fit = Math.min(1, (size / 2 - MARGIN) / Math.hypot(x, y));
      const [atX, atY] = [size / 2 + x * fit, size / 2 + y * fit];
      const isOn = room?.outcome === 'fighting' && boss === home;
      if (isOn) this.ring(atX, atY, 12 + 6 * ((this.age * 1.3) % 1), COLORS.down, 2.5);
      context.fillStyle = BOSS_COLORS[boss];
      this.disc(atX, atY, 11);
      context.lineWidth = 1.6;
      context.strokeStyle = '#fff';
      context.stroke();
      context.fillStyle = '#14202c';
      context.font = '700 14px Inter, system-ui, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(String(i + 1), atX, atY + 0.5);
    }
  }

  private drawPeople({ me, team }: Session, place: (at: Point) => [number, number]): void {
    const { context } = this;
    for (const figure of team) {
      if (figure.state.respawnLeft > 0) continue;
      const [x, y] = place(figure.at);
      const needsHelp = figure.health === 0 || figure.state.heldLeft > 0;
      if (needsHelp) this.ring(x, y, 9 + 5 * ((this.age * 1.3) % 1), COLORS.down, 2.5);
      context.fillStyle = needsHelp ? COLORS.down : this.colors[figure.seat]!.badge;
      this.disc(x, y, 8);
      context.lineWidth = 1.2;
      context.strokeStyle = '#fff';
      context.stroke();
      this.drawIcon(roleIn(figure.seat), x, y);
    }
    if (me.state.respawnLeft === 0) this.drawMe(me, ...place(me.at));
  }

  /** An arrow that always points up, the way the player looks. */
  private drawMe({ seat, health }: Figure, x: number, y: number): void {
    const { context } = this;
    context.beginPath();
    context.moveTo(x, y - 10);
    context.lineTo(x + 7.5, y + 7.5);
    context.lineTo(x, y + 3.5);
    context.lineTo(x - 7.5, y + 7.5);
    context.closePath();
    context.lineWidth = 3;
    context.lineJoin = 'round';
    context.strokeStyle = health > 0 ? this.colors[seat]!.badge : COLORS.down;
    context.stroke();
    context.fillStyle = '#fff';
    context.fill();
  }

  private drawIcon(role: Role, x: number, y: number): void {
    const { context } = this;
    context.save();
    context.translate(x, y);
    context.scale(0.47, 0.47);
    context.translate(-17, -17);
    context.fillStyle = context.strokeStyle = '#fff';
    context.lineCap = 'round';
    for (const { path, stroke } of this.icons[role]) {
      context.lineWidth = stroke * 1.25;
      if (stroke > 0) context.stroke(path);
      else context.fill(path);
    }
    context.restore();
  }

  private drawPings({ pings, me, team, arena }: Session, place: (at: Point) => [number, number]): void {
    for (const { seat, ping } of pings) {
      const [x, y] = place(placeOf(ping, [me, ...team], arena));
      const color = this.colors[seat]!.seat;
      const beat = (this.age * 1.4) % 1;
      this.ring(x, y, 6 + 13 * beat, color, 3 * (1 - beat));
      this.context.fillStyle = color;
      this.disc(x, y, 3.5);
    }
  }

  private disc(x: number, y: number, radius: number): void {
    this.context.beginPath();
    this.context.arc(x, y, radius, 0, Math.PI * 2);
    this.context.fill();
  }

  private ring(x: number, y: number, radius: number, color: string, width: number): void {
    const { context } = this;
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.strokeStyle = color;
    context.lineWidth = width;
    context.stroke();
  }
}

/** The same sign that a role has everywhere else on the page. */
function iconOf(role: Role): Icon {
  return [...document.querySelectorAll(`#${role} path`)].map((path) => ({
    path: new Path2D(path.getAttribute('d')!),
    stroke: Number(path.closest('[stroke-width]')?.getAttribute('stroke-width') ?? 0),
  }));
}
