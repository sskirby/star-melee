// The Settings page: that its controls are connected, and that it fits. (What each setting does: test/settings.test.ts and test/scene.test.ts.)
import { test, expect, noPixels, openGame, waitForGame } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { NetLink } from '../src/net.ts';

const screen = (page: Page) => page.locator('#settings');
const tick = (page: Page) => page.evaluate(() => { const k = window.kirbyMelee; k.setRendering(false); k.tick(1 / 60); });
/** How far the page scrolls down and sideways. */
const over = (page: Page) => screen(page).evaluate((el) => [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth]);

test('a player sets their name, the volume and a switch, by mouse and by keys, and none of it reaches the menu', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.setRendering(false));
  const ship = await page.evaluate(() => window.kirbyMelee.picks[0].ship);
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
  await page.evaluate(() => { const g = window.kirbyMelee; g.openSidePage(null); g.lobby.open(); });
  await page.locator('#join-code').focus();
  await page.keyboard.press('F10');
  await tick(page);
  await expect(screen(page)).toBeVisible();
  await page.evaluate(() => { const g = window.kirbyMelee; g.openSidePage(null); g.leaveOnline(); g.openSidePage('settings'); });
  await screen(page).getByRole('slider', { name: 'Volume' }).focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowUp');
  const jokes = screen(page).getByRole('group', { name: 'Jokes about crashes' });
  await jokes.getByRole('button', { name: 'Off' }).focus();
  await page.keyboard.press('Enter');
  await tick(page);
  await expect(jokes.getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
  await expect(screen(page), 'Enter only presses the button').toBeVisible();
  await screen(page).getByRole('group', { name: 'Detail' }).getByRole('button', { name: 'Low' }).click();
  await screen(page).getByRole('group', { name: 'Show frame rate' }).getByRole('button', { name: 'On' }).click();
  // The rate is first counted half a second after the page opens, and written only as the game steps: a step before then writes nothing.
  await page.waitForFunction(() => { window.kirbyMelee.tick(1 / 60); return document.querySelector('#fps')?.textContent; });
  await expect(screen(page).locator('#fps')).toHaveText(/^\d+ fps$/);
  expect(await page.evaluate(() => { const k = window.kirbyMelee; return [k.myName, k.sound.volume, k.renderer.lowPower, k.picks[0].ship]; })).toEqual(['Swift', 0.05, true, ship]);
  await page.locator('#btn-settings-close').click();
  await expect(page.locator('#menu')).toBeVisible();
});

test('what a player had set in the tweaks is taken over, and stays after a reload', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/game.json': { render: { showWayOut: false }, roasts: { enabled: false } } } });
  const off = async (label: string) => expect(screen(page).getByRole('group', { name: label }).getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
  for (const again of [false, true]) {
    if (again) { await page.reload(); await waitForGame(page); }
    await page.evaluate(() => window.kirbyMelee.openSidePage('settings'));
    await off('Arrow out of deep gravity');
    await off('Jokes about crashes');
  }
});

test('it fits a laptop\'s window, and in a small one the way back stays in view', async ({ page }) => {
  await openGame(page);
  await page.locator('#btn-settings').click();
  for (const [width, height] of [[1920, 1000], [1280, 600], [900, 600], [800, 600], [820, 600], [640, 400], [500, 700], [410, 800]]) {
    await page.setViewportSize({ width, height });
    const [down, sideways] = await over(page), at = `${width}x${height}`;
    if (width >= 800) expect(down, `${at}: scrolls`).toBe(0);
    expect(sideways, `${at}: scrolls sideways`).toBe(0);
    await expect(page.locator('#btn-settings-close')).toBeInViewport({ ratio: 1 });
    for (const pick of ['Save battery', 'Auto']) {
      await page.getByRole('button', { name: pick }).click();
      const words = await page.getByRole('group', { name: 'Detail' }).locator('> div').first().boundingBox();
      expect(words!.height, `${at}, ${pick}: the words on Detail are squeezed`).toBeLessThan(60);
    }
  }
});

type Box = { x: number; y: number; width: number; height: number };
const apart = (a: Box, b: Box) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
const box = async (page: Page, sel: string) => (await page.locator(sel).count() ? page.locator(sel).boundingBox() : null);

test('the gear and How to play are in the same corners on the menu and in a pause, clear of the players\' boxes', async ({ page }) => {
  await openGame(page);
  const at = async () => [await box(page, '#btn-settings'), await box(page, '#btn-how')];
  await page.mouse.click(640, 5); // (the sound button is wider before)
  await expect(page.locator('#sound-toggle')).not.toContainText('Press any key');
  const menu = await at(), sound = (await box(page, '#sound-toggle'))!;
  expect(menu[0]!.x + menu[0]!.width).toBeLessThan(sound.x);
  expect([menu[0]!.y, menu[0]!.height]).toEqual([sound.y, sound.height]);
  await page.evaluate(() => { const k = window.kirbyMelee; k.newHere = false; k.setRendering(false); k.startMatch({ seed: 1 }); });
  await expect(page.locator('#btn-settings')).toHaveCount(0);
  await page.evaluate(() => window.kirbyMelee.togglePause());
  const paused = await at();
  expect(paused[0]).toEqual(menu[0]);
  expect([paused[1]!.x, paused[1]!.y]).toEqual([menu[1]!.x, menu[1]!.y]);
  for (const sel of ['#hud .p0', '#hud .p1']) for (const b of paused) expect(apart(b!, (await box(page, sel))!), sel).toBe(true);
  await page.locator('#btn-settings').click();
  await expect(screen(page)).toBeVisible();
  await page.locator('#btn-settings').click();
  await expect(page.locator('#pause')).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('the gear beside the speaker is clear of the other buttons, and all of the page fits', async ({ page }) => {
    await openGame(page);
    const gear = page.locator('#btn-settings');
    for (const online of [false, true]) {
      if (online) await page.evaluate(() => { const k = window.kirbyMelee; k.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST'); });
      for (const [width, height] of [[844, 390], [734, 343], [667, 331], [640, 360], [600, 320], [568, 320]]) {
        await page.setViewportSize({ width, height });
        for (const sel of ['#sound-toggle', '#btn-fight', '#btn-online', '#net-info', '#players']) {
          const b = await box(page, sel);
          expect(!b || apart((await gear.boundingBox())!, b), `${width}x${height}, ${online ? 'online' : 'offline'}: ${sel}`).toBe(true);
        }
      }
    }
    // The longest status line there is before the first tap: a watcher's on a slow connection, in the picker and (with no gear) in a fight.
    await page.evaluate(() => {
      const k = window.kirbyMelee;
      k.leaveOnline();
      k.connectOnline({ send() {}, close() {} } as unknown as NetLink, -1, 'ABCDE');
      Object.assign(k.online!, { rtt: 238, watchers: 8 });
      k.render();
    });
    await expect(page.locator('#net-info')).toContainText('238 ms ping · 8 watching');
    for (const fight of [false, true]) {
      if (fight) await page.evaluate(() => { const k = window.kirbyMelee; k.overlay = null; k.render(); });
      await expect(gear).toHaveCount(fight ? 0 : 1);
      await expect(page.locator('#sound-toggle')).toContainText('Tap for sound');
      for (const width of [844, 780, 740, 667, 640, 600, 568]) {
        await page.setViewportSize({ width, height: 331 });
        const bar = (await box(page, '#net-info'))!, at = `${width} wide, ${fight ? 'in a fight' : 'in the picker'}`;
        for (const sel of ['#btn-settings', '#sound-toggle']) { const b = await box(page, sel); expect(!b || apart(b, bar), `${at}: ${sel}`).toBe(true); }
        expect(bar.height, `${at}: no taller than the room kept for it`).toBeLessThanOrEqual(56 - 12);
      }
    }
    await page.evaluate(() => window.kirbyMelee.leaveOnline());
    await page.setViewportSize({ width: 844, height: 390 });
    // The first touch turns "Tap for sound" into just the speaker. The gear must not slide out from under the finger.
    await expect(page.locator('#sound-toggle')).toContainText('Tap for sound');
    await gear.tap();
    await expect(screen(page)).toBeVisible();
    await expect(page.locator('#sound-toggle')).not.toContainText('Tap for sound');
    expect(await over(page)).toEqual([0, 0]);
    expect(apart((await gear.boundingBox())!, (await box(page, '#btn-settings-close'))!)).toBe(true);
    await page.locator('#btn-settings-close').tap();

    await page.evaluate(() => { const k = window.kirbyMelee; k.setRendering(false); k.startMatch({ seed: 1 }); k.togglePause(); });
    for (const sel of ['#hud .p0', '#btn-resume', '#btn-quit']) for (const b of ['#btn-how', '#btn-settings']) expect(apart((await box(page, b))!, (await box(page, sel))!), `${b}, ${sel}`).toBe(true);
    await gear.tap();
    await expect(screen(page)).toBeVisible();
    await gear.tap();
    await expect(page.locator('#pause')).toBeVisible();

    // The replay's controls stay in one row beside it.
    await page.evaluate(() => {
      const k = window.kirbyMelee;
      k.togglePause();
      for (let i = 0; i < 60; i++) k.tick(1 / 60);
      k.world!.damageShip(k.world!.ships[1], 999);
      for (let i = 0; i < 600 && k.state === 'playing'; i++) k.tick(1 / 60);
      k.watchReplay();
      for (let i = 0; i < 600 && k.overlay !== 'replay'; i++) k.tick(1 / 60);
    });
    const [first, last] = [(await box(page, '#btn-replay-pause'))!, (await box(page, '#btn-replay-back'))!];
    expect(last.y).toBe(first.y);
    expect(last.x + last.width).toBeLessThan((await gear.boundingBox())!.x);
  });
});

test('the online status line leaves the controls of a replay free in a narrow window', async ({ page }) => {
  await noPixels(page);
  await page.setViewportSize({ width: 500, height: 700 });
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'ABCDE');
    const online = k.online!;
    k.online = null;
    k.startMatch({ seed: 1 });
    for (let i = 0; i < 60; i++) k.tick(1 / 60);
    k.world!.damageShip(k.world!.ships[1], 999);
    for (let i = 0; i < 600 && k.state === 'playing'; i++) k.tick(1 / 60);
    k.watchReplay();
    for (let i = 0; i < 600 && k.overlay !== 'replay'; i++) k.tick(1 / 60);
    k.online = online;
    online.rtt = 45;
    k.render();
  });
  await expect(page.locator('#net-info')).toContainText('45 ms ping');
  const line = (await page.locator('#net-info').boundingBox())!, back = (await page.locator('#btn-replay-back').boundingBox())!;
  expect(back.y + back.height).toBeLessThanOrEqual(line.y);
});

test('before the first key, the gear is not over Leave in a small window online', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'ABCDE');
    k.online!.rtt = 145;
    k.render();
  });
  await expect(page.locator('#sound-toggle')).toContainText('Press any key for sound');
  for (const width of [630, 700, 800, 910]) {
    await page.setViewportSize({ width, height: 700 });
    const leave = (await page.locator('#btn-leave').boundingBox())!, gear = (await page.locator('#btn-settings').boundingBox())!;
    expect(leave.x + leave.width, `${width}`).toBeLessThanOrEqual(gear.x);
  }
});
