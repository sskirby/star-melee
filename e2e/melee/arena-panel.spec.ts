// The arena among the options of a mode and its two panels, as a browser shows them: a way through both of them by touch into a fight.
// What they do and say is in integration/melee/arena-panel.test.ts.
import { devices } from '@playwright/test';
import { expect, noPixels, openGame, test } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';

/** How many platforms are in the fight, and does its central body change? */
const platformsAndChangingCentre = (page: Page) =>
  page.evaluate(() => {
    const w = window.starMelee.world!;
    return [w.platforms.length, w.bodyChanges];
  });

test.describe('on a phone', () => {
  const { defaultBrowserType: _, ...phone } = devices['iPhone 15 landscape'];
  test.use(phone);

  test('hazards picked one by one, a rule and a changing centre are there in the fight', async ({ page }) => {
    await noPixels(page);
    await openGame(page);
    await page.evaluate(() => window.starMelee.setMode('melee'));
    await page.locator('[data-mode="melee"]').tap();
    await page.locator('[data-level="custom"]').tap();
    expect(
      await page.evaluate(() => typeof window.starMelee.arena.hazards),
      'custom from now on, before anything is picked',
    ).toBe('object');
    await page.locator('[data-hazard="centre"] [data-choice="planet"]').tap();
    await page.locator('[data-hazard="platforms"] [data-choice="two"]').tap();
    await page.locator('#btn-arena-done').tap();
    await page.locator('#btn-arena').tap();
    await page.locator('[data-changing="true"]').tap();
    await page.locator('[data-rule="slippery"]').tap();
    await page.locator('#btn-arena-done').tap();
    await expect(page.locator('#arena')).toHaveCount(0);
    await page.locator('#btn-fight').tap();
    await expect(page.locator('#fight-rule')).toContainText('Slippery space');
    expect(await platformsAndChangingCentre(page)).toEqual([2, true]);
  });
});

test('on a computer Done has the focus, and the menu under the panel is out of reach of Tab', async ({ page }) => {
  await noPixels(page);
  await page.setViewportSize({ width: 1024, height: 650 });
  await openGame(page);
  await page.locator('[data-mode="melee"]').click();
  await page.locator('#btn-arena').click();
  await expect(page.locator('#btn-arena-done')).toBeFocused();
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement!.closest('#menu')), `after ${i + 1}`).toBe(false);
  }
});

test('the lists of ships are where they were scrolled to, under the panel and after it', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  const list = page.locator('.ships').first(),
    at = () => list.evaluate((el) => el.scrollTop);
  await list.evaluate((el) => {
    el.scrollTop = 300;
  });
  await page.locator('[data-mode="melee"]').click();
  await page.locator('#btn-arena').click();
  expect(await at()).toBe(300);
  await page.locator('#btn-arena-done').click();
  expect(await at()).toBe(300);
});
