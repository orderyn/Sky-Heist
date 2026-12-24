import { tuning } from '../tuning';
import { stepBeside } from './beside';
import type { PlayerEvent } from './combat';
import { Fight, type Fighter, type Outcome } from './fight';
import { type Actions, createPlayer, type Player, standStill } from './player';
import { type Role, ROLES } from './roles';
import { type Attack, type AttackKind, createWarden } from './warden';

const TO_WARDEN = { x: -1, z: 0 };

type DuelEvent = (PlayerEvent | { type: Outcome }) & { at: number };

/**
 * For tests: one player against the Warden with nothing between the player's
 * side of the rules and the shared side. `distance` is from the player to the
 * edge of the Warden's body, which faces them.
 */
export class Duel {
  readonly player: Player;
  readonly warden = createWarden(tuning.untilPhases.wardenHealth, TO_WARDEN, () => 0);
  readonly fight: Fight;
  private readonly fighter: Fighter;
  private readonly seat: number;

  constructor(distance: number, role: Role = 'dps') {
    this.seat = ROLES.indexOf(role);
    this.player = createPlayer({ x: tuning.warden.radius + distance, z: 0 }, role);
    this.warden.heading = 0;
    this.fighter = { ...this.player, seat: this.seat, revival: 0, playedBy: 'person' };
    this.fight = new Fight(0, this.warden, [this.fighter]);
    this.fight.outcome = 'fighting';
  }

  /** Stops the Warden from starting attacks of its own. */
  calm(): this {
    this.warden.swipeCooldown = this.warden.rockCooldown = Infinity;
    return this;
  }

  /** Health is kept on both sides of the rules. */
  set health(health: number) {
    this.fighter.health = this.player.health = health;
  }

  /** Puts someone else on the team, who does nothing by themselves. */
  addTeammate(role: Role, x: number, z: number): Fighter {
    const seat = ROLES.indexOf(role);
    const fighter: Fighter = { ...createPlayer({ x, z }, role), seat, revival: 0, playedBy: 'person' };
    this.fight.fighters.push(fighter);
    return fighter;
  }

  /** Starts an attack that lands in `delay` steps. */
  attackIn(kind: AttackKind, delay: number): Attack {
    const { time } = this.fight;
    const id = this.warden.nextAttackId++;
    const attack: Attack = { id, kind, target: this.seat, startsAt: time, landsAt: time + delay };
    this.warden.attacks.push(attack);
    return attack;
  }

  /** Runs steps and gives everything that happened. */
  run(count: number, act: (step: number) => Partial<Actions> = () => ({})): DuelEvent[] {
    const { player, fighter, fight, seat } = this;
    const all: DuelEvent[] = [];
    for (let i = 0; i < count; i++) {
      const before = fight.outcome;
      const events = stepBeside(fight, seat, player, { ...standStill(TO_WARDEN), ...act(i) });
      fight.step();
      player.health = fighter.health;
      all.push(...events.map((event) => ({ ...event, at: fight.time })));
      if (fight.outcome !== before) all.push({ type: fight.outcome, at: fight.time });
    }
    return all;
  }
}
