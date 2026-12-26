// The How to play screen, and the button on the menu that opens it.
import { test, expect, noReflections, openGame, waitForGame } from './fixtures.ts';
import { plainPictures } from './fakes/painter.ts';
import type { Page } from '@playwright/test';
import type { NetLink } from '../src/net.ts';

const tick = (page: Page) => page.evaluate(() => { const k = window.kirbyMelee; k.setRendering(false); k.tick(1 / 60); });
const screen = (page: Page) => page.locator('#how-to-play');

test.use({ viewport: { width: 1366, height: 650 } });

test('the button is pointed out on the first visit only, until it is pressed', async ({ page }) => {
  await openGame(page);
  const button = page.locator('#btn-how');
  await expect(button).toContainText('New here?');
  await button.click();
  await page.locator('#btn-how-close').click();
  await expect(button).not.toContainText('New here?');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await waitForGame(page);
  await expect(button).toContainText('New here?');
  await page.reload();
  await waitForGame(page);
  await expect(button, 'the second visit').not.toContainText('New here?');
  // Someone who saved anything before the game kept track of visits. (Other games may share the address.)
  for (const [key, isNew] of [['kirbyMelee.hazards', false], ['kirby-melee.tweaks', false], ['kirbyMelee.muted', false], ['another-game', true]] as const) {
    await page.evaluate((key) => { localStorage.clear(); localStorage.setItem(key, '1'); }, key);
    await page.reload();
    await waitForGame(page);
    expect((await button.textContent())!.includes('New here?'), key).toBe(isNew);
  }
  // Where nothing can be saved, every visit would be the first.
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }));
  await page.reload();
  await waitForGame(page);
  await expect(button).not.toContainText('New here?');
});

test('it says which keys fly, and no key reaches the menu behind it', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/controls.json': { pause: 'KeyP', players: [
    { thrust: 'KeyI', down: 'KeyK', left: 'KeyJ', right: 'KeyL', primary: 'KeyF', secondary: 'KeyG' },
    { thrust: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', primary: 'Period', secondary: 'Slash' }] } } });
  const menu = () => page.evaluate(() => { const { state, mode, picks } = window.kirbyMelee; return { state, mode, picks: picks.map(({ ship, human }) => ({ ship, human })) }; });
  const before = await menu();
  await page.locator('#btn-how').click();
  await expect(page.locator('#menu')).toHaveCount(0);
  await expect(page.locator('.picked-sheet')).toHaveCount(0);
  await expect(screen(page).locator('tbody tr').nth(0)).toHaveText('Player 1J / LIFG');
  await expect(screen(page).locator('tbody tr').nth(1)).toHaveText('Player 2← / →↑./');
  await expect(screen(page)).toContainText('Esc or P pauses.');
  await expect(page.locator('#announcer')).toContainText('How to play.');
  for (const key of ['KeyI', 'KeyK', 'KeyF', 'KeyG', 'KeyT', 'Slash']) await page.keyboard.press(key);
  await tick(page);
  expect(await menu()).toEqual(before);
  await expect(screen(page)).toBeVisible();
  const muted = () => page.evaluate(() => window.kirbyMelee.sound.muted);
  expect(await muted()).toBe(false);
  await page.keyboard.press('KeyM');
  await tick(page);
  expect(await muted(), 'but the mute key works').toBe(true);

  // Esc and Enter go back, and Enter starts no fight, wherever the focus is.
  await page.keyboard.press('Escape');
  await tick(page);
  await expect(page.locator('#menu')).toBeVisible();
  for (const focused of [true, false]) {
    await page.locator('#btn-how').click();
    await expect(page.locator('#btn-how-close')).toBeFocused();
    if (!focused) await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.keyboard.press('Enter');
    await tick(page);
    await expect(page.locator('#menu')).toBeVisible();
    expect(await menu()).toEqual(before);
  }
});

/** Plays `seconds`, and says what each little fight shows then: its pixels as a string, or '' if it shows nothing. */
const fights = (page: Page, seconds: number) => page.evaluate((seconds) => {
  const k = window.kirbyMelee;
  for (let t = 0; t < seconds; t += 1 / 10) k.tick(1 / 10);
  return [...document.querySelectorAll<HTMLCanvasElement>('[data-hazard] canvas')].map((c) => {
    const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
    return data.some((v, i) => i % 4 < 3 && v > 128) ? data.join() : '';
  });
}, seconds);

test.describe('the little fights with a flare and with jets', () => {
  test.use({ viewport: { width: 1000, height: 300 } }); // (small: software GL draws the whole window too)
  test.beforeEach(async ({ page }) => { await plainPictures(page); await noReflections(page); });

  test('play on the page, stand still for who wants less motion, and leave nothing on the GPU', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await openGame(page, { query: '?quality=low' });
    await page.evaluate(() => { window.kirbyMelee.advance = () => {}; }); // (the menu's own fight has the GPU hold more at one time than another)
    const open = async () => {
      await page.locator('#btn-how').click();
      await screen(page).locator('[data-hazard=flare]').scrollIntoViewIfNeeded();
      let shown = 0;
      for (let tries = 0; tries < 100 && shown < 2; tries++) shown = (await fights(page, 0.1)).filter(Boolean).length; // (their shaders may be building)
      expect(shown, 'both show something').toBe(2);
    };
    const close = async () => {
      await page.locator('#btn-how-close').click();
      return page.evaluate(() => { const k = window.kirbyMelee; k.tick(0); return { running: k.miniatures.size, ...k.renderer.gl.info.memory }; });
    };
    await open();
    const [flare, jets] = await fights(page, 0.1), [flareLater, jetsLater] = await fights(page, 0.5);
    expect(flareLater !== flare && jetsLater !== jets, 'they move').toBe(true);
    // An online guest gets the host's config while reading: the little fights go by that one from then on.
    expect(await page.evaluate(async () => {
      const k = window.kirbyMelee, old = [...k.miniatures];
      k.useGameConfig({ ...k.config, game: structuredClone(k.config.game) });
      k.render();
      for (let tries = 0; tries < 100 && old.some((m) => k.miniatures.has(m)); tries++) await new Promise((r) => setTimeout(r, 10));
      return [k.miniatures.size, old.some((m) => k.miniatures.has(m))];
    })).toEqual([2, false]);
    await close();
    await open();
    const before = await close();
    expect(before.running).toBe(0);
    for (let i = 0; i < 3; i++) { await open(); await close(); }
    await open();
    expect(await close()).toEqual(before);

    // The setting can change while they play.
    await open();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await fights(page, 0.3); // (a shader may still have been building)
    const still = await fights(page, 0.1);
    expect((await fights(page, 0.5)).every((pixels, i) => pixels === still[i]), 'they stand still').toBe(true);
  });
});

test('the icons of the power-ups are those they have in a fight', async ({ page }) => {
  await plainPictures(page);
  await noReflections(page);
  await page.setViewportSize({ width: 400, height: 300 });
  await openGame(page, { query: '?quality=low' });
  await page.evaluate(() => window.kirbyMelee.openSidePage('howToPlay'));
  const icons = await screen(page).locator('svg[data-emblem]').evaluateAll((all) => all.map((svg) => [svg.getAttribute('data-emblem')!, svg.querySelector('path')!.getAttribute('d')!] as const));
  expect(new Set(icons.map(([name]) => name)).size).toBe(5);
  const wrong = await page.evaluate(async (icons) => {
    const k = window.kirbyMelee, { powerUps } = k.config.game;
    k.openSidePage(null);
    k.startMatch({ humans: [true, true], seed: 5 });
    const w = k.world!, copy = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!, out: string[] = [];
    // One by one in the middle of the screen, and 60 units of the arena from top to bottom.
    for (const [i, [name, d]] of icons.entries()) {
      const at = { x: 1500, y: 900 };
      w.powerUps = [{ id: 9000 + i, kind: 'powerUp', what: powerUps.kinds[i], ...at, vx: 0, vy: 0, r: 20, t: 20, duration: 20, alive: true }];
      let read = 0;
      for (let tries = 0; tries < 100 && !read; tries++) {
        Object.assign(k.renderer.view, { ...at, h: 60 });
        k.tick(0);
        const { canvas } = k.renderer, { width, height } = canvas;
        Object.assign(copy.canvas, { width, height });
        copy.drawImage(canvas, 0, 0);
        const lit = (x: number, y: number) => Math.max(...copy.getImageData(width / 2 + x * height / 3, height / 2 + y * height / 3, 1, 1).data.slice(0, 3)) > 128;
        if (!lit(0.93, 0)) { await new Promise((r) => setTimeout(r, 20)); continue; } // its shader is still being built
        const path = new Path2D(d), inside = (x: number, y: number) => copy.isPointInPath(path, x, y);
        for (let x = -0.7; x <= 0.7; x += 0.05) for (let y = -0.7; y <= 0.7; y += 0.05) {
          if (Math.hypot(x, y) > 0.6) continue;
          const is = inside(x, y), near = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]].every(([dx, dy]) => inside(x + dx * 0.05, y + dy * 0.05) === is);
          if (!near) continue; // on the edge
          read++;
          if (lit(x, y) !== is) out.push(`${name} at ${x.toFixed(2)}, ${y.toFixed(2)}`);
        }
      }
      if (read < 100) out.push(`${name}: only ${read} places looked at`);
    }
    return out;
  }, icons);
  expect(wrong).toEqual([]);
});

test('it fits a laptop\'s window, and in a small one opens at its top with the way back in view', async ({ page }) => {
  await openGame(page);
  await page.locator('#btn-how').click();
  for (const [width, height] of [[1366, 650], [1280, 720], [1024, 768], [900, 800], [999, 768], [800, 600], [640, 400]]) {
    await page.setViewportSize({ width, height });
    const over = await screen(page).evaluate((el) => [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth]);
    if (width >= 900) expect(over[0], `${width}x${height}: scrolls`).toBe(0);
    expect(over[1], `${width}x${height}: scrolls sideways`).toBe(0);
    await expect(page.locator('#btn-how-close')).toBeInViewport({ ratio: 1 });
  }
  // The boxes fill the grid, whatever its number of columns: none leaves an empty cell.
  for (const width of [600, 899, 900, 999, 1366]) {
    await page.setViewportSize({ width, height: 700 });
    const empty = await screen(page).locator('.grid').first().evaluate((grid) => {
      const { left, right, top, bottom } = grid.getBoundingClientRect(), gap = parseFloat(getComputedStyle(grid).columnGap);
      const boxes = [...grid.children].map((el) => el.getBoundingClientRect()).filter((b) => b.width);
      return (right - left + gap) * (bottom - top + gap) - boxes.reduce((sum, b) => sum + (b.width + gap) * (b.height + gap), 0);
    });
    expect(Math.abs(empty), `${width} px wide: empty space`).toBeLessThan(1500);
  }
  await page.setViewportSize({ width: 640, height: 400 });
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => screen(page).evaluate((el) => el.scrollTop), 'the arrow keys scroll').toBeGreaterThan(0);
  await page.locator('#btn-how-close').click();
  await page.locator('#menu').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.locator('#btn-how').click();
  expect(await screen(page).evaluate((el) => el.scrollTop)).toBe(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('it says how a gauntlet goes, which the menu says only where there is room', async ({ page }) => {
    await openGame(page);
    await page.evaluate(() => window.kirbyMelee.setMode('gauntlet'));
    await expect(page.locator('#menu .intro')).toBeHidden();
    await page.locator('#btn-how').tap();
    await expect(screen(page).getByRole('heading', { name: 'Gauntlet' })).toBeVisible();
  });
});

/** What is on screen at the window's bottom left, where the text would show through if the strip with the button stopped short of it. */
const inStrip = (page: Page) => page.evaluate(() => {
  const strip = document.querySelector('#btn-how-close')!.parentElement!, { bottom } = strip.getBoundingClientRect();
  return { reaches: bottom >= innerHeight - 1, filled: getComputedStyle(strip).backgroundColor !== 'rgba(0, 0, 0, 0)' };
});

test('where it scrolls, no text shows under or around the way back, nor does the online status bar cover it', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.openSidePage('howToPlay'));
  expect((await inStrip(page)).filled, 'nothing to hide').toBe(false);
  for (const online of [false, true]) {
    if (online) await page.evaluate(() => { const k = window.kirbyMelee; k.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST'); k.openSidePage('howToPlay'); });
    for (const [width, height] of [[1000, 500], [800, 600], [640, 400]]) {
      await page.setViewportSize({ width, height });
      for (const top of [0, 9999]) {
        await screen(page).evaluate((el, top) => { el.scrollTop = top; }, top);
        const at = `${width}x${height}, ${online ? 'online' : 'offline'}, scrolled to ${top}`;
        await expect.poll(() => inStrip(page), at).toEqual({ reaches: true, filled: true });
        const button = (await page.locator('#btn-how-close').boundingBox())!;
        if (online) expect(button.y + button.height, at).toBeLessThanOrEqual((await page.locator('#net-info').boundingBox())!.y);
        const bottom = await screen(page).locator('section').evaluateAll((all) => Math.max(...all.map((el) => el.getBoundingClientRect().bottom)));
        if (top) expect(bottom, `${at}: all of the text can be read`).toBeLessThanOrEqual(button.y);
      }
    }
  }
});

test('the button is in the corner, clear of the rest of the menu, and long key names stay on the screen', async ({ page }) => {
  const side = { thrust: 'BracketLeft', down: 'BracketRight', left: 'NumpadDivide', right: 'NumpadSubtract', primary: 'MediaTrackPrevious', secondary: 'MediaTrackNext' };
  await openGame(page, { tweaks: { 'config/controls.json': { players: [side, side] } } });
  await expect(page.locator('#hazard-level')).toHaveAttribute('title', /High brings more asteroids/);
  await page.evaluate(() => { const k = window.kirbyMelee; k.newHere = true; k.choose(0, 'bastion_carrier'); k.render(); }); // a ship with a tall card
  for (const [width, height] of [[1920, 1000], [1435, 900], [1366, 650], [1110, 900], [1109, 600], [960, 900], [960, 600], [861, 900], [800, 600], [701, 600], [640, 600], [500, 700]]) {
    await page.setViewportSize({ width, height });
    const how = (await page.locator('#btn-how').boundingBox())!;
    expect([how.x, how.y], `${width}x${height}`).toEqual([12, 12]);
    for (const sel of ['#menu h1', '#mode-tabs', '#sound-toggle', '.picked-sheet.p0']) {
      const el = page.locator(sel), other = await el.count() ? await el.boundingBox() : null; // (no card in a narrow window)
      const apart = !other || how.x + how.width <= other.x || other.x + other.width <= how.x || how.y + how.height <= other.y || other.y + other.height <= how.y;
      expect(apart, `${width}x${height}: ${sel}`).toBe(true);
    }
    if (width >= 960) await expect(page.locator('.picked-sheet.p0')).toBeInViewport({ ratio: 1 });
    expect(how.height, `${width}x${height}: on one line`).toBeLessThan(45);
  }
  await page.locator('#btn-how').click();
  for (const width of [560, 480]) {
    await page.setViewportSize({ width, height: 600 });
    expect(await screen(page).evaluate((el) => el.scrollWidth - el.clientWidth), `${width}`).toBe(0);
  }
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('the button is a question mark in the corner, left of the logo and the switches, and it tells about the touch controls', async ({ page }) => {
    await openGame(page);
    for (const [width, height] of [[844, 390], [734, 343], [721, 343], [667, 331], [661, 331], [660, 331], [568, 320]]) {
      await page.setViewportSize({ width, height });
      const at = `${width}x${height}`, box = async (sel: string) => await page.locator(sel).boundingBox();
      const how = (await box('#btn-how'))!, logo = await box('#menu h1'), modes = (await box('#mode-tabs'))!, hazards = (await box('#hazard-level'))!;
      expect(how.x, at).toBeLessThan(12);
      expect(how.y, at).toBeLessThan(12);
      expect(how.width, `${at}: a question mark`).toBeLessThan(40);
      if (width > 700) expect(logo, `${at}: the logo shows`).not.toBeNull();
      expect((logo ?? modes).x, at).toBeGreaterThan(how.x + how.width);
      expect(hazards.x + hazards.width, at).toBeLessThan(width);
      expect(how.y + how.height, at).toBeLessThanOrEqual((await box('#players'))!.y);
    }
    await page.locator('#btn-how').tap();
    await expect(screen(page)).toContainText('Touch the lower left');
    expect(await screen(page).evaluate((el) => el.scrollTop), 'opens at its top').toBe(0);
    await expect(screen(page).locator('table')).toHaveCount(0);
    await expect(page.locator('#btn-how-close')).toBeInViewport({ ratio: 1 });
    await page.locator('#btn-how-close').tap();
    await expect(page.locator('#menu')).toBeVisible();
  });

  test('it leaves a spectator who may take a seat a menu that does not scroll', async ({ page }) => {
    await openGame(page);
    await page.evaluate(() => {
      const k = window.kirbyMelee;
      k.connectOnline({ send() {}, close() {} } as unknown as NetLink, -1 /* SPECTATOR */, 'TEST');
      Object.defineProperty(k.online!, 'waiting', { value: true });
      k.newHere = true;
      k.render();
    });
    await expect(page.locator('#btn-take-seat')).toBeVisible();
    for (const [width, height] of [[844, 390], [701, 343], [667, 331], [650, 331]]) {
      await page.setViewportSize({ width, height });
      expect(await page.locator('#menu').evaluate((el) => el.scrollHeight - el.clientHeight), `${width}x${height}`).toBe(0);
    }
  });
});
