// A light-hearted line for the end-of-round caption when a ship's own piloting
// killed it: the fatal blow was flying into the central body, a singularity or an asteroid, fast.
// The lines live in config/game.json under "roasts", so mods can add their own.

import type { World } from './sim.ts';
import type { RoastsConfig } from './types.ts';
import { makeRng } from './util.ts';

/** What a roast calls the black hole that a singularity charge opens. */
const SINGULARITY = 'the singularity';

/**
 * One roast per ship of this world that died crashing at `topSpeedFraction`
 * of its own top speed or more,
 * in player order. The line is picked from the world's seed, so both players
 * of an online match read the same one.
 */
export function roasts(world: World, cfg: RoastsConfig): string[] {
  const out: string[] = [];
  world.ships.forEach((s, i) => {
    const crash = s.crashedInto;
    if (s.alive || !crash || crash.speed < cfg.topSpeedFraction * s.cfg.maxSpeed) return;
    const lines = cfg[crash.what === 'singularity' ? 'centralBody' : crash.what];
    if (!lines.length) return;
    const rng = makeRng((world.seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0);
    const line = lines[Math.floor(rng() * lines.length)];
    const body = crash.what === 'singularity' ? SINGULARITY : crash.name ?? world.theme.centralBody.name;
    out.push(line
      .replaceAll('{ship}', s.cfg.name)
      .replace(/(^|[.!?] )\{body\}/g, (_, before: string) => before + body[0].toUpperCase() + body.slice(1)) // (it starts a sentence)
      .replaceAll('{body}', body)
      .replaceAll('{speed}', String(Math.round(crash.speed))));
  });
  return out;
}
