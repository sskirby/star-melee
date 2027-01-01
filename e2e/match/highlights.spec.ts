// The highlights of a fight, before its result. Which they are, and what is told when: unit/src/replay/highlights.test.ts and integration/match/highlights.test.ts.
import { test, expect, openGame } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';

/** A duel in which the second ship crashes into the central body after 5 s, played until the first highlight is told. */
const winByACrash = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.startMatch({ seed: 1 });
    for (let i = 0; i < 300; i++) k.tick(1 / 60);
    const w = k.world!,
      s = w.ships[1];
    Object.assign(s, { shield: 0, invuln: 0 });
    w.damageShip(s, 999, { crash: { what: 'centralBody', speed: 999 } });
    for (let i = 0; i < 900 && !k.rewatch.toldMoment; i++) k.tick(1 / 60);
  });

test('the highlights play by themselves, and their button skips to the result', async ({ page }) => {
  await openGame(page, { highlights: true });
  await winByACrash(page);
  await expect(page.locator('#highlights')).toContainText('Crash');
  await expect(page.locator('#over')).toBeHidden();
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.locator('#highlights')).toBeHidden();
  await expect(page.locator('#over')).toBeVisible();
  await page.getByRole('button', { name: 'Watch highlights' }).click();
  await expect(page.locator('#highlights')).toBeVisible();
});
