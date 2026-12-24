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

  health: 100,

  /** The DPS blade. The other roles get their own attacks later. */
  attack: {
    damage: 24,
    interval: 0.4,
    /** How far the blade reaches, measured to the edge of the target. */
    reach: 2,
    /** How far past the edge of a target the aim can be and still hit it. */
    lockOn: 10,
  },

  parry: {
    /** A hit is cancelled if it lands within this long of the button press. */
    window: 0.2,
    /** How long a player is stuck after a parry that cancels nothing. */
    missPenalty: 0.5,
    /**
     * The gold ring reaches the player this long before the hit. It is more than
     * half the window, to allow for the delay of screens, mice and people.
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

  /** Until the four roles are built, everyone has the DPS blade and nobody can heal. */
  untilRoles: {
    /** The Warden's health for each player in the fight. The full fight has 50,000. */
    wardenHealth: 5000,
    /** Health everyone gets back each second, in place of a healer. */
    healing: 4,
  },

  online: {
    teamSize: 4,
    updatesPerSecond: 20,
    /** A player who has not been heard from for this long is cut off. */
    cutOffAfter: 3,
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
    turnPerPixel: 0.12,
  },
};

export const STEP = 1 / tuning.stepsPerSecond;

/** Converts seconds to a whole number of simulation steps. */
export const steps = (seconds: number) => Math.round(seconds * tuning.stepsPerSecond);

export const radians = (degrees: number) => (degrees * Math.PI) / 180;
