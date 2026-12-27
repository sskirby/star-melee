// That the page goes by the rule about double clicks (src/double-clicks.ts), which is the same for every button: the rule itself is
// tested in test/double-clicks.test.ts. A new button or screen needs no test here.
import type { Page } from '@playwright/test';
import { doubleClicks, expect, noPixels, openGame, test } from './fixtures.ts';
import { hexAt, mapSize, placeOf } from '../src/campaign-map.ts';

/** A campaign on a map without a place in it, that is all known, with the ark at `ark`. */
const setOff = (page: Page, ark: { row: number; col: number }) => page.evaluate((ark) => {
  const g = window.kirbyMelee;
  g.setMode('campaign');
  g.campaign.startNew(7);
  g.campaign.onMap(({ state, rules }) => { Object.assign(state, { terrain: [], places: [], noticed: [], ark, from: ark, seen: Array.from({ length: rules.map.width * rules.map.height }, (_, i) => i) }); });
}, ark);
const map = async (page: Page) => ({ box: (await page.locator('#map').boundingBox())!, rules: await page.evaluate(() => window.kirbyMelee.campaign.run!.rules.map) });
const middle = async (page: Page, id: string) => { const { x, y, width, height } = (await page.locator(id).boundingBox())!; return { x: x + width / 2, y: y + height / 2 }; };

test.beforeEach(async ({ page }) => {
  await noPixels(page);
  await doubleClicks(page);
  await openGame(page);
});

test.describe('on a small phone', () => {
  test.use({ viewport: { width: 667, height: 311 }, hasTouch: true, isMobile: true });

  test('a double tap on Continue picks no hex of the map that comes up under it', async ({ page }) => {
    await setOff(page, { row: 4, col: 6 });
    await page.evaluate(() => window.kirbyMelee.showMenu());
    const at = await middle(page, '#btn-fight');
    for (let i = 0; i < 2; i++) await page.touchscreen.tap(at.x, at.y);
    await expect(page.locator('#campaign')).toBeVisible();
    const cursor = () => page.evaluate(() => window.kirbyMelee.campaign.mapCursor), { box, rules } = await map(page);
    expect(await cursor()).toBeNull();
    // (There is one to pick: a tap a little later does.)
    await page.waitForTimeout(550);
    await page.touchscreen.tap(at.x, at.y);
    expect(await cursor()).toEqual(hexAt(rules, mapSize(rules, box), at.x - box.x, at.y - box.y));
  });
});

// (Steps of one test, as opening the page takes about a second.)
test('on a computer, the second click of a double one is only for what was there at the first', async ({ page }) => {
  const fleet = () => page.evaluate(() => window.kirbyMelee.campaign.run!.state.fleet);

  await test.step('a hex of the map, which stays: the ark goes there', async () => {
    await setOff(page, { row: 4, col: 6 });
    const { box, rules } = await map(page), to = { row: 4, col: 7 }, { x, y } = placeOf(to, mapSize(rules, box));
    await page.mouse.dblclick(box.x + x, box.y + y);
    expect(await page.evaluate(() => window.kirbyMelee.campaign.run!.state.ark)).toMatchObject(to);
  });

  await test.step('a ship\'s "Lead", where the next one\'s comes up: only the first leads', async () => {
    const [one, two, three] = (await fleet()).map((f) => f.id);
    await page.locator('#fleet').getByRole('button', { name: 'Lead' }).last().dblclick();
    expect((await fleet()).map((f) => f.id)).toEqual([three, one, two]);
  });

  await test.step('an ace\'s perk, where the same one for the next ace comes up: only the first gets it', async () => {
    await page.evaluate(() => {
      const g = window.kirbyMelee;
      for (const s of g.campaign.run!.state.fleet) Object.assign(s, { name: s.id, perks: ['gyros', 'engine', 'bunks'] });
      g.campaign.showList('ace');
    });
    await page.locator('#perk-gyros').dblclick();
    expect((await fleet()).map((f) => f.perk)).toEqual(['gyros', undefined, undefined]);
  });

  await test.step('Back, where a link comes up: it stays shut', async () => {
    await page.evaluate(() => { const g = window.kirbyMelee; g.showMenu(); g.openSidePage('settings'); });
    const { x, y, width, height } = (await page.locator('#btn-settings-close').boundingBox())!, address = page.url();
    await page.addStyleTag({ content: `#arena-link { position: fixed !important; left: ${x}px !important; top: ${y}px !important; width: ${width}px; height: ${height}px; z-index: 99; }` });
    await page.locator('#btn-settings-close').dblclick();
    await expect(page.locator('#arena-link')).toBeVisible();
    await page.waitForTimeout(200); // (as long as the other page would take to come up)
    expect(page.url()).toBe(address);
  });
});
