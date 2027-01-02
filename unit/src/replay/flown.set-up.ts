// A fight to save: flown by a pilot that somebody wrote against the game's own.
import { readFile } from 'node:fs/promises';
import { flyBout } from '../../../pilots/bouts.ts';
import { loadConfig } from '../../../src/config/config.ts';
import type { SavedFight } from '../../../src/replay/saved-fight.ts';
import { readJson } from '../../support/read-json.ts';

const shipped = loadConfig(readJson);
const hunter = await readFile(new URL('../../../pilots/examples/hunter.js', import.meta.url), 'utf8');

/** A fight just flown by the shipped rules, against the easy computer pilot in the second seat. */
export async function flown(seed: number): Promise<SavedFight> {
  const { keys, points, seconds } = await flyBout(
    shipped,
    [
      { name: 'hunter', code: hunter },
      { name: 'easy', skill: 'easy' },
    ],
    { seats: [0, 1], ship: 'torch_corvette', seed, arena: 0, record: true },
  );
  return { seats: ['hunter', 'computer: easy'], ship: 'torch_corvette', seed, keys: keys!, points, seconds };
}
