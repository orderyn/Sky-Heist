import { type Role, ROLES } from '../sim/roles';

/** What a small node adds a few percent to. */
export type Trait =
  | 'health'
  | 'armor'
  | 'damage'
  | 'speed'
  | 'behind'
  | 'healing'
  | 'haste'
  | 'meter'
  | 'skill'
  | 'special'
  | 'reach'
  | 'stones'
  | 'reviving';

/** How many percent one small node is worth. */
export const TRAITS: Record<Trait, number> = {
  health: 4,
  armor: 2,
  damage: 4,
  speed: 3,
  behind: 4,
  healing: 5,
  haste: 3,
  meter: 4,
  skill: 6,
  special: 6,
  reach: 4,
  stones: 10,
  reviving: 15,
};

/** The nodes that change a skill, or something that everybody does. */
export type Large =
  | 'wideBulwark'
  | 'thickSkin'
  | 'steadyHands'
  | 'heavyShield'
  | 'riposte'
  | 'splinter'
  | 'backstab'
  | 'quickFeet'
  | 'longFrenzy'
  | 'headStart'
  | 'fullQuiver'
  | 'longArm'
  | 'stonebreaker'
  | 'longWeakSpot'
  | 'opportunist'
  | 'walkingMend'
  | 'helpingHand'
  | 'openHeart'
  | 'strongBarrier'
  | 'coolFeet'
  | 'swift'
  | 'rhythm'
  | 'grit'
  | 'focus';

/** The nodes that change a rule, at a price. */
export type Keystone =
  | 'unmoved'
  | 'glassBlade'
  | 'deepCracks'
  | 'borrowedLight'
  | 'twoSteps'
  | 'perfectTiming'
  | 'lastStand'
  | 'quietHeart';

export interface TreeNode {
  /** Its place in the list of all nodes, which is also how a saved hero knows it. */
  id: number;
  size: 'small' | 'large' | 'keystone';
  gives: Trait | Large | Keystone;
  /** Large nodes like this do nothing for the other roles. */
  only?: Role;
  /** Where it is, counted from the middle of the tree, with y going down. */
  x: number;
  y: number;
}

/** Which way each role's part lies, in degrees from the right and clockwise. */
export const WAYS: Record<Role, number> = { tank: 225, dps: 315, subDps: 45, healer: 135 };
/** How far out each role starts. */
export const START_AT = 95;

/** The rings of each part: how far out they are, and how many degrees there are between two nodes. */
const RINGS = [
  { out: 128, apart: 22 },
  { out: 160, apart: 15 },
  { out: 194, apart: 12.5 },
  { out: 228, apart: 12.5 },
  { out: 260, apart: 22 },
];
/** The nodes next to each other on these are joined, also across to the next part. */
const JOINED = [1, 3];
const KEYSTONE_AT = 294;
const MIDDLE_AT = 60;
const MIDDLE_KEYSTONE_AT = 28;

/** What lies on each ring of a role's part, clockwise. */
const PARTS: Record<Role, { rings: (Trait | Large)[][]; keystone: Keystone }> = {
  tank: {
    rings: [
      ['health', 'armor', 'damage'],
      ['health', 'armor', 'wideBulwark', 'meter', 'damage'],
      ['thickSkin', 'health', 'armor', 'health', 'haste', 'steadyHands'],
      ['armor', 'health', 'meter', 'skill', 'damage', 'haste'],
      ['heavyShield', 'health', 'riposte'],
    ],
    keystone: 'unmoved',
  },
  dps: {
    rings: [
      ['damage', 'speed', 'special'],
      ['speed', 'damage', 'splinter', 'behind', 'health'],
      ['backstab', 'damage', 'haste', 'behind', 'meter', 'quickFeet'],
      ['haste', 'damage', 'skill', 'health', 'special', 'armor'],
      ['longFrenzy', 'damage', 'headStart'],
    ],
    keystone: 'glassBlade',
  },
  subDps: {
    rings: [
      ['damage', 'reach', 'meter'],
      ['haste', 'damage', 'fullQuiver', 'reach', 'health'],
      ['longArm', 'speed', 'damage', 'special', 'haste', 'stonebreaker'],
      ['stones', 'damage', 'meter', 'speed', 'special', 'health'],
      ['longWeakSpot', 'damage', 'opportunist'],
    ],
    keystone: 'deepCracks',
  },
  healer: {
    rings: [
      ['healing', 'health', 'meter'],
      ['haste', 'healing', 'walkingMend', 'health', 'reviving'],
      ['helpingHand', 'healing', 'haste', 'armor', 'healing', 'openHeart'],
      ['health', 'healing', 'meter', 'damage', 'healing', 'armor'],
      ['strongBarrier', 'healing', 'coolFeet'],
    ],
    keystone: 'borrowedLight',
  },
};
/** The large nodes that only help the role of the part they are in. */
const FOR_ONE_ROLE: Large[] = [
  ...(['wideBulwark', 'heavyShield', 'splinter', 'longFrenzy'] as const),
  ...(['fullQuiver', 'longWeakSpot', 'walkingMend', 'strongBarrier'] as const),
];
/** Between two parts, on the joined rings. The first of each pair is closer to the middle. */
const BETWEEN: Record<number, [Trait, Trait]> = {
  0: ['speed', 'special'],
  90: ['haste', 'meter'],
  180: ['health', 'armor'],
  270: ['damage', 'health'],
};
/** The ring in the middle. Beyond each of its large nodes lies a keystone. */
const MIDDLE: { at: number; gives: Trait | Large; keystone?: Keystone }[] = [
  { at: 15, gives: 'haste' },
  { at: 45, gives: 'meter' },
  { at: 75, gives: 'focus', keystone: 'quietHeart' },
  { at: 105, gives: 'haste' },
  { at: 135, gives: 'healing' },
  { at: 165, gives: 'grit', keystone: 'lastStand' },
  { at: 195, gives: 'armor' },
  { at: 225, gives: 'health' },
  { at: 255, gives: 'rhythm', keystone: 'perfectTiming' },
  { at: 285, gives: 'speed' },
  { at: 315, gives: 'damage' },
  { at: 345, gives: 'swift', keystone: 'twoSteps' },
];

const at = (out: number, angle: number) => ({
  x: out * Math.cos((angle * Math.PI) / 180),
  y: out * Math.sin((angle * Math.PI) / 180),
});

/** Where a role starts. Everybody there can take the nodes next to it. */
export const startOf = (role: Role) => at(START_AT, WAYS[role]);

const isTrait = (gives: TreeNode['gives']): gives is Trait => gives in TRAITS;

/**
 * Lays out the whole tree. Saved heroes know the nodes by their numbers, so new
 * ones may only come after the others.
 */
function grow() {
  const nodes: TreeNode[] = [];
  const links: [number, number][] = [];
  const starts = {} as Record<Role, number[]>;
  const add = (out: number, angle: number, gives: TreeNode['gives'], size?: TreeNode['size'], only?: Role): number => {
    const id = nodes.length;
    nodes.push({ id, size: size ?? (isTrait(gives) ? 'small' : 'large'), gives, ...at(out, angle), ...(only && { only }) });
    return id;
  };

  /** The nodes at either end of the joined rings, by the way they lie. */
  const ends: { ring: number; angle: number; id: number }[] = [];
  for (const role of ROLES) {
    const { rings, keystone } = PARTS[role];
    const way = WAYS[role];
    let inner: { angle: number; id: number }[] = [];
    for (const [ring, gifts] of rings.entries()) {
      const { out, apart } = RINGS[ring]!;
      const row = gifts.map((gives, i) => {
        const angle = way + (i - (gifts.length - 1) / 2) * apart;
        const only = FOR_ONE_ROLE.includes(gives as Large) ? role : undefined;
        return { angle, id: add(out, angle, gives, undefined, only) };
      });
      if (ring === 0) starts[role] = row.map(({ id }) => id);
      for (const { angle, id } of ring === 0 ? [] : row) {
        const off = (one: { angle: number }) => Math.abs(one.angle - angle);
        // Of two that are equally close, it is the later one.
        const nearest = inner.reduce((best, one) => (off(one) <= off(best) + 0.001 ? one : best));
        links.push([nearest.id, id]);
      }
      if (JOINED.includes(ring)) {
        row.slice(1).forEach(({ id }, i) => links.push([row[i]!.id, id]));
        ends.push({ ring, angle: way - 45, id: row[0]!.id }, { ring, angle: (way + 45) % 360, id: row.at(-1)!.id });
      }
      inner = row;
    }
    links.push([inner[1]!.id, add(KEYSTONE_AT, way, keystone, 'keystone')]);
  }
  for (const [angle, gifts] of Object.entries(BETWEEN)) {
    for (const [i, ring] of JOINED.entries()) {
      const id = add(RINGS[ring]!.out, Number(angle), gifts[i]!);
      for (const end of ends) if (end.ring === ring && end.angle === Number(angle)) links.push([end.id, id]);
    }
  }
  const middle = MIDDLE.map(({ at: angle, gives, keystone }) => {
    const id = add(MIDDLE_AT, angle, gives);
    for (const role of ROLES) if (WAYS[role] === angle) starts[role].push(id);
    if (keystone) links.push([id, add(MIDDLE_KEYSTONE_AT, angle, keystone, 'keystone')]);
    return id;
  });
  middle.forEach((id, i) => links.push([id, middle[(i + 1) % middle.length]!]));
  return { nodes, links, starts };
}

const tree = grow();
/** All 120 nodes. */
export const NODES: readonly TreeNode[] = tree.nodes;
/** The pairs of nodes that lie next to each other. */
export const LINKS: readonly (readonly [number, number])[] = tree.links;
/** The nodes next to where each role starts. */
export const STARTS: Record<Role, readonly number[]> = tree.starts;

const NEIGHBORS: readonly number[][] = NODES.map(({ id }) =>
  LINKS.flatMap(([one, other]) => (one === id ? [other] : other === id ? [one] : [])),
);

/** Whether each of these nodes can be reached from where the role starts, over the others. */
export function isWhole(role: Role, nodes: readonly number[]): boolean {
  const left = new Set(nodes);
  if (left.size !== nodes.length || nodes.some((id) => !NODES[id])) return false;
  const next = STARTS[role].filter((id) => left.delete(id));
  for (const id of next) next.push(...NEIGHBORS[id]!.filter((one) => left.delete(one)));
  return left.size === 0;
}

/** The nodes that somebody still has to take to get to one, that one included. There are none if they have it. */
export function wayTo(role: Role, taken: readonly number[], goal: number): number[] {
  if (taken.includes(goal)) return [];
  const from = new Map<number, number | undefined>();
  const next: number[] = [];
  const look = (id: number, before?: number) => {
    if (from.has(id) || taken.includes(id)) return;
    from.set(id, before);
    next.push(id);
  };
  for (const id of STARTS[role]) look(id);
  for (const id of taken) for (const one of NEIGHBORS[id]!) look(one);
  for (const id of next) for (const one of NEIGHBORS[id]!) look(one, id);
  const way: number[] = [];
  for (let id: number | undefined = goal; id !== undefined; id = from.get(id)) way.unshift(id);
  return way;
}

/** Whether somebody can give a node back without cutting off others. */
export const canGiveBack = (role: Role, taken: readonly number[], node: number) =>
  taken.includes(node) && isWhole(role, taken.filter((id) => id !== node));

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const BITS = 6;
/** The longest that a packed tree gets. */
export const PACKED_TREE = Math.ceil(NODES.length / BITS);

/** Writes a list of nodes as a few letters, with one bit for each node of the tree. */
export function packTree(nodes: readonly number[]): string {
  const parts = Array<number>(PACKED_TREE).fill(0);
  for (const id of nodes) parts[Math.floor(id / BITS)]! |= 1 << id % BITS;
  return parts.map((bits) => LETTERS[bits]).join('').replace(/A+$/, '');
}

export const unpackTree = (packed: string): number[] =>
  [...packed].flatMap((letter, place) => {
    const bits = LETTERS.indexOf(letter);
    return Array.from({ length: BITS }, (_, i) => i).flatMap((i) => (bits >= 0 && bits & (1 << i) ? [place * BITS + i] : []));
  });
