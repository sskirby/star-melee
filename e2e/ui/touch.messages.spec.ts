// Messages on the screen (toasts) by touch: what a tap on one closes or presses.
import { test, expect, doubleClicks, gameState, openGame, setTouchUi } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';
import { openLobby } from './touch.set-up.ts';

// A phone held sideways.
test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

const toast = (page: Page, text: string, { ms = 60_000, reload }: { ms?: number; reload?: boolean } = {}) =>
  page.evaluate(([text, ms, reload]) => window.starMelee.toast(text, ms, { offerReload: reload }), [
    text,
    ms,
    reload,
  ] as const);

test('a toast keeps clear of the room code box while it is typed in', async ({ page }) => {
  await openGame(page);
  await openLobby(page);
  await toast(page, 'Lost connection to the other player.', { ms: 30_000 });
  await page.locator('#join-code').tap();
  const message = (await page.locator('#toast').boundingBox())!,
    box = (await page.locator('#join-code').boundingBox())!;
  expect(message.y).toBeGreaterThan(box.y + box.height);
  await page.locator('#join-code').fill('ab');
  await page.locator('#online-join button').tap(); // the toast must not come back up over Join before the tap is over
  await expect(page.locator('#online-status')).not.toBeEmpty();
});

/** The middle of the bit of a "Keep" that lies under the message. */
const keepUnderMessage = (page: Page) =>
  page.evaluate(() => {
    const m = document.querySelector('#toast')!.getBoundingClientRect(),
      keep = [...document.querySelectorAll('button[aria-label^="Keep"]')]
        .map((b) => b.getBoundingClientRect())
        .find((b) => b.right > m.left + 8 && b.left < m.right && b.top < m.bottom - 8 && b.bottom > m.top + 8)!;
    return {
      x: (Math.max(keep.left, m.left) + Math.min(keep.right, m.right)) / 2,
      y: (Math.max(keep.top, m.top) + Math.min(keep.bottom, m.bottom)) / 2,
    };
  });

const meleeWithATeamOfFour = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee;
    g.setMode('melee');
    g.picks[0].team = g.config.ships.slice(0, 4).map((s) => s.id);
  });

test('a tap on a message in the menu closes it, and the next presses the button it lay over', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 311 });
  await openGame(page);
  await meleeWithATeamOfFour(page);
  await toast(page, 'The other player left. The host is waiting for someone else to join.');
  const spot = await keepUnderMessage(page);
  const kept = page.locator('button[aria-label^="Keep"][aria-pressed="true"]');
  await page.touchscreen.tap(spot.x, spot.y);
  await expect(page.locator('#toast')).toHaveCount(0);
  await expect(kept).toHaveCount(0);
  await page.touchscreen.tap(spot.x, spot.y);
  await expect(kept).toHaveCount(1);
});

test('a double tap on a message presses nothing beside it', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 311 });
  await doubleClicks(page);
  await openGame(page);
  await toast(page, 'Your room code has stopped working, so nobody else can join.');
  const message = (await page.locator('#toast').boundingBox())!,
    fight = (await page.locator('#btn-fight').boundingBox())!;
  const x = Math.max(message.x, fight.x) + 10;
  await page.touchscreen.tap(x, message.y + message.height - 4);
  await page.touchscreen.tap(x, fight.y + 4);
  await expect(page.locator('#toast')).toHaveCount(0);
  expect(await gameState(page)).not.toBe('playing');
});

test('the text of a message can be selected with the mouse on a laptop with a touch screen', async ({ page }) => {
  await openGame(page);
  await setTouchUi(page, true);
  await toast(page, 'Send your friends the room code: ABCDEF');
  const text = (await page.locator('#toast > span').boundingBox())!;
  await page.mouse.move(text.x + 2, text.y + text.height / 2);
  await page.mouse.down();
  await page.mouse.move(text.x + text.width - 2, text.y + text.height / 2);
  await page.mouse.up();
  expect(await page.evaluate(() => getSelection()!.toString())).toContain('room code');
});

test('a tap beside Reload leaves its message up, and the ✕ closes it', async ({ page }) => {
  await openGame(page);
  await toast(page, 'Your copy of the game is older.', { reload: true });
  await page.locator('#toast > span').tap();
  await expect(page.locator('#btn-toast-action')).toBeVisible();
  await page.locator('#btn-toast-close').tap();
  await expect(page.locator('#toast')).toHaveCount(0);
});
