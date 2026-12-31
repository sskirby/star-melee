// Shared bits for the unit tests (not a test file itself: `node --test` runs test/*.test.ts).
import './chance.ts';
export { readJson } from './read-json.ts';
import { HeldSeat } from '../src/online/held-seat.ts';
import { makeRng } from '../src/maths/util.ts';
import type { Campaign } from '../src/campaign/campaign.ts';
import type { TweakStorage } from '../src/config/tweaks.ts';
import type { Ability, AbilityType, Config, Input, ShipConfig, Slot } from '../src/config/types.ts';

/** A ship config by id; throws if there is none, so a renamed ship fails loudly. */
export function shipById(ships: readonly ShipConfig[], id: string): ShipConfig {
  const ship = ships.find((s) => s.id === id);
  if (!ship) throw new Error(`no ship "${id}"`);
  return ship;
}

/** The ability in `slot`, checked to be of `type` so the test can read that type's fields. */
export function ability<T extends AbilityType>(cfg: ShipConfig, slot: Slot, type: T): Extract<Ability, { type: T }> {
  const ab = cfg[slot];
  if (ab?.type !== type) throw new Error(`${cfg.id} ${slot} is ${ab?.type ?? 'empty'}, not ${type}`);
  return ab as Extract<Ability, { type: T }>;
}

/** The ark has these mods, at these levels, and no others. */
export function equip(c: Campaign, mods: Record<string, number>): Campaign {
  c.state.mods = Object.entries(mods).map(([id, level]) => ({ id, level }));
  return c;
}

/** A campaign whose ark has every launch bay and can be called for anything, against enemies who have three ships in battle wherever it is. */
export function wellEquipped(c: Campaign): Campaign {
  equip(c, { bays: 2, crates: 1, guns: 1, scramble: 1 });
  return Object.assign(c, { rules: { ...c.rules, enemyWing: { two: 0, three: 0 } } });
}

/**
 * Milliseconds of processor time this test file has used, to check that something is quick. Time by
 * the clock also counts the wait for a processor, so a busy machine would fail the test. (Node's own
 * threads count too, so it can come to half as much again as the clock on an idle machine.)
 */
export function cpuTime(): number {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
}

/** A seeded stream of random key presses for one player. */
export function randomInputs(seed: number): () => Input {
  const r = makeRng(seed);
  return () => ({ thrust: r() < 0.6, left: r() < 0.3, right: r() < 0.3, primary: r() < 0.5, secondary: r() < 0.3 });
}

/** A browser's saved data, kept in `mem`. */
export const memoryStorage = (mem: Map<string, string>): TweakStorage => ({
  getItem: (k) => mem.get(k) ?? null,
  setItem: (k, v) => { mem.set(k, v); },
  removeItem: (k) => { mem.delete(k); },
});

/** These ships, with none of them, or none of those with these ids, having a signature. */
export const unsigned = (ships: readonly ShipConfig[], ...ids: string[]): ShipConfig[] => ships.map(({ signature, ...ship }) => (signature && ids.length && !ids.includes(ship.id) ? { ...ship, signature } : ship));

/** Makes the gauntlet of this config a plain line of fights against ships, one after the other with no way to choose, for what has nothing to do with its map. */
export function inALine<C extends Pick<Config, 'gauntlet'>>(config: C): C {
  for (const fight of config.gauntlet.fights) { delete fight.stops; delete fight.boss; }
  return config;
}

/** The seat that a host keeps for a guest who was lost, for the next minute. */
export function seatHeld(guest: HeldSeat['guest']): HeldSeat {
  return Object.assign(new HeldSeat({ goneFor: '', seconds: 60, shutOut: false, kept: true }), { guest });
}
