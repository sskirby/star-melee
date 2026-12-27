// The Arena button of the menu and its two panels as a browser shows them: a way through both of them by touch into a fight,
// and that they fit. What they do and say is in test/arena-panel.test.ts.
import { devices } from '@playwright/test';
import { expect, noPixels, openGame, test } from './fixtures.ts';

test.describe('on a phone', () => {
  const { defaultBrowserType: _, ...phone } = devices['iPhone 15 landscape'];
  test.use(phone);

  for (const where of ['', ', online too']) test(`both panels fit, with nothing to scroll, cut off or over them${where}`, async ({ page }) => {
    await noPixels(page);
    await openGame(page);
    if (where) await page.evaluate(() => window.kirbyMelee.connectOnline({ send() {}, close() {}, onMessage() {}, onClose() {} } as never, 0, 'ABCDE'));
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

  test('the note of the rule is clear of the buttons for another ship on the practice range', async ({ page }) => {
    await noPixels(page);
    await openGame(page);
    await page.setViewportSize({ width: 756, height: 308 });
    await page.evaluate(() => { const g = window.kirbyMelee; g.setArena({ rule: 'slippery' }); g.setTarget(); g.startMatch(); g.tick(1 / 60); });
    const [note, bar] = await Promise.all(['#fight-rule', '#practice-bar'].map(async (id) => (await page.locator(id).boundingBox())!));
    expect(note.y).toBeGreaterThanOrEqual(bar.y + bar.height);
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

test('the lists of ships are where they were scrolled to, under the panel and after it', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  const list = page.locator('.ships').first(), at = () => list.evaluate((el) => el.scrollTop);
  await list.evaluate((el) => { el.scrollTop = 300; });
  await page.locator('#btn-arena').click();
  expect(await at()).toBe(300);
  await page.locator('#btn-arena-done').click();
  expect(await at()).toBe(300);
});
