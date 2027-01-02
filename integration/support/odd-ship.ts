// A ship of the player's own whose id is the name of something that every object has, for the tests of whatever looks ships up by their ids (not a test file itself).
import type { TweakFiles } from '../../src/config/types.ts';
import { readJson } from '../../unit/support/read-json.ts';

/** The tweaks that add it to the game's ships: a copy of the Iron Swarm called "Builder". */
export const ODD_SHIP: TweakFiles = {
  'config/ships/index.json': { ships: { entries: { constructor: 'constructor' } } },
  'config/ships/constructor.json': { ...readJson('config/ships/iron_swarm.json'), id: 'constructor', name: 'Builder' },
};
