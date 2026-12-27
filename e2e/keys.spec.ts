// The Keys page of the Settings: that its controls are connected, and that it fits. (What they do: test/keys.test.ts.)
import { test, expect, openGame } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { NetLink } from '../src/net.ts';

const tick = (page: Page) => page.evaluate(() => { const k = window.kirbyMelee; k.setRendering(false); k.tick(1 / 60); });

test('a player picks a layout, sees it on the keyboard, and changes a key by clicking it and pressing another', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.setRendering(false));
  await page.locator('#btn-settings').click();
  await page.locator('#btn-keys').click();
  const keys = page.locator('#keys'), drawn = (code: string) => keys.locator(`[data-key="${code}"]`), slot = (name: string) => keys.locator(`[data-slot="${name}"]`);
  await expect(drawn('KeyI')).toHaveText('Ithrust');
  await expect(drawn('Numpad1')).toHaveCount(0);
  await page.keyboard.down('KeyI');
  await expect(drawn('KeyI'), 'lit while pressed').toHaveAttribute('data-lit');
  await page.keyboard.up('KeyI');
  await expect(drawn('KeyI')).not.toHaveAttribute('data-lit');
  await keys.getByRole('button', { name: 'Far apart' }).click();
  await expect(drawn('Digit2')).toHaveText('2thrust');
  await expect(drawn('ArrowDown'), 'below a flat key').toHaveText('↓primary');
  await keys.getByRole('button', { name: 'With number pad' }).click();
  await expect(drawn('Numpad1')).toHaveText('1primary');
  await keys.getByRole('button', { name: 'AZERTY' }).click();
  await expect(slot('0.thrust')).toHaveText('Z');
  // From the table, with the keyboard alone: Enter presses the button, and Space is then the new key and presses nothing.
  await slot('0.primary').focus();
  await page.keyboard.press('Enter');
  await expect(slot('0.primary')).toHaveAttribute('aria-pressed', 'true');
  for (let i = 0; i < 2; i++) await page.keyboard.down('Space'); // held until it repeats
  await page.keyboard.up('Space');
  await tick(page);
  await expect(slot('0.primary')).toHaveText('Space');
  await expect(slot('0.primary')).toHaveAttribute('aria-pressed', 'false');
  await expect(keys.getByRole('button', { name: 'Custom' })).toHaveAttribute('aria-pressed', 'true');
  // On the drawing.
  await drawn('Numpad2').click();
  await page.keyboard.press('Numpad5');
  await expect(drawn('Numpad5')).toHaveText('5special');
  await page.keyboard.press('Escape');
  await tick(page);
  await expect(page.locator('#settings')).toBeVisible();
  await expect(page.locator('#btn-settings-close')).toBeFocused();
});

test('it fits a laptop\'s window, and in a small one the way back stays in view', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => { const k = window.kirbyMelee; k.openSidePage('keys'); k.pickKeyLayout('numpad'); });
  for (const [width, height] of [[1920, 1000], [1366, 650], [1280, 600], [900, 600], [640, 400], [500, 700], [360, 640]]) {
    await page.setViewportSize({ width, height });
    const [down, sideways] = await page.locator('#keys').evaluate((el) => [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth]), at = `${width}x${height}`;
    if (width >= 900) expect(down, `${at}: scrolls`).toBe(0);
    expect(sideways, `${at}: scrolls sideways`).toBe(0);
    await expect(page.locator('#btn-keys-close')).toBeInViewport({ ratio: 1 });
  }
  // Online there is a status bar below it.
  await page.evaluate(() => window.kirbyMelee.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST'));
  for (const id of ['keys', 'settings'] as const) {
    await page.evaluate((id) => window.kirbyMelee.openSidePage(id), id);
    for (const [width, height] of [[1366, 650], [1280, 600], [900, 600]]) {
      await page.setViewportSize({ width, height });
      expect(await page.locator(`#${id}`).evaluate((el) => el.scrollHeight - el.clientHeight), `${id} online at ${width}x${height}: scrolls`).toBe(0);
    }
  }
});
