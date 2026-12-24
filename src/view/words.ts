import type { Role } from '../sim/roles';

const list = new Intl.ListFormat('en');

/** Writes names out in a sentence, as in "An, Binh, and Chi". */
export const namesOf = (people: { name: string }[]) => list.format(people.map(({ name }) => name));

export const ROLE_NAMES: Record<Role, string> = {
  tank: 'Tank',
  dps: 'DPS',
  subDps: 'Sub-DPS',
  healer: 'Healer',
};

export const SKILL_NAMES: Record<Role, string> = {
  tank: 'Bulwark',
  dps: 'Breaker',
  subDps: 'Volley',
  healer: 'Mend',
};

/** What each role is for, and what its skill does. */
export const ROLE_TEXTS: Record<Role, { job: string; skill: string }> = {
  tank: {
    job: 'Shield. Every hit keeps the Warden’s eyes on you and off the others.',
    skill: 'raises a wide shield that blocks every hit on the people behind it.',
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
    skill: 'puts a circle on the ground that heals everyone in it.',
  },
};
