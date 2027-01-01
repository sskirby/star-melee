// What each field of config/ships/index.json is for (see game.ts for how these are used).

import type { FileDocs } from './index.ts';

export const SHIP_LIST_DOCS: FileDocs = {
  about: 'Which ships appear in the ship picker.',
  fields: {
    ships:
      "Ship ids, in picker order. To add a ship, add its file to config/ships/ (Copy ship on a ship's page does both) and its id here.",
  },
};
