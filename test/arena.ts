// A loaded config and small worlds to test the simulation in (not a test file itself).
import { loadConfig } from '../src/config.ts';
import { lossOf, roast } from '../src/roast.ts';
import { World } from '../src/sim.ts';
import { readJson, shipById } from './helpers.ts';
import type { Entity } from '../src/sim.ts';
import type { Seat } from '../src/seats.ts';
import type { Skill } from '../src/skill.ts';
import type { Ability, FittedShip, GameConfig, Input, RoastsConfig, ShipConfig, Slot } from '../src/types.ts';
import { radians } from '../src/angles.ts';

export const { game: config, ships } = await loadConfig(readJson);
/** `game` with the same central body every match: only the given type from variety.centralBodyTypes, at size 1. */
export function oneBody<G extends GameConfig>(game: G, type = 'terran'): G {
  const only = game.variety!.centralBodyTypes!.filter((t) => t.type === type);
  if (only.length !== 1) throw new Error(`no central body type ${type}`);
  return { ...game, variety: { ...game.variety, centralBodyTypes: only, centralBodyRadiusMultiplier: [1, 1] } };
}
/** Most tests want one plain planet of the configured size, not a random match look, and always the same asteroid layout (a belt). */
export const game = oneBody({ ...config, asteroids: { ...config.asteroids, layout: 'belt' as const } });
/** No asteroids, power-ups, defense platforms or mines. */
export const calm = { ...game, centralBody: { ...game.centralBody, defensePlatforms: undefined, minefield: undefined }, asteroids: { ...game.asteroids, count: [0, 0] as [number, number] }, powerUps: { ...game.powerUps, enabled: false } };
/** No asteroids, and ships start at rest instead of in orbit. */
export const still = { ...calm, match: { ...calm.match, startOrbiting: false } };

/**
 * 'mine_layer': the Mire Leech as it was while it still laid spore mines. No ship of the game has a mine that chases (or that a ship
 * lays, but for the Mine layer upgrade), but mods can.
 */
const mineLayer: ShipConfig = {
  ...shipById(ships, 'mire_leech'), id: 'mine_layer', name: 'Mine Layer',
  secondary: {
    name: 'Spore Mine', type: 'projectile', energyCost: 8, color: '#c8ff5a', speed: 0, inheritVelocity: true, inheritFraction: 0.8, muzzles: [{ x: -36, y: 0 }], damage: 6, lifetime: 0, radius: 7, mass: 2.4,
    gravity: true, drift: { acceleration: 200, maxSpeed: 150 }, look: 'mine', shootable: true, triggerRadius: 80, maxActive: 5,
  },
};

export const byId = (id: string) => (id === mineLayer.id ? mineLayer : shipById(ships, id));

/** `still` with no gravity either, for measuring exactly what a push did. */
export const weightless = { ...still, physics: { ...still.physics, gravitationalConstant: 0 } };

/** A list for each thing to say of a seat, in the order of the ships. */
interface PerSeat { humans?: readonly boolean[]; skills?: readonly Skill[]; sides?: readonly number[]; crew?: readonly (number | null)[]; energy?: readonly (number | null)[]; reserves?: readonly (readonly ShipConfig[])[]; arrivals?: readonly number[] }

/** Seats for these ships. */
export const seated = (ships: readonly FittedShip[], { humans, skills, sides, crew, energy, reserves, arrivals }: PerSeat): Seat[] =>
  ships.map((ship, i) => ({ ship, human: humans?.[i], skill: skills?.[i], side: sides?.[i], crew: crew?.[i], energy: energy?.[i], reserves: reserves?.[i], arrives: arrivals?.[i] }));

/** Two ships side by side above the planet, at rest and facing right, 250 apart. `rules` is the game config they fight under. */
export function duel(a: string, b: string, { aCfg = byId(a), bCfg = byId(b), rules = still }: { aCfg?: ShipConfig; bCfg?: ShipConfig; rules?: GameConfig } = {}) {
  const w = new World(rules, [aCfg, bCfg], { seed: 2 });
  const [s, t] = w.ships;
  s.x = 0; s.y = 400; s.vx = s.vy = 0; s.angle = radians(0);
  t.x = 250; t.y = 400; t.vx = t.vy = 0; t.angle = radians(0);
  return { w, s, t };
}

/** Steps the world for a while with the same input every step. */
export const run = (w: World, seconds: number, input: Partial<Input>[] = [{}]) => { for (let i = 0; i < seconds / w.dt; i++) w.step(input); };

/** Steps the world while pinning entities in place (no gravity drift). */
export const hold = (w: World, seconds: number, input: Partial<Input>[], ...pinned: Entity[]) => {
  for (let i = 0; i < seconds / w.dt; i++) {
    const at = pinned.map((e) => [e.x, e.y] as const);
    w.step(input);
    pinned.forEach((e, k) => { [e.x, e.y] = at[k]; if ('vx' in e) e.vx = e.vy = 0; });
  }
};

/** A ship's config with some fields of one ability changed. */
export const withAbility = (id: string, slot: Slot, patch: object): ShipConfig => ({ ...byId(id), [slot]: { ...byId(id)[slot], ...patch } as Ability });

/** The joke of each ship of this world that flew itself to death, in player order. */
export const roasts = (w: World, cfg: RoastsConfig): string[] => w.ships.flatMap((s) => (s.alive ? [] : roast(lossOf(w, s), cfg, w.seed) ?? []));
