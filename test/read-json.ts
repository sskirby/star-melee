// Reading the config files in the tests. (Not in helpers.ts, which sets up the unit tests' hooks, and the browser tests need this too.)
import { readFile } from 'node:fs/promises';
import type { ReadJson } from '../src/types.ts';

/** Reads a config file relative to the project root, like the game does in the browser. */
export const readJson: ReadJson = async (path) => JSON.parse(await readFile(new URL(`../${path}`, import.meta.url), 'utf8'));
