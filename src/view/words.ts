import type { Boss } from '../sim/bosses';
import { type Role, roleIn } from '../sim/roles';
import { tuning } from '../tuning';

const list = new Intl.ListFormat('en');

/** Writes names out in a sentence, as in "An, Binh, and Chi". */
export const namesOf = (people: { name: string }[]) => list.format(people.map(({ name }) => name));

export const ROLE_NAMES: Record<Role, string> = {
  tank: 'Tank',
  dps: 'DPS',
  subDps: 'Sub-DPS',
  healer: 'Healer',
};

/** What the screens call each boss, always after `the`, and what sets it apart. */
export const BOSS_TEXTS: Record<Boss, { name: string; level: string; about: string }> = {
  warden: {
    name: 'Warden',
    level: 'Start here',
    about: 'A giant of stone. Its Slam breaks the ground, and only a parry of the tank stops it.',
  },
  ember: {
    name: 'Ember King',
    level: 'Harder',
    about: 'Breathes fire that only a Bulwark stops. Burning rocks need one of you under each.',
  },
  storm: {
    name: 'Storm Herald',
    level: 'Harder',
    about: 'Sends out waves that you have to jump over, and a wind that blows you off the island.',
  },
};

interface Named {
  name: string;
  seat: number;
}

/** What to call someone. A stand-in goes by its role. */
export const nameOf = ({ name, seat }: Named) => name || ROLE_NAMES[roleIn(seat)];

/** The same for the middle of a sentence. */
export const mention = (one: Named) => (one.name ? one.name : `the ${nameOf(one)}`);

/** The two skills of each role, in the order of these keys. */
export const SKILL_KEYS = ['E', 'R'] as const;
export const SKILL_NAMES: Record<Role, readonly [string, string]> = {
  tank: ['Bulwark', 'Shield Throw'],
  dps: ['Breaker', 'Frenzy'],
  subDps: ['Volley', 'Weak Spot'],
  healer: ['Mend', 'Barrier'],
};

const { frenzy, weakSpot, barrier } = tuning;

/** What each role is for, and what its skills do. */
export const ROLE_TEXTS: Record<Role, { job: string; skills: readonly [string, string] }> = {
  tank: {
    job: 'Shield. Keeps the boss on you, and stops its biggest hits to stun it.',
    skills: [
      'raises a wide shield that blocks hits for everyone behind it.',
      'hits from afar, and keeps the boss on you for longer.',
    ],
  },
  dps: {
    job: 'Blade. Does half as much damage again from behind the boss.',
    skills: [
      'shatters every crack in one heavy blow, for 100 more damage each.',
      `attacks ${frenzy.speed === 2 ? 'twice' : `${frenzy.speed} times`} as fast for ${frenzy.duration} seconds.`,
    ],
  },
  subDps: {
    job: 'Bow. Every arrow leaves a crack in the boss, up to five.',
    skills: [
      'makes three cracks at once.',
      `everyone does ${weakSpot.bonus * 100}% more damage to your target for ${weakSpot.duration} seconds.`,
    ],
  },
  healer: {
    job: 'Light. Every hit also heals the teammate who needs it most.',
    skills: [
      'heals everyone in a circle, and brings back the ground there.',
      `takes the next ${barrier.amount} damage for everyone on the team.`,
    ],
  },
};
