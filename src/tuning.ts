import type { Boss } from './sim/bosses';
import type { Phase } from './sim/warden';

/**
 * Every speed, timer and distance in the game. Distances are in metres, times
 * in seconds and angles in degrees. Change values here and nowhere else.
 */
export const tuning = {
  stepsPerSecond: 60,

  body: { radius: 0.4, height: 1.6 },

  tile: { width: 2 },

  /** Rings of tiles around the middle one. The Warden stands on the rings before the first. */
  island: { firstRing: 2, lastRing: 9 },

  /** Ground falls away one patch at a time: a tile and this many rings around it. */
  patch: { rings: 1, growsBackAfter: 20 },

  /** Ground that burns, also in patches, hurts whoever stands on it. It goes out after a while, or under a Mend. */
  fire: { damagePerSecond: 14, lasts: 11 },

  run: { speed: 7, groundAcceleration: 70, airAcceleration: 40 },

  /** Out in the world, between fights. A step up or down of this much is no obstacle there. */
  travel: { speed: 11.5, stepUp: 0.45, stepDown: 0.6, backAfter: 0.8 },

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
   * `skillWait` and `secondWait` run from one use of each skill to the next,
   * and a hit is cancelled if it lands within the `parryWindow` after the button
   * press.
   */
  roles: {
    /** Bashes with a shield. */
    tank: { health: 200, damage: 12, interval: 0.6, reach: 2, parryWindow: 0.3, skillWait: 12, secondWait: 15 },
    /** Swings a blade. */
    dps: { health: 100, damage: 24, interval: 0.4, reach: 2, parryWindow: 0.2, skillWait: 10, secondWait: 16 },
    /** Shoots a bow. Every hit adds a crack. */
    subDps: { health: 100, damage: 15, interval: 0.5, reach: 16, parryWindow: 0.2, skillWait: 12, secondWait: 18 },
    /** Throws orbs of light. Every hit also heals the teammate who is hurt the most. */
    healer: { health: 100, damage: 8, interval: 0.5, reach: 11, parryWindow: 0.2, skillWait: 12, secondWait: 20 },
  },

  /** How far past the edge of a target the aim can be and still hit it. */
  lockOn: 10,

  /** Fingers are less exact than a mouse, so whoever plays on a touchscreen gets some help. */
  touch: {
    /** A parry works for this much longer, in seconds. */
    parryBonus: 0.08,
    /** This counts instead of the `lockOn` above. */
    lockOn: 28,
    /** While they hold the attack button, the view turns to their target at this rate per second. */
    follow: 2.2,
    turnPerPixel: 0.34,
  },

  /** The DPS does this much more damage from behind, which is within `arc` of straight behind the target. */
  behind: { bonus: 0.5, arc: 60 },

  /** A target can have this many cracks at once, unless the skill tree says otherwise. */
  mostCracks: 5,

  /** The tank's skill: a wide shield that blocks everything but Shockmarks, Grasp and Skyfall for the people behind it. */
  bulwark: { duration: 5, width: 4, ahead: 0.8 },

  /** The DPS's skill: one heavy hit that shatters the cracks in the target. */
  breaker: { damage: 100, damagePerCrack: 100 },

  /** The sub-DPS's skill: cracks in everything ahead, within `arc` past the edge of a target. */
  volley: { cracks: 3, arc: 35 },

  /** What each of the healer's orbs gives back. */
  orbHealing: 5,

  /** The healer's skill: a circle on the ground that heals everyone in it, and brings back the ground. */
  mend: { radius: 3, distance: 11, healingPerSecond: 12, duration: 5 },

  /** The tank's second skill: a hit from afar that also cracks the target, and holds the Warden's attention for longer than a bash does. */
  shieldThrow: { damage: 80, reach: 18, cracks: 2, attention: 8 },

  /** The DPS's second skill: for this long, they attack this many times as fast. */
  frenzy: { duration: 4, speed: 2 },

  /** The sub-DPS's second skill: for this long, everyone does this much more damage to one target. */
  weakSpot: { duration: 6, bonus: 0.3 },

  /** The healer's second skill: for this long, everyone who is up loses no health until they have taken this much damage. */
  barrier: { duration: 8, amount: 40 },

  /**
   * Everyone fills a meter by fighting well, up to 1. Once it is full, they can
   * use it up for one of the two special skills of their role.
   */
  charge: {
    /** What one attack that hits adds. */
    hit: { tank: 0.0135, dps: 0.0095, subDps: 0.012, healer: 0.0135 },
    parry: 0.08,
    block: 0.05,
    skill: 0.05,
  },

  /**
   * The special skills. Whoever casts one stands still for `cast` seconds, and
   * nothing can hurt them in the meantime. The rest of the times run from the
   * start of the cast. They do their damage once `at` a moment, or in equal
   * parts `every` so often `from` one moment `to` another. One that is under
   * way hurts the boss whatever happens around it.
   */
  specials: {
    cast: 1.6,
    /** The tank tears up the ground and drops it on the boss, which staggers it. */
    worldbreaker: { damage: 2200, at: 4.6, cracks: 5, reels: 3, lasts: 7 },
    /** The tank stops time for the boss: its attacks are gone, and it can only take the hits, which do more damage. */
    stoppedClock: { from: 1.5, to: 8, lasts: 8.6 },
    /** The DPS locks the boss into a dome and cuts it to pieces. The end does as much damage as five of the cuts. */
    crimsonDomain: { damage: 2900, from: 2, to: 6.2, every: 0.2, end: 5, lasts: 8 },
    /** The DPS cuts through everything at once, and through every crack. */
    skycleave: { damage: 1500, at: 2.6, damagePerCrack: 240, lasts: 5.5 },
    /** The sub-DPS opens a black hole over the boss. */
    singularity: { damage: 2500, from: 1.8, to: 6.8, every: 0.25, end: 4, lasts: 8.6 },
    /** The sub-DPS blows up everything around the boss. */
    explosion: { damage: 2500, at: 4, lasts: 8 },
    /** The healer drops a sun on the boss, which also heals the team. */
    zenith: { damage: 1700, at: 4.2, healing: 60, lasts: 7.6 },
    /** The healer calls a storm of light: everyone gets back up at full health, and the ground is whole again. */
    lifewind: { at: 1.7, lasts: 6.5 },
  },

  revive: {
    /** A teammate this close brings someone back. */
    reach: 1.5,
    time: 3,
    healerTime: 1.5,
    /** The share of their health that they come back with. */
    health: 0.5,
  },

  /**
   * The small monsters in their camps along the road to the Warden, and what is
   * different for the players out there.
   */
  hunt: {
    /** A monster goes after anyone who comes this close, and gives up when they are farther than `leash` from its camp. */
    notice: 12,
    leash: 25,
    /** No more than this many are awake at once, for the whole team. */
    mostAwake: 20,
    /**
     * Each monster comes back to its post this long after it was beaten, whoever is around. It only waits while
     * somebody is within `clear` metres of the post, and it takes `calm` seconds to notice anyone.
     */
    refill: { after: 120, clear: 2, calm: 2 },
    /** Hits on one player are at least this far apart, however many monsters there are. */
    spacing: 0.9,
    /** Each role does this many times its usual damage to them, so that all four are equally quick on their own. */
    might: { tank: 2.5, dps: 1, subDps: 2, healer: 3 },
    /** They are small, so the aim can be this far past the edge of one. */
    lockOn: 18,
    /** Out there, each arrow of a Volley also does the damage of this many ordinary ones. */
    volley: 2,
    /** A Bulwark draws the monsters within this many metres to the tank. */
    taunt: 12,
    /** A Barrier, and the healer's orbs, get to teammates this close. */
    near: 25,
    /** A special skill goes off at a camp this close, and does its damage this far around. */
    special: { reach: 28, radius: 14 },
    /** Once nothing has hurt them for a while, players get back this share of their health per second. */
    rest: { after: 5, share: 0.12 },
    /** Whoever is down gets up in the village after this time. */
    downFor: 2.5,
    /** Jumps at people and claws at them. A parry leaves it dazed for a moment. */
    mossling: {
      health: 120,
      radius: 0.55,
      height: 1.1,
      speed: 6,
      damage: 8,
      /** It starts a swipe this close to its target, from middle to middle, and hits them if they are still this close. */
      starts: 2.1,
      reach: 2.9,
      warning: 0.8,
      interval: 2.6,
      dazed: 1.4,
    },
    /** Throws rocks from afar. A parried one flies back in `returnTime` and does it `returnDamage`. */
    slinger: {
      health: 100,
      radius: 0.5,
      height: 1.3,
      speed: 4.5,
      damage: 9,
      starts: 13,
      reach: Infinity,
      warning: 1.1,
      windUp: 0.5,
      interval: 3.4,
      dazed: 0,
      returnTime: 0.4,
      returnDamage: 70,
    },
  },

  /** How a hero grows, whichever role they play. */
  levels: {
    most: 30,
    /** What each level adds to everything it touches, compared to the first one. */
    growth: {
      /** Health, damage and healing of a hero. */
      hero: 0.02,
      /** Small monsters also have to stand up to the skill tree, so they gain more. */
      monster: { health: 0.04, damage: 0.03 },
      /** What beating a monster of the first level is worth, and how much more it is with each level. */
      experience: { first: 10, more: 0.1 },
    },
    /** The minutes that the first level takes among monsters, how many more each one after it does, and how many monsters that is a minute. */
    hunting: { first: 4, more: 2, perMinute: 8 },
    /** Everybody this close to a monster learns from it, in metres. */
    near: 40,
    /** From this many levels below, a monster or a boss is only worth half as much, and then nothing. */
    far: { half: 5, none: 10 },
    /** A win over a boss is worth as much as this many minutes among monsters of its level. */
    bossMinutes: 10,
    bosses: { warden: 5, ember: 12, storm: 20 } as Record<Boss, number>,
  },

  /**
   * What heroes wear. Everything gets better with the level of the item, from
   * the share in `first` at level 1 up to the full value at the last level.
   */
  gear: {
    /** The bag holds this many items. */
    bag: 24,
    /** What each item is for, in percent: damage or healing, and health. */
    main: { weapon: 26, helmet: 12, armor: 20, boots: 10, ring: 14, amulet: 10 },
    first: { main: 0.15, extra: 0.35 },
    /** The least that an extra value can be, compared to the best one of its level. */
    worst: 0.6,
    /** The best of each extra value, in percent. A parry counts in ms, and a dash in hundredths of a second. */
    extras: {
      ...{ speed: 10, behind: 15, cracked: 10, skill: 12, special: 12, openings: 12 },
      ...{ parry: 30, first: 10, second: 10, haste: 8, meter: 10 },
      ...{ health: 5, fire: 25, falls: 30, rocks: 15, healed: 10, reviving: 20 },
      ...{ run: 10, dash: 30 },
    },
    /** How many extra values each rarity can have, and how many of all drops are like that. */
    rarities: {
      normal: { least: 0, most: 0, share: 0.6, shards: 1 },
      magic: { least: 1, most: 2, share: 0.32, shards: 2 },
      rare: { least: 3, most: 4, share: 0.08, shards: 6 },
      unique: { least: 0, most: 0, share: 0, shards: 20 },
    },
    /** One in so many small monsters drops something. It lies there for `lasts` seconds, for whoever comes within `reach` metres. */
    drops: { chance: 0.1, lasts: 180, reach: 1.8, ownWeapon: 0.75 },
    /** What a win over a boss brings, and after how many wins without a unique item the next one is sure to bring one. */
    boss: { items: 2, unique: 1 / 8, sureAfter: 11 },
    /** What the forge takes for its work, in shards. */
    forge: { swap: 6, add: 10, raise: 15 },
    /** From above this level, taking back a node of the skill tree costs shards. */
    takingBack: { freeUntil: 10, shards: 2 },
    /** No dash ever comes back sooner than this. */
    soonestDash: 1.2,
    uniques: { stoneheart: { dash: 3 }, keepersFist: { rocks: 3 } },
  },

  /** What the large nodes of the skill tree do. Those that only add one crack are not in here. */
  large: {
    wideBulwark: 6,
    thickSkin: 0.08,
    steadyHands: 0.6,
    heavyShield: 0.5,
    riposte: 0.04,
    backstab: 0.25,
    quickFeet: 0.8,
    longFrenzy: 5.5,
    headStart: 0.3,
    longArm: 0.2,
    stonebreaker: 0.4,
    longWeakSpot: 8,
    opportunist: 0.12,
    helpingHand: 2,
    openHeart: 0.25,
    strongBarrier: 60,
    coolFeet: 0.5,
    swift: 0.08,
    rhythm: 0.5,
    grit: 0.1,
    focus: 0.15,
  },

  /** What the keystones give, and what they take. */
  keystones: {
    unmoved: { reeling: 6, missed: 2 },
    glassBlade: { damage: 1.4, health: 0.7 },
    deepCracks: { most: 7, hits: 0.75 },
    borrowedLight: { orbs: 2 },
    twoSteps: { wait: 3 },
    perfectTiming: { parry: 2 },
    lastStand: { revival: 2 },
    quietHeart: { health: 1.3, meter: 0.5 },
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

  /** What all the bosses have in common, and every big attack that one of them can have. */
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
    /**
     * Its big attacks hit everyone on the red tiles, and `warning` is how long
     * those are red before that. A Slam and a Shockmark cover the tile in the
     * middle and this many rings around it, and the patch in the middle falls
     * `fallsAfter` seconds later.
     */
    slam: { damage: 100, warning: 1.6, rings: 3, fallsAfter: 0.5 },
    mark: { damage: 30, warning: 4, rings: 1, fallsAfter: 2 },
    /**
     * Three pillars protect the Warden for as long as one of them stands. At
     * the end of the warning, a blast hits everyone who is not behind one.
     */
    pillars: {
      damage: 90,
      warning: 8,
      /** No swipe or rock lands this shortly before the blast. */
      calm: 3,
      health: 500,
      radius: 1,
      /** The blast leaves them with this share of their health. Those that grow back later have no more than that. */
      leftByBlast: 0.5,
      /** A broken one grows back after this time, unless the others are broken by then too. */
      growsBackAfter: 6,
      /** The Warden reels for this long once all three are broken. */
      reeling: 8,
    },
    /** The tile under one player shakes, and then a hand comes up and holds them until the team breaks it. */
    grasp: {
      warning: 1,
      /** A dash that began at most this long before the hand comes gets a player away from it. */
      dodge: 0.3,
      health: 240,
      radius: 0.8,
      /** Health that it takes from the player every second. */
      drain: 10,
      /** After this time it throws them off the island, this fast. */
      holds: 8,
      throwSpeed: { out: 26, up: 9 },
    },
    /** A rock falls on a whole island. Everyone there shares the damage. If nobody is there, everyone takes `missed`. */
    skyfall: { shared: 240, missed: 80, warning: 6, fallsAfter: 3 },
    /**
     * Fire in front of the Warden, as far as the edge and within `arc` of
     * straight ahead. The ground burns behind it, unless the tank takes it on
     * their Bulwark.
     */
    breath: { damage: 80, warning: 2.2, arc: 35, burnsAfter: 0.2 },
    /**
     * One burning rock for each of the team. Whoever stands where it lands
     * takes the damage. If nobody does, it hurts everyone and the ground burns.
     */
    meteor: { damage: 25, missed: 35, warning: 5, rings: 1, ring: 5 },
    /** Waves run over the ground from the Warden to the edge, where they arrive at the end of the warning. A jump clears one. */
    quake: { damage: 30, warning: 3.8, speed: 9.5, waves: 2, apart: 1.3 },
    /** A wind that pushes everyone away from the Warden for the last part of the warning. A Bulwark stops it. */
    gale: { warning: 5.5, blows: 3.5, push: 4.4 },
    /** A Slam that the tank parries makes it reel, and so does a breath that they block. It does nothing then, and takes this much more damage. */
    reeling: { duration: 4, bonus: 0.5 },
  },

  /**
   * How strong each boss is: `power` multiplies all the damage that it does, and
   * its swipes and rocks come `pace` times as often.
   *
   * Each phase lasts until the boss is down to `until` of its health. It goes
   * round and round, with the same big attacks every time: `at` is how many
   * seconds into a round each one starts. The clock for that stands still while
   * pillars are left after their blast, and while a hand holds someone. Before
   * the last phase, the ground `splits` into three islands or `sheds` its
   * outermost ring.
   */
  bosses: {
    warden: {
      health: 42_000,
      power: 1,
      pace: 1,
      phases: [
        {
          until: 0.7,
          round: 34.5,
          bigAttacks: [
            { kind: 'slam', at: 8 },
            { kind: 'mark', at: 22.5 },
          ],
        },
        {
          until: 0.3,
          round: 40.5,
          bigAttacks: [
            { kind: 'pillars', at: 4 },
            { kind: 'grasp', at: 26 },
            { kind: 'slam', at: 32 },
          ],
        },
        {
          until: 0,
          splits: true,
          round: 42.5,
          bigAttacks: [
            { kind: 'slam', at: 6 },
            { kind: 'mark', at: 19.5 },
            { kind: 'skyfall', at: 33.5 },
          ],
        },
      ],
    },
    ember: {
      health: 70_000,
      power: 1.45,
      pace: 1.15,
      phases: [
        {
          until: 0.7,
          round: 32,
          bigAttacks: [
            { kind: 'breath', at: 8 },
            { kind: 'meteor', at: 20 },
          ],
        },
        {
          until: 0.35,
          round: 44,
          bigAttacks: [
            { kind: 'pillars', at: 4 },
            { kind: 'breath', at: 25 },
            { kind: 'meteor', at: 35 },
          ],
        },
        {
          until: 0,
          sheds: true,
          round: 36,
          bigAttacks: [
            { kind: 'breath', at: 5 },
            { kind: 'meteor', at: 14 },
            { kind: 'breath', at: 25 },
          ],
        },
      ],
    },
    storm: {
      health: 50_000,
      power: 1.3875,
      pace: 1.3,
      phases: [
        {
          until: 0.7,
          round: 38,
          bigAttacks: [
            { kind: 'quake', at: 7 },
            { kind: 'slam', at: 17 },
            { kind: 'mark', at: 28 },
          ],
        },
        {
          until: 0.35,
          round: 44,
          bigAttacks: [
            { kind: 'gale', at: 5 },
            { kind: 'grasp', at: 15 },
            { kind: 'quake', at: 22 },
            { kind: 'slam', at: 33 },
          ],
        },
        {
          until: 0,
          splits: true,
          round: 46,
          bigAttacks: [
            { kind: 'quake', at: 5 },
            { kind: 'slam', at: 14 },
            { kind: 'gale', at: 24 },
            { kind: 'skyfall', at: 36 },
          ],
        },
      ],
    },
  } as Record<Boss, { health: number; power: number; pace: number; phases: Phase[] }>,

  /** Between two phases, the ground changes for this long. The Warden does nothing then, and nobody can hurt it. */
  phaseChange: 5,

  /** A stand-in parries this share of all hits, gets away from this share of all Grasps, jumps over this share of all waves, and attacks for this share of the time. */
  standIn: { parries: 0.5, dodges: 0.3, jumps: 0.7, attacks: 0.48 },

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
