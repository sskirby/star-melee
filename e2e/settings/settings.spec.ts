// The Settings page: that its controls are connected. (What each setting does: integration/settings/settings.test.ts and integration/render/scene.test.ts.)
import { test, expect, openGame, waitForGame } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';

const screen = (page: Page) => page.locator('#settings');
const tick = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.tick(1 / 60);
  });
/** How far the page scrolls down and sideways. */
const over = (page: Page) =>
  screen(page).evaluate((el) => [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth]);

test('a player sets their name, the volume and a switch, by mouse and by keys, and none of it reaches the menu', async ({
  page,
}) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.setRendering(false));
  const ship = await page.evaluate(() => window.starMelee.picks[0].ship);
  await page.locator('#btn-settings').click();
  await expect(page.locator('#btn-settings-close')).toBeFocused();
  const name = screen(page).getByLabel('Your name').getByRole('textbox');
  await name.fill('Swift');
  await page.keyboard.press('Escape');
  await tick(page);
  await expect(screen(page), 'Esc leaves the box first').toBeVisible();
  // F10 types nothing, so it works from a text box too: here to close the page, and in a ship list's filter to open it.
  await name.focus();
  await page.keyboard.press('F10');
  await tick(page);
  await expect(page.locator('#menu')).toBeVisible();
  await page.getByLabel('Find a ship for player 1').focus();
  await page.keyboard.press('F10');
  await tick(page);
  await expect(page.locator('#btn-settings-close')).toBeFocused();
  await page.evaluate(() => {
    const g = window.starMelee;
    g.openSidePage(null);
    g.lobby.open();
  });
  await page.locator('#join-code').focus();
  await page.keyboard.press('F10');
  await tick(page);
  await expect(screen(page)).toBeVisible();
  await page.evaluate(() => {
    const g = window.starMelee;
    g.openSidePage(null);
    g.leaveOnline();
    g.openSidePage('settings');
  });
  await screen(page).getByRole('slider', { name: 'Volume' }).focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowUp');
  const jokes = screen(page).getByRole('group', { name: 'Jokes' });
  await jokes.getByRole('button', { name: 'Off' }).focus();
  await page.keyboard.press('Enter');
  await tick(page);
  await expect(jokes.getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
  await expect(screen(page), 'Enter only presses the button').toBeVisible();
  await screen(page).getByRole('group', { name: 'Detail' }).getByRole('button', { name: 'Low' }).click();
  await screen(page).getByRole('group', { name: 'Show frame rate' }).getByRole('button', { name: 'On' }).click();
  // The rate is first counted half a second after the page opens, and written only as the game steps: a step before then writes nothing.
  await page.waitForFunction(() => {
    window.starMelee.tick(1 / 60);
    return document.querySelector('#fps')?.textContent;
  });
  await expect(screen(page).locator('#fps')).toHaveText(/^\d+ fps$/);
  expect(
    await page.evaluate(() => {
      const k = window.starMelee;
      return [k.myName, k.sound.volume, k.renderer.lowPower, k.picks[0].ship];
    }),
  ).toEqual(['Swift', 0.05, true, ship]);
  await page.locator('#btn-settings-close').click();
  await expect(page.locator('#menu')).toBeVisible();
});

test('what a player had set in the tweaks is taken over, and stays after a reload', async ({ page }) => {
  await openGame(page, {
    tweaks: { 'config/game.json': { render: { showWayOut: false }, roasts: { enabled: false } } },
  });
  const off = async (label: string) =>
    expect(screen(page).getByRole('group', { name: label }).getByRole('button', { name: 'Off' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  for (const again of [false, true]) {
    if (again) {
      await page.reload();
      await waitForGame(page);
    }
    await page.evaluate(() => window.starMelee.openSidePage('settings'));
    await off('Arrow out of deep gravity');
    await off('Jokes');
  }
});

type Box = { x: number; y: number; width: number; height: number };
const apart = (a: Box, b: Box) =>
  a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
const box = async (page: Page, sel: string) =>
  (await page.locator(sel).count()) ? page.locator(sel).boundingBox() : null;

test("the gear and How to play are in the same corners on the menu and in a pause, clear of the players' boxes", async ({
  page,
}) => {
  await openGame(page);
  const at = async () => [await box(page, '#btn-settings'), await box(page, '#btn-how')];
  await page.mouse.click(640, 5); // (the sound button is wider before)
  await expect(page.locator('#sound-toggle')).not.toContainText('Press any key');
  const menu = await at(),
    sound = (await box(page, '#sound-toggle'))!;
  expect(menu[0]!.x + menu[0]!.width).toBeLessThan(sound.x);
  expect([menu[0]!.y, menu[0]!.height]).toEqual([sound.y, sound.height]);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.newHere = false;
    k.setRendering(false);
    k.startMatch({ seed: 1 });
  });
  await expect(page.locator('#btn-settings')).toHaveCount(0);
  await page.evaluate(() => window.starMelee.togglePause());
  const paused = await at();
  expect(paused[0]).toEqual(menu[0]);
  expect([paused[1]!.x, paused[1]!.y]).toEqual([menu[1]!.x, menu[1]!.y]);
  for (const sel of ['#hud .p0', '#hud .p1'])
    for (const b of paused) expect(apart(b!, (await box(page, sel))!), sel).toBe(true);
  await page.locator('#btn-settings').click();
  await expect(screen(page)).toBeVisible();
  await page.locator('#btn-settings').click();
  await expect(page.locator('#pause')).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  // (One walk, as opening the page is what takes the time.)
  test('the gear by touch', async ({ page }) => {
    await openGame(page);
    const gear = page.locator('#btn-settings');
    // The first touch turns "Tap for sound" into just the speaker. The gear must not slide out from under the finger.
    await expect(page.locator('#sound-toggle')).toContainText('Tap for sound');
    await gear.tap();
    await expect(screen(page)).toBeVisible();
    await expect(page.locator('#sound-toggle')).not.toContainText('Tap for sound');
    expect(await over(page)).toEqual([0, 0]);
    expect(apart((await gear.boundingBox())!, (await box(page, '#btn-settings-close'))!)).toBe(true);
    await page.locator('#btn-settings-close').tap();

    await page.evaluate(() => {
      const k = window.starMelee;
      k.setRendering(false);
      k.startMatch({ seed: 1 });
      k.togglePause();
    });
    for (const sel of ['#hud .p0', '#btn-resume', '#btn-quit'])
      for (const b of ['#btn-how', '#btn-settings'])
        expect(apart((await box(page, b))!, (await box(page, sel))!), `${b}, ${sel}`).toBe(true);
    await gear.tap();
    await expect(screen(page)).toBeVisible();
    await gear.tap();
    await expect(page.locator('#pause')).toBeVisible();

    // The replay's controls stay in one row beside it.
    await page.evaluate(() => {
      const k = window.starMelee;
      k.togglePause();
      for (let i = 0; i < 60; i++) k.tick(1 / 60);
      k.world!.damageShip(k.world!.ships[1], 999);
      for (let i = 0; i < 600 && k.state === 'playing'; i++) k.tick(1 / 60);
      k.rewatch.watch();
      for (let i = 0; i < 600 && k.overlay !== 'replay'; i++) k.tick(1 / 60);
    });
    const [first, last] = [(await box(page, '#btn-replay-pause'))!, (await box(page, '#btn-replay-back'))!];
    expect(last.y).toBe(first.y);
    expect(last.x + last.width).toBeLessThan((await gear.boundingBox())!.x);
  });
});
