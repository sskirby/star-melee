// The kinds of things in a World, each described once: what online play has to know of them, to send a world to another
// player and to see that both have the same one (src/sim/netstate.ts), and how many there are. How each kind is drawn: VIEWS
// (views/index.ts). A public list or field that is added to World and isn't described here fails the type check.

import type { Json } from '../../config/types.ts';
import type { World } from './world.ts';

type NamesOf<T, Wanted> = { [K in keyof T]-?: NonNullable<T[K]> extends Wanted ? K : never }[keyof T];
/** The lists of a World that hold things: what is in them has a `kind`. */
export type ListName = NamesOf<World, readonly { kind: string }[]>;
/** Any of those things. */
export type Thing = World[ListName][number];

interface Described {
  kind: Thing['kind'];
  /** How much of a step one takes, next to anything else (default 1). */
  weight?: number;
}
/** What others in the world hold on to (a drone its owner, a tractor beam its target): saved once, and named by id everywhere else. Its fingerprint is its place, its speed and what it has left. */
interface Entity extends Described {
  entity: true;
}
interface Other extends Described {
  /** The numbers that two players' worlds must agree on, and that tell first if they don't. (Changing them changes every fingerprint: raise PROTOCOL_VERSION.) */
  numbers: (w: World) => number[];
}

const HAZARD_PHASES = ['calm', 'warning', 'firing'];

/** In the order in which they are drawn, and in which their numbers go in the fingerprint (hashWorld, where the entities come last). */
const THINGS: { [L in ListName]: (Entity | Other) & { kind: World[L][number]['kind'] } } = {
  ships: { kind: 'ship', entity: true },
  projectiles: { kind: 'projectile', entity: true },
  drones: { kind: 'drone', entity: true },
  asteroids: { kind: 'asteroid', entity: true },
  wells: { kind: 'well', numbers: ({ wells }) => [wells.length, ...wells.flatMap((w) => [w.x, w.y, w.t])] },
  zones: { kind: 'zone', numbers: ({ zones }) => [zones.length, ...zones.flatMap((z) => [z.x, z.y, z.t])] },
  // (A long-lasting trail is made of thousands, each of which takes very little of a step.)
  walls: {
    kind: 'wall',
    weight: 1 / 10,
    numbers: ({ walls }) => [walls.length, ...walls.flatMap((w) => [w.x, w.y, w.t])],
  },
  // A fight has its hazard from start to end, or as long as its central body is the same, whose numbers follow: so not how many there are.
  hazards: {
    kind: 'hazard',
    numbers: (w) => [
      ...w.hazards.flatMap((z) => [HAZARD_PHASES.indexOf(z.phase), z.t, z.angle, z.front, z.caught.length]),
      ...bodyNumbers(w),
    ],
  },
  powerUps: {
    kind: 'powerUp',
    numbers: (w) => [w.powerUpTimer, ...w.powerUps.flatMap((p) => [p.id, p.x, p.y, p.presence, p.t])],
  },
  gates: { kind: 'gate', numbers: ({ gates }) => gates.flatMap((g) => [g.id, g.x, g.y, g.t]) },
  platforms: {
    kind: 'platform',
    numbers: ({ platforms }) => platforms.flatMap((p) => [p.id, p.x, p.y, p.angle, p.hp, p.aim, p.rest]),
  },
  convoys: { kind: 'convoy', numbers: ({ convoys }) => convoys.flatMap((c) => [c.sent, c.caught, c.away, c.t]) },
  mines: { kind: 'mine', numbers: ({ mines }) => mines.flatMap((m) => [m.id, m.x, m.y, m.hp, m.fuse]) },
  transports: { kind: 'transport', numbers: ({ transports }) => transports.flatMap((t) => [t.id, t.x, t.y, t.hp]) },
  wrecks: {
    kind: 'wreck',
    numbers: (w) => [...w.wrecks.flatMap((h) => [h.x, h.y, h.vx, h.vy, h.angle, h.by ?? -1, h.length]), ...w.towed],
  },
  wards: { kind: 'ward', numbers: ({ wards }) => wards.flatMap((w) => [w.x, w.y, w.hp, w.next]) },
  parts: { kind: 'part', numbers: ({ parts }) => parts.flatMap((p) => [p.id, p.x, p.y, p.angle, p.hp, p.aim, p.rest]) },
};

/** The central body's, in a fight where it changes. */
function bodyNumbers(w: World): number[] {
  if (!w.bodyChanges) return [];
  return [
    w.bodiesSoFar,
    w.bendingSince ?? -1,
    w.bodyChange?.since ?? Infinity,
    w.centralBody.r,
    w.GM,
    ...[...w.mines, ...w.platforms].map((e) => e.presence),
  ];
}

export const LISTS = Object.keys(THINGS) as ListName[];
type EntityList = 'ships' | 'projectiles' | 'drones' | 'asteroids';
export const ENTITY_LISTS = LISTS.filter((l): l is EntityList => 'entity' in THINGS[l]);
export const ENTITY_KINDS: ReadonlySet<string> = new Set(ENTITY_LISTS.map((l) => THINGS[l].kind));

/** The numbers of everything but the entities, for the fingerprint of a world. */
export const numbersOf = (w: World): number[] =>
  LISTS.flatMap((l) => {
    const thing = THINGS[l];
    return 'numbers' in thing ? thing.numbers(w) : [];
  });

/** How many things there are in a world, or a saved one. */
export function countThings(w: Record<ListName | 'asteroidRespawnTimers', readonly unknown[]>): number {
  let count = w.asteroidRespawnTimers.length;
  for (const l of LISTS) count += w[l].length * (THINGS[l].weight ?? 1);
  return count;
}

/** Everything in a world. */
export const thingsIn = (w: World): Thing[] => LISTS.flatMap((l): Thing[] => w[l]);

/** The methods and callbacks: functions with nothing in them. (`rng` can be called too, but has a state.) */
type MethodName = {
  [K in keyof World]-?: NonNullable<World[K]> extends (...args: Json[]) => unknown
    ? [keyof NonNullable<World[K]>] extends [never]
      ? K
      : never
    : never;
}[keyof World];
type FieldName = Exclude<keyof World, ListName | MethodName>;
/** Every other field of a World: does a saved one have it, by its name? What changes during a fight, and changes how it goes on, has to be true or be saved in another way. */
const FIELDS: Record<FieldName, boolean> = {
  time: true,
  nextId: true,
  powerUpTimer: true,
  wardGone: true,
  bodyChange: true,
  bodiesSoFar: true,
  bendingSince: true,
  asteroidRespawnTimers: true,
  sight: true,
  over: true,
  winner: true,
  endTimer: true,
  decided: true,
  safeSide: true,
  leaving: true,
  towedBy: true,
  towed: true,
  risen: true,
  // Saved in a way of their own (saveWorld).
  rng: false,
  theme: false,
  centralBody: false,
  GM: false,
  // The same from start to end.
  game: false,
  arena: false,
  dt: false,
  camera: false,
  repeatInterval: false,
  heldRestartSeconds: false,
  seed: false,
  maxThings: false,
  seats: false,
  late: false,
  holdOut: false,
  ambush: false,
  wayOut: false,
  tug: false,
  ward: false,
  phoenix: false,
  teamed: false,
  sides: false,
  placesInTeam: false,
  endless: false,
  bodyChanges: false,
  // Changes only in the endless fights of the practice range, which are never saved (swapShip).
  fleets: false,
  // Only this browser's, or only within a step.
  events: false,
  energyUsed: false,
  loads: false,
  turns: false,
  spares: false,
  spared: false,
  record: false,
};

/** What a saved world has, by name. */
export const SAVED: readonly string[] = [
  ...LISTS,
  ...Object.entries(FIELDS)
    .filter(([, saved]) => saved)
    .map(([name]) => name),
];
