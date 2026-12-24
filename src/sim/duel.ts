import { tuning } from '../tuning';
import { createArena } from './arena';
import { type PlayerEvent, stepPlayer } from './combat';
import { Fight, type Fighter, type Outcome, reportOf } from './fight';
import { type Actions, createPlayer, standStill } from './player';
import { type Attack, type AttackKind, createWarden } from './warden';

const arena = createArena();
const TO_WARDEN = { x: -1, z: 0 };

type DuelEvent = (PlayerEvent | { type: Outcome }) & { at: number };

/**
 * For tests: one player against the Warden with nothing between the player's
 * side of the rules and the shared side. `distance` is from the player to the
 * edge of the Warden's body.
 */
export class Duel {
  readonly player = createPlayer({ x: tuning.warden.radius, z: 0 });
  readonly warden = createWarden(tuning.untilRoles.wardenHealth, TO_WARDEN, () => 0);
  readonly fight: Fight;
  private readonly fighter: Fighter;

  constructor(distance: number) {
    this.player.position.x += distance;
    this.warden.heading = 0;
    this.fighter = { ...this.player, seat: 0, away: false, cutOff: false };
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

  /** Starts an attack that lands in `delay` steps. */
  attackIn(kind: AttackKind, delay: number): Attack {
    const { time } = this.fight;
    const id = this.warden.nextAttackId++;
    const attack: Attack = { id, kind, target: 0, startsAt: time, landsAt: time + delay };
    this.warden.attacks.push(attack);
    return attack;
  }

  /** Runs steps and gives everything that happened. */
  run(count: number, act: (step: number) => Partial<Actions> = () => ({})): DuelEvent[] {
    const { player, fighter, fight, warden } = this;
    const all: DuelEvent[] = [];
    for (let i = 0; i < count; i++) {
      const before = fight.outcome;
      const events = stepPlayer(
        player,
        { ...standStill(TO_WARDEN), ...act(i) },
        {
          time: fight.time + 1,
          arena,
          attacks: warden.attacks.map((attack) => ({ ...attack })),
          teammates: [],
          fighting: fight.outcome === 'fighting',
        },
      );
      const { health, ...state } = player;
      Object.assign(fighter, state);
      for (const event of events) {
        const report = reportOf(event);
        if (report) fight.settle(fighter, report);
      }
      fight.step();
      player.health = fighter.health;
      all.push(...events.map((event) => ({ ...event, at: fight.time })));
      if (fight.outcome !== before) all.push({ type: fight.outcome, at: fight.time });
    }
    return all;
  }
}
