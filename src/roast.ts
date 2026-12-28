// A light-hearted line for a highlight of the fight (src/highlights.ts) in which a ship's own piloting killed it: the fatal blow was flying into the central body, a singularity or an asteroid, fast.
// The lines live in config/game.json under "roasts", so mods can add their own.

import type { Ship } from './entities.ts';
import type { World } from './sim.ts';
import type { RoastsConfig } from './types.ts';
import { makeRng, shuffled } from './util.ts';

/** What a roast calls the black hole that a singularity charge opens. */
const SINGULARITY = 'the singularity';

/** How a ship was lost: what it flew into if that is what killed it, and what the central body was called then. */
export interface Loss { ship: string; maxSpeed: number; crash: Ship['crashedInto']; body: string }

/** The loss of this ship. */
export const lossOf = (world: World, { cfg, crashedInto }: Ship): Loss => ({ ship: cfg.name, maxSpeed: cfg.maxSpeed, crash: crashedInto, body: crashedInto?.name ?? world.theme.centralBody.name });

/** Line `n` of the lines in an order that the world's seed draws, and then the first again. */
export const pickLine = (lines: readonly string[], n: number, seed: number): string | undefined => shuffled(lines, makeRng(seed))[n % lines.length];

/** Did it fly itself to death, at `topSpeedFraction` of its own top speed or more? */
export const isRoasted = ({ crash, maxSpeed }: Loss, cfg: RoastsConfig): boolean => !!crash && crash.speed >= cfg.topSpeedFraction * maxSpeed;

/** The line for a ship that did, if there is any. `n`: how many of the same fight are told before it, which have other lines. */
export function roast(loss: Loss, cfg: RoastsConfig, seed: number, n = 0): string | null {
  const { crash } = loss;
  if (!crash || !isRoasted(loss, cfg)) return null;
  const line = pickLine(cfg[crash.what === 'singularity' ? 'centralBody' : crash.what], n, seed);
  if (line === undefined) return null;
  const body = crash.what === 'singularity' ? SINGULARITY : loss.body;
  return line
    .replaceAll('{ship}', loss.ship)
    .replace(/(^|[.!?] )\{body\}/g, (_, before: string) => before + body[0].toUpperCase() + body.slice(1)) // (it starts a sentence)
    .replaceAll('{body}', body)
    .replaceAll('{speed}', String(Math.round(crash.speed)));
}
