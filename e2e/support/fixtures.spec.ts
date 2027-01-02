// The shared helpers in fixtures.ts that a test could not tell had stopped working.
import { test, expect, noPixels, openGame, stopDrawing, tickUntil, waitForGame } from './fixtures.ts';
import type { Page } from '@playwright/test';

/** In a canvas of its own: the red of a pixel after clearing it to red, of one made red another way, and of a copy of that one. */
const redAfterClearingAndCopying = (page: Page) =>
  page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')!,
      px = new Uint8Array(4);
    const target = () => {
      const f = gl.createFramebuffer(),
        b = gl.createRenderbuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.bindRenderbuffer(gl.RENDERBUFFER, b);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, 1, 1);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, b);
      return f;
    };
    const read = () => {
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return px[0];
    };
    target();
    gl.clearColor(1, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const cleared = read();
    const from = target();
    gl.clearBufferfv(gl.COLOR, 0, [1, 0, 0, 1]);
    const source = read(),
      to = target();
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
    gl.blitFramebuffer(0, 0, 1, 1, 0, 0, 1, 1, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to);
    return { cleared, source, copied: read() };
  });

test('noPixels leaves the GPU no clearing or copying to do', async ({ page }) => {
  await noPixels(page);
  await page.goto('about:blank');
  // A red clear does nothing, and nor does a copy from a buffer made red another way.
  expect(await redAfterClearingAndCopying(page)).toEqual({ cleared: 0, source: 255, copied: 0 });
});

test('with noPixels, a canvas that changes its size does not wait for the GPU', async ({ page }) => {
  await noPixels(page);
  await page.goto('about:blank');
  const sizes = await page.evaluate(() => {
    const canvas = document.createElement('canvas'),
      gl = canvas.getContext('webgl2')!,
      before = gl.drawingBufferWidth;
    canvas.width = before + 100;
    return { asked: canvas.width - before, onGpu: gl.drawingBufferWidth - before };
  });
  expect(sizes).toEqual({ asked: 100, onGpu: 0 });
});

/** How wide the page draws a text in this font. */
const widthIn = async (page: Page, family: string) => {
  await page.setContent(`<span style="font: 100px ${family}">Choose the ships</span>`);
  return page.evaluate(() => document.querySelector('span')!.getBoundingClientRect().width);
};

// Without it, a layout that fits where it was made is cut off on CI. (A Mac's browser takes no fonts from e2e/support/fonts.conf.)
for (const [family, font, width] of [
  ['system-ui', 'DejaVu Sans', 855.7],
  ['Arial', 'DejaVu Sans', 855.7],
  ['ui-monospace', 'DejaVu Sans Mono', 963.3],
  ['monospace', 'DejaVu Sans Mono', 963.3],
] as const) {
  test(`${family} is ${font} on every Linux machine that runs these tests`, async ({ page }) => {
    test.skip(process.platform !== 'linux');
    expect(await widthIn(page, family)).toBeCloseTo(width, 0);
  });
}

/** What this page draws by chance, and its next room code or token. */
const draws = (page: Page) =>
  page.evaluate(() => {
    const numbers = (n: number) => [...crypto.getRandomValues(new Uint32Array(n))];
    return { chance: [Math.random(), Math.random()], seed: numbers(1), code: numbers(5) };
  });

test('chance gives every page the same numbers, also once it is loaded again, but no two the same room code', async ({
  page,
  context,
}) => {
  const file = '/arena-fights.json'; // (no game there, which would draw too)
  await page.goto(file);
  const first = await draws(page),
    other = await context.newPage();
  await page.reload();
  await other.goto(file);
  for (const again of [await draws(page), await draws(other)]) {
    expect(again.chance).toEqual(first.chance);
    expect(again.seed).toEqual(first.seed);
    expect(again.code).not.toEqual(first.code);
  }
});

const reload = async (page: Page) => {
  await page.reload();
  await waitForGame(page);
};

/** The teams that the game has drawn for each of a melee's players. */
const drawnTeams = (page: Page) => page.evaluate(() => window.starMelee.seating.crowd.map((p) => String(p.team)));

test('the teams that the game draws are the same each time it is opened', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.setMode('melee'));
  await reload(page); // (from now on it opens on the melee, and draws its teams at once)
  const first = await drawnTeams(page);
  await reload(page);
  expect(await drawnTeams(page)).toEqual(first);
  expect(first[0]).not.toBe(first[1]);
});

/** The seeds of a fight and of an online match that begin after this many numbers were drawn for the looks. */
const seedsAfterLooks = (page: Page, looks: number) =>
  page.evaluate((looks) => {
    const k = window.starMelee;
    k.setRendering(false);
    for (let i = 0; i < looks; i++) Math.random();
    k.startMatch();
    return [k.world!.seed, crypto.getRandomValues(new Uint32Array(1))[0]]; // (the second as for a match online)
  }, looks);

test('a fight has the same seed however much was drawn for the looks before it, as models are built on a timer', async ({
  page,
}) => {
  await openGame(page);
  const first = await seedsAfterLooks(page, 0);
  await reload(page);
  expect(await seedsAfterLooks(page, 1000)).toEqual(first);
});

/** From here on a frame does nothing but add to the count, which this returns a reader of. */
async function countFramesOnly(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const k = window.starMelee;
    Object.assign(window, { played: 0 });
    k.tick = () => {
      (window as unknown as { played: number }).played++;
    };
  });
  return () => page.evaluate(() => (window as unknown as { played: number }).played);
}

test('tickUntil plays on until it is so', async ({ page }) => {
  await openGame(page);
  const played = await countFramesOnly(page);
  await tickUntil(page, async () => (await played()) > 12, { step: 5 });
  expect(await played()).toBe(15);
});

test('tickUntil says what never came', async ({ page }) => {
  await openGame(page);
  await stopDrawing(page);
  await expect(tickUntil(page, async () => 'the moon' === String(1), { timeout: 100 })).rejects.toThrow('the moon');
});
