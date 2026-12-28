// A light-hearted line for the end-of-round caption, or a highlight of the fight (src/highlights.ts), when a ship's own piloting
// killed it: the fatal blow was flying into the central body, a singularity or an asteroid, fast.
// The lines live in config/game.json under "roasts", so mods can add their own.

import type { Ship } from './entities.ts';
import type { World } from './sim.ts';
import type { RoastsConfig } from './types.ts';
import { makeRng } from './util.ts';

/** What a roast calls the black hole that a singularity charge opens. */
const SINGULARITY = 'the singularity';

/** How a ship was lost: what it flew into if that is what killed it, and what the central body was called then. `seat`: its player, `nth`: which ship of theirs. */
export interface Loss { seat: number; nth: number; ship: string; maxSpeed: number; crash: Ship['crashedInto']; body: string }

/** The loss of the ship in this seat. */
export const lossOf = (world: World, seat: number, { nth, cfg, crashedInto }: Ship): Loss => ({ seat, nth, ship: cfg.name, maxSpeed: cfg.maxSpeed, crash: crashedInto, body: world.theme.centralBody.name });

/** One of the lines, drawn by the world's seed, so both players of an online match read the same one. Not one that was `said`, while there are others. */
export function pickLine(lines: readonly string[], { seat, nth }: Pick<Loss, 'seat' | 'nth'>, seed: number, said: ReadonlySet<string> = new Set()): string | undefined {
  const fresh = lines.filter((l) => !said.has(l)), from = fresh.length ? fresh : lines;
  return from[Math.floor(makeRng((seed ^ Math.imul(seat + 1 + 16 * nth, 0x9e3779b1)) >>> 0)() * from.length)];
}

/** Did it fly itself to death, at `topSpeedFraction` of its own top speed or more? */
export const isRoasted = ({ crash, maxSpeed }: Loss, cfg: RoastsConfig): boolean => !!crash && crash.speed >= cfg.topSpeedFraction * maxSpeed;

/** The line for a ship that did, if there is any. It is added to those `said`. */
export function roast(loss: Loss, cfg: RoastsConfig, seed: number, said = new Set<string>()): string | null {
  const { crash } = loss;
  if (!crash || !isRoasted(loss, cfg)) return null;
  const line = pickLine(cfg[crash.what === 'singularity' ? 'centralBody' : crash.what], loss, seed, said);
  if (line === undefined) return null;
  said.add(line);
  const body = crash.what === 'singularity' ? SINGULARITY : loss.body;
  return line
    .replaceAll('{ship}', loss.ship)
    .replace(/(^|[.!?] )\{body\}/g, (_, before: string) => before + body[0].toUpperCase() + body.slice(1)) // (it starts a sentence)
    .replaceAll('{body}', body)
    .replaceAll('{speed}', String(Math.round(crash.speed)));
}

/** One roast per ship of this world that has died of such a crash, in player order. */
export function roasts(world: World, cfg: RoastsConfig): string[] {
  const said = new Set<string>();
  return world.ships.flatMap((s, i) => (s.alive ? [] : roast(lossOf(world, i, s), cfg, world.seed, said) ?? []));
}
