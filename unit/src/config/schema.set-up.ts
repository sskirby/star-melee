// Config files with faults and odd numbers, for the tests of what checks them.
import '../../support/chance.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { describeProblems } from '../../../src/config/schema.ts';
import { tweakedReadJson } from '../../../src/config/tweaks.ts';
import type { TweakFiles } from '../../../src/config/types.ts';
import { assertFails, fsRead, loadTweaked } from './tweaks.set-up.ts';
import { assertSays } from '../../support/says.ts';

export { assertFails, fsRead };

export const TALON = 'config/ships/talon_interceptor.json',
  SINGULARITY = 'config/ships/singularity_frigate.json',
  GAME = 'config/game.json';
export const XSS = '<img src=x onerror=alert(1)>';

export const load = (files: TweakFiles) => loadConfig(tweakedReadJson(fsRead, files));
/** What loadConfig() says about tweaks that don't stop it. */
export const harmless = (files: TweakFiles) => describeProblems(loadTweaked(files).problems);
/** The tweaks can be played with, and what is pointed out says each of these, in this order. */
export const assertPointsOut = (files: TweakFiles, ...parts: string[]) => assertSays(harmless(files), ...parts);
/** The config is not loaded with these tweaks, and why says each of these, in this order. */
export const assertRefused = (files: TweakFiles, ...parts: string[]) => assertFails(() => load(files), ...parts);
