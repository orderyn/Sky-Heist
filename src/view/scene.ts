import {
  BoxGeometry,
  CapsuleGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from 'three';
import type { Arena } from '../sim/arena';
import type { Player } from '../sim/player';
import type { World } from '../sim/world';
import { steps, tuning } from '../tuning';
import { frameTiles } from './camera';

const COLORS = {
  sky: 0x9fd3ee,
  grass: [0x7cc46b, 0x74bc63, 0x84cb73],
  rock: 0x8a7461,
  crown: 0xffc928,
  players: [0xe8503a, 0x9aa3ad],
};

const TILE_THICKNESS = 0.5;
const SHOVE_SHOWN_FOR = steps(0.15);
/** Moving farther than this in one step is a respawn, so it is not smoothed. */
const JUMP_CUT = 1;

interface Body {
  group: Group;
  arms: Mesh;
  crown: Mesh;
  shadow: Mesh;
  /** Where the player was one step ago, for smooth motion between steps. */
  before: { x: number; y: number; z: number };
}

/** Draws the world. It reads the game state and never changes it. */
export class SceneView {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(35, 1, 1, 200);
  private readonly bodies: Body[];

  constructor(
    canvas: HTMLCanvasElement,
    private readonly world: World,
  ) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true });
    this.scene.background = new Color(COLORS.sky);

    const sun = new DirectionalLight(0xffffff, 2.2);
    sun.position.set(-6, 14, 8);
    this.scene.add(sun, new HemisphereLight(0xffffff, 0x8a7461, 1.6));

    this.addIslands(world.arena);
    this.bodies = world.players.map((player, index) => this.addBody(player, index));

    const resize = () => {
      this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      this.renderer.setSize(innerWidth, innerHeight);
      this.camera.aspect = innerWidth / innerHeight;
      this.camera.updateProjectionMatrix();
      frameTiles(this.camera, world.arena.tiles);
    };
    addEventListener('resize', resize);
    resize();
  }

  /** Call just before each simulation step. */
  beforeStep(): void {
    this.world.players.forEach((player, index) => {
      this.bodies[index]!.before = { ...player.position };
    });
  }

  /** Draws the moment `portion` of the way from the previous step to the current one. */
  draw(portion: number): void {
    this.world.players.forEach((player, index) => {
      this.placeBody(this.bodies[index]!, player, portion);
    });
    this.renderer.render(this.scene, this.camera);
  }

  private addIslands(arena: Arena): void {
    const corner = tuning.tile.width / Math.sqrt(3);
    const tiles = arena.tiles;
    const mesh = new InstancedMesh(
      new CylinderGeometry(corner * 0.97, corner * 0.97, TILE_THICKNESS, 6),
      new MeshLambertMaterial(),
      tiles.length,
    );
    tiles.forEach((tile, index) => {
      mesh.setMatrixAt(index, new Matrix4().makeTranslation(tile.x, -TILE_THICKNESS / 2, tile.z));
      const shade = (((tile.q - tile.r) % 3) + 3) % 3;
      mesh.setColorAt(index, new Color(COLORS.grass[shade]));
    });
    this.scene.add(mesh);

    const rock = new MeshLambertMaterial({ color: COLORS.rock, flatShading: true });
    for (const island of arena.islands) {
      const width = island.rings * tuning.tile.width;
      const cone = new Mesh(new CylinderGeometry(width + 0.4, width * 0.6, 4, 6), rock);
      cone.position.set(island.x, -TILE_THICKNESS - 2, island.z);
      // Lines the rock's corners up with the island's.
      cone.rotation.y = Math.PI / 6;
      this.scene.add(cone);
    }
  }

  private addBody(player: Player, index: number): Body {
    const { radius, height } = tuning.body;
    const material = new MeshLambertMaterial({ color: COLORS.players[index] });
    const group = new Group();

    const torso = new Mesh(new CapsuleGeometry(radius, height - 2 * radius, 4, 12), material);
    torso.position.y = height / 2;
    const visor = new Mesh(
      new BoxGeometry(0.2, 0.18, 0.5),
      new MeshLambertMaterial({ color: 0x23303d }),
    );
    visor.position.set(radius - 0.05, height * 0.72, 0);
    const arms = new Mesh(new BoxGeometry(0.9, 0.22, 0.7), material);
    arms.position.set(radius + 0.35, height * 0.5, 0);
    const crown = new Mesh(
      new CylinderGeometry(0.34, 0.26, 0.28, 6, 1, true),
      new MeshLambertMaterial({ color: COLORS.crown, side: 2, flatShading: true }),
    );
    crown.position.y = height + 0.08;
    group.add(torso, visor, arms, crown);

    const shadow = new Mesh(
      new CircleGeometry(radius * 1.1, 20).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 }),
    );
    this.scene.add(group, shadow);
    return { group, arms, crown, shadow, before: { ...player.position } };
  }

  private placeBody(body: Body, player: Player, portion: number): void {
    const { group, before } = body;
    const { position } = player;
    const moved = Math.hypot(position.x - before.x, position.y - before.y, position.z - before.z);
    const along = moved > JUMP_CUT ? 1 : portion;
    const between = (from: number, to: number) => from + (to - from) * along;
    const x = between(before.x, position.x);
    const y = between(before.y, position.y);
    const z = between(before.z, position.z);

    group.visible = player.respawnLeft === 0;
    group.position.set(x, y, z);
    group.rotation.y = Math.atan2(-player.facing.z, player.facing.x);
    body.crown.visible = player.wearsCrown;
    body.arms.visible = player.shoveCooldown > steps(tuning.shove.cooldown) - SHOVE_SHOWN_FOR;

    // The shadow sits straight below the player, and only where there is ground to land on.
    body.shadow.visible = group.visible && y >= 0 && !!this.world.arena.tileAt(x, z);
    body.shadow.position.set(x, 0.02, z);
  }
}
