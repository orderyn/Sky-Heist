/**
 * Every speed, timer and distance in the game. Distances are in metres and
 * times in seconds. Change values here and nowhere else.
 */
export const tuning = {
  stepsPerSecond: 60,

  body: { radius: 0.4, height: 1.6 },

  tile: { width: 2 },

  run: {
    speed: 7,
    crownSpeed: 5.25,
    groundAcceleration: 70,
    airAcceleration: 40,
  },

  jump: {
    height: 1.5,
    gravity: 25,
    /**
     * A jump still works this long after leaving an edge. Much longer than
     * this lets the crown carrier cross a 4 m gap without a dash.
     */
    edgeGrace: 0.05,
    /** A jump pressed this long before landing fires on landing. */
    earlyPress: 0.1,
  },

  dash: { distance: 4, duration: 0.2, cooldown: 2 },

  shove: {
    reach: 1.5,
    /** How far to either side of straight ahead a shove still connects, in degrees. */
    halfAngle: 60,
    push: 4,
    /** How long the pushed player has no control. */
    stun: 0.3,
    cooldown: 1,
  },

  fall: {
    /** How far below the tiles a player drops before they count as out. */
    depth: 8,
    respawnDelay: 3,
  },
};

export const STEP = 1 / tuning.stepsPerSecond;

/** Converts seconds to a whole number of simulation steps. */
export const steps = (seconds: number) => Math.round(seconds * tuning.stepsPerSecond);
