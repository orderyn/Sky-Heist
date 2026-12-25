import { tuning } from '../tuning';

export type Role = keyof typeof tuning.roles;

/** The role in each seat. A team has one of each, so a seat and a role are the same thing. */
export const ROLES: readonly Role[] = ['tank', 'dps', 'subDps', 'healer'];

export const TEAM_SIZE = ROLES.length;

export const roleIn = (seat: number): Role => ROLES[seat]!;

/** For tests: the health of somebody who has just begun. */
export const fullHealth = (seat: number) => tuning.roles[roleIn(seat)].health;
