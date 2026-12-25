import {
  Color,
  DirectionalLight,
  Fog,
  Frustum,
  Group,
  HemisphereLight,
  Line3,
  Matrix4,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  Sphere,
  Vector3,
  WebGLRenderer,
} from 'three';
import { mix, type Place } from '../math';
import type { Ping } from '../online/pings';
import type { SessionEvent } from '../online/session';
import type { Figure } from '../online/teammate';
import { type Arena, isPartOf, type Loss, type Point, stoneRadius, type Tile } from '../sim/arena';
import { WARDEN } from '../sim/combat';
import type { BeastFigure } from '../online/beasts';
import { monsterIn, type WildSpell } from '../sim/hunt';
import { groundAt, POSTS, SITES, thingsNear, toArena, toWorld, wayOutOf } from '../sim/world';
import { createArena } from '../sim/arena';
import { BOSSES } from '../sim/bosses';
import type { Drop } from '../hero/haul';
import { Land } from './land';
import { RARITY_GLOWS } from './gear-words';
import { Loot, type LootSign } from './loot';
import { Camps } from './camps';
import { MONSTER_COLORS, Monsters } from './monsters';
import { Things } from './things';
import { type Circle, middleOf, mostHurt } from '../sim/fight';
import type { Way } from '../sim/paths';
import type { Boss } from '../sim/bosses';
import { type Role, ROLES, roleIn } from '../sim/roles';
import type { Spell } from '../sim/specials';
import { type Attack, isBlowing, type Strike } from '../sim/warden';
import { radians, STEP, tuning } from '../tuning';
import { FollowCamera, type Look, type Room } from './camera';
import { STONES } from './colossus';
import { GLOW } from './cracks';
import { Chips, Circles, comingAt, GOLD, type Lay, ON_GROUND, Preview, Revivals, Ripples, Shocks, Warnings, Wave } from './effects';
import { FallingRock } from './falling';
import { breathes, Giant } from './giant';
import { Ground } from './ground';
import { ROLE_COLORS } from './figures';
import { THROW_TIME } from './gear';
import { createHeroes, loadPeople } from './hero';
import { Guide, PingLights } from './markers';
import { Moods } from './mood';
import type { Move } from './moves';
import { Sharpness } from './sharpness';
import { Shield } from './shield';
import { type Kind, Shots } from './shots';
import { Sky, SUN } from './sky';
import { Overlay } from './overlay';
import { SpecialEffects } from './specials';
import { Spectacle } from './spectacle';
import { Stones, WARD } from './stones';
import { WEAK, WeakMark } from './weak-mark';

const STONE = 0x8b857b;
const EARTH = 0x8d7561;
const SPARK = 0xffd23c;
const SHIELD = 0x9fcfff;
/** How fast things fly, in metres a second. */
const SPEED = { arrow: 55, orb: 26, mote: 16, mark: 45 };
/** The arrows of a Volley that go past everything fly this many degrees to either side. */
const STRAY = [-34, -22, 22, 34];
/** How hard each big attack shakes the view of someone right next to it. */
const JOLT = {
  ...{ slam: 0.55, mark: 0.3, pillars: 0.7, grasp: 0.12, skyfall: 1 },
  ...{ breath: 0.4, meteor: 0.3, quake: 0.45, gale: 0 },
};
/** Name tags float this high above a player's feet. */
const TAG_HEIGHT = 2.35;

/** Everything there is to see at one moment. */
export interface Picture {
  /** Who stands in the middle. */
  boss: Boss;
  /** The player whose eyes this is seen through. */
  me: Figure;
  team: Figure[];
  /** The direction the Warden faces, as an angle in radians from +x toward +z. */
  heading: number;
  attacks: Attack[];
  /** The big attacks on the ground. */
  strikes: Strike[];
  /** The ground that is left, the pillars and the hand. */
  arena: Arena;
  /** The step at which the ground was or will be done changing for this phase. */
  changesUntil: number;
  /** Whether nothing can hurt the Warden. */
  isShielded: boolean;
  /** The last step on which the Warden reels. */
  reelsUntil: number;
  /** What takes more damage from everyone right now. */
  weakSpot: number | undefined;
  /** How many cracks the Warden has. */
  cracks: number;
  /** The seat of the player that the Warden is watching. */
  eyesOn: number | undefined;
  /** Which phase the fight is in, from 0. */
  phase: number;
  circles: Circle[];
  /** What everyone points out to the team right now, and who does. */
  pings: { seat: number; ping: Ping }[];
  /** Whether the Warden is down for good. */
  beaten: boolean;
  /** Whether this player is out in the world, and where they are in it. */
  roams: boolean;
  place: Point;
  /** Whether time stands still for the boss. */
  isStopped: boolean;
  /** The special skills that are under way. Those out in the world have a place of their own. */
  spells: (Spell | WildSpell)[];
  /** The small monsters, whose places count from the village, and what they do to people. */
  beasts: BeastFigure[];
  beastAttacks: Attack[];
  /** What lies on the ground for this player. Places count from the village. */
  drops: Drop[];
  /** How many monsters are left in a camp. */
  leftIn(camp: number): number;
}

/** How this player looks at it. */
export interface View {
  look: Look;
  /** The picture moves over for a menu that covers this many pixels on the left. */
  menuWidth: number;
  /** Where a healer's circle would go right now. */
  spot: Point | undefined;
  /** Where the player should go, if they stand in the wrong place. */
  way: Way | undefined;
  /** What people's feet did since the last frame. */
  moves: Move[];
  /** Whether they play on a touchscreen, where a parry works for longer. */
  byTouch: boolean;
}

/** A place in the window, in pixels. */
export interface Spot {
  x: number;
  y: number;
  inView: boolean;
}

/** Colors around a player who is this close to a boss are those of that boss, in metres. */
const REALM = 62;
/** Around the arena of a boss who is this far away, there is nothing to see of the ground. */
const TOO_FAR = 260;
/** And from this far away, nothing to see of what grows on it. */
const PLANTS = 110;
/** A special skill farther away than this leaves the sky and the view alone, in metres. */
const SPELL_REACH = 80;
/** Shadows fall this far around the player, and around the middle of a fight. */
const SHADOWS = 24;

/** The arena of one boss. */
interface Lair {
  group: Group;
  ground: Ground;
  giant: Giant;
}

/** Draws the world, the island of the fight, and everyone on it. */
export class SceneView {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly moods = new Moods();
  private readonly sky = new Sky(this.moods.now);
  private readonly sun = new DirectionalLight();
  private readonly air = new HemisphereLight();
  private readonly camera = new PerspectiveCamera(tuning.camera.fieldOfView, 1, 0.2, 900);
  private readonly follow = new FollowCamera(this.camera);
  /** All that is not part of a fight. It counts from the village, while everything else counts from the boss. */
  private readonly world = new Group();
  private readonly land = new Land();
  private readonly things = new Things();
  private readonly camps = new Camps();
  private readonly monsters = new Monsters();
  private readonly loot = new Loot();
  /** The boss of this fight, or of the next one. */
  private boss: Boss = 'warden';
  private readonly lairs = new Map(BOSSES.map((boss): [Boss, Lair] => [boss, createLair(boss)]));
  /** The ground of the others stays whole. */
  private readonly quietArena = createArena();
  private readonly shield = new Shield();
  private readonly stones = new Stones();
  private readonly skyfall = new FallingRock('skyfall');
  /** One for each player. */
  private readonly meteors = ROLES.map(() => new FallingRock('meteor'));
  private readonly ripples = new Ripples();
  /** In the order of the seats. */
  private readonly heroes = createHeroes();
  private readonly warnings = new Warnings();
  /** One for each player, since all of them can parry at once. */
  private readonly bursts = ROLES.map(() => new Wave(GOLD, 3.4, 0.32, 0.5));
  private readonly shocks = new Shocks();
  /** Runs over the whole island when the Warden begins to reel, and when a phase begins. */
  private readonly opening = new Wave(GOLD, 20, 0.9, 1.5);
  private readonly turning = new Wave(WARD, 20, 1.3, 2);
  /** Runs over the whole island when a healer protects everyone on it. */
  private readonly protecting = new Wave(0x9fe8ff, 15, 0.7, 1);
  private readonly weakMark = new WeakMark();
  private readonly chips = new Chips();
  private readonly shots = new Shots();
  private readonly circles = new Circles();
  private readonly preview = new Preview();
  private readonly revivals = new Revivals();
  private readonly guide = new Guide();
  private readonly pings = new PingLights();
  private readonly spectacle = new Spectacle(this.moods.now);
  private readonly overlay = new Overlay();
  private readonly specials = new SpecialEffects(this.spectacle, this.overlay, (strength) => this.follow.shake(strength));
  private readonly sharpness = new Sharpness(devicePixelRatio);
  private picture: Picture | undefined;
  private madeRoom: number | undefined;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, stencil: true });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;

    const { sun, air } = this;
    const mood = this.moods.now;
    sun.color = mood.sun;
    air.color = mood.fromAbove;
    air.groundColor = mood.fromBelow;
    sun.position.copy(SUN);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.04;
    const { camera } = sun.shadow;
    camera.left = camera.bottom = -SHADOWS;
    camera.right = camera.top = SHADOWS;
    camera.far = 95;

    this.scene.fog = new Fog(0, 45, 330);
    this.scene.fog.color = mood.haze;
    this.scene.add(
      sun,
      sun.target,
      air,
      this.world,
      ...[...this.lairs.values()].map(({ group }) => group),
      this.shield.group,
      this.stones.group,
      this.skyfall.group,
      ...this.meteors.map(({ group }) => group),
      this.ripples.group,
      this.warnings.group,
      this.chips.mesh,
      this.shots.group,
      this.circles.group,
      this.preview.band.mesh,
      this.revivals.group,
      this.guide.group,
      this.pings.group,
      this.spectacle.group,
      this.shocks.group,
      this.opening.mesh,
      this.turning.mesh,
      this.protecting.mesh,
      this.weakMark.group,
      ...this.heroes.map(({ group }) => group),
      ...this.bursts.map(({ mesh }) => mesh),
      this.loot.group,
      this.specials.group,
      this.overlay.mesh,
    );

    this.world.add(this.sky.group, this.land.group, this.things.group, this.camps.group, this.monsters.group);
    this.place();

    addEventListener('resize', () => this.fitWindow());
    this.fitWindow();
    // A special skill must not make the picture stop while its shaders are built.
    if (this.renderer.extensions.has('KHR_parallel_shader_compile')) void this.renderer.compileAsync(this.scene, this.camera);
    else this.renderer.compile(this.scene, this.camera);
    // The figures made of simple shapes stand in until the people are here, and for good if they cannot be loaded.
    loadPeople().then((people) => {
      for (const [seat, person] of people) {
        this.scene.remove(this.heroes[seat]!.group);
        this.scene.add(person.group);
        this.heroes[seat] = person;
      }
    }, () => {});
  }

  /** Draws less of what is only there for the look, for phones and slow computers. */
  simplify(isSimple: boolean): void {
    for (const part of [this.sky, this.land, this.things, this.monsters, this.spectacle, ...[...this.lairs.values()].map(({ ground }) => ground)]) part.simplify(isSimple);
    const { shadow } = this.sun;
    shadow.mapSize.setScalar(isSimple ? 1024 : 2048);
    shadow.normalBias = isSimple ? 0.07 : 0.04;
    // It is made again in the new size.
    shadow.map?.dispose();
    shadow.map = null;
  }

  /** The items on the ground that can be seen, for the signs over them. */
  get finds(): LootSign[] {
    return this.loot.signs;
  }

  private get giant(): Giant {
    return this.lairs.get(this.boss)!.giant;
  }

  /** Puts the world and the arenas where they are as seen from the boss. */
  private place(): void {
    const here = SITES[this.boss];
    this.world.position.set(-here.x, 0, -here.z);
    for (const [boss, { group }] of this.lairs) {
      const { x, z } = SITES[boss];
      group.position.set(x - here.x, 0, z - here.z);
    }
  }

  /** Another boss is next, so everything counts from there. */
  private meet({ boss, roams }: Picture): void {
    if (boss === this.boss) return;
    this.boss = boss;
    this.place();
    if (roams) return;
    this.turning.start({ x: 0, y: 0.3, z: 0 });
    this.spectacle.change(new Vector3(0, 4.5, 0), STONES[boss].light);
  }

  /** Call for everything that happened, with the picture it happened in. */
  react(event: SessionEvent, picture: Picture): void {
    this.picture = picture;
    this.meet(picture);
    const { me, team } = picture;
    const { giant, chips, follow, spectacle } = this;
    switch (event.type) {
      case 'won':
        spectacle.won(giant.chest(me.at));
        chips.burst(new Vector3(0, 4, 0), STONE, 60, new Vector3(0, 3, 0), 0.4);
        follow.shake(0.5);
        break;
      case 'found':
        if (event.from === 'boss') this.loot.win(event.item, me.at);
        return;
      case 'reeling':
        this.opening.start({ x: 0, y: 0.3, z: 0 });
        spectacle.flash(giant.face, GOLD, 9, 0.35);
        spectacle.sparks(giant.chest(me.at), GOLD, 40, new Vector3(0, 4, 0), 10);
        chips.burst(giant.chest(me.at), STONE, 26, new Vector3(0, 4, 0), 0.26);
        follow.shake(0.35);
        break;
      case 'slain': {
        const { x, y, z } = event.at;
        const middle = new Vector3(x, y + tuning.hunt[event.kind].height / 2, z);
        spectacle.pop(middle, MONSTER_COLORS[event.kind]);
        chips.burst(middle, MONSTER_COLORS[event.kind], 16, new Vector3(0, 3, 0), 0.15);
        break;
      }
      case 'struck':
        if (picture.roams) {
          const spell = picture.spells.find(({ seat, kind }) => seat === event.seat && kind === event.kind);
          if (!spell || !('x' in spell)) break;
          const spot = toWorld(this.boss, spell);
          const isNear = (one: Point) => Math.hypot(one.x - spot.x, one.z - spot.z) < tuning.hunt.special.radius;
          for (const beast of picture.beasts.filter(isNear)) this.monsters.showHurt(beast.id);
          break;
        }
        giant.showHurt();
        chips.burst(giant.chest(me.at), STONE, 5, new Vector3(0, 3, 0), 0.24);
        break;
      case 'phase':
        this.turning.start({ x: 0, y: 0.3, z: 0 });
        spectacle.change(giant.heart, this.moods.now.aura);
        follow.shake(0.6);
        break;
      case 'landed':
        this.showLanding(event, picture);
        break;
      case 'rose':
      case 'gone':
        this.showStone(event, me.at);
        break;
      case 'split':
        this.showSplit(event, picture);
        break;
      case 'shared':
        // Those on the island have shown it when the rock landed.
        if (event.seats.length > 0) break;
        for (const { seat, health } of [me, ...team]) if (health > 0) this.heroes[seat]!.showHurt();
        follow.shake(0.4);
    }
    if (!('seat' in event)) return;
    const figure = [me, ...team].find(({ seat }) => seat === event.seat);
    if (figure) this.reactFor(figure, event);
  }

  /** Shows what somebody did, or what happened to them. */
  private reactFor(figure: Figure, event: Extract<SessionEvent, { seat: number }>): void {
    const { giant, chips, follow, spectacle } = this;
    const hero = this.heroes[figure.seat]!;
    const { x, y, z } = figure.at;
    const body = new Vector3(x, y + 1, z);
    // What happens to the others shakes the view less.
    const shake = (strength: number) => follow.shake(figure === this.picture!.me ? strength : strength / 4);
    switch (event.type) {
      case 'attacked':
        hero.attack();
        this.showAttack(figure, event.target);
        break;
      case 'skill':
        if (roleIn(figure.seat) === 'subDps') this.showVolley(figure, event.targets);
        if (roleIn(figure.seat) === 'dps') this.showWildBreaker(figure, event.targets, shake);
        break;
      case 'second':
        this.showSecond(figure, event.targets);
        break;
      case 'broke': {
        const struck = this.placeOn(event.target, figure.at);
        const out = new Vector3(x - struck.x, 0, z - struck.z).normalize();
        // Every hundred beyond the first was a crack.
        const cracks = Math.min(tuning.keystones.deepCracks.most, Math.floor(event.damage / 150));
        this.showStruck(event.target);
        spectacle.breaker(struck, out.clone().multiplyScalar(4).setY(3), cracks);
        chips.burst(struck, GLOW, 12 + cracks * 9, out.clone().multiplyScalar(5).setY(3), 0.17);
        chips.burst(struck.setY(0.6), STONE, 14, out.multiplyScalar(6).setY(4), 0.24);
        shake(0.2 + 0.08 * cracks);
        break;
      }
      case 'blocked':
        for (const one of this.heroes) one.showBlock();
        chips.burst(body, SHIELD, 14, this.towardSource(event.attack, figure).multiplyScalar(2.5).setY(1.5), 0.1);
        spectacle.strike(body.addScaledVector(this.towardSource(event.attack, figure), 1.2), SHIELD, new Vector3(0, 2, 0), 1);
        shake(0.1);
        break;
      case 'revived':
      case 'leveled':
        this.bursts[figure.seat]!.start({ x, y: y + 0.9, z });
        spectacle.revive(figure.at);
        break;
      case 'parried':
        spectacle.parry(this.towardSource(event.attack, figure).multiplyScalar(0.7).add(body));
        this.bursts[figure.seat]!.start({ x, y: y + 0.9, z });
        chips.burst(body, SPARK, 16, new Vector3(0, 1.5, 0), 0.09);
        shake(0.14);
        break;
      case 'hurt':
        hero.showHurt();
        spectacle.hurt(body);
        shake(0.32);
        if (event.attack.kind === 'rock' || event.attack.kind === 'sling') chips.burst(body, STONE, 14, new Vector3(0, 1, 0));
        break;
      case 'woke':
        spectacle.revive(figure.at);
        break;
      case 'rockReturned': {
        const thrower = event.by === undefined ? undefined : this.monsters.middleOf(event.by);
        if (thrower) {
          const struck = this.toScene(thrower.at);
          this.monsters.showHurt(event.by!);
          chips.burst(struck, STONE, 14, new Vector3(0, 2, 0), 0.14);
          spectacle.strike(struck, GOLD, new Vector3(0, 2, 0), 1.4);
          break;
        }
        this.showStruck(WARDEN);
        const chest = giant.chest(figure.at);
        chips.burst(chest, STONE, 18, new Vector3(chest.x, 1, chest.z), 0.2);
        spectacle.strike(chest, GOLD, new Vector3(chest.x, 2, chest.z), 2);
        shake(0.1);
        break;
      }
    }
  }

  /** The ground bursts open where a big attack lands. It shakes the view of whoever is near. */
  private showLanding({ kind, at }: Extract<SessionEvent, { type: 'landed' }>, { me, arena }: Picture): void {
    const { shocks, chips, follow, spectacle } = this;
    shocks.start(kind, at, arena);
    const near = Math.max(0.3, 1 - Math.hypot(at.x - me.at.x, at.z - me.at.z) / 18);
    follow.shake(JOLT[kind] * near);
    if (kind === 'slam') spectacle.slam(at);
    else if (kind === 'mark') spectacle.mark(at);
    else if (kind === 'skyfall') spectacle.skyfall(at);
    else if (kind === 'meteor') spectacle.meteor(at);
    // Fire and wind come out of its mouth, and have no place where they land.
    if (kind === 'breath' || kind === 'gale') return;
    if (kind === 'quake') {
      chips.burst(new Vector3(0, 0.4, 0), EARTH, 24, new Vector3(0, 4, 0), 0.24);
      return;
    }
    if (kind === 'pillars') {
      spectacle.blast(this.giant.heart, 0xffc890);
      // The side of each pillar that faces the Warden takes the blast.
      for (const { id } of arena.standingStones) {
        const struck = this.placeOn(id, { x: 0, z: 0 });
        this.stones.showHurt(id);
        chips.burst(struck, STONE, 12, new Vector3(-struck.x / 2, 2.5, -struck.z / 2), 0.22);
      }
      return;
    }
    if (kind === 'skyfall') {
      chips.burst(new Vector3(at.x, 1.5, at.z), STONE, 45, new Vector3(0, 6, 0), 0.5);
    }
    const spots = kind === 'slam' ? 5 : kind === 'skyfall' ? 8 : 1;
    for (let i = 0; i < spots; i++) {
      const angle = (i / spots) * Math.PI * 2;
      const wide = kind === 'slam' ? 1.6 : kind === 'skyfall' ? 2.8 : 0;
      const out = new Vector3(Math.cos(angle), 0, Math.sin(angle)).multiplyScalar(wide);
      const from = new Vector3(at.x, 0.3, at.z).add(out);
      chips.burst(from, EARTH, 9, out.multiplyScalar(1.6).setY(4.5), 0.2);
    }
  }

  /** Earth flies up where a pillar or the hand comes out of the ground, and stone when it is broken. */
  private showStone(event: Extract<SessionEvent, { type: 'rose' | 'gone' }>, from: Point): void {
    const { x, z } = event.at;
    const near = Math.max(0.2, 1 - Math.hypot(x - from.x, z - from.z) / 14);
    if (event.type === 'rose') {
      this.spectacle.rise(event.at);
      this.chips.burst(new Vector3(x, 0.2, z), EARTH, 16, new Vector3(0, 4.5, 0), 0.2);
      this.follow.shake(0.25 * near);
    } else if (event.broken) {
      const [height, count] = event.kind === 'pillar' ? [2, 34] : [1.2, 24];
      this.spectacle.crumble(event.at, height);
      this.chips.burst(new Vector3(x, height, z), STONE, count, new Vector3(0, 2, 0), 0.32);
      this.follow.shake(0.35 * near);
    }
  }

  /** The ground comes apart between the islands, or a part of it falls. */
  private showSplit(part: Pick<Loss, 'island' | 'ring'>, { arena }: Picture): void {
    const isGone = (tile: Tile) => isPartOf(tile, part);
    const gone = arena.tiles.filter(isGone);
    this.spectacle.breakOff(gone);
    for (const { x, z } of gone) {
      this.chips.burst(new Vector3(x, 0.1, z), EARTH, 4, new Vector3(0, 3, 0), 0.22);
    }
    this.follow.shake(0.7);
  }

  /** From a place in the world to one in the scene. */
  private toScene(at: Vector3): Vector3 {
    const { x, z } = SITES[this.boss];
    return new Vector3(at.x - x, at.y, at.z - z);
  }

  /** The way from somebody to where an attack on them comes from, 1 m long. */
  private towardSource({ by }: Attack, { at }: Figure): Vector3 {
    const attacker = by === undefined ? undefined : this.monsters.middleOf(by);
    const { x, z } = attacker ? this.toScene(attacker.at) : { x: 0, z: 0 };
    return new Vector3(x - at.x, 0, z - at.z).normalize();
  }

  /** A Breaker on a small monster. In a fight, the room tells of each of them. */
  private showWildBreaker({ at }: Figure, [target]: number[], shake: (strength: number) => void): void {
    const id = monsterIn(target);
    if (target === undefined || id === undefined) return;
    const cracks = this.picture!.beasts.find((one) => one.id === id)?.cracks ?? 0;
    const struck = this.placeOn(target, at);
    const out = new Vector3(at.x - struck.x, 0, at.z - struck.z).normalize();
    this.showStruck(target);
    this.spectacle.breaker(struck, out.clone().multiplyScalar(4).setY(3), Math.min(2, cracks));
    this.chips.burst(struck, GLOW, 10 + cracks * 4, out.multiplyScalar(5).setY(3), 0.13);
    shake(0.18);
  }

  /** The place on a target that something strikes which comes from `from`. */
  private placeOn(target: number, from: Point, height = 1.5): Vector3 {
    const beast = this.monsters.middleOf(monsterIn(target) ?? -1);
    if (beast) {
      const middle = this.toScene(beast.at);
      return middle.add(new Vector3(from.x - middle.x, 0, from.z - middle.z).setLength(beast.radius * 0.8));
    }
    const stone = this.picture!.arena.stones.find(({ id }) => id === target);
    const middle = stone ? middleOf(stone) : { x: 0, z: 0 };
    const radius = stone ? stoneRadius(stone.kind) : tuning.warden.radius - 0.3;
    const out = new Vector3(from.x - middle.x, 0, from.z - middle.z).setLength(radius);
    return new Vector3(middle.x, height, middle.z).add(out);
  }

  /** The same for an arrow or an orb, which goes for the Warden's chest, or for the shield in front of it. */
  private markOn(target: number, from: Point): Vector3 {
    if (target !== WARDEN) return this.placeOn(target, from, 1.7).add(jitter(monsterIn(target) === undefined ? 0.3 : 0.12));
    const { isShielded } = this.picture!;
    return (isShielded ? this.shield.side(from) : this.giant.chest(from)).add(jitter(0.9));
  }

  /** Lights up whatever has been struck for a moment. */
  private showStruck(target: number): void {
    const id = monsterIn(target);
    if (id !== undefined) this.monsters.showHurt(id);
    else if (target !== WARDEN) this.stones.showHurt(target);
    else if (this.picture!.isShielded) this.shield.showHit();
    else this.giant.showHurt();
  }

  /** An attack from close by lands at once. An arrow or an orb takes a moment to get there. */
  private showAttack({ seat, at, stats, state: { facing } }: Figure, target: number | undefined): void {
    const { chips, shots } = this;
    const role = roleIn(seat);
    const land = (struck: Vector3, color: number, count: number) => {
      this.showStruck(target!);
      const isWard = target === WARDEN && this.picture!.isShielded;
      const back = new Vector3(at.x - struck.x, 0, at.z - struck.z).setLength(2.5);
      chips.burst(struck, isWard ? WARD : color, count, back);
      const spark = isWard ? WARD : role === 'healer' ? 0x9dffe0 : role === 'subDps' ? 0xd9a8ff : 0xffd08a;
      this.spectacle.strike(struck, spark, back, role === 'dps' ? 0.9 : 0.45);
    };
    if (role === 'tank' || role === 'dps') {
      const id = monsterIn(target);
      if (target !== undefined) land(this.placeOn(target, at), id === undefined ? STONE : MONSTER_COLORS[POSTS[id]!.kind], 6);
      return;
    }

    const from = this.heroes[seat]!.muzzle();
    if (target === undefined) return this.shootPast(role, stats.reach, from, Math.atan2(facing.z, facing.x));
    const struck = this.markOn(target, at);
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

  /** A fan of arrows: one into every target for each crack, and a few that go past. */
  private showVolley({ seat, at, stats, state: { facing } }: Figure, targets: number[]): void {
    const { chips, shots } = this;
    const from = this.heroes[seat]!.muzzle();
    for (const target of targets) {
      // One arrow is enough for a small monster.
      for (let i = 0; i < (monsterIn(target) === undefined ? stats.volleyCracks : 1); i++) {
        const struck = this.markOn(target, at);
        const onArrive = () => {
          this.showStruck(target);
          this.spectacle.strike(struck, GLOW, new Vector3(at.x, 2, at.z).multiplyScalar(0.3), 0.8);
          chips.burst(struck, GLOW, 12, new Vector3(at.x, 2, at.z).multiplyScalar(0.3), 0.15);
        };
        shots.send('arrow', from, () => struck, SPEED.arrow, { onArrive });
      }
    }
    const aim = Math.atan2(facing.z, facing.x);
    for (const aside of STRAY) this.shootPast('subDps', stats.reach, from, aim + radians(aside));
  }

  private showSecond({ seat, at }: Figure, [target]: number[]): void {
    const { shots, spectacle } = this;
    const { x, y, z } = at;
    const role = roleIn(seat);
    const from = this.heroes[seat]!.muzzle();
    if (role === 'dps') spectacle.enrage(at);
    if (role === 'healer') {
      this.protecting.start({ x, y: y + 0.3, z });
      spectacle.protect(at);
    }
    if (target === undefined) return;
    const struck = target === WARDEN && role === 'tank' ? this.giant.chest(at).setY(3) : this.markOn(target, at);
    const back = new Vector3(x - struck.x, 0, z - struck.z).setLength(3);
    if (role === 'subDps') {
      const onArrive = () => {
        this.showStruck(target);
        spectacle.strike(struck, WEAK, back, 1.6);
      };
      shots.send('mark', from, () => struck, SPEED.mark, { onArrive });
      return;
    }
    // There and back takes the same time from everywhere, so that it is in hand again when it should be.
    const speed = Math.max(1, from.distanceTo(struck)) / (THROW_TIME / 2);
    const onArrive = () => {
      this.showStruck(target);
      spectacle.strike(struck, SHIELD, back, 1.8);
      this.chips.burst(struck, STONE, 14, back, 0.2);
      if (seat === this.picture!.me.seat) this.follow.shake(0.12);
      const hand = () => {
        const figure = [this.picture!.me, ...this.picture!.team].find((one) => one.seat === seat);
        const { at: now } = figure ?? { at };
        return new Vector3(now.x, now.y + 1.1, now.z);
      };
      shots.send('shield', struck, hand, speed, { curve: 0.25 });
    };
    shots.send('shield', from, () => struck, speed, { curve: 0.1, onArrive });
  }

  /** Something that hits nothing flies on to the end of its reach. */
  private shootPast(role: Role, reach: number, from: Vector3, aim: number): void {
    const end = new Vector3(Math.cos(aim), -0.05, Math.sin(aim)).multiplyScalar(reach).add(from);
    const kind = role === 'healer' ? 'orb' : 'arrow';
    this.shots.send(kind, from, () => end, SPEED[kind]);
  }

  /** Draws one frame. */
  draw(picture: Picture, { look, menuWidth, spot, way, moves, byTouch }: View, elapsed: number): void {
    this.picture = picture;
    this.meet(picture);
    const { me, team, circles, arena, changesUntil, strikes, roams } = picture;
    const { sight } = this.follow;
    // The whole island rumbles while the ground changes.
    if (me.time < changesUntil) this.follow.shake(0.05);
    this.follow.follow(me.at, look, me.state.dashLeft > 0, elapsed, picture.roams ? this.room : undefined);
    this.makeRoom(menuWidth, elapsed);
    this.drawSpecials(picture, elapsed);

    this.drawWorld(picture, elapsed);
    this.drawLairs(picture, elapsed);
    this.shield.draw(picture, elapsed);
    this.stones.draw(picture, sight, elapsed);
    this.skyfall.draw(strikes.find(({ kind }) => kind === 'skyfall'), me.time);
    const rocks = strikes.filter(({ kind, landsAt }) => kind === 'meteor' && me.time < landsAt);
    for (const [index, meteor] of this.meteors.entries()) meteor.draw(rocks[index], me.time);
    for (const [seat, hero] of this.heroes.entries()) {
      const figure = [me, ...team].find((one) => one.seat === seat);
      hero.group.visible = figure !== undefined;
      if (figure) hero.pose(figure, figure === me ? undefined : sight, elapsed);
    }
    this.lay(this.warnings.group, me.at);
    this.warnings.group.position.y = Math.max(roams ? me.at.y : 0, me.at.y) + 0.05;
    this.warnings.draw(me.health > 0 ? comingAt(picture) : [], me, byTouch);
    this.circles.draw(circles, me.time, this.lay);
    this.preview.draw(spot, this.lay);
    // Out in the world, whoever goes down gets up by themselves.
    this.revivals.draw(roams ? [] : [me, ...team]);
    this.drawHunt(picture, elapsed);
    this.loot.draw(picture.drops, me.time, (at) => toArena(this.boss, at), this.heightAt, this.spectacle, elapsed);
    this.guide.draw(me.at, way, elapsed);
    this.pings.draw(picture.pings, [me, ...team], arena, me.time);
    this.shots.update(elapsed, this.lightUp);
    this.fillAir(picture, moves, elapsed);
    this.markWeakSpot(picture, elapsed);
    this.shocks.update(elapsed);
    for (const wave of [this.opening, this.turning, this.protecting, ...this.bursts]) wave.update(elapsed);
    this.chips.update(elapsed);
    this.renderer.render(this.scene, this.camera);
    if (this.sharpness.look(elapsed)) this.fitWindow();
  }

  /** The special skills also take over the sky, the camera and the edge of the picture. */
  private drawSpecials({ spells: all, me, team }: Picture, elapsed: number): void {
    const origins = new Map(all.map((spell) => {
      if (!('x' in spell)) return [spell, new Vector3()];
      return [spell, new Vector3(spell.x, this.heightAt(spell), spell.z)];
    }));
    const spells = all.filter((spell) => Math.hypot(origins.get(spell)!.x - me.at.x, origins.get(spell)!.z - me.at.z) < SPELL_REACH);
    const { camera, follow, moods, overlay, specials } = this;
    const effect = specials.draw(spells, (index) => origins.get(spells[index]!)!, [me, ...team], me.time, camera, elapsed);
    moods.cover(effect.sky, effect.tint);
    follow.widen(effect.grand, elapsed);
    overlay.draw(camera, effect.edge, effect.edgeColor, effect.lines, elapsed);
  }

  /** How high the ground is at a place in the scene. During a fight, all of it is level. */
  private readonly heightAt = (at: Point): number => {
    if (!this.picture!.roams) return 0;
    const { x, z } = toWorld(this.boss, at);
    return groundAt(x, z) ?? 0;
  };

  /** Puts something flat on the ground, also on the side of a hill. */
  private readonly lay: Lay = (thing, { x, z }) => {
    const REACH = 1.2;
    const slope = (dx: number, dz: number) => (this.heightAt({ x: x + dx, z: z + dz }) - this.heightAt({ x: x - dx, z: z - dz })) / (2 * REACH);
    const up = new Vector3(-slope(REACH, 0), 1, -slope(0, REACH)).normalize();
    thing.position.set(x, this.heightAt({ x, z }) + ON_GROUND, z);
    // Nothing leans over the edge of the land.
    if (up.y > 0.85) thing.quaternion.setFromUnitVectors(UP, up);
    else thing.quaternion.identity();
  };

  /** The camps, the small monsters in them, and the rocks that some of them throw. */
  private drawHunt(picture: Picture, elapsed: number): void {
    const { beasts, me, team, place, roams } = picture;
    const { camps, monsters, spectacle } = this;
    const isSeen = roams || place.x < 0;
    camps.group.visible = monsters.group.visible = isSeen;
    if (!isSeen) return;
    const figureOf = (seat: number | undefined) => [me, ...team].find((one) => one.seat === seat);
    const toScene = (at: Point) => toArena(this.boss, at);
    camps.draw(place, (camp) => picture.leftIn(camp) > 0, toScene, spectacle, elapsed);
    const rocks = monsters.draw({
      beasts,
      place,
      timeOf: (seat) => figureOf(seat)?.time ?? me.time,
      chest: (seat) => {
        const figure = figureOf(seat);
        const { x, z } = SITES[this.boss];
        return figure && new Vector3(figure.at.x + x, figure.at.y + 1, figure.at.z + z);
      },
    }, elapsed);
    for (const rock of rocks) spectacle.trail(this.toScene(rock), elapsed);
  }

  /** The sky, the light, and everything on the land. */
  private drawWorld({ boss, phase, beaten, roams, place, me }: Picture, elapsed: number): void {
    const close = BOSSES.find((one) => Math.hypot(place.x - SITES[one].x, place.z - SITES[one].z) < REALM);
    const realm = roams ? close : boss;
    const mood = this.moods.update(realm, realm === boss && (!roams || beaten) ? phase : 0, beaten && realm === boss, elapsed);
    const { sun, air, scene, camera } = this;
    sun.intensity = mood.bright;
    air.intensity = mood.soft;
    (scene.fog as Fog).far = mood.far;
    // Shadows follow a traveler in steps, so that their edges do not crawl.
    const step = (value: number) => (roams ? Math.round(value / 4) * 4 : 0);
    sun.target.position.set(step(me.at.x), roams ? me.at.y : 0, step(me.at.z));
    sun.position.copy(SUN).multiplyScalar(1.4).add(sun.target.position);
    this.sky.draw(mood, camera.position.clone().sub(this.world.position), elapsed);
    this.land.draw(place, elapsed);
    this.things.draw(roams ? undefined : boss, elapsed);
  }

  /** The boss of the fight, and the others, who wait on their own ground and look at whoever comes close. */
  private drawLairs(picture: Picture, elapsed: number): void {
    const { me, place, roams } = picture;
    const { aura } = this.moods.now;
    const { projectionMatrix, matrixWorldInverse } = this.camera;
    const seen = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(projectionMatrix, matrixWorldInverse));
    for (const [boss, { group, ground, giant }] of this.lairs) {
      const isRival = boss === this.boss;
      const [x, z] = [place.x - SITES[boss].x, place.z - SITES[boss].z];
      const far = Math.hypot(x, z);
      // The camera was there a frame ago, so there is some room around each island.
      const isSeen = far < REALM || seen.intersectsSphere(new Sphere(group.position, REALM));
      ground.group.visible = isSeen && (isRival || far < TOO_FAR);
      ground.showPlants(far < PLANTS);
      if (isRival && (!roams || picture.beaten)) {
        ground.draw(picture, elapsed);
        giant.pose(picture, this.follow.sight, aura, elapsed);
        continue;
      }
      const quiet = {
        ...{ attacks: [], strikes: [], arena: this.quietArena, team: [], heading: Math.atan2(z, x), reelsUntil: -Infinity },
        ...{ changesUntil: -Infinity, eyesOn: undefined, cracks: 0, beaten: false, isStopped: false, spells: [], weakSpot: undefined },
      };
      if (ground.group.visible) ground.draw({ ...quiet, me, boss }, elapsed);
      const sight = new Line3(this.follow.sight.start.clone().sub(group.position), this.follow.sight.end.clone().sub(group.position));
      giant.pose({ ...picture, ...quiet, boss }, sight, isRival ? aura : AURAS[boss], elapsed);
    }
  }

  /** What the camera has to keep out of in the world. */
  private readonly room: Room = {
    free: (from, back) => {
      const { boss } = this;
      const STEPS = 16;
      for (let i = 2; i <= STEPS; i++) {
        const at = back.clone().multiplyScalar(i / STEPS).add(from);
        const place = toWorld(boss, at);
        const isIn = thingsNear(place.x, place.z).some((thing) => {
          const isBig = thing.radius > 1.9 && thing.kind !== 'rock';
          return isBig && at.y < thing.y + thing.height && wayOutOf(thing, place, 0.35);
        });
        if (isIn) return Math.max(0.12, (i - 1.4) / STEPS);
      }
      return 1;
    },
    ground: (at) => {
      const { x, z } = toWorld(this.boss, at);
      return groundAt(x, z) ?? -50;
    },
  };

  /** Everyone sees where to hit for more. */
  private markWeakSpot({ weakSpot, me }: Picture, elapsed: number): void {
    const eye = this.camera.position;
    const isWarden = weakSpot === WARDEN;
    // On the side of the Warden that this player sees.
    const spot = weakSpot === undefined ? undefined : isWarden ? this.giant.chest(eye) : this.placeOn(weakSpot, eye, 1.6);
    if (spot && isWarden && me.health > 0) spot.y = 4;
    this.weakMark.draw(spot, isWarden ? 1 : 0.65, eye, elapsed);
  }

  /** Whatever a healer sends off leaves light behind. */
  private readonly lightUp = (kind: Kind, at: Vector3): void => {
    if (kind === 'arrow') return;
    if (kind === 'shield' || kind === 'mark') {
      this.spectacle.flash(at.clone(), kind === 'shield' ? SHIELD : WEAK, 0.8, 0.22);
      return;
    }
    const color = kind === 'orb' ? 0x7ff0cf : 0x8dffb0;
    this.spectacle.flash(at.clone().add(jitter(0.12)), color, kind === 'orb' ? 0.9 : 0.55, 0.3);
  };

  /** Everything that comes at a steady pace: dust under people's feet, sparks, fire, and what drifts on the wind. */
  private fillAir(picture: Picture, moves: Move[], elapsed: number): void {
    const { spectacle, giant, skyfall, camera } = this;
    const { me, team, strikes, boss, phase, beaten, circles, arena, heading } = picture;
    const figures = [me, ...team];
    for (const move of moves) spectacle.move(move, ROLE_COLORS[roleIn(move.figure.seat)]);
    for (const { seat, at, state, stats } of figures) {
      if (state.dashLeft > 0) spectacle.streak(at, ROLE_COLORS[roleIn(seat)], elapsed, seat);
      if (state.frenzyLeft > 0) spectacle.rage(at, elapsed, seat);
      if (stats.weapon && Math.random() < GLINTS[stats.weapon] * elapsed) {
        const spot = this.heroes[seat]!.muzzle().add(jitter(0.16));
        spectacle.flash(spot, RARITY_GLOWS[stats.weapon], 0.55, 0.45);
      }
    }
    for (const strike of strikes) {
      const { kind, landsAt } = strike;
      const left = (landsAt - me.time) * STEP;
      if (kind === 'breath' && breathes(strike, me.time) && !giant.isReeling) spectacle.breathe(giant.mouth, heading, elapsed);
      if (kind === 'gale' && isBlowing(landsAt, me.time)) {
        spectacle.blow(elapsed);
        this.follow.shake(0.03);
      }
      if (left <= 0) continue;
      if (kind === 'breath' && left < 1.5) spectacle.gather(giant.mouth, 0xff8a30, 0.7 * (1 - left / 1.5), elapsed);
      if (kind === 'pillars' && left < 2.4) spectacle.gather(giant.heart, 0xffc890, 1 - left / 2.4, elapsed);
      if (kind === 'slam' && left < 1.6) spectacle.steam(giant.fistAt, 0xff8a4a, 1, elapsed);
    }
    if (giant.isReeling) spectacle.steam(giant.heart, GLOW, 1, elapsed);
    if (giant.rockAt) spectacle.trail(giant.rockAt, elapsed);
    for (const { rockAt, radius } of [skyfall, ...this.meteors]) if (rockAt) spectacle.burn(rockAt, radius, elapsed);
    for (const far of this.ripples.draw(strikes, me.time, this.moods.now.aura)) spectacle.tremble(far, elapsed);
    const burning = arena.fires.length === 0 ? [] : arena.tiles.filter((tile) => arena.isBurning(tile) && arena.standing(tile.q, tile.r));
    if (burning.length > 0) spectacle.flames(burning, elapsed);
    spectacle.mend(circles, this.heightAt, elapsed);
    spectacle.drift(me.at, boss, phase, beaten, elapsed);
    const scale = (this.renderer.domElement.height / 2) * camera.projectionMatrix.elements[5]!;
    spectacle.update(scale, elapsed);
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
    this.renderer.setPixelRatio(this.sharpness.ratio);
    this.renderer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight;
  }
}

/** How often light runs along a better weapon, in times a second. */
const GLINTS = { normal: 0, magic: 4, rare: 9, unique: 14 };

const UP = new Vector3(0, 1, 0);

/** What glows on the bosses while nobody fights them. */
const AURAS: Record<Boss, Color> = { warden: new Color(0x58e0ff), ember: new Color(0xff8a2a), storm: new Color(0x66ffe0) };

function createLair(boss: Boss): Lair {
  const group = new Group();
  const ground = new Ground();
  const giant = new Giant(boss);
  group.add(ground.group, giant.group);
  return { group, ground, giant };
}

/** A random step of up to `most` metres each way. */
const jitter = (most: number) =>
  new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(2 * most);
