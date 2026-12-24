/**
 * Every speed, timer and distance in the game. Distances are in metres, times
 * in seconds and angles in degrees. Change values here and nowhere else.
 */
export const tuning = {
  stepsPerSecond: 60,

  body: { radius: 0.4, height: 1.6 },

  tile: { width: 2 },

  /** Rings of tiles around the middle one. The Warden stands on the rings before the first. */
  island: { firstRing: 2, lastRing: 6 },

  run: { speed: 7, groundAcceleration: 70, airAcceleration: 40 },

  jump: {
    height: 1.5,
    gravity: 25,
    /** A jump still works this long after leaving an edge. */
    edgeGrace: 0.05,
    /** A jump pressed this long before landing fires on landing. */
    earlyPress: 0.1,
  },

  dash: { distance: 4, duration: 0.2, cooldown: 2 },

  /**
   * What sets the roles apart. `reach` is measured to the edge of the target,
   * `skillWait` runs from one use of the skill to the next, and a hit is
   * cancelled if it lands within the `parryWindow` after the button press.
   */
  roles: {
    /** Bashes with a shield. */
    tank: { health: 200, damage: 12, interval: 0.6, reach: 2, parryWindow: 0.3, skillWait: 12 },
    /** Swings a blade. */
    dps: { health: 100, damage: 24, interval: 0.4, reach: 2, parryWindow: 0.2, skillWait: 10 },
    /** Shoots a bow. Every hit adds a crack. */
    subDps: { health: 100, damage: 15, interval: 0.5, reach: 12, parryWindow: 0.2, skillWait: 12 },
    /** Throws orbs of light. Every hit also heals the teammate who is hurt the most. */
    healer: { health: 100, damage: 8, interval: 0.5, reach: 8, parryWindow: 0.2, skillWait: 12 },
  },

  /** How far past the edge of a target the aim can be and still hit it. */
  lockOn: 10,

  /** The DPS does this much more damage from behind, which is within `arc` of straight behind the target. */
  behind: { bonus: 0.5, arc: 60 },

  /** A target can have this many cracks at once. */
  mostCracks: 5,

  /** The tank's skill: a wide shield that blocks everything for the people behind it. */
  bulwark: { duration: 5, width: 4, ahead: 0.8 },

  /** The DPS's skill: one heavy hit that shatters the cracks in the target. */
  breaker: { damage: 100, damagePerCrack: 100 },

  /** The sub-DPS's skill: cracks in everything ahead, within `arc` past the edge of a target. */
  volley: { cracks: 3, arc: 35 },

  /** What each of the healer's orbs gives back. */
  orbHealing: 5,

  /** The healer's skill: a circle on the ground that heals everyone in it. */
  mend: { radius: 3, distance: 8, healingPerSecond: 12, duration: 5 },

  revive: {
    /** A teammate this close brings someone back. */
    reach: 1.5,
    time: 3,
    healerTime: 1.5,
    /** The share of their health that they come back with. */
    health: 0.5,
  },

  parry: {
    /** How long a player is stuck after a parry that cancels nothing. */
    missPenalty: 0.5,
    /**
     * The gold ring reaches the player this long before the hit. It is more than
     * half the usual window, to allow for the delay of screens, mice and people.
     */
    cue: 0.15,
  },

  fall: {
    /** How far below the tiles a player drops before they count as out. */
    depth: 8,
    respawnDelay: 3,
    damage: 30,
  },

  warden: {
    radius: 2.8,
    turnPerSecond: 120,
    /** It looks at the tank for this long after each of their hits. */
    attention: 4,
    /** The gold ring starts closing this long before a hit. */
    warning: 0.8,
    /** It settles on an attack this long before the attack starts, so that lag takes nothing off the warning. */
    notice: 0.15,
    /** Hits on one player are at least this far apart, so every one can be parried. */
    spacing: 0.6,
    swipe: {
      interval: 2.5,
      damage: 20,
      /** How far a swipe reaches from the edge of the Warden's body. */
      reach: 5,
      /** It has to face its target to within this angle before it swings. */
      arc: 60,
    },
    rock: {
      interval: 4,
      damage: 15,
      /** How long the Warden holds a rock up before it throws. */
      windUp: 0.5,
      /** A parried rock flies back in this time, and hurts the Warden this much. */
      returnTime: 0.4,
      returnDamage: 30,
    },
  },

  /** Until the Warden has its big attacks and its three phases, it has less health, and its hits do more damage. */
  untilPhases: { wardenHealth: 25_000, damage: 2 },

  /** A stand-in parries this share of all hits, and attacks for this share of the time. */
  standIn: { parries: 0.5, attacks: 0.6 },

  online: {
    updatesPerSecond: 20,
    /** A player who has not been heard from for this long is cut off. */
    cutOffAfter: 3,
    /** A stand-in plays for someone who is cut off or in a menu for this long. */
    standInAfter: 3,
    /** One who stays cut off for this long loses their place in the team. */
    goneAfter: 60,
  },

  camera: {
    behind: 8,
    above: 5,
    tilt: 20,
    /** How far up and down the mouse can tilt it. */
    minTilt: -10,
    maxTilt: 60,
    fieldOfView: 70,
    /** The dot that shows where the player aims is this far down the screen, as a share of its height. */
    aimHeight: 0.33,
    turnPerPixel: 0.12,
  },
};

export const STEP = 1 / tuning.stepsPerSecond;

/** Converts seconds to a whole number of simulation steps. */
export const steps = (seconds: number) => Math.round(seconds * tuning.stepsPerSecond);

export const radians = (degrees: number) => (degrees * Math.PI) / 180;
