// The config files as this build of the game shipped with them, for a mod whose copy of config/ leaves
// out a file or a setting the game needs. The game plays with the files it fetches: loadConfig
// (src/config.ts) loads this script only when something is missing there.

import campaign from '../config/campaign.json' with { type: 'json' };
import controls from '../config/controls.json' with { type: 'json' };
import game from '../config/game.json' with { type: 'json' };
import gauntlet from '../config/gauntlet.json' with { type: 'json' };
import missions from '../config/missions.json' with { type: 'json' };
import net from '../config/net.json' with { type: 'json' };
import sound from '../config/sound.json' with { type: 'json' };
import teams from '../config/teams.json' with { type: 'json' };
import type { ConfigFileKind } from './schema.ts';
import type { Json } from './types.ts';

const FILES: Partial<Record<ConfigFileKind, Json>> = { campaign, controls, game, gauntlet, missions, net, sound, teams };

/** The file of this kind that the game shipped with, or undefined for a kind that has none of its own (a ship, or the list of them). */
export const shippedFile = (kind: ConfigFileKind): Json => FILES[kind];
