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
import type { Hole, Point } from '../sim/arena';
import { type Circle, mostHurt } from '../sim/fight';
import { type Role, ROLES, roleIn } from '../sim/roles';
import type { Attack, Strike, StrikeKind } from '../sim/warden';
import { radians, tuning } from '../tuning';
import { FollowCamera, type Look } from './camera';
import { Chips, Circles, GOLD, Preview, Revivals, Shocks, Warnings, Wave } from './effects';
import { Giant } from './giant';
import { Ground } from './ground';
import { Hero } from './hero';
import { Shots } from './shots';
import { createSky, HAZE } from './sky';

const STONE = 0x8b857b;
const EARTH = 0x8d7561;
const SPARK = 0xffd23c;
const GLOW = 0xffb02e;
const SHIELD = 0x9fcfff;
/** How fast things fly, in metres a second. */
const SPEED = { arrow: 55, orb: 26, mote: 16 };
/** A Volley is this many arrows, in a fan this wide. */
const VOLLEY = { arrows: 7, width: 70 };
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
  /** The big attacks on the ground, and the ground that has fallen or is about to. */
  strikes: Strike[];
  holes: Hole[];
  /** The last step on which the Warden reels. */
  reelsUntil: number;
  /** How many cracks the Warden has. */
  cracks: number;
  circles: Circle[];
  /** Whether the Warden is down for good. */
  beaten: boolean;
}

/** How this player looks at it. */
export interface View {
  look: Look;
  /** The picture moves over for a menu that covers this many pixels on the left. */
  menuWidth: number;
  /** Where a healer's circle would go right now. */
  spot: Point | undefined;
}

/** A place in the window, in pixels. */
export interface Spot {
  x: number;
  y: number;
  inView: boolean;
}

/** Draws the island and everyone on it. */
export class SceneView {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(tuning.camera.fieldOfView, 1, 0.1, 400);
  private readonly follow = new FollowCamera(this.camera);
  private readonly ground = new Ground();
  private readonly giant = new Giant();
  /** In the order of the seats. */
  private readonly heroes = ROLES.map((role) => new Hero(role));
  private readonly warnings = new Warnings();
  /** One for each player, since all of them can parry at once. */
  private readonly bursts = ROLES.map(() => new Wave(GOLD, 3.4, 0.32, 0.5));
  private readonly shocks = new Shocks();
  /** Runs over the whole island when the Warden begins to reel. */
  private readonly opening = new Wave(GOLD, 13, 0.75, 1.3);
  private readonly chips = new Chips();
  private readonly shots = new Shots();
  private readonly circles = new Circles();
  private readonly preview = new Preview();
  private readonly revivals = new Revivals();
  private picture: Picture | undefined;
  private madeRoom: number | undefined;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, stencil: true });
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
      this.ground.group,
      this.giant.group,
      this.warnings.group,
      this.chips.mesh,
      this.shots.group,
      this.circles.group,
      this.preview.band.mesh,
      this.revivals.group,
      this.shocks.group,
      this.opening.mesh,
      ...this.heroes.map(({ group }) => group),
      ...this.bursts.map(({ mesh }) => mesh),
    );

    addEventListener('resize', () => this.fitWindow());
    this.fitWindow();
  }

  /** Call for everything that happened, with the picture it happened in. */
  react(event: SessionEvent, picture: Picture): void {
    this.picture = picture;
    const { me, team } = picture;
    const { giant, chips, follow } = this;
    if (event.type === 'won') {
      chips.burst(new Vector3(0, 4, 0), STONE, 60, new Vector3(0, 3, 0), 0.4);
      follow.shake(0.5);
    }
    if (event.type === 'landed') this.showLanding(event.kind, event.at, me.at);
    if (event.type === 'reeling') {
      this.opening.start({ x: 0, y: 0.3, z: 0 });
      chips.burst(giant.chest(me.at), STONE, 26, new Vector3(0, 4, 0), 0.26);
      follow.shake(0.35);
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
      case 'attacked':
        hero.attack();
        this.showAttack(figure, event.hit);
        break;
      case 'skill':
        if (roleIn(figure.seat) === 'subDps') this.showVolley(figure);
        break;
      case 'broke': {
        const chest = giant.chest(figure.at);
        const out = new Vector3(x, 0, z).normalize();
        // Every hundred beyond the first was a crack.
        const cracks = Math.min(tuning.mostCracks, Math.floor(event.damage / 150));
        giant.showHurt();
        chips.burst(chest, GLOW, 12 + cracks * 9, out.clone().multiplyScalar(5).setY(3), 0.17);
        chips.burst(out.setY(0.6).multiplyScalar(2.6), STONE, 14, new Vector3(x, 4, z), 0.24);
        shake(0.2 + 0.08 * cracks);
        break;
      }
      case 'blocked':
        for (const one of this.heroes) one.showBlock();
        chips.burst(body, SHIELD, 14, new Vector3(-x / 4, 1.5, -z / 4), 0.1);
        shake(0.1);
        break;
      case 'revived':
        this.bursts[figure.seat]!.start({ x, y: y + 0.9, z });
        break;
      case 'parried':
        this.bursts[figure.seat]!.start({ x, y: y + 0.9, z });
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

  /** The ground bursts open where a big attack lands. It shakes the view of whoever is near. */
  private showLanding(kind: StrikeKind, at: Point, from: Point): void {
    this.shocks.start(kind, at);
    const near = Math.max(0.15, 1 - Math.hypot(at.x - from.x, at.z - from.z) / 18);
    this.follow.shake((kind === 'slam' ? 0.55 : 0.3) * near);
    const spots = kind === 'slam' ? 5 : 1;
    for (let i = 0; i < spots; i++) {
      const angle = (i / spots) * Math.PI * 2;
      const out = new Vector3(Math.cos(angle), 0, Math.sin(angle)).multiplyScalar(kind === 'slam' ? 1.6 : 0);
      const from = new Vector3(at.x, 0.3, at.z).add(out);
      this.chips.burst(from, EARTH, 9, out.multiplyScalar(1.6).setY(4.5), 0.2);
    }
  }

  /** An attack from close by lands at once. An arrow or an orb takes a moment to get there. */
  private showAttack({ seat, at, state: { facing } }: Figure, hit: boolean): void {
    const { giant, chips, shots } = this;
    const role = roleIn(seat);
    const out = new Vector3(at.x, 0, at.z).normalize();
    const land = (struck: Vector3, color: number, count: number) => {
      giant.showHurt();
      chips.burst(struck, color, count, out.clone().multiplyScalar(2.5));
    };
    if (role === 'tank' || role === 'dps') {
      if (!hit) return;
      land(out.clone().multiplyScalar(tuning.warden.radius - 0.3).setY(1.3), STONE, 6);
      return;
    }

    const from = this.heroes[seat]!.muzzle();
    const aim = Math.atan2(facing.z, facing.x);
    if (!hit) return this.shootPast(role, from, aim);
    const struck = giant.chest(at).add(jitter(0.9));
    if (role === 'subDps') {
      const onArrive = () => land(struck, GLOW, 7);
      shots.send('arrow', from, () => struck, SPEED.arrow, { onArrive });
      return;
    }
    const onArrive = () => {
      land(struck, 0xbffbe6, 6);
      // The light goes on to whoever needs it the most.
      const { me, team } = this.picture!;
      const hurt = mostHurt([me, ...team].filter((one) => one.seat !== seat));
      if (!hurt) return;
      const to = () => new Vector3(hurt.at.x, hurt.at.y + 1.1, hurt.at.z);
      const arrive = () => chips.burst(to(), 0x8dffb0, 5, new Vector3(0, 2, 0), 0.08);
      shots.send('mote', struck, to, SPEED.mote, { curve: 1.6, onArrive: arrive });
    };
    shots.send('orb', from, () => struck, SPEED.orb, { curve: 0.4, onArrive });
  }

  /** A fan of arrows. Those in the middle hit the Warden. */
  private showVolley({ seat, at, state: { facing } }: Figure): void {
    const { giant, chips, shots } = this;
    const from = this.heroes[seat]!.muzzle();
    const aim = Math.atan2(facing.z, facing.x);
    const { arrows, width } = VOLLEY;
    for (let i = 0; i < arrows; i++) {
      const aside = i - (arrows - 1) / 2;
      if (Math.abs(aside) > tuning.volley.cracks / 2) {
        this.shootPast('subDps', from, aim + radians((aside / (arrows - 1)) * width));
        continue;
      }
      const across = new Vector3(-at.z, 0, at.x).normalize().multiplyScalar(-aside * 1.1);
      const struck = giant.chest(at).add(across);
      const onArrive = () => {
        giant.showHurt();
        chips.burst(struck, GLOW, 12, new Vector3(at.x, 2, at.z).multiplyScalar(0.3), 0.15);
      };
      shots.send('arrow', from, () => struck, SPEED.arrow, { onArrive });
    }
  }

  /** Something that hits nothing flies on to the end of its reach. */
  private shootPast(role: Role, from: Vector3, aim: number): void {
    const { reach } = tuning.roles[role];
    const end = new Vector3(Math.cos(aim), -0.05, Math.sin(aim)).multiplyScalar(reach).add(from);
    const kind = role === 'healer' ? 'orb' : 'arrow';
    this.shots.send(kind, from, () => end, SPEED[kind]);
  }

  /** Draws one frame. */
  draw(picture: Picture, { look, menuWidth, spot }: View, elapsed: number): void {
    this.picture = picture;
    const { me, team, attacks, circles } = picture;
    const { sight } = this.follow;
    this.follow.follow(me.at, look, elapsed);
    this.makeRoom(menuWidth, elapsed);

    this.ground.draw(picture, elapsed);
    this.giant.pose(picture, sight, elapsed);
    for (const [seat, hero] of this.heroes.entries()) {
      const figure = [me, ...team].find((one) => one.seat === seat);
      hero.group.visible = figure !== undefined;
      if (figure) hero.pose(figure, figure === me ? undefined : sight, elapsed);
    }
    const mine = me.health > 0 ? attacks.filter(({ target }) => target === me.seat) : [];
    this.warnings.draw(mine, me);
    this.circles.draw(circles, me.time);
    this.preview.draw(spot);
    this.revivals.draw([me, ...team]);
    this.shots.update(elapsed);
    this.shocks.update(elapsed);
    for (const wave of [this.opening, ...this.bursts]) wave.update(elapsed);
    this.chips.update(elapsed);
    this.renderer.render(this.scene, this.camera);
  }

  /** Where to write the name of someone who is at `at`. For a place behind the camera, `x` and `y` still tell which way to turn. */
  tagSpot({ x, y, z }: Place, height = TAG_HEIGHT): Spot {
    const { x: across, y: up, z: far } = new Vector3(x, y + height, z).project(this.camera);
    const behind = far > 1;
    // Behind the camera, everything comes out the other way round.
    const side = behind ? -1 : 1;
    const inView = !behind && Math.abs(across) < 1 && Math.abs(up) < 1;
    return {
      x: ((across * side + 1) / 2) * innerWidth,
      y: behind ? innerHeight : ((1 - up) / 2) * innerHeight,
      inView,
    };
  }

  private makeRoom(menuWidth: number, elapsed: number): void {
    this.madeRoom = mix(this.madeRoom ?? menuWidth, menuWidth, 1 - Math.exp(-9 * elapsed));
    const aside = -this.madeRoom / 2;
    this.camera.setViewOffset(innerWidth, innerHeight, aside, 0, innerWidth, innerHeight);
  }

  private fitWindow(): void {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, MOST_PIXELS));
    this.renderer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight;
  }
}

/** A random step of up to `most` metres each way. */
const jitter = (most: number) =>
  new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(2 * most);
