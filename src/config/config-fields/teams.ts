// What each field of config/teams.json is for (see game.ts for how these are used).

import type { FileDocs } from './index.ts';

export const TEAMS_DOCS: FileDocs = {
  about:
    'The teams of a melee: each player, or each of two teams, gets random ships whose balance scores add up to at most their budget. They come into the fight one after another, as ships are lost.',
  fields: {
    defaultBudget:
      'The budget each player starts with, in balance-score points. It can be changed for each of them, or for each of two teams, in the menu, online by the host.',
    minBudget: 'The smallest budget a player can pick.',
    maxBudget: 'The largest budget a player can pick.',
    budgetStep: 'How far one key press moves the budget.',
    allowDuplicates: 'true lets a team hold more than one of the same ship.',
    duplicateGap: 'With duplicates allowed, at least this many other ships fight between two copies of the same ship.',
    drawAttempts: 'Random teams tried per draw. Which one is kept depends on drawSlack.',
    drawSlack:
      'The team kept is the first one tried that comes within this many points of the one that spends the most of the budget. 0 always keeps the fullest, which gives small budgets the same few ships every time.',
  },
};
