// Ships' stat cards by touch: what opens and closes them, by finger, stylus and mouse.
import { test, expect, destroy, gameState, openGame, pickedShip, startMatch, tick } from '../support/fixtures.ts';
import { fingersOn, penOn } from '../support/fingers.ts';
import type { Locator, Page } from '@playwright/test';
import type { PlayerNumber } from '../../src/config/players.ts';

// A phone held sideways.
test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

const pickRandom = (page: Page) => page.evaluate(() => window.starMelee.choose(0 as PlayerNumber, 'random'));
const isInside = ({ x, y }: { x: number; y: number }, box: { x: number; y: number; width: number; height: number }) =>
  x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height;

test("by touch the menus show no keys, and a tapped ship's stat card closes with another tap", async ({ page }) => {
  await openGame(page);
  const menu = page.locator('#menu');
  await expect(menu).toBeVisible();
  await expect(menu).not.toContainText('(Enter)');
  await expect(menu).not.toContainText('Esc pauses');

  const p1 = page.locator('#players .player').first();
  const id = await page.evaluate(() => window.starMelee.config.ships[2].id);
  await p1.locator(`.ships li[data-id="${id}"]`).tap();
  expect(await pickedShip(page)).toBe(id); // the tap still picks it
  const tip = page.locator('#ship-tip');
  await expect(tip).toBeVisible();
  await tip.tap(); // closes, and doesn't pick whatever is under the card
  await expect(tip).toHaveCount(0);
  expect(await pickedShip(page)).toBe(id);

  await p1.locator(`.ships li[data-id="${id}"]`).tap();
  await expect(tip).toBeVisible();
  await page.locator('#players .player').nth(1).getByRole('button', { name: 'Computer' }).tap(); // anywhere else closes it too
  await expect(tip).toHaveCount(0);
});

/** As Safari tells of a finger that comes down on it. (Made by hand, as Chromium gives a click to what the finger was on.) */
const touchDown = (on: Locator) =>
  on.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, bubbles: true });

test('a tap on a stat card only closes it, also when Safari gives the click to the tab that shows beside the card', async ({
  page,
}) => {
  await openGame(page);
  await page.locator('#players .ships li').nth(2).tap();
  const tip = page.locator('#ship-tip'),
    mode = () => page.evaluate(() => window.starMelee.mode);
  await expect(tip).toBeVisible();
  const before = await mode();
  await touchDown(tip);
  await page.getByRole('button', { name: 'Gauntlet' }).dispatchEvent('click');
  await expect(tip).toHaveCount(0);
  expect(await mode()).toBe(before);
});

/** Is the mouse press that a tap ends in refused to this box, which would take the focus by it? */
const refusesPress = (box: Locator) =>
  box.evaluate((box) => !box.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));

test('nor does the search box beside a stat card take the focus from a tap on the card', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 }); // (a tablet: phones have no such box)
  await openGame(page);
  await page.locator('#players .ships li').nth(2).tap();
  const tip = page.locator('#ship-tip');
  await expect(tip).toBeVisible();
  await touchDown(tip);
  expect(await refusesPress(page.locator('.find').first())).toBe(true);
});

test('a finger on a tab still presses it when another lands on an open stat card', async ({ page }) => {
  await openGame(page);
  await page.locator('#players .ships li').nth(2).tap();
  await expect(page.locator('#ship-tip')).toBeVisible();
  const fingers = await fingersOn(page);
  const onTab = await fingers.down('#mode-tabs button:has-text("Gauntlet")');
  await fingers.down('#ship-tip');
  await onTab.lift();
  await expect.poll(() => page.evaluate(() => window.starMelee.mode)).toBe('gauntlet');
});

test('a mouse or trackpad on a touch screen picks a ship from under its own stat card', async ({ page }) => {
  await page.setViewportSize({ width: 893, height: 533 }); // narrow enough that the card lies over the list
  await openGame(page);
  const card = page.locator('.ships').first().locator('.ship-card').nth(1),
    tip = page.locator('#ship-tip');
  const id = (await card.getAttribute('data-id'))!;
  await pickRandom(page);
  const b = (await card.boundingBox())!,
    x = b.x + 10,
    y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await expect(tip).toHaveCSS('pointer-events', 'none');
  await expect(tip).not.toContainText('Tap to close');
  expect(isInside({ x, y }, (await tip.boundingBox())!), 'the card is over the pointer').toBe(true);
  await page.mouse.down();
  await page.mouse.up();
  expect(await pickedShip(page)).toBe(id);

  // A finger on a card the mouse opened closes it, and picks nothing from under it.
  await pickRandom(page);
  await expect(tip).toBeVisible();
  await page.touchscreen.tap(x, y);
  await expect(tip).toHaveCount(0);
  expect(await pickedShip(page)).toBe('random');

  // A finger on the ship the mouse is showing picks it and keeps its card, now one that a tap closes.
  const right = b.x + b.width - 10; // (beyond the card)
  await page.mouse.move(right, y);
  await expect(tip).toBeVisible();
  await page.touchscreen.tap(right, y);
  await expect(tip).toContainText('Tap to close');
  expect(await pickedShip(page)).toBe(id);

  // The mouse counts again as soon as it moves: the card goes from under it, and its click picks.
  await pickRandom(page);
  await page.mouse.move(x, y, { steps: 5 });
  await expect(tip).toHaveCSS('pointer-events', 'none');
  await page.mouse.down();
  await page.mouse.up();
  expect(await pickedShip(page)).toBe(id);

  // Nor does the box under such a card take the focus (which would open the keyboard).
  const find = page.locator('.find').first(),
    f = (await find.boundingBox())!;
  await page.mouse.move(b.x + 10, y - 2, { steps: 2 });
  await expect(tip).toBeVisible();
  const fx = f.x + 10,
    fy = f.y + f.height / 2;
  expect(isInside({ x: fx, y: fy }, (await tip.boundingBox())!), 'the card is over the box').toBe(true);
  await page.touchscreen.tap(fx, fy);
  await expect(tip).toHaveCount(0);
  await expect(find).not.toBeFocused();
});

test("a stylus taps a ship's stat card open and shut as a finger does, and hovers as a mouse does", async ({
  page,
}) => {
  // Narrow enough that the card lies over the list, and tall enough that no pick scrolls it, whatever the fonts.
  await page.setViewportSize({ width: 893, height: 800 });
  await openGame(page);
  const cards = page.locator('.ships').first().locator('.ship-card'),
    tip = page.locator('#ship-tip');
  const id = (await cards.nth(1).getAttribute('data-id'))!;
  await pickRandom(page);
  const b = (await cards.nth(1).boundingBox())!,
    other = (await cards.nth(0).boundingBox())!;
  const pen = await penOn(page);
  /** On the ship's own row, under its card, and a little beside that. */
  const onShip = { x: b.x + 10, y: b.y + b.height / 2 },
    besideIt = { x: onShip.x + 1, y: onShip.y },
    furtherOn = { x: onShip.x + 2, y: onShip.y };
  // (beyond the card; another ship's row)
  const right = b.x + b.width - 10,
    onOtherRow = other.y + other.height - 4;

  // A tap picks the ship and opens its card; a tap on the card only closes it.
  await pen.tap(onShip);
  await expect(tip).toContainText('Tap to close');
  expect(await pickedShip(page)).toBe(id);
  await pickRandom(page);
  await pen.tap(onShip);
  await expect(tip).toHaveCount(0);
  expect(await pickedShip(page)).toBe('random');
  await pen.hover(furtherOn); // (a stylus lifting off is still over the ship)
  await expect(tip).toHaveCount(0);
  await pen.hover({ x: -1, y: -1 }); // off the page and back onto the ship: its card shows again
  await pen.hover(furtherOn);
  await expect(tip).toBeVisible();
  await pen.hover({ x: right, y: onOtherRow });

  // Hovering opens a card on the way to a tap: on the ship's own row, under that card, one tap still picks it.
  await pen.hover(besideIt);
  await expect(tip).toBeVisible();
  await expect(tip).not.toContainText('Tap to close');
  await pen.tap(besideIt);
  await expect(tip).toContainText('Tap to close');
  expect(await pickedShip(page)).toBe(id);
  await pen.tap(besideIt);
  await expect(tip).toHaveCount(0);

  // Anywhere else on a card opened by hovering, a tap only closes it.
  await pen.hover({ x: right, y: onOtherRow });
  await pen.hover(furtherOn);
  await expect(tip).toBeVisible();
  await pen.tap({ x: onShip.x, y: onOtherRow });
  await expect(tip).toHaveCount(0);
  expect(await pickedShip(page)).toBe(id);
  await pickRandom(page);

  // After a tap it still hovers, and coming down on a tapped card doesn't close it before the tap does.
  await pen.tap({ x: right, y: onShip.y });
  await expect(tip).toContainText('Tap to close');
  await pickRandom(page);
  await pen.hover(onShip);
  await pen.hover(besideIt);
  await expect(tip).toContainText('Tap to close');
  await pen.tap(besideIt);
  await expect(tip).toHaveCount(0);
  expect(await pickedShip(page)).toBe('random');
  await pen.hover({ x: right, y: onOtherRow });
  await pen.hover({ x: right, y: onShip.y });
  await expect(tip).toBeVisible();
  await expect(tip).not.toContainText('Tap to close');
});

/** The first ship cannot be hurt. */
const shieldFromHarm = (page: Page) =>
  page.evaluate(() => {
    window.starMelee.world!.ships[0].invuln = 99;
  });

test('a stat card opened between two fights closes when the next one starts, not before', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.setMode('gauntlet'));
  await startMatch(page, { seed: 1 });
  await shieldFromHarm(page);
  await destroy(page, 1, { frames: 230 });
  await page.evaluate(() => window.starMelee.gauntlet.choose(0)); // (then the ways on are up, with their ships)
  const next = page.locator('#gauntlet-between [data-tip-ship]').first(),
    tip = page.locator('#ship-tip');
  await next.tap();
  await expect(tip).toBeVisible();
  await tick(page, 90);
  await expect(tip).toBeVisible();
  await page.evaluate(() => window.starMelee.gauntlet.choose(0));
  await tick(page, 2);
  expect(await gameState(page)).toBe('playing');
  await expect(tip).toHaveCount(0);
});
