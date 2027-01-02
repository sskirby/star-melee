// Trading in the campaign by mouse: the smugglers' market, and a rival captain.
import { test, expect, noPixels, openGame } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';
import { setOut } from './campaign.set-up.ts';
import { moveArk } from '../../src/campaign/ark-moves.ts';

/**
 * The ark is at a market with a deal (5 metal for 7 crew) and three things in its shop, with 40 metal, 60 crew and eight
 * blueprints: enough for the shop to come up under the last ones as the list of them closes.
 */
const arriveAtAMarket = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee,
      c = g.campaign.run!,
      kind = c.rules.places.find((p) => p.id === 'market')!,
      place = c.state.places.find((p) => !c.kindOf(p).moves)!;
    // (Any place will do, as not every map has a market.)
    Object.assign(place, { kind: kind.id, name: kind.names[0], guards: [[]] });
    const { row, col } = place;
    c.state.blueprints = [
      'iron_swarm',
      'chrome_raider',
      'starwing_brawler',
      'kharr_raptor',
      'tomb_scythe',
      'dominion_wedge',
      'bastion_carrier',
      'talon_interceptor',
    ];
    Object.assign(c.state, {
      ark: c.freeHexes.find((h) => h.row === row && Math.abs(h.col - col) === 1)!,
      from: { row, col },
      terrain: [],
    });
    g.campaign.onMap((x) => moveArk(x, { row, col }));
    Object.assign(place.market!, {
      deal: { takes: { metal: 5 }, gives: { crew: 7 } },
      shop: [
        { takes: { metal: 6 }, gives: { crew: 3 } },
        { takes: { metal: 1 }, gives: { crew: 1 } },
        { takes: { metal: 1 }, gives: { crew: 1 } },
      ],
    });
    Object.assign(c.state, { metal: 40, crew: 60 });
    g.render();
  });
const metalAndCrew = (page: Page) =>
  page.evaluate(() => {
    const { metal, crew } = window.starMelee.campaign.run!.state;
    return [metal, crew];
  });
/** The sounds of what the player does from here on. */
async function actionsHeard(page: Page) {
  const cues = await page.evaluateHandle(() => {
    const heard: string[] = [];
    window.starMelee.sound.acted = (cue) => void heard.push(cue);
    return heard;
  });
  return () => cues.jsonValue();
}
const blueprintsOwned = (page: Page) => page.evaluate(() => window.starMelee.campaign.run!.state.blueprints.join());

test("the smugglers' market by mouse: a deal, a swap, a blueprint for another, and the shop", async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await setOut(page);
  await arriveAtAMarket(page);
  const said = page.locator('#market-said'),
    heard = await actionsHeard(page);
  await page.locator('#map-trade').click();
  await page.locator('#market-deal').dblclick();
  expect(await metalAndCrew(page)).toEqual([35, 67]);
  await expect(said, 'the second click takes nothing back').toHaveText('You got 7 crew.');
  await expect(page.locator('#market-deal')).toHaveText('Sold');
  await page.locator('#market-swap-1').click();
  expect(await metalAndCrew(page)).toEqual([45, 52]);
  // A blueprint by keyboard, which keeps its place.
  const first = page.locator('[id^="market-plans-"]').first();
  await first.press('Enter');
  await page.locator('[id^="market-give-"]').first().press('Enter');
  await expect(first).toHaveText('Swapped');
  await expect(first).toBeFocused();
  // One by mouse.
  const plans = page.locator('[id^="market-plans-"]').last(),
    had = await blueprintsOwned(page);
  await plans.click();
  await page.locator('[id^="market-give-"]').last().click();
  await expect(plans).toHaveText('Swapped');
  expect(await blueprintsOwned(page)).not.toBe(had);
  expect(await metalAndCrew(page)).toEqual([45, 52]);
  await page.locator('#market-buy-0').click();
  expect(await metalAndCrew(page)).toEqual([39, 55]);
  expect(await heard(), 'a sound for each').toEqual(Array(5).fill('bought'));
  await page.locator('#map-market-done').click();
  await expect(page.locator('#map-trade')).toBeVisible();
  // By keyboard the focus goes in and comes back.
  await page.locator('#map-trade').press('Enter');
  await expect(page.locator('#map-market-done')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#map-trade')).toBeFocused();
});

/** The ark is beside a rival captain, Magpie, who would trade ships. */
const besideARivalCaptain = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee,
      c = g.campaign.run!,
      place = c.state.places.find((p) => !c.kindOf(p).moves)!;
    // (Any place will do, as not every map has a captain.)
    Object.assign(place, { kind: 'rival', name: 'Magpie', guards: [[], [], ['kharr_raptor']], visited: true });
    c.state.ark = { row: place.row, col: place.col };
    c.uncover(place);
    g.campaign.pointAt(place);
  });
const fleetNames = (page: Page) =>
  page.evaluate(() => window.starMelee.campaign.run!.state.fleet.map((f) => f.name ?? f.id));

test('a rival captain by mouse: a ship of the fleet for theirs', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await setOut(page);
  await besideARivalCaptain(page);
  // By keyboard the focus goes in and comes back.
  await page.locator('#map-trade-ships').press('Enter');
  await expect(page.locator('#map-trade-off')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#map-trade-ships')).toBeFocused();
  await page.locator('#map-trade-ships').click();
  await page.locator('#trade-ship-0').click();
  expect(await fleetNames(page)).toEqual(['Magpie', 'chrome_raider', 'starwing_brawler']);
  await expect(page.locator('#map-news')).toContainText('Magpie flies for you now');
});
