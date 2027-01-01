// The Keys page of the Settings: that its controls are connected. (What they do: integration/settings/keys.test.ts.)
import { test, expect, openGame } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';

const tick = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.tick(1 / 60);
  });

test('a player picks a layout, sees it on the keyboard, and changes a key by clicking it and pressing another', async ({
  page,
}) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.setRendering(false));
  await page.locator('#btn-settings').click();
  await page.locator('#btn-keys').click();
  const keys = page.locator('#keys'),
    drawn = (code: string) => keys.locator(`[data-key="${code}"]`),
    slot = (name: string) => keys.locator(`[data-slot="${name}"]`);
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
