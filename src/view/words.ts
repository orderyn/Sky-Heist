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
    job: 'Shield. Keeps the Warden on you, and parries its Slam to stun it.',
    skills: [
      'raises a wide shield that blocks hits for everyone behind it.',
      'hits from afar, and keeps the Warden on you for longer.',
    ],
  },
  dps: {
    job: 'Blade. Does half as much damage again from behind the Warden.',
    skills: [
      'shatters every crack in one heavy blow, for 100 more damage each.',
      `attacks ${frenzy.speed === 2 ? 'twice' : `${frenzy.speed} times`} as fast for ${frenzy.duration} seconds.`,
    ],
  },
  subDps: {
    job: 'Bow. Every arrow leaves a crack in the Warden, up to five.',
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
