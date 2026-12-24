import {
  DirectionalLight,
  Fog,
  HemisphereLight,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { mix, type Place } from '../math';
import type { SessionEvent } from '../online/session';
import type { Figure } from '../online/teammate';
import { createArena } from '../sim/arena';
import type { Attack } from '../sim/warden';
import { tuning } from '../tuning';
import { FollowCamera, type Look } from './camera';
import { Chips, ParryBurst, Warnings } from './effects';
import { Giant } from './giant';
import { Hero, SEAT_COLORS } from './hero';
import { createIsland, createSky, HAZE } from './island';

const STONE = 0x8b857b;
const SPARK = 0xffd23c;
/** Sharper than this costs more than it shows on a laptop's own graphics. */
const MOST_PIXELS = 1.5;
/** Name tags float this high above a player's feet. */
const TAG_HEIGHT = 2.35;

/** Everything there is to see at one moment. */
export interface Picture {
  /** The player whose eyes this is seen through. */
  me: Figure;
  team: Figure[];
  /** The direction the Warden faces, as an angle in radians from +x toward +z. */
  heading: number;
  attacks: Attack[];
  /** Whether the Warden is down for good. */
  beaten: boolean;
}

/** Draws the island and everyone on it. */
export class SceneView {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(tuning.camera.fieldOfView, 1, 0.1, 400);
  private readonly follow = new FollowCamera(this.camera);
  private readonly giant = new Giant();
  private readonly heroes = SEAT_COLORS.map((color) => new Hero(color));
  private readonly warnings = new Warnings();
  /** One for each player, since all of them can parry at once. */
  private readonly bursts = SEAT_COLORS.map(() => new ParryBurst());
  private readonly chips = new Chips();
  private madeRoom = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;

    const sun = new DirectionalLight(0xfff3dd, 2.7);
    sun.position.set(16, 24, 13);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.04;
    const { camera } = sun.shadow;
    camera.left = camera.bottom = -17;
    camera.right = camera.top = 17;
    camera.far = 70;

    this.scene.fog = new Fog(HAZE, 34, 130);
    this.scene.add(
      sun,
      new HemisphereLight(0xe6f4ff, 0x8f7f6b, 1.55),
      createSky(),
      createIsland(createArena().tiles),
      this.giant.group,
      this.warnings.group,
      this.chips.mesh,
      ...this.heroes.map(({ group }) => group),
      ...this.bursts.map(({ band }) => band.mesh),
    );

    addEventListener('resize', () => this.fitWindow());
    this.fitWindow();
  }

  /** Call for everything that happened, with the picture it happened in. */
  react(event: SessionEvent, { me, team }: Picture): void {
    const { giant, chips, follow } = this;
    if (event.type === 'won') {
      chips.burst(new Vector3(0, 4, 0), STONE, 60, new Vector3(0, 3, 0), 0.4);
      follow.shake(0.5);
    }
    if (!('seat' in event)) return;
    const figure = [me, ...team].find(({ seat }) => seat === event.seat);
    if (!figure) return;

    const hero = this.heroes[figure.seat]!;
    const { x, y, z } = figure.at;
    const body = new Vector3(x, y + 1, z);
    // What happens to the others shakes the view less.
    const shake = (strength: number) => follow.shake(figure === me ? strength : strength / 4);
    switch (event.type) {
      case 'swing': {
        hero.swing();
        if (!event.hit) break;
        giant.showHurt();
        const out = new Vector3(x, 0, z).normalize();
        const struck = out.clone().multiplyScalar(tuning.warden.radius - 0.3).setY(1.3);
        chips.burst(struck, STONE, 6, out.multiplyScalar(2.5));
        break;
      }
      case 'parried':
        this.bursts[figure.seat]!.start(figure.at);
        chips.burst(body, SPARK, 16, new Vector3(0, 1.5, 0), 0.09);
        shake(0.14);
        break;
      case 'hurt':
        hero.showHurt();
        shake(0.32);
        if (event.attack.kind === 'rock') chips.burst(body, STONE, 14, new Vector3(0, 1, 0));
        break;
      case 'rockReturned': {
        giant.showHurt();
        const chest = giant.chest(figure.at);
        chips.burst(chest, STONE, 18, new Vector3(chest.x, 1, chest.z), 0.2);
        shake(0.1);
        break;
      }
    }
  }

  /** Draws one frame. The picture moves over for a menu that covers `menuWidth` pixels on the left. */
  draw(picture: Picture, look: Look, menuWidth: number, elapsed: number): void {
    const { me, team, attacks } = picture;
    const { sight } = this.follow;
    this.follow.follow(me.at, look, elapsed);
    this.makeRoom(menuWidth, elapsed);

    this.giant.pose(picture, sight, elapsed);
    for (const [seat, hero] of this.heroes.entries()) {
      const figure = [me, ...team].find((one) => one.seat === seat);
      hero.group.visible = figure !== undefined;
      if (figure) hero.pose(figure, figure === me ? undefined : sight, elapsed);
    }
    const mine = me.health > 0 ? attacks.filter(({ target }) => target === me.seat) : [];
    this.warnings.draw(mine, me.at, me.time);
    for (const burst of this.bursts) burst.update(elapsed);
    this.chips.update(elapsed);
    this.renderer.render(this.scene, this.camera);
  }

  /** Where to write the name of someone who is at `at`, in pixels, or nothing if that is out of view. */
  tagPlace({ x, y, z }: Place): { x: number; y: number } | undefined {
    const place = new Vector3(x, y + TAG_HEIGHT, z).project(this.camera);
    if (Math.abs(place.z) > 1) return undefined;
    return { x: ((place.x + 1) / 2) * innerWidth, y: ((1 - place.y) / 2) * innerHeight };
  }

  private makeRoom(menuWidth: number, elapsed: number): void {
    this.madeRoom = mix(this.madeRoom, menuWidth, 1 - Math.exp(-9 * elapsed));
    const aside = -this.madeRoom / 2;
    this.camera.setViewOffset(innerWidth, innerHeight, aside, 0, innerWidth, innerHeight);
  }

  private fitWindow(): void {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, MOST_PIXELS));
    this.renderer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight;
  }
}
