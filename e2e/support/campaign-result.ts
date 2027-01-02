// A campaign's result, for the browser tests that bring one up without flying the fight.
import type { Page } from '@playwright/test';

/** The campaign's fight counts as lost, with nothing else to do in it, for the headline of the result that is brought up next. */
export const countAsLost = (page: Page): Promise<void> =>
  page.evaluate(() => {
    window.starMelee.campaign.fightResult = {
      crew: { ours: [], theirs: [] },
      flew: 3,
      rebels: [],
      winner: 'them',
      gotAway: false,
      task: { kind: 'none' },
    };
  });
