// Chance that decides something in a match: which ships and teams are drawn, and the seed of a fight, a run or a campaign.
// What only looks or sounds random (effects, sounds) uses Math.random instead, as three.js does to name each object it makes: how much
// of that is drawn by a given moment depends on how fast the computer is, so in the tests, where chance is fixed, it must not move these numbers on.
// The simulation uses neither, but its world's own `rng`, or two computers would see different fights.
import { makeRng } from './util.ts';

export const chance = makeRng(Math.floor(Math.random() * 2 ** 32));

/** A new seed for a fight, a run or a campaign. */
export const newSeed = (): number => Math.floor(chance() * 2 ** 32);
