// The Arena button of the menu and its two panels as a browser shows them: a way through both of them by touch into a fight,
// and that they fit. What they do and say is in test/arena-panel.test.ts.
import { devices } from '@playwright/test';
import { expect, noPixels, openGame, test } from './fixtures.ts';

test.describe('on a phone', () => {
  const { defaultBrowserType: _, ...phone } = devices['iPhone 15 landscape'];
  test.use(phone);

  test('both panels fit, with nothing to scroll, cut off or over them', async ({ page }) => {
    await noPixels(page);
    await openGame(page);
    for (const [width, height] of [[667, 311], [756, 308], [844, 390]]) {
      await page.setViewportSize({ width, height });
      for (const [id, side] of [['arena', 'arena'], ['custom-hazards', 'customHazards']] as const) {
        await page.evaluate((side) => window.kirbyMelee.openSidePage(side), side);
        expect(await page.locator(`#${id}`).evaluate((el) => {
          const covered = [...el.querySelectorAll('button')].filter((b) => { const r = b.getBoundingClientRect(); return !b.contains(document.elementFromPoint(r.right - 4, r.bottom - 4)) || b.scrollWidth > b.clientWidth + 1; });
          return [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth, covered.map((b) => b.textContent)];
        }), `${id} at ${width}x${height}`).toEqual([0, 0, []]);
      }
    }
  });

  test('hazards picked one by one and a rule are there in the fight', async ({ page }) => {
    await noPixels(page);
    await openGame(page);
    await page.locator('#btn-arena').tap();
    await page.locator('[data-rule="slippery"]').tap();
    await page.locator('[data-level="custom"]').tap();
    await page.locator('[data-hazard="centre"] [data-choice="planet"]').tap();
    await page.locator('[data-hazard="platforms"] [data-choice="two"]').tap();
    await page.locator('#btn-arena-back').tap();
    await expect(page.locator('#arena')).toBeVisible();
    await page.locator('#btn-arena-done').tap();
    await expect(page.locator('#arena')).toHaveCount(0);
    await page.locator('#btn-fight').tap();
    await expect(page.locator('#fight-rule')).toContainText('Slippery space');
    expect(await page.evaluate(() => window.kirbyMelee.world!.platforms.length)).toBe(2);
  });
});

test('on a computer Done has the focus, and the menu under the panel is out of reach of Tab', async ({ page }) => {
  await noPixels(page);
  await page.setViewportSize({ width: 1024, height: 650 });
  await openGame(page);
  await page.locator('#btn-arena').click();
  await expect(page.locator('#btn-arena-done')).toBeFocused();
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement!.closest('#menu')), `after ${i + 1}`).toBe(false);
  }
});
