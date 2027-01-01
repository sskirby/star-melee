// A light-hearted line for a highlight of the fight (src/replay/highlights.ts) in which a ship's own piloting killed it: the fatal blow was flying into the central body, a singularity or an asteroid, fast.
// The lines live in config/game.json under "jokes", so mods can add their own.

import type { Ship } from '../sim/world/entities.ts';
import type { World } from '../sim/world/world.ts';
import type { JokesConfig } from '../config/types.ts';
import { makeRng, shuffled } from '../maths/util.ts';

/** What a joke calls the black hole that a singularity charge opens. */
const SINGULARITY = 'the singularity';

/** How a ship was lost: what it flew into if that is what killed it, and what the central body was called then. */
export interface Loss {
  ship: string;
  maxSpeed: number;
  crash: Ship['crashedInto'];
  body: string;
}

/** The loss of this ship. */
export const lossOf = (world: World, { cfg, crashedInto }: Ship): Loss => ({
  ship: cfg.name,
  maxSpeed: cfg.maxSpeed,
  crash: crashedInto,
  body: crashedInto?.name ?? world.theme.centralBody.name,
});

/** Line `n` of the lines in an order that the world's seed draws, and then the first again. */
export const pickLine = (lines: readonly string[], n: number, seed: number): string | undefined =>
  shuffled(lines, makeRng(seed))[n % lines.length];

/** Did it fly itself to death, at `topSpeedFraction` of its own top speed or more? */
export const earnsJoke = ({ crash, maxSpeed }: Loss, cfg: JokesConfig): boolean =>
  !!crash && crash.speed >= cfg.topSpeedFraction * maxSpeed;

/** A name without an article of its own, such as that of "The Kraken". */
export const bareName = (name: string): string => name.replace(/^the /i, '');

/** The line with its words filled in, and never "the The Kraken". A word that it doesn't know stays as it is. */
export const filled = (line: string, words: Readonly<Record<string, string | number>>): string =>
  line.replace(/(\bthe )?\{(\w+)\}/gi, (all, the: string | undefined, name: string) => {
    if (!Object.hasOwn(words, name)) return all;
    const word = String(words[name]);
    return the ? the + bareName(word) : word;
  });

/** The line for a ship that did, if there is any. `n`: how many of the same fight are told before it, which have other lines. */
export function joke(loss: Loss, cfg: JokesConfig, seed: number, n = 0): string | null {
  const { crash } = loss;
  if (!crash || !earnsJoke(loss, cfg)) return null;
  const line = pickLine(cfg[crash.what === 'singularity' ? 'centralBody' : crash.what], n, seed);
  if (line === undefined) return null;
  const body = crash.what === 'singularity' ? SINGULARITY : loss.body;
  return filled(startingSentences(line, body), { ship: loss.ship, body, speed: Math.round(crash.speed) });
}

/** The line with `{body}` already filled in where it starts a sentence, with a capital. */
const startingSentences = (line: string, body: string): string =>
  line.replace(/(^|[.!?] )\{body\}/g, (_, before: string) => before + body[0].toUpperCase() + body.slice(1));
