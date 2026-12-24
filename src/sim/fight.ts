import { radians, STEP, steps, tuning } from '../tuning';
import { Arena, gridToWorld } from './arena';
import {
  type Actions,
  countDown,
  createPlayer,
  inPlay,
  movePlayer,
  type Player,
  returnToIsland,
  standStill,
} from './player';
import {
  type Attack,
  type AttackKind,
  createWarden,
  directWarden,
  distanceFromWarden,
  swipeReaches,
  type Warden,
} from './warden';

/** Something that happened in the last step, for the screen to show. */
export type FightEvent =
  | { type: 'swing'; player: Player; hit: boolean }
  | { type: 'parried'; player: Player; kind: AttackKind }
  /** `early` means the player did press parry, but too soon. */
  | { type: 'hurt'; player: Player; kind: AttackKind; early: boolean }
  /** The player pressed parry just after a hit landed. */
  | { type: 'late'; player: Player }
  /** A parry cancelled nothing, and no hit had just landed either. */
  | { type: 'missed'; player: Player }
  | { type: 'rockReturned' }
  | { type: 'fell'; player: Player }
  | { type: 'returned'; player: Player }
  | { type: 'won' }
  | { type: 'lost' };

/** A parry pressed this long after a hit counts as a late try at it. */
const LATE = steps(0.3);
/** Attacks stay in the list this long after they land, so the screen can finish them. */
const AFTERMATH = steps(1);

/** The whole game state. It knows nothing about drawing, sound or input devices. */
export class Fight {
  /** Steps since the fight began. It keeps counting after the end, so that everything can come to rest. */
  time = 0;
  /** Steps until the fight was over, or until now. */
  duration = 0;
  outcome: 'fighting' | 'won' | 'lost' = 'fighting';
  events: FightEvent[] = [];
  /** How many of the attacks that reached a player were parried. */
  readonly tally: Record<AttackKind, { parried: number; total: number }> = {
    swipe: { parried: 0, total: 0 },
    rock: { parried: 0, total: 0 },
  };

  constructor(
    readonly arena: Arena,
    readonly players: Player[],
    readonly warden: Warden,
  ) {}

  /** Advances the fight by one step. `actions` lines up with `players`. */
  step(actions: Actions[]): void {
    this.time += 1;
    if (this.outcome === 'fighting') this.duration += 1;
    this.events = [];
    this.players.forEach((player, index) => {
      this.stepPlayer(player, actions[index] ?? standStill(player.facing));
    });
    this.separateBodies();
    // After a loss, the attacks that are under way still land, but on nobody.
    if (this.outcome !== 'won') this.stepWarden();
    for (const player of this.players) this.endParry(player);
    this.checkOutcome();
  }

  private stepPlayer(player: Player, asked: Actions): void {
    if (player.respawnLeft > 0) {
      player.respawnLeft -= 1;
      if (player.respawnLeft === 0) {
        returnToIsland(player);
        this.events.push({ type: 'returned', player });
      }
      return;
    }

    const able = player.health > 0 && player.stuckLeft === 0;
    const actions = able ? asked : standStill(asked.aim);
    player.stuckLeft = countDown(player.stuckLeft);
    player.sinceHurt += 1;

    if (actions.parry && player.parryLeft === 0) {
      player.parryLeft = steps(tuning.parry.window);
      if (player.sinceHurt <= LATE) this.events.push({ type: 'late', player });
    }
    player.attackCooldown = countDown(player.attackCooldown);
    if (actions.attack && player.attackCooldown === 0 && player.parryLeft === 0) {
      this.swing(player, actions.aim);
    }

    movePlayer(player, actions, this.arena);

    if (player.position.y < -tuning.fall.depth) {
      player.respawnLeft = steps(tuning.fall.respawnDelay);
      player.health = Math.max(0, player.health - tuning.fall.damage);
      this.events.push({ type: 'fell', player });
    } else if (inPlay(player) && this.outcome === 'fighting') {
      player.health = Math.min(tuning.health, player.health + tuning.solo.healing * STEP);
    }
  }

  private swing(player: Player, aim: Actions['aim']): void {
    player.attackCooldown = steps(tuning.attack.interval);
    const hit = this.outcome === 'fighting' && bladeReachesWarden(player, aim);
    if (hit) this.hurtWarden(tuning.attack.damage);
    this.events.push({ type: 'swing', player, hit });
  }

  private hurtWarden(damage: number): void {
    this.warden.health = Math.max(0, this.warden.health - damage);
  }

  private stepWarden(): void {
    const { warden, time } = this;
    warden.attacks = warden.attacks.filter((attack) => time <= attack.landsAt + AFTERMATH);

    const target = this.players
      .filter(inPlay)
      .sort((a, b) => distanceFromWarden(a.position) - distanceFromWarden(b.position))[0];
    if (target) directWarden(warden, target, time);

    for (const attack of warden.attacks) {
      if (attack.landsAt === time) this.land(attack);
      const returnsAt = attack.landsAt + steps(tuning.warden.rock.returnTime);
      if (attack.kind === 'rock' && attack.result === 'parried' && returnsAt === time) {
        this.hurtWarden(tuning.warden.rock.returnDamage);
        this.events.push({ type: 'rockReturned' });
      }
    }
  }

  private land(attack: Attack): void {
    const { kind, target: player } = attack;
    if (!inPlay(player) || (kind === 'swipe' && !swipeReaches(player))) {
      attack.result = 'missed';
      return;
    }

    this.tally[kind].total += 1;
    if (player.parryLeft > 0) {
      attack.result = 'parried';
      player.parryLeft = 0;
      this.tally[kind].parried += 1;
      this.events.push({ type: 'parried', player, kind });
      return;
    }

    attack.result = 'hurt';
    player.health = Math.max(0, player.health - tuning.warden[kind].damage);
    player.sinceHurt = 0;
    this.events.push({ type: 'hurt', player, kind, early: player.stuckLeft > 0 });
  }

  /** Runs out a parry, and leaves the player stuck if it cancelled nothing. */
  private endParry(player: Player): void {
    if (player.parryLeft === 0) return;
    player.parryLeft -= 1;
    if (player.parryLeft > 0) return;
    player.stuckLeft = steps(tuning.parry.missPenalty);
    const late = player.sinceHurt <= LATE + steps(tuning.parry.window);
    if (!late) this.events.push({ type: 'missed', player });
  }

  private checkOutcome(): void {
    if (this.outcome !== 'fighting') return;
    if (this.warden.health === 0) {
      this.outcome = 'won';
      for (const attack of this.warden.attacks) attack.result ??= 'missed';
    } else if (this.players.every((player) => player.health === 0)) {
      this.outcome = 'lost';
    } else {
      return;
    }
    this.events.push({ type: this.outcome });
  }

  /** Players are solid: two that overlap each give way by half. */
  private separateBodies(): void {
    this.players.forEach((a, index) => {
      for (const b of this.players.slice(index + 1)) {
        if (a.respawnLeft > 0 || b.respawnLeft > 0) continue;
        if (Math.abs(a.position.y - b.position.y) >= tuning.body.height) continue;
        const dx = b.position.x - a.position.x;
        const dz = b.position.z - a.position.z;
        const distance = Math.hypot(dx, dz);
        const overlap = 2 * tuning.body.radius - distance;
        if (overlap <= 0) continue;
        const x = distance > 0 ? dx / distance : 1;
        const z = distance > 0 ? dz / distance : 0;
        a.position.x -= (x * overlap) / 2;
        a.position.z -= (z * overlap) / 2;
        b.position.x += (x * overlap) / 2;
        b.position.z += (z * overlap) / 2;
      }
    });
  }
}

/** The Warden fills a wide angle up close, so the aim only has to fall near its edge. */
function bladeReachesWarden(player: Player, aim: Actions['aim']): boolean {
  const { x, z } = player.position;
  if (distanceFromWarden(player.position) > tuning.attack.reach) return false;
  const distance = Math.hypot(x, z);
  const off = Math.acos(Math.max(-1, Math.min(1, -(aim.x * x + aim.z * z) / distance)));
  const edge = Math.asin(Math.min(1, tuning.warden.radius / distance));
  return off <= edge + radians(tuning.attack.lockOn);
}

/** One player against the Warden, starting near the edge of the island. */
export function createSoloFight(): Fight {
  const arena = new Arena({ ...tuning.island, core: tuning.warden.radius });
  const player = createPlayer(gridToWorld(tuning.island.lastRing - 1, 0));
  return new Fight(arena, [player], createWarden(tuning.solo.wardenHealth, player.position));
}
