import { steps, tuning } from '../tuning';
import { Arena, gridToWorld } from './arena';
import { type Actions, createPlayer, movePlayer, NO_ACTIONS, type Player, startPush } from './player';

/** The whole game state. It knows nothing about drawing, sound or input devices. */
export class World {
  constructor(
    readonly arena: Arena,
    readonly players: Player[],
  ) {}

  /** Advances the game by one step. `actions` lines up with `players`. */
  step(actions: Actions[]): void {
    const actionsOf = (index: number) => actions[index] ?? NO_ACTIONS;

    this.resolveShoves(actionsOf);
    this.players.forEach((player, index) => {
      if (player.respawnLeft === 0) {
        movePlayer(player, actionsOf(index), this.arena);
        if (player.position.y < -tuning.fall.depth) {
          player.respawnLeft = steps(tuning.fall.respawnDelay);
        }
      } else if (--player.respawnLeft === 0) {
        respawn(player);
      }
    });
    this.separateBodies();
  }

  /** Finds every hit before applying any, so two players can shove each other at once. */
  private resolveShoves(actionsOf: (index: number) => Actions): void {
    const hits: { target: Player; direction: Player['facing'] }[] = [];
    this.players.forEach((player, index) => {
      if (player.shoveCooldown > 0) player.shoveCooldown -= 1;
      if (!actionsOf(index).shove || player.shoveCooldown > 0) return;
      if (player.respawnLeft > 0 || player.pushLeft > 0) return;
      player.shoveCooldown = steps(tuning.shove.cooldown);
      for (const target of this.players) {
        if (target !== player && shoveReaches(player, target)) {
          hits.push({ target, direction: player.facing });
        }
      }
    });
    for (const { target, direction } of hits) startPush(target, direction);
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

function shoveReaches(player: Player, target: Player): boolean {
  if (target.respawnLeft > 0) return false;
  if (Math.abs(target.position.y - player.position.y) >= tuning.body.height) return false;
  const dx = target.position.x - player.position.x;
  const dz = target.position.z - player.position.z;
  const distance = Math.hypot(dx, dz);
  if (distance > tuning.shove.reach) return false;
  const ahead = dx * player.facing.x + dz * player.facing.z;
  return ahead >= distance * Math.cos((tuning.shove.halfAngle * Math.PI) / 180);
}

/** Puts a player back at their start. They keep the crown setting, which is a test switch for now. */
export function respawn(player: Player): void {
  Object.assign(player, createPlayer(player.spawn), { wearsCrown: player.wearsCrown });
}

/**
 * Two outer islands with the 4 m gap between them, for tuning movement.
 * Player 0 is controlled. Player 1 stands still, as something to shove.
 */
export function createMovementWorld(): World {
  const arena = new Arena([
    { q: 0, r: 0, rings: 2 },
    { q: 7, r: 0, rings: 2 },
  ]);
  return new World(arena, [createPlayer(gridToWorld(0, 0)), createPlayer(gridToWorld(1, -2))]);
}
