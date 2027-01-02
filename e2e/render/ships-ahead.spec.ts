// Ship models are built while the menu is up, so that a match starts without a wait (src/render/models/ship-yard.ts).
import { test, expect, openGame, noPixels } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';
import type { PlayerNumber } from '../../src/config/players.ts';

test.use({ viewport: { width: 320, height: 200 } });
test.beforeEach(({ page }) => noPixels(page));

/** Let the real-time loop run without drawing the menu's demo: only the building ahead is of interest. */
async function openMenu(page: Page): Promise<void> {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.renderer.render = () => {};
    k.setRendering(true);
    k.setManual(false);
    k.render();
  });
}
const waitForShips = (page: Page, n: number) =>
  page.waitForFunction((want) => window.starMelee.renderer.shipYard.ready.length === want, n);

/** Start the match: whether each ship is drawn with the model built ahead for it (`same`), and how many built ones are `left`. */
const startAndCompare = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      { shipYard } = k.renderer,
      ready = shipYard.ready.map((r) => r.model);
    k.setManual(true);
    k.startMatch();
    return { same: k.world!.ships.map((s, i) => k.renderer.modelOf(s) === ready[i]), left: shipYard.ready.length };
  });

test('the picked ships are built while the menu is up, and the match draws those', async ({ page }) => {
  await openMenu(page);
  await waitForShips(page, 2);
  const same = await startAndCompare(page);
  expect(same).toEqual({ same: [true, true], left: 0 });
});

const chooseRandomForBoth = (page: Page) =>
  page.evaluate(() => {
    window.starMelee.choose(0 as PlayerNumber, 'random');
    window.starMelee.choose(1 as PlayerNumber, 'random');
  });

/** Start the match, with the first two ships there are to be drawn for the one after. Returns what had been `drawn` for this one,
 * what is `flown`, whether each is the `same` model as was built ahead, what is drawn for the `next`, and the `first` two. */
const startWithTheNextDrawKnown = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      ready = k.renderer.shipYard.ready.map((r) => r.model),
      drawn = k.drawn.slice();
    k.setManual(true);
    let next = 0;
    k.randomShip = () => k.config.ships[next++].id;
    k.startMatch();
    return {
      drawn,
      flown: k.world!.ships.map((s) => s.cfg.id),
      same: k.world!.ships.map((s, i) => k.renderer.modelOf(s) === ready[i]),
      next: k.drawn,
      first: k.config.ships.slice(0, 2).map((s) => s.id),
    };
  });

test('Random is drawn ahead, so its ship is ready too, and drawn anew for the next match', async ({ page }) => {
  await openMenu(page);
  await chooseRandomForBoth(page);
  await page.waitForFunction(() => {
    const k = window.starMelee,
      { ready, waiting } = k.renderer.shipYard;
    return ready.length === 2 && !waiting.length;
  });
  const seen = await startWithTheNextDrawKnown(page);
  expect(seen.flown).toEqual(seen.drawn);
  expect(seen.same).toEqual([true, true]);
  expect(seen.next).toEqual(seen.first);
});

/** A gauntlet's first fight is won and the ships of the menu are forgotten, with the loop running again. */
const winTheFirstFightOfAGauntlet = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.setManual(true);
    for (const fight of k.config.gauntlet.fights) {
      delete fight.stops;
      delete fight.boss;
    } // (no choice of a way, which has more ships to build)
    k.setMode('gauntlet');
    k.startMatch({ seed: 3 });
    k.world!.ships[0].invuln = 99;
    k.world!.damageShip(k.world!.ships[1], 999);
    while (k.state === 'playing') k.tick(1 / 60);
    k.renderer.shipYard.ready = []; // (those of the menu)
    k.setManual(false);
    k.render();
  });

/** Choose an upgrade and fly on: the game's `state`, and whether the `foe` is drawn with the model built ahead. */
const flyOnAndCompare = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      foe = k.renderer.shipYard.ready[1].model; // (the player's own may be built again, for the upgrade they take)
    k.setManual(true);
    k.gauntlet.choose(0);
    return { state: k.state, foe: k.renderer.modelOf(k.world!.ships[1]) === foe };
  });

test("the ships of a gauntlet's next fight are built while its player chooses", async ({ page }) => {
  await openMenu(page);
  await winTheFirstFightOfAGauntlet(page);
  await waitForShips(page, 2);
  const same = await flyOnAndCompare(page);
  expect(same).toEqual({ state: 'playing', foe: true });
});

test('a renderer replaced by another builds nothing more', async ({ page }) => {
  await page.clock.install();
  await openGame(page);
  const old = await page.evaluateHandle(() => {
    const k = window.starMelee,
      { shipYard } = k.renderer;
    shipYard.order(k.config.ships.slice(3, 5));
    // (What an online match with the host's own settings does.)
    k.useRuleset({ ...k.ruleset, rules: { ...k.ruleset.rules, game: structuredClone(k.config.game) } });
    if (k.renderer.shipYard === shipYard) throw new Error('the renderer was not replaced');
    return shipYard;
  });
  await page.clock.runFor(1000); // (an order waits 350 ms before building starts)
  expect(await old.evaluate((yard) => ({ ready: yard.ready.length, waiting: yard.waiting.length }))).toEqual({
    ready: 0,
    waiting: 0,
  });
});
