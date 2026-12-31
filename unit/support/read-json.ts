// Reading the config files in the tests. (Not in helpers.ts, which sets up the unit tests' hooks, and the browser tests need this too.)
import { readFileSync } from 'node:fs';
import type { ReadJson } from '../../src/config/types.ts';

/** Reads a config file relative to the project root, like the game does in the browser. */
export const readJson: ReadJson = (path) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));
