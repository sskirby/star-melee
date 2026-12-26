// What each field of config/teams.json is for (see game.ts for how these are used).

import type { FileDocs } from './index.ts';

export const TEAMS_DOCS: FileDocs = {
  about: 'Team battles: each player gets a random team of ships whose balance scores add up to at most their budget. Duels are fought one at a time; the winner stays in and faces the other team\'s next ship.',
  fields: {
    defaultBudget: 'The budget each player starts with, in balance-score points.',
    meleeBudget: 'The budget each player starts with in a melee, which every player\'s whole team fights at once, ship after ship. It can be changed for each of them in the menu, online by the host.',
    minBudget: 'The smallest budget a player can pick.',
    maxBudget: 'The largest budget a player can pick.',
    budgetStep: 'How far one key press moves the budget.',
    allowDuplicates: 'true lets a team hold more than one of the same ship.',
    duplicateGap: 'With duplicates allowed, at least this many other ships fight between two copies of the same ship.',
    drawAttempts: 'Random teams tried per draw. Which one is kept depends on drawSlack.',
    drawSlack: 'The team kept is the first one tried that comes within this many points of the one that spends the most of the budget. 0 always keeps the fullest, which gives small budgets the same few ships every time.',
    survivorKeepsCrew: 'false repairs the winner of a duel to full crew before its next one.',
    survivorKeepsEnergy: 'true carries the winner\'s energy into its next duel instead of refilling it.',
    intermissionSeconds: 'How long the standings show before the next duel starts on its own (Enter skips the wait, and offline Esc pauses it).',
  },
};
