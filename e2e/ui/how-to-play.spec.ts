// The How to play screen, and the button on the menu that opens it.
import {
  test,
  expect,
  goOnline,
  isMuted,
  noReflections,
  openGame,
  press,
  tick,
  waitForGame,
  scrollTo,
} from '../support/fixtures.ts';
import { plainPictures } from '../support/fakes/painter.ts';
import type { Page } from '@playwright/test';

const screen = (page: Page) => page.locator('#how-to-play');
const scrolledTo = (page: Page) => screen(page).evaluate((el) => el.scrollTop);
const openHowToPlay = (page: Page) => page.evaluate(() => window.starMelee.openSidePage('howToPlay'));

test.use({ viewport: { width: 1366, height: 650 } });

/** As someone whose browser has saved nothing but this, and who comes by again. */
async function comeBackWithOnly(page: Page, key: string) {
  await page.evaluate((key) => {
    localStorage.clear();
    localStorage.setItem(key, '1');
  }, key);
  await page.reload();
  await waitForGame(page);
}

/** From the next load of the page on, the browser refuses to save anything. */
const blockStorage = (page: Page) =>
  page.addInitScript(() =>
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new Error('blocked');
      },
    }),
  );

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
  for (const [key, isNew] of [
    ['starMelee.hazards', false],
    ['starMelee.tweaks', false],
    ['kirbyMelee.muted', false],
    ['another-game', true],
  ] as const) {
    await comeBackWithOnly(page, key);
    expect((await button.textContent())!.includes('New here?'), key).toBe(isNew);
  }
  // Where nothing can be saved, every visit would be the first.
  await blockStorage(page);
  await page.reload();
  await waitForGame(page);
  await expect(button).not.toContainText('New here?');
});

/** What is picked on the menu, and whether a match is on. */
const menuState = (page: Page) =>
  page.evaluate(() => {
    const { state, mode, picks } = window.starMelee;
    return { state, mode, picks: picks.map(({ ship, human }) => ({ ship, human })) };
  });

test('it says which keys fly, and no key reaches the menu behind it', async ({ page }) => {
  await openGame(page, {
    tweaks: {
      'config/controls.json': {
        pause: 'KeyP',
        players: [
          { thrust: 'KeyI', down: 'KeyK', left: 'KeyJ', right: 'KeyL', primary: 'KeyF', secondary: 'KeyG' },
          {
            thrust: 'ArrowUp',
            down: 'ArrowDown',
            left: 'ArrowLeft',
            right: 'ArrowRight',
            primary: 'Period',
            secondary: 'Slash',
          },
        ],
      },
    },
  });
  const menu = () => menuState(page);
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
  expect(await isMuted(page)).toBe(false);
  await press(page, 'KeyM');
  expect(await isMuted(page), 'but the mute key works').toBe(true);

  // Esc and Enter go back, and Enter starts no fight, wherever the focus is.
  await press(page, 'Escape');
  await expect(page.locator('#menu')).toBeVisible();
  for (const focused of [true, false]) {
    await page.locator('#btn-how').click();
    await expect(page.locator('#btn-how-close')).toBeFocused();
    if (!focused) await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await press(page, 'Enter');
    await expect(page.locator('#menu')).toBeVisible();
    expect(await menu()).toEqual(before);
  }
});

/** Plays `seconds`, and says what each little fight shows then: its pixels as a string, or '' if it shows nothing. */
const fights = (page: Page, seconds: number) =>
  page.evaluate((seconds) => {
    const k = window.starMelee;
    for (let t = 0; t < seconds; t += 1 / 10) k.tick(1 / 10);
    return [...document.querySelectorAll<HTMLCanvasElement>('[data-hazard] canvas')].map((c) => {
      const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
      return data.some((v, i) => i % 4 < 3 && v > 128) ? data.join() : '';
    });
  }, seconds);

/** Open How to play, and wait until both little fights show something. */
async function openToTheLittleFights(page: Page) {
  await page.locator('#btn-how').click();
  await screen(page).locator('[data-hazard=flare]').scrollIntoViewIfNeeded();
  let shown = 0;
  for (let tries = 0; tries < 100 && shown < 2; tries++) shown = (await fights(page, 0.1)).filter(Boolean).length; // (their shaders may be building)
  expect(shown, 'both show something').toBe(2);
}

/** Close How to play, and say how many little fights still run, and what the GPU holds. */
async function closeHowToPlay(page: Page) {
  await page.locator('#btn-how-close').click();
  return page.evaluate(() => {
    const k = window.starMelee;
    k.tick(0);
    return { running: k.miniatures.size, ...k.renderer.gl.info.memory };
  });
}

/**
 * The game's config is replaced, as for an online guest who gets the host's while reading: how many little fights run
 * then, and whether any of them is still an old one.
 */
const replaceGameConfig = (page: Page) =>
  page.evaluate(async () => {
    const k = window.starMelee,
      old = [...k.miniatures];
    k.useRuleset({ ...k.ruleset, rules: { ...k.ruleset.rules, game: structuredClone(k.config.game) } });
    k.render();
    for (let tries = 0; tries < 100 && old.some((m) => k.miniatures.has(m)); tries++)
      await new Promise((r) => setTimeout(r, 10));
    return [k.miniatures.size, old.some((m) => k.miniatures.has(m))];
  });

test.describe('the little fights with a flare and with jets', () => {
  test.use({ viewport: { width: 1000, height: 300 } }); // (small: software GL draws the whole window too)
  test.beforeEach(async ({ page }) => {
    await plainPictures(page);
    await noReflections(page);
  });

  test('play on the page, stand still for who wants less motion, and leave nothing on the GPU', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await openGame(page, { query: '?quality=low' });
    await page.evaluate(() => {
      window.starMelee.advance = () => {};
    }); // (the menu's own fight has the GPU hold more at one time than another)
    const open = () => openToTheLittleFights(page),
      close = () => closeHowToPlay(page);
    await open();
    const [flare, jets] = await fights(page, 0.1),
      [flareLater, jetsLater] = await fights(page, 0.5);
    expect(flareLater !== flare && jetsLater !== jets, 'they move').toBe(true);
    // The little fights go by the new config from then on.
    expect(await replaceGameConfig(page)).toEqual([2, false]);
    await close();
    await open();
    const before = await close();
    expect(before.running).toBe(0);
    for (let i = 0; i < 3; i++) {
      await open();
      await close();
    }
    await open();
    expect(await close()).toEqual(before);

    // The setting can change while they play.
    await open();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await fights(page, 0.3); // (a shader may still have been building)
    const still = await fights(page, 0.1);
    expect(
      (await fights(page, 0.5)).every((pixels, i) => pixels === still[i]),
      'they stand still',
    ).toBe(true);
  });
});

/**
 * Draw each power-up in a fight, and compare it with its icon (the path of it), place by place away from the edges.
 * Gives the places where the two differ.
 */
const placesUnlikeInAFight = (page: Page, icons: (readonly [name: string, path: string])[]) =>
  page.evaluate(async (icons) => {
    const k = window.starMelee,
      { powerUps } = k.config.game;
    k.openSidePage(null);
    k.startMatch({ humans: [true, true], seed: 5 });
    const w = k.world!,
      copy = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!,
      out: string[] = [];
    const at = { x: 1500, y: 900 };
    /** This power-up is the only one. */
    const showOnly = (i: number) => {
      w.powerUps = [
        {
          id: 9000 + i,
          kind: 'powerUp',
          what: powerUps.kinds[i],
          ...at,
          vx: 0,
          vy: 0,
          r: 20,
          presence: 1,
          t: 20,
          duration: 20,
          alive: true,
        },
      ];
    };
    /** Draw it in the middle of the screen, 60 units of the arena from top to bottom: is the screen lit here? */
    const drawCloseUp = () => {
      Object.assign(k.renderer.view, { ...at, h: 60 });
      k.tick(0);
      const { canvas } = k.renderer,
        { width, height } = canvas;
      Object.assign(copy.canvas, { width, height });
      copy.drawImage(canvas, 0, 0);
      return (x: number, y: number) =>
        Math.max(
          ...copy.getImageData(width / 2 + (x * height) / 3, height / 2 + (y * height) / 3, 1, 1).data.slice(0, 3),
        ) > 128;
    };
    /** Are the places all round this one as much inside the shape as it is? */
    const awayFromTheEdge = (inside: (x: number, y: number) => boolean, x: number, y: number) =>
      [
        [-1, -1],
        [-1, 0],
        [-1, 1],
        [0, -1],
        [0, 1],
        [1, -1],
        [1, 0],
        [1, 1],
      ].every(([dx, dy]) => inside(x + dx * 0.05, y + dy * 0.05) === inside(x, y));
    /** Compare the picture with the icon's shape, place by place. Returns how many places were looked at. */
    const compare = (name: string, d: string, lit: (x: number, y: number) => boolean) => {
      const path = new Path2D(d),
        inside = (x: number, y: number) => copy.isPointInPath(path, x, y);
      let read = 0;
      for (let x = -0.7; x <= 0.7; x += 0.05)
        for (let y = -0.7; y <= 0.7; y += 0.05) {
          if (Math.hypot(x, y) > 0.6 || !awayFromTheEdge(inside, x, y)) continue;
          read++;
          if (lit(x, y) !== inside(x, y)) out.push(`${name} at ${x.toFixed(2)}, ${y.toFixed(2)}`);
        }
      return read;
    };
    // One by one.
    for (const [i, [name, d]] of icons.entries()) {
      showOnly(i);
      let read = 0;
      for (let tries = 0; tries < 100 && !read; tries++) {
        const lit = drawCloseUp();
        if (!lit(0.93, 0)) {
          await new Promise((r) => setTimeout(r, 20));
          continue;
        } // its shader is still being built
        read = compare(name, d, lit);
      }
      if (read < 100) out.push(`${name}: only ${read} places looked at`);
    }
    return out;
  }, icons);

/** Each power-up's icon on the How to play screen: its name and the path it is drawn with. */
const emblemsOnThePage = (page: Page) =>
  screen(page)
    .locator('svg[data-emblem]')
    .evaluateAll((all) =>
      all.map((svg) => [svg.getAttribute('data-emblem')!, svg.querySelector('path')!.getAttribute('d')!] as const),
    );

test('the icons of the power-ups are those they have in a fight', async ({ page }) => {
  await plainPictures(page);
  await noReflections(page);
  await page.setViewportSize({ width: 400, height: 300 });
  await openGame(page, { query: '?quality=low' });
  await openHowToPlay(page);
  const icons = await emblemsOnThePage(page);
  expect(new Set(icons.map(([name]) => name)).size).toBe(5);
  expect(await placesUnlikeInAFight(page, icons)).toEqual([]);
});

test('its tabs switch between the basics and the modes, and stay where they are', async ({ page }) => {
  await openGame(page);
  await page.locator('#btn-how').click();
  const basics = page.locator('[data-tab=basics]'),
    modes = page.locator('[data-tab=modes]'),
    back = page.locator('#btn-how-close');
  const places = async () => Promise.all([basics, back].map(async (el) => (await el.boundingBox())!.y));
  for (const [width, height] of [
    [1024, 768],
    [1920, 1080],
  ]) {
    await page.setViewportSize({ width, height });
    const before = await places();
    await modes.click();
    await expect(screen(page).getByRole('heading', { name: 'Campaign' })).toBeVisible();
    expect(await places(), `${width}x${height}`).toEqual(before);
    await basics.click();
    await expect(screen(page).getByRole('heading', { name: 'Gravity' })).toBeVisible();
  }
});

/** How much of the area of the first grid on the screen no box of it fills, in pixels. */
const emptyInGrid = (page: Page) =>
  screen(page)
    .locator('.grid')
    .first()
    .evaluate((grid) => {
      const { left, right, top, bottom } = grid.getBoundingClientRect(),
        gap = parseFloat(getComputedStyle(grid).columnGap);
      const boxes = [...grid.children].map((el) => el.getBoundingClientRect()).filter((b) => b.width);
      return (
        (right - left + gap) * (bottom - top + gap) -
        boxes.reduce((sum, b) => sum + (b.width + gap) * (b.height + gap), 0)
      );
    });

const scrollTheMenuToItsEnd = (page: Page) =>
  page.locator('#menu').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });

// (One walk, as opening the page is what takes the time.)
test('how its page is filled and scrolled', async ({ page }) => {
  await openGame(page);
  await page.locator('#btn-how').click();
  // The boxes fill the grid, whatever its number of columns: none leaves an empty cell.
  for (const width of [600, 899, 900, 999, 1366]) {
    await page.setViewportSize({ width, height: 700 });
    expect(Math.abs(await emptyInGrid(page)), `${width} px wide: empty space`).toBeLessThan(1500);
  }
  await page.setViewportSize({ width: 640, height: 400 });
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => scrolledTo(page), 'the arrow keys scroll').toBeGreaterThan(0);
  await page.locator('#btn-how-close').click();
  await scrollTheMenuToItsEnd(page);
  await page.locator('#btn-how').click();
  expect(await scrolledTo(page)).toBe(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('it says how a gauntlet goes, which the menu says only where there is room', async ({ page }) => {
    await openGame(page);
    await page.evaluate(() => window.starMelee.setMode('gauntlet'));
    await expect(page.locator('#menu .intro')).toBeHidden();
    await page.locator('#btn-how').tap();
    await expect(screen(page).getByRole('heading', { name: 'Gauntlet' })).toBeVisible();
  });
});

/** What is on screen at the window's bottom left, where the text would show through if the strip with the button stopped short of it. */
const inStrip = (page: Page) =>
  page.evaluate(() => {
    const strip = document.querySelector('#btn-how-close')!.parentElement!,
      { bottom } = strip.getBoundingClientRect();
    return {
      reaches: bottom >= innerHeight - 1,
      filled: getComputedStyle(strip).backgroundColor !== 'rgba(0, 0, 0, 0)',
    };
  });

/** Where the lowest of its sections ends. */
const endOfTheText = (page: Page) =>
  screen(page)
    .locator('section')
    .evaluateAll((all) => Math.max(...all.map((el) => el.getBoundingClientRect().bottom)));

test('where it scrolls, no text shows under or around the way back, nor does the online status bar cover it', async ({
  page,
}) => {
  await openGame(page);
  await openHowToPlay(page);
  expect((await inStrip(page)).filled, 'nothing to hide').toBe(false);
  for (const online of [false, true]) {
    if (online) {
      await goOnline(page);
      await openHowToPlay(page);
    }
    for (const [width, height] of [
      [1000, 500],
      [800, 600],
      [640, 400],
    ]) {
      await page.setViewportSize({ width, height });
      for (const top of [0, 9999]) {
        await scrollTo(screen(page), top);
        const at = `${width}x${height}, ${online ? 'online' : 'offline'}, scrolled to ${top}`;
        await expect.poll(() => inStrip(page), at).toEqual({ reaches: true, filled: true });
        const button = (await page.locator('#btn-how-close').boundingBox())!;
        if (online)
          expect(button.y + button.height, at).toBeLessThanOrEqual((await page.locator('#net-info').boundingBox())!.y);
        const bottom = await endOfTheText(page);
        if (top) expect(bottom, `${at}: all of the text can be read`).toBeLessThanOrEqual(button.y);
      }
    }
  }
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('it tells about the touch controls', async ({ page }) => {
    await openGame(page);
    await page.locator('#btn-how').tap();
    await expect(screen(page)).toContainText('Touch the lower left');
    expect(await scrolledTo(page), 'opens at its top').toBe(0);
    await expect(screen(page).locator('table')).toHaveCount(0);
    await expect(page.locator('#btn-how-close')).toBeInViewport({ ratio: 1 });
    await page.locator('#btn-how-close').tap();
    await expect(page.locator('#menu')).toBeVisible();
  });
});
