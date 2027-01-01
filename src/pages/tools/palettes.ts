// A planet type in each of its palettes, for the ship gallery's ?planets.

import type { CentralBodyType } from '../../config/types.ts';

/** The type once for each of its palettes, with that one alone and the atmosphere that goes with it. Without palettes it is there once, in the colours that the game gives it. */
export function inEachPalette(type: CentralBodyType): CentralBodyType[] {
  const { palettes, atmosphereColors: air } = type;
  if (!palettes?.length) return [type];
  return palettes.map((palette, i) => ({
    ...type,
    palettes: [palette],
    atmosphereColors: air?.length ? [air[i % air.length]] : undefined,
  }));
}
