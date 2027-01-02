// A loaded config and small worlds to test the simulation in (not a test file itself).
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { readJson, shipById, wire } from '../../support/helpers.ts';
import { loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { spawnProjectile } from '../../../src/sim/projectile/projectile.ts';
import type {
  Asteroid,
  Drone,
  Entity,
  Projectile,
  Ship,
  SimEvent,
  Wall,
  Zone,
} from '../../../src/sim/world/entities.ts';
import type { Point } from '../../../src/sim/space/motion.ts';

import type { Seat } from '../../../src/sim/world/seats.ts';
import type {
  Ability,
  FittedShip,
  GameConfig,
  Input,
  ProjectileAbility,
  ShipConfig,
  Slot,
  Skill,
} from '../../../src/config/types.ts';
import { radians } from '../../../src/maths/angles.ts';
import type { Side } from '../../../src/sim/world/sides.ts';

export const { game: config, ships } = loadConfig(readJson);
/** `game` with the same central body every match: only the given type from variety.centralBodyTypes, at size 1. */
export function oneBody<G extends GameConfig>(game: G, type = 'terran'): G {
  const only = game.variety!.centralBodyTypes!.filter((t) => t.type === type);
  if (only.length !== 1) throw new Error(`no central body type ${type}`);
  return { ...game, variety: { ...game.variety, centralBodyTypes: only, centralBodyRadiusMultiplier: [1, 1] } };
}
/** Most tests want one plain planet of the configured size, not a random match look, and always the same asteroid layout (a belt). */
export const game = oneBody({ ...config, asteroids: { ...config.asteroids, layout: 'belt' as const } });
/** No asteroids, power-ups, defense platforms or mines. */
export const calm = {
  ...game,
  centralBody: { ...game.centralBody, defensePlatforms: undefined, minefield: undefined },
  asteroids: { ...game.asteroids, count: [0, 0] as [number, number] },
  powerUps: { ...game.powerUps, enabled: false },
};
/** No asteroids, and ships start at rest instead of in orbit. */
export const still = { ...calm, match: { ...calm.match, startOrbiting: false } };

/**
 * 'mine_layer': the Mire Leech as it was while it still laid spore mines. No ship of the game has a mine that chases (or that a ship
 * lays, but for the Mine layer upgrade), but mods can.
 */
const mineLayer: ShipConfig = {
  ...shipById(ships, 'mire_leech'),
  id: 'mine_layer',
  name: 'Mine Layer',
  secondary: {
    name: 'Spore Mine',
    type: 'projectile',
    energyCost: 8,
    color: '#c8ff5a',
    speed: 0,
    inheritVelocity: true,
    inheritFraction: 0.8,
    muzzles: [{ x: -36, y: 0 }],
    damage: 6,
    lifetime: 0,
    radius: 7,
    mass: 2.4,
    gravity: true,
    drift: { acceleration: 200, maxSpeed: 150 },
    look: 'mine',
    shootable: true,
    triggerRadius: 80,
    maxActive: 5,
  },
};

export const byId = (id: string) => (id === mineLayer.id ? mineLayer : shipById(ships, id));

/** `still` with no gravity either, for measuring exactly what a push did. */
export const weightless = { ...still, physics: { ...still.physics, gravitationalConstant: 0 } };

/** A list for each thing to say of a seat, in the order of the ships. */
interface PerSeat {
  humans?: readonly boolean[];
  skills?: readonly Skill[];
  sides?: readonly Side[];
  crew?: readonly (number | null)[];
  reserves?: readonly (readonly ShipConfig[])[];
  arrivals?: readonly number[];
}

/** Seats for these ships. */
export const seated = (
  ships: readonly FittedShip[],
  { humans, skills, sides, crew, reserves, arrivals }: PerSeat = {},
): Seat[] =>
  ships.map((ship, i) => ({
    ship,
    human: humans?.[i],
    skill: skills?.[i],
    side: sides?.[i],
    crew: crew?.[i],
    reserves: reserves?.[i],
    arrives: arrivals?.[i],
  }));

/** Two ships side by side above the planet, at rest and facing right, 250 apart. `rules` is the game config they fight under. */
export function duel(
  a: string,
  b: string,
  { aCfg = byId(a), bCfg = byId(b), rules = still }: { aCfg?: ShipConfig; bCfg?: ShipConfig; rules?: GameConfig } = {},
) {
  const w = new Fight(rules, [aCfg, bCfg], { seed: 2 });
  const [s, t] = w.ships;
  s.x = 0;
  s.y = 400;
  s.vx = s.vy = 0;
  s.angle = radians(0);
  t.x = 250;
  t.y = 400;
  t.vx = t.vy = 0;
  t.angle = radians(0);
  return { w, s, t };
}

/** Steps the world for a while with the same input every step. */
export const run = (w: Fight, seconds: number, input: Partial<Input>[] = [{}]) => {
  for (let i = 0; i < seconds / w.dt; i++) w.step(input);
};

/** Steps the world this many times with the same input. */
export const steps = (w: Fight, count: number, input: Partial<Input>[] = [{}]) => {
  for (let i = 0; i < count; i++) w.step(input);
};

/** Steps the world until a round or match that has been decided is over. */
export const playOut = (w: Fight) => run(w, w.game.match.endDelay + 0.1);

/** Steps the world while pinning entities in place (no gravity drift). */
export const hold = (w: Fight, seconds: number, input: Partial<Input>[], ...pinned: Entity[]) => {
  for (let i = 0; i < seconds / w.dt; i++) {
    const at = pinned.map((e) => [e.x, e.y] as const);
    w.step(input);
    pinned.forEach((e, k) => {
      [e.x, e.y] = at[k];
      if ('vx' in e) e.vx = e.vy = 0;
    });
  }
};

/** A ship's config with some fields of one ability changed. */
export const withAbility = (id: string, slot: Slot, patch: object): ShipConfig => ({
  ...byId(id),
  [slot]: { ...byId(id)[slot], ...patch } as Ability,
});

/** Steps the world until this is so, and fails if it never comes within `seconds`. */
export function until(w: Fight, done: () => boolean, seconds = 8, input: Partial<Input>[] = [{}]): void {
  for (let i = 0; i < seconds / w.dt && !done(); i++) w.step(input);
  assert.ok(done(), `it never came in ${seconds} s`);
}

/** Puts something at this place, at rest. `more` is whatever else it should have. */
export const put = <T extends Point & { vx: number; vy: number }>(
  thing: T,
  x: number,
  y: number,
  more?: Partial<T>,
): T => Object.assign(thing, { x, y, vx: 0, vy: 0 }, more);

/** How much crew this ship has lost of all that fits in it. */
export const crewLost = (ship: Ship): number => ship.cfg.crew - ship.crew;

/** What of this kind has happened since the events were last taken (`drainEvents`). */
export const eventsOf = <T extends SimEvent['type']>(w: Fight, type: T) =>
  w.events.filter((e): e is EventOf<T> => e.type === type);
type EventOf<T, E = SimEvent> = E extends { type: infer K } ? (T extends K ? E : never) : never;

/** Uses an ability with a full battery and no wait, whenever it was last used. Returns if the ship did. */
export function useAgain(w: Fight, s: Ship, slot: Slot, energy = s.cfg.energy.max): boolean {
  s.energy = energy;
  s.cd[slot] = 0;
  return w.useAbility(s, slot);
}

/** Steps the world while every ship is pinned in place. */
export const standStill = (w: Fight, seconds: number, input: Partial<Input>[] = [{}]) =>
  hold(w, seconds, input, ...w.ships);

/** Shoots these ships down at once, whatever protects them. */
export function destroy(w: Fight, ...ships: Ship[]): void {
  for (const s of ships) {
    s.shield = s.invuln = s.arriving = 0;
    w.damageShip(s, 9999);
  }
}

/** Shoots down the ships in these seats. */
export const lose = (w: Fight, ...seats: number[]): void => destroy(w, ...seats.map((i) => w.ships[i]));

/** Nothing hurts these ships for the rest of a test. */
export function unhurt(ships: readonly Ship[]): void {
  for (const s of ships) s.invuln = 9999;
}

/** A shot of `owner`'s that hangs here, at rest, turned to the right. */
export const stillShot = (w: Fight, owner: Ship, { x, y }: Point, ab: ProjectileAbility): Projectile =>
  spawnProjectile(w, owner, { x, y, angle: radians(0), speed: 0, vx: 0, vy: 0, ab, ability: ab });

/** A piece of `owner`'s light wall here, lying along x. */
export function wallAt(w: Fight, owner: Ship, { x, y }: Point, more: Partial<Wall> = {}): Wall {
  const wall: Wall = {
    id: w.nextId++,
    kind: 'wall',
    owner,
    x,
    y,
    dx: 1,
    dy: 0,
    t: 9,
    duration: 9,
    damage: 5,
    color: '#fff',
    alive: true,
    ...more,
  };
  w.walls.push(wall);
  return wall;
}

/** A field of `owner`'s round this place, which does nothing unless `more` says so. */
export function fieldAt(w: Fight, owner: Ship, { x, y }: Point, look: Zone['look'], more: Partial<Zone> = {}): Zone {
  const field: Zone = {
    id: w.nextId++,
    kind: 'zone',
    look,
    owner,
    x,
    y,
    vx: 0,
    vy: 0,
    radius: 40,
    dps: 0,
    damage: 0,
    shredsProjectiles: false,
    t: 9,
    duration: 9,
    acc: {},
    hit: {},
    color: '#fff',
    alive: true,
    ...more,
  };
  w.zones.push(field);
  return field;
}

/** A decoy of `owner`'s that hangs here. It has only what weapons read of a drone. */
export function decoyAt(w: Fight, owner: Ship, { x, y }: Point, crew = 1): Drone {
  const drone = {
    kind: 'drone',
    type: 'decoy',
    id: w.nextId++,
    owner,
    x,
    y,
    vx: 0,
    vy: 0,
    r: 7,
    crew,
    life: 9,
    alive: true,
    ab: {},
  } as unknown as Drone;
  w.drones.push(drone);
  return drone;
}

/** An asteroid of this size that hangs here. */
export const stillAsteroid = (w: Fight, x: number, y: number, r: number): Asteroid =>
  w.spawnAsteroid({ x, y, r, vx: 0, vy: 0 });

/** Makes `other` the same as this world, sent to it over the network. */
export const sendWorld = (w: Fight, other: Fight): void => loadWorld(other, wire(saveWorld(w)));

/** These ships are gone without a blow, and nobody else of their fleets is to come. */
export function outOfShips(w: Fight, ...ships: Ship[]): void {
  for (const s of ships) {
    (w.fleets as unknown as unknown[][])[s.player].length = s.nth + 1;
    s.arriving = 0;
    s.crew = 0;
    s.alive = false;
  }
}
