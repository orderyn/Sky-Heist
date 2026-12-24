import { type Role, roleIn } from '../sim/roles';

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

export const SKILL_NAMES: Record<Role, string> = {
  tank: 'Bulwark',
  dps: 'Breaker',
  subDps: 'Volley',
  healer: 'Mend',
};

/** What each role is for, and what its skill does. */
export const ROLE_TEXTS: Record<Role, { job: string; skill: string }> = {
  tank: {
    job: 'Shield. Keeps the Warden on you, and parries its Slam to stun it.',
    skill: 'raises a wide shield that blocks hits for everyone behind it.',
  },
  dps: {
    job: 'Blade. Does half as much damage again from behind the Warden.',
    skill: 'shatters every crack in one heavy blow, for 100 more damage each.',
  },
  subDps: {
    job: 'Bow. Every arrow leaves a crack in the Warden, up to five.',
    skill: 'makes three cracks at once.',
  },
  healer: {
    job: 'Light. Every hit also heals the teammate who needs it most.',
    skill: 'heals everyone in a circle, and brings back the ground there.',
  },
};
