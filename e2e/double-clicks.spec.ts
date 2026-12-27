// That the page goes by the rule about double clicks (src/double-clicks.ts), which is the same for every button: the rule itself is
// tested in test/double-clicks.test.ts. A new button or screen needs no test here, least of all one for what is easily undone.
import type { Page } from '@playwright/test';
import { doubleClicks, expect, noPixels, openGame, test } from './fixtures.ts';
import { mapSize, placeOf } from '../src/campaign-map.ts';

/** A campaign on a map without a place in it, that is all known, with the ark at `ark`. */
const setOff = (page: Page, ark: { row: number; col: number }) => page.evaluate((ark) => {
  const g = window.kirbyMelee;
  g.setMode('campaign');
  g.campaign.startNew(7);
  g.campaign.onMap(({ state, rules }) => { Object.assign(state, { terrain: [], places: [], noticed: [], ark, from: ark, seen: Array.from({ length: rules.map.width * rules.map.height }, (_, i) => i) }); });
}, ark);
const map = async (page: Page) => ({ box: (await page.locator('#map').boundingBox())!, rules: await page.evaluate(() => window.kirbyMelee.campaign.run!.rules.map) });
/** The events' times go on by this alone, so that a slow machine changes nothing. */
const later = (page: Page, ms: number) => page.evaluate((ms) => {
  const at = new Event('now').timeStamp + ms;
  Object.defineProperty(Event.prototype, 'timeStamp', { configurable: true, get: () => at });
}, ms);

// (Steps of one test, as opening the page takes about a second.)
test('the second click of a double one is only for what was there at the first', async ({ page }) => {
  await noPixels(page);
  await doubleClicks(page);
  await openGame(page);

  await test.step('a hex of the map, which stays: the ark goes there', async () => {
    await setOff(page, { row: 4, col: 6 });
    const { box, rules } = await map(page), to = { row: 4, col: 7 }, { x, y } = placeOf(to, mapSize(rules, box));
    await page.mouse.dblclick(box.x + x, box.y + y);
    expect(await page.evaluate(() => window.kirbyMelee.campaign.run!.state.ark)).toMatchObject(to);
  });

  await test.step('"Move here", where "End turn" comes up: the turn goes on', async () => {
    await page.evaluate(() => { const { state, ark } = window.kirbyMelee.campaign.run!; state.moved = ark.moves - 1; }); // (so that a press of "End turn" is enough after it)
    const turn = () => page.evaluate(() => window.kirbyMelee.campaign.run!.state.turn), now = await turn();
    await page.evaluate(() => window.kirbyMelee.campaign.pointAt({ row: 4, col: 8 }));
    await later(page, 1000);
    await page.locator('#map-move').dblclick();
    expect(await page.evaluate(() => window.kirbyMelee.campaign.run!.state.ark)).toMatchObject({ row: 4, col: 8 });
    expect(await turn()).toBe(now);
  });
});
