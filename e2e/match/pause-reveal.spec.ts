// The pause screen leaves each ship clear, so players who lost track of theirs can find it (Pause in src/ui/pause-ui.tsx).
import { test, expect, openGame, noReflections } from '../support/fixtures.ts';
import { plainPictures } from '../support/fakes/painter.ts';
import type { Page } from '@playwright/test';

// Small: this test reads the screen's pixels, and software GL pays per pixel.
const SCREEN = { width: 640, height: 400 };
test.use({ viewport: SCREEN });

/** A screenshot's RGBA pixels. Decoded in a page of its own, as decoding in the game's page would change its next frame. */
async function pixels(page: Page, png: Buffer): Promise<Buffer> {
  const scratch = await page.context().newPage();
  const data = await scratch.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    // (As base64: a million numbers in a list take seconds to pass from the page to the test.)
    return (
      new Uint8Array(g.getImageData(0, 0, c.width, c.height).data.buffer) as Uint8Array & { toBase64(): string }
    ).toBase64();
  }, png.toString('base64'));
  await scratch.close();
  return Buffer.from(data, 'base64');
}

type Box = { x: number; y: number; width: number; height: number };
type Spot = { x: number; y: number; r: number };

/**
 * A duel with both ships close together in the middle of the screen, where the pause menu goes, the big one under the Quit
 * button. The picture is drawn in full, and then stands still.
 */
async function duelUnderThePauseMenu(page: Page) {
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 5 });
    k.setRendering(true);
    const { composer } = k.renderer,
      compose = composer.render;
    composer.render = () => {}; // (this frame is not looked at)
    k.tick(1 / 60);
    composer.render = compose;
    k.world!.ships.forEach((s, i) => {
      s.x = i ? -70 : 70;
      s.y = i ? 320 : 290;
      s.vx = s.vy = 0;
    });
    k.renderer.shake = 0;
    k.renderer.updateCamera(k.world, 'at once');
    k.renderer.render(k.world, 0);
  });
  // The ships' and central body's textures are made in workers, and each changes the picture when it arrives.
  await page.waitForFunction(() => window.starMelee.renderer.texturesPending === 0);
  // (A second passes for the sky's clouds, which fade in even while the game stands still, but not for the fight.)
  await page.evaluate(() => window.starMelee.renderer.render(window.starMelee.world, 0, 1));
}

/** Press Escape, and wait for the pause screen, drawn. */
async function pauseByKey(page: Page) {
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.starMelee.tick(1 / 60));
  await expect(page.locator('#pause h1')).toHaveText('Paused');
  await page.evaluate(() => window.starMelee.tick(1 / 60));
}

/** Where the ships and their marks are on the screen, as circles. */
const shipSpots = (page: Page) => page.evaluate(() => window.starMelee.renderer.shipSpots(window.starMelee.world!));

/** What the pause screen draws (its words, buttons and cards), as boxes: those stay on top of the ships. */
const boxesOfThePauseScreen = (page: Page): Promise<Box[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll('#pause *')].flatMap((el) => {
      const css = getComputedStyle(el);
      const paints =
        el instanceof HTMLInputElement ||
        css.backgroundColor !== 'rgba(0, 0, 0, 0)' ||
        parseFloat(css.borderTopWidth) > 0 ||
        [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim());
      const r = el.getBoundingClientRect();
      const s = css.boxShadow === 'none' ? 0 : 30; // (a card's shadow reaches this far)
      return paints ? [{ x: r.x - s, y: r.y - s, width: r.width + 2 * s, height: r.height + 2 * s }] : [];
    }),
  );

const reachesInto = (s: Spot, b: Box) =>
  s.x + s.r > b.x && s.x - s.r < b.x + b.width && s.y + s.r > b.y && s.y - s.r < b.y + b.height;

const holds = (b: Box, x: number, y: number) =>
  x >= b.x - 1 && x <= b.x + b.width + 1 && y >= b.y - 1 && y <= b.y + b.height + 1;

/**
 * How much the pixels changed on average, round the ships (`clear` of what the pause screen draws, or under the `quit`
 * button) and in the `rest` of the picture. `clearPixels`: how many were looked at for `clear`.
 */
function changes(
  before: Buffer,
  after: Buffer,
  { spots, quit, drawn }: { spots: Spot[]; quit: Box; drawn: Box[] },
): { clearPixels: number; clear: number; quit: number; rest: number } {
  const { width, height } = SCREEN;
  const inside = (x: number, y: number) => spots.some((s) => Math.hypot(x - s.x, y - s.y) < s.r * 0.9);
  const sum = { clear: [0, 0], covered: [0, 0], quit: [0, 0], rest: [0, 0] };
  /** What a pixel is part of: of those round a ship, whether the pause screen has something over it. */
  const partOf = (x: number, y: number, ship: boolean) => {
    if (!ship) return sum.rest;
    if (holds(quit, x, y)) return sum.quit;
    return drawn.some((b) => holds(b, x, y)) ? sum.covered : sum.clear;
  };
  // Every pixel round the ships; every fourth row and column elsewhere is plenty.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ship = inside(x, y);
      if (!ship && (x % 4 || y % 4)) continue;
      const i = (y * width + x) * 4;
      const d =
        Math.abs(before[i] - after[i]) +
        Math.abs(before[i + 1] - after[i + 1]) +
        Math.abs(before[i + 2] - after[i + 2]);
      const part = partOf(x, y, ship);
      part[0] += d;
      part[1]++;
    }
  }
  const mean = ([d, n]: number[]) => d / n;
  return { clearPixels: sum.clear[1], clear: mean(sum.clear), quit: mean(sum.quit), rest: mean(sum.rest) };
}

/** Where the veil over the fight has its holes. */
const veilMask = (page: Page) =>
  page.locator('.veil:has(+ #pause)').evaluate((el) => (el as HTMLElement).style.maskImage);

/** How the second ship is drawn once it has cloaked: while the fight goes on, and with the fight paused. */
const drawnCloaked = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      s = k.world!.ships[1];
    k.renderer.composer.render = () => {}; // (none of these frames is looked at: the GPU would be at them into the next test)
    const view = k.renderer.shipView(s.id)!;
    const haze = () => k.renderer.abilityFx.auras.get(s.id)?.layers.get('cloak')?.obj.visible ?? false;
    const look = () => ({ spots: k.renderer.shipSpots(k.world!).length, hull: view.model.body.visible, haze: haze() });
    k.togglePause();
    s.cloak = 99;
    for (let i = 0; i < 30; i++) k.tick(1 / 60);
    const playing = look();
    k.togglePause();
    k.tick(1 / 60);
    return { playing, paused: look() };
  });

test("pausing leaves both ships clear of the dimming, under the pause menu's buttons and words", async ({ page }) => {
  await plainPictures(page);
  await noReflections(page);
  await openGame(page, { query: '?quality=low' });
  await duelUnderThePauseMenu(page);
  const beforeShot = await page.screenshot();

  // A hit just before the pause shakes the camera: pausing stills the picture, so the ships stay in their holes.
  await page.evaluate(() => (window.starMelee.renderer.shake = 12));
  await pauseByKey(page);
  const before = await pixels(page, beforeShot),
    after = await pixels(page, await page.screenshot());
  const spots = await shipSpots(page);
  expect(spots).toHaveLength(4); // each ship, and its mark
  const drawn = await boxesOfThePauseScreen(page);
  const quit = (await page.locator('#btn-quit').boundingBox())!;
  // The Quit button is over a ship.
  expect(spots.slice(0, 2).some((s) => reachesInto(s, quit))).toBe(true);

  // Round each ship (hull, ring and gauges) the picture is just as it was, except where the pause screen's
  // words and buttons are: the Quit button is drawn over the ship. Elsewhere the dimming is over everything.
  const changed = changes(before, after, { spots, quit, drawn });
  expect(changed.clearPixels).toBeGreaterThan(1000);
  expect(changed.clear).toBeLessThan(1);
  expect(changed.quit).toBeGreaterThan(20);
  expect(changed.rest).toBeGreaterThan(5);

  // The holes follow the window when it changes size.
  await page.setViewportSize({ width: 800, height: 400 });
  const moved = await shipSpots(page);
  expect(moved[0].x).toBeGreaterThan(spots[0].x + 50);
  await expect.poll(() => veilMask(page)).toContain(`at ${Math.round(moved[0].x)}px ${Math.round(moved[0].y)}px`);

  // A cloaked ship of one of the players is drawn in full while a local match is paused, with its hole, so its
  // player can find it. (Online, and for the computer's ships, cloaked stays cloaked: see integration/render/scene.test.ts and online.spec.ts.)
  expect(await drawnCloaked(page)).toEqual({
    playing: { spots: 2, hull: false, haze: true },
    paused: { spots: 4, hull: true, haze: false },
  });
});
