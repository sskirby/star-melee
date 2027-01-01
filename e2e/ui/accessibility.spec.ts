// What players who ask for less motion, or use a screen reader, get.
import { test, expect, noPixels, openGame, waitForGame } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';

const heard = (page: Page) => page.locator('#announcer');

test('explosions shake the camera unless the system asks for less motion, and the switch on the Settings page is remembered', async ({
  page,
}) => {
  await openGame(page); // with reduced motion, as every test here (playwright.config.ts)
  const fight = () =>
    page.evaluate(() => {
      const k = window.starMelee;
      k.setRendering(false);
      k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 1 });
      k.tick(1 / 60);
    });
  /** How hard a ship blowing up shakes the camera. */
  const shake = () =>
    page.evaluate(() => {
      const { renderer: r, world } = window.starMelee;
      r.shake = 0;
      r.explode({ type: 'explosion', what: 'ship', x: 0, y: 0, size: 50, color: '#ffffff' }, world!);
      return r.shake;
    });
  await fight();
  expect(await shake()).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  expect(await shake()).toBeGreaterThan(0);

  const open = () =>
    page.evaluate(() => {
      const k = window.starMelee;
      k.togglePause();
      k.openSidePage('settings');
    });
  await open();
  const group = page.getByRole('group', { name: 'Camera shake' });
  const on = group.getByRole('button', { name: 'On' }),
    off = group.getByRole('button', { name: 'Off' });
  await expect(on).toHaveAttribute('aria-pressed', 'true');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(off).toHaveAttribute('aria-pressed', 'true');
  await on.click();
  await expect(on).toHaveAttribute('aria-pressed', 'true');
  expect(await shake(), "the player's own pick wins").toBeGreaterThan(0);

  await page.reload();
  await waitForGame(page);
  await fight();
  expect(await shake(), 'after a reload').toBeGreaterThan(0);
  await open();
  await off.click();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  expect(await shake()).toBe(0);
});

test('messages and results reach a screen reader through a live region that is always there', async ({ page }) => {
  await openGame(page);
  await expect(heard(page)).toHaveAttribute('role', 'status');
  await expect(heard(page), 'only the line that changed is read').toHaveAttribute('aria-atomic', 'false');
  await heard(page).evaluate((el) => {
    el.dataset.same = 'yes';
  }); // a region made anew with its text would go unread
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.toast('Something to know.');
  });
  await expect(heard(page)).toContainText('Something to know.');

  // A duel, from its pause to its result.
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 1 });
    k.tick(1 / 60);
    k.togglePause();
  });
  await expect(heard(page)).toContainText('Paused.');
  await page.evaluate(() => {
    const k = window.starMelee;
    k.togglePause();
    k.world!.damageShip(k.world!.ships[1], 999);
    for (let i = 0; i < 1200 && k.state !== 'over'; i++) k.tick(1 / 60);
  });
  const title = await page.locator('#over h1').innerText(),
    sub = await page.locator('#over h1 + div > p:first-child').innerText();
  expect(title).toMatch(/^Player 1 wins!$/);
  await expect(heard(page)).toContainText(`${title} ${sub}`);
  await expect(heard(page)).toHaveAttribute('data-same', 'yes');
});

/** The tab that is on, which opens the mode's options. */
const TAB = '#mode-tabs [aria-pressed="true"]';

async function toEditorByKeyboard(page: Page) {
  for (const button of ['#btn-settings', '#btn-tweaks']) {
    await page.locator(button).focus();
    await page.keyboard.press('Enter');
  }
  await expect(page.locator('#tweaks .cm-content')).toBeVisible();
}

test('the settings opened by their key, after the tweaks editor went for another screen, give the gear no focus', async ({
  page,
}) => {
  await noPixels(page);
  await openGame(page);
  await toEditorByKeyboard(page);
  await page.evaluate(() => window.starMelee.lobby.open()); // (as when a guest leaves meanwhile)
  await expect(page.locator('#tweaks')).toBeHidden();
  await page.evaluate(() => window.starMelee.showMenu());
  for (const [key, shown] of [
    ['F10', true],
    ['Escape', false],
  ] as const) {
    await page.keyboard.press(key);
    await page.evaluate(() => window.starMelee.tick(1 / 60));
    await expect(page.locator('#settings')).toBeVisible({ visible: shown });
  }
  await expect(page.locator('#btn-settings')).not.toBeFocused();
});

test('whoever went from the settings to the tweaks editor by keyboard is back on the gear as they close both', async ({
  page,
}) => {
  await noPixels(page);
  await openGame(page);
  await toEditorByKeyboard(page);
  for (const closed of ['#tweaks', '#settings']) {
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.starMelee.tick(1 / 60));
    await expect(page.locator(closed)).toBeHidden();
  }
  await expect(page.locator('#btn-settings')).toBeFocused();
});

test('whoever opens a page or a panel from the keyboard is back on its button as they close it', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  const openedByKey = async (button: string) => {
    await page.locator(button).focus();
    await page.keyboard.press('Enter');
  };
  const back = async () => {
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.starMelee.tick(1 / 60));
  }; // (the game's clock stands still here)
  await openedByKey(TAB);
  for (const button of ['#btn-arena', '#btn-how', '#btn-settings']) {
    await openedByKey(button);
    expect(await page.evaluate(() => window.starMelee.sidePage), button).not.toBeNull();
    await back();
    await expect(page.locator(button)).toBeFocused();
  }
  await openedByKey('#btn-settings');
  await openedByKey('#btn-keys'); // (a page opened from a page)
  await back();
  await expect(page.locator('#btn-keys')).toBeFocused();
  await back();
  await openedByKey(TAB);
  await openedByKey('#btn-arena');
  await back();
  await openedByKey('#btn-custom-hazards');
  await expect(page.locator('#custom-hazards')).toBeVisible();
  await back();
  await expect(page.locator('#btn-custom-hazards')).toBeFocused();
});

// (Two cases each, as opening the page is what takes the time.)
const keyboard = (page: Page) => ({
  open: async (button: string) => {
    await page.locator(button).focus();
    await page.keyboard.press('Enter');
  },
  press: async (key: string) => {
    await page.keyboard.press(key);
    await page.evaluate(() => window.starMelee.tick(1 / 60));
  }, // (the game's clock stands still here)
});

test('a page closed with the mouse, or opened with it, leaves no button with the focus, so that Enter starts the fight', async ({
  page,
}) => {
  await noPixels(page);
  await openGame(page);
  const { open, press } = keyboard(page);
  await open(TAB);
  await open('#btn-arena');
  await page.locator('#btn-arena-done').click();
  await expect(page.locator('#btn-arena')).not.toBeFocused();
  await open('#btn-arena');
  await press('Escape');
  await page.locator('#btn-arena').click();
  await press('Escape');
  await expect(page.locator('#btn-arena')).not.toBeFocused();
});

test('the options of a mode have the focus of whoever opens them from the keyboard, and close as it leaves them', async ({
  page,
}) => {
  await noPixels(page);
  await openGame(page);
  const { open, press } = keyboard(page);
  await open(TAB);
  await expect(page.locator('#sides [aria-pressed="true"]')).toBeFocused();
  await page.locator('#btn-arena').focus();
  await press('Tab');
  await expect(page.locator('#mode-options')).toHaveCount(0);
  await expect(page.locator('#btn-online'), 'on what comes next').toBeFocused();
});

for (const [what, focus, after] of [
  ['takes away the button', '[data-goal="tug"]', () => window.starMelee.pickSides('duel')],
  [
    'disables the button',
    '[data-level="high"]',
    () => {
      Object.defineProperty(window.starMelee, 'maySetArena', { value: false });
      window.starMelee.pickSides('free');
    },
  ],
] as const)
  test(`the focus goes to the tab when another player's change ${what} that has it, among the options`, async ({
    page,
  }) => {
    await noPixels(page);
    await openGame(page);
    await page.evaluate(() => window.starMelee.pickSides('teams'));
    await keyboard(page).open(TAB);
    await page.locator(focus).focus();
    await page.evaluate(after);
    await expect(page.locator(TAB)).toBeFocused();
    await expect(page.locator('#mode-options')).toBeVisible();
  });

test('whoever picks other sides from the keyboard stays on that button', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  const { open, press } = keyboard(page);
  await open(TAB);
  for (const sides of ['free', 'duel']) {
    // (from a duel to a melee and back)
    await page.locator(`[data-sides="${sides}"]`).focus();
    await press('Enter');
    await expect(page.locator(`[data-sides="${sides}"]`)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator(`[data-sides="${sides}"]`)).toBeFocused();
  }
});

for (const on of ['#hazard-level [aria-pressed="true"]', '#btn-arena'])
  test(`the settings key, over the options of a mode, leaves the focus on their tab: from ${on}`, async ({ page }) => {
    await noPixels(page);
    await openGame(page);
    const { open, press } = keyboard(page);
    await open(TAB);
    await page.locator(on).focus();
    await press('F10');
    await expect(page.locator('#settings')).toBeVisible();
    await press('Escape');
    await expect(page.locator(TAB)).toBeFocused();
  });

test('whoever closes the options of a mode with Esc, from the keyboard, is back on its tab', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  const { open, press } = keyboard(page);
  await open(TAB);
  await page.locator('#btn-arena').focus();
  await press('Escape');
  await expect(page.locator('#mode-options')).toHaveCount(0);
  await expect(page.locator(TAB)).toBeFocused();
});

test("a key that opens another page does not lose the way back to the first one's button", async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  const { open, press } = keyboard(page);
  await open('#btn-how');
  await press('F10');
  await press('Escape');
  await expect(page.locator('#btn-how')).toBeFocused();
});

test('a page that the game closes gives no button the focus', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ seed: 1 });
    k.togglePause();
  });
  await keyboard(page).open('#btn-settings');
  await page.evaluate(() => window.starMelee.quitMatch());
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#btn-settings')).not.toBeFocused();
});
