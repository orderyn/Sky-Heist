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
import type { Point } from '../sim/arena';
import type { Fight, FightEvent } from '../sim/fight';
import { tuning } from '../tuning';
import { FollowCamera, type Look } from './camera';
import { Chips, ParryBurst, Warnings } from './effects';
import { Giant } from './giant';
import { Hero } from './hero';
import { createIsland, createSky, HAZE } from './island';
import { mix } from './shapes';

const STONE = 0x8b857b;
const SPARK = 0xffd23c;
/** Moving farther than this in one step is a return to the island, so it is not smoothed. */
const JUMP_CUT = 1;
/** Sharper than this costs more than it shows on a laptop's own graphics. */
const MOST_PIXELS = 1.5;

/** Draws a fight through the eyes of its first player. It reads the game state and never changes it. */
export class SceneView {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(tuning.camera.fieldOfView, 1, 0.1, 400);
  private readonly follow = new FollowCamera(this.camera);
  private readonly giant = new Giant();
  private readonly hero = new Hero();
  private readonly warnings = new Warnings();
  private readonly burst = new ParryBurst();
  private readonly chips = new Chips();
  private fight: Fight;
  /** The state one step ago, for smooth motion between steps. */
  private before: { x: number; y: number; z: number; heading: number };
  private madeRoom = 0;

  constructor(canvas: HTMLCanvasElement, fight: Fight) {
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
      createIsland(fight.arena.tiles),
      this.giant.group,
      this.hero.group,
      this.warnings.group,
      this.burst.band.mesh,
      this.chips.mesh,
    );

    this.fight = fight;
    this.before = this.now();
    addEventListener('resize', () => this.fitWindow());
    this.fitWindow();
  }

  /** Draws another fight from now on. */
  show(fight: Fight): void {
    this.fight = fight;
    this.before = this.now();
    this.giant.reset();
  }

  /** Call just before each simulation step. */
  beforeStep(): void {
    this.before = this.now();
  }

  /** Call for everything that happened in a simulation step. */
  react(event: FightEvent): void {
    const { giant, hero, chips, follow } = this;
    const player = this.fight.players[0]!;
    const { x, y, z } = player.position;
    const body = new Vector3(x, y + 1, z);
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
        this.burst.start(player.position);
        chips.burst(body, SPARK, 16, new Vector3(0, 1.5, 0), 0.09);
        follow.shake(0.14);
        break;
      case 'hurt':
        hero.showHurt();
        follow.shake(0.32);
        if (event.kind === 'rock') chips.burst(body, STONE, 14, new Vector3(0, 1, 0));
        break;
      case 'rockReturned': {
        giant.showHurt();
        const chest = giant.chest(player.position);
        chips.burst(chest, STONE, 18, new Vector3(chest.x, 1, chest.z), 0.2);
        follow.shake(0.1);
        break;
      }
      case 'won':
        giant.collapse();
        chips.burst(new Vector3(0, 4, 0), STONE, 60, new Vector3(0, 3, 0), 0.4);
        follow.shake(0.5);
        break;
    }
  }

  /**
   * Draws the moment `portion` of the way from the previous step to the current
   * one. The picture moves over for a menu that covers `menuWidth` pixels on the left.
   */
  draw(portion: number, look: Look, menuWidth: number, elapsed: number): void {
    const { fight, before, camera } = this;
    const player = fight.players[0]!;
    const { position } = player;
    const moved = Math.hypot(position.x - before.x, position.y - before.y, position.z - before.z);
    const along = moved > JUMP_CUT ? 1 : portion;
    const at = {
      x: mix(before.x, position.x, along),
      y: mix(before.y, position.y, along),
      z: mix(before.z, position.z, along),
    };
    const time = fight.time - 1 + portion;

    this.follow.follow(at, look, elapsed);
    this.makeRoom(menuWidth, elapsed);
    const hidden = wardenBlocks(camera.position, at);
    this.giant.pose(fight.warden, mix(before.heading, fight.warden.heading, portion), time, hidden, elapsed);
    this.hero.pose(player, at, portion, elapsed);
    this.warnings.draw(fight.warden, at, time);
    this.burst.update(elapsed);
    this.chips.update(elapsed);
    this.renderer.render(this.scene, camera);
  }

  private now() {
    const { players, warden } = this.fight;
    return { ...players[0]!.position, heading: warden.heading };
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

/** Whether the Warden stands on the line between the camera and a player. */
function wardenBlocks(camera: Point, player: Point): boolean {
  const x = player.x - camera.x;
  const z = player.z - camera.z;
  const along = -(camera.x * x + camera.z * z) / (x * x + z * z);
  const nearest = Math.max(0, Math.min(1, along));
  return Math.hypot(camera.x + x * nearest, camera.z + z * nearest) < tuning.warden.radius - 0.1;
}
