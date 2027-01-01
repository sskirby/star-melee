// That the page goes by the rule about double clicks (src/browser/double-clicks.ts), which is the same for every button: the rule itself is
// tested in unit/src/browser/double-clicks.test.ts. A new button or screen needs no test here, least of all one for what is easily undone.
import type { Page } from '@playwright/test';
import { doubleClicks, expect, noPixels, openGame, test } from '../support/fixtures.ts';
import { mapSize, placeOf } from '../../src/campaign/ui/campaign-map.ts';

/** A campaign on a map without a place in it, that is all known, with the ark at `ark`. */
const setOff = (page: Page, ark: { row: number; col: number }) =>
  page.evaluate((ark) => {
    const g = window.starMelee;
    g.setMode('campaign');
    window.setOut(7);
    g.campaign.onMap(({ state, rules }) => {
      Object.assign(state, {
        terrain: [],
        places: [],
        noticed: [],
        ark,
        from: ark,
        seen: Array.from({ length: rules.map.width * rules.map.height }, (_, i) => i),
      });
    });
  }, ark);
const map = async (page: Page) => ({
  box: (await page.locator('#map').boundingBox())!,
  rules: await page.evaluate(() => window.starMelee.campaign.run!.rules.map),
});

/** Stars all around the ark, which is at row 4, column 7: it has nowhere to go, so that one click ends a turn, and in the next turn too. */
const wallInTheArk = (page: Page) =>
  page.evaluate(() => {
    const near = [
      [3, 6],
      [3, 7],
      [3, 8],
      [4, 6],
      [4, 8],
      [5, 6],
      [5, 7],
      [5, 8],
    ];
    window.starMelee.campaign.onMap(({ state }) => {
      state.terrain = [{ kind: 'star', hexes: near.map(([row, col]) => ({ row, col })) }];
    });
  });

// (Steps of one test, as opening the page takes about a second.)
test('the second click of a double one is only for what was there at the first', async ({ page }) => {
  await noPixels(page);
  await doubleClicks(page);
  await openGame(page);

  await test.step('a hex of the map, which stays: the ark goes there', async () => {
    await setOff(page, { row: 4, col: 6 });
    const { box, rules } = await map(page),
      to = { row: 4, col: 7 },
      { x, y } = placeOf(to, mapSize(rules, box));
    await page.mouse.dblclick(box.x + x, box.y + y);
    expect(await page.evaluate(() => window.starMelee.campaign.run!.state.ark)).toMatchObject(to);
  });

  await test.step('"End turn", which is then for the next turn: one turn ends', async () => {
    await wallInTheArk(page);
    const turn = () => page.evaluate(() => window.starMelee.campaign.run!.state.turn),
      now = await turn(),
      end = page.locator('#map-end');
    await end.dblclick();
    expect(await turn()).toBe(now + 1);
    await expect(end, 'a click would be enough again').toHaveText('End turn (Enter)');
  });
});
