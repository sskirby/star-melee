// A light-hearted line for the end-of-round caption, or a highlight of the fight (src/highlights.ts), when a ship's own piloting
// killed it: the fatal blow was flying into the central body, a singularity or an asteroid, fast.
// The lines live in config/game.json under "roasts", so mods can add their own.

import type { Ship } from './entities.ts';
import type { World } from './sim.ts';
import type { RoastsConfig } from './types.ts';
import { makeRng, shuffled } from './util.ts';

/** What a roast calls the black hole that a singularity charge opens. */
const SINGULARITY = 'the singularity';

/** How a ship was lost: what it flew into if that is what killed it, and what the central body was called then. `seat`: its player, `nth`: which ship of theirs, and how many `seats` there are. */
export interface Loss { seat: number; nth: number; seats: number; ship: string; maxSpeed: number; crash: Ship['crashedInto']; body: string }

/** The loss of the ship in this seat. */
export const lossOf = (world: World, seat: number, { nth, cfg, crashedInto }: Ship): Loss => ({ seat, nth, seats: world.ships.length, ship: cfg.name, maxSpeed: cfg.maxSpeed, crash: crashedInto, body: world.theme.centralBody.name });

/** Line `n` of the lines in an order that the world's seed draws, and then the first again. */
export const pickLine = (lines: readonly string[], n: number, seed: number): string | undefined => shuffled(lines, makeRng(seed))[n % lines.length];

/** Did it fly itself to death, at `topSpeedFraction` of its own top speed or more? */
export const isRoasted = ({ crash, maxSpeed }: Loss, cfg: RoastsConfig): boolean => !!crash && crash.speed >= cfg.topSpeedFraction * maxSpeed;

/** The line for a ship that did, if there is any. */
export function roast(loss: Loss, cfg: RoastsConfig, seed: number): string | null {
  const { crash } = loss;
  if (!crash || !isRoasted(loss, cfg)) return null;
  // By its seat and place in the fleet, so that everybody who sees an online match reads the same, whenever they came. The first ships to go mostly get different ones.
  const line = pickLine(cfg[crash.what === 'singularity' ? 'centralBody' : crash.what], loss.seat + loss.nth * loss.seats, seed);
  if (line === undefined) return null;
  const body = crash.what === 'singularity' ? SINGULARITY : loss.body;
  return line
    .replaceAll('{ship}', loss.ship)
    .replace(/(^|[.!?] )\{body\}/g, (_, before: string) => before + body[0].toUpperCase() + body.slice(1)) // (it starts a sentence)
    .replaceAll('{body}', body)
    .replaceAll('{speed}', String(Math.round(crash.speed)));
}

/** One roast per ship of this world that has died of such a crash, in player order. */
export const roasts = (world: World, cfg: RoastsConfig): string[] => world.ships.flatMap((s, i) => (s.alive ? [] : roast(lossOf(world, i, s), cfg, world.seed) ?? []));
