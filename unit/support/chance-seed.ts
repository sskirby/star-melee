// Which numbers chance gives in the tests: always the same, unless CHANCE_SEED says otherwise (see unit/support/chance.ts).

/** The seed for Math.random: that of CHANCE_SEED, or one drawn now if that is `random`. */
export function chanceSeed(asked = process.env.CHANCE_SEED || '7'): { seed: number; random: boolean } {
  const random = asked === 'random',
    seed = random ? Math.floor(Math.random() * 2 ** 32) : Number(asked);
  if (!Number.isInteger(seed) || seed < 0)
    throw new Error(`CHANCE_SEED=${asked}: want a whole number from 0 up, or random`);
  return { seed, random };
}
