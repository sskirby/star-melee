// A campaign in the browser tests (campaign.*.spec.ts): where things are on its screens, and ways into it.
import { noPixels, openGame } from '../support/fixtures.ts';
import { mapSize, placeOf } from '../../src/campaign/ui/campaign-map.ts';
import { Campaign } from '../../src/campaign/campaign.ts';
import { campaignRules } from '../../src/config/campaign-rules.ts';
import { loadConfig } from '../../src/config/config.ts';
import { readJson } from '../../unit/support/helpers.ts';
import type { Page } from '@playwright/test';

const shipped = loadConfig(readJson);

export interface Hex {
  row: number;
  col: number;
}
/** Where a hex is on the page. */
export const spot = async (page: Page, h: Hex) => {
  const box = (await page.locator('#map').boundingBox())!,
    map = await page.evaluate(() => window.starMelee.campaign.run!.rules.map);
  const { x, y } = placeOf(h, mapSize(map, box));
  return { x: box.x + x, y: box.y + y };
};
/** A new campaign is under way, with nothing in front of the map. */
export const setOut = (page: Page) =>
  page.evaluate(() => {
    window.starMelee.setMode('campaign');
    window.setOut(7);
  });
/** Change the game's state as `what` says, and have the page show it. (`what` runs in the page: it can use nothing from outside.) */
export const changeGame = (page: Page, what: (g: Window['starMelee']) => void) =>
  page.evaluate(`(${what})(window.starMelee); window.starMelee.render()`);
/** A copy of the page's campaign, to ask what the rules say of it: what runs in the page can't import them. Changing it changes nothing there. */
export async function copyOfCampaign(page: Page): Promise<Campaign> {
  const state = await page.evaluate(() => (window.starMelee.campaign.run ?? window.starMelee.campaign.kept)!.state);
  return new Campaign(campaignRules(shipped), shipped.ships, state, shipped.gauntlet.upgrades);
}
/** Choose a hex of the map. */
export const pointAt = (page: Page, at: Hex) => page.evaluate((h) => window.starMelee.campaign.pointAt(h), at);
export const turnOf = (page: Page) => page.evaluate(() => window.starMelee.campaign.run!.state.turn);
export const arkHex = (page: Page) => page.evaluate(() => window.starMelee.campaign.run!.state.ark);

/** Where "End turn" is with this on the map's panel, over the map just begun. */
export async function endTurnSpots(page: Page): Promise<string[]> {
  await noPixels(page);
  await openGame(page);
  await setOut(page);
  const at = async () => JSON.stringify(await page.locator('#map-end').boundingBox()),
    spots = [await at()];
  const then = async (change: () => void) => {
    await page.evaluate(change);
    spots.push(await at());
  };
  await then(() => {
    const { campaign } = window.starMelee,
      { row, col } = campaign.run!.state.ark;
    campaign.pointAt({ row, col: col + 1 });
  });
  await then(() => {
    const g = window.starMelee,
      run = g.campaign.run!;
    run.state.moved = run.ark.moves;
    run.state.places = [];
    g.campaign.pointAt(run.state.ark);
    g.render();
  }); // (nothing left to do)
  await then(() => {
    const g = window.starMelee,
      { fleet } = g.campaign.run!.state;
    while (fleet.length < 24) fleet.push({ ...fleet[0] });
    g.render();
  });
  await then(() => {
    document.querySelector('#map-panel')!.scrollTop = 9999;
  });
  await then(() => window.starMelee.campaign.showList('ships'));
  await then(() => {
    const { campaign } = window.starMelee;
    campaign.showList(null);
    campaign.aimProbe(true);
  });
  return spots;
}
