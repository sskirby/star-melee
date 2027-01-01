// The model gallery in a browser: that its tabs, names, strip and links are connected, and what the mouse, the keys and fingers do.
// (Which models there are, and what leads where: unit/src/pages/tools/model-catalogue.test.ts.)
import { test, expect, noPixels, openGame, savedBeforeLoad } from '../support/fixtures.ts';
import { layoutFaults } from '../support/layout.ts';
import type { Page } from '@playwright/test';

/** The gallery at this address. Its models stand still. */
async function gallery(page: Page, search: string) {
  await noPixels(page);
  await page.goto(`tools/model-gallery.html?spin=0&${search}`);
  await expect(page.locator('canvas')).toBeVisible();
}
/** That this model is shown alone, also after a reload or from a shared link. */
async function showsAlone(page: Page, id: string, name: string) {
  await expect(page.locator('#model-name')).toHaveText(name);
  await expect(page).toHaveURL((url) => url.searchParams.get('only') === id);
}
/** That all of a kind are on show. */
const showsAll = (page: Page, kind: string) => expect(page).toHaveURL((url) => url.searchParams.get('kind') === kind);

const tab = (page: Page, name: string) => page.locator('#kinds a', { hasText: name });
const nameUnder = (page: Page, name: string) => page.locator('.model-name', { hasText: name });

/** Where a model is, by the name under it. */
async function spotOf(page: Page, name: string) {
  const box = (await nameUnder(page, name).boundingBox())!;
  return [box.x + box.width / 2, box.y - 20] as const;
}

// (The gallery is slow to open, so each test does with it all that belongs to one way through it.)
test('a player goes from the settings to a ship, on to the drone it launches, and back', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.click('#btn-settings');
  await page.click('#gallery-link');
  await nameUnder(page, 'Mire Leech').click();
  await showsAlone(page, 'mire_leech', 'Mire Leech');
  await page.locator('#ties a', { hasText: 'Limpet' }).click();
  await showsAlone(page, 'drone.limpet', 'Limpet');
  await expect(tab(page, 'Drones')).toHaveAttribute('aria-current', 'true');
  await page.goBack();
  await showsAlone(page, 'mire_leech', 'Mire Leech');
  await page.getByRole('link', { name: 'Back to the game' }).click();
  await expect(page).toHaveURL('/');
});

test('the strip and its link lead to another planet and to all planets', async ({ page }) => {
  await gallery(page, 'kind=ships');
  await tab(page, 'Planets').click();
  await nameUnder(page, 'Ice').first().click();
  await page.getByRole('navigation', { name: 'All planets' }).getByRole('link', { name: 'Ice variation 2' }).click();
  await showsAlone(page, 'body.ice.2', 'Ice');
  await page.click('#all');
  await showsAll(page, 'planets');
});

test('the buttons for how asteroids are seen are kept in the address', async ({ page }) => {
  await gallery(page, 'kind=asteroids');
  await page.getByRole('button', { name: 'Shot to pieces' }).click();
  await page.getByRole('button', { name: 'From above' }).click();
  await expect(page).toHaveURL(/kind=asteroids&view=top&worn/);
  await expect(page.getByRole('button', { pressed: true })).toHaveCount(2);
});

test('the arrow keys and Esc lead through a kind without the mouse', async ({ page }) => {
  await gallery(page, 'only=drone.limpet');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#model-name')).not.toHaveText('Limpet');
  await page.keyboard.press('ArrowLeft');
  await showsAlone(page, 'drone.limpet', 'Limpet');
  await page.keyboard.press('Escape');
  await showsAll(page, 'drones');
});

test('Alt and an arrow are left to the browser, as its way back', async ({ page }) => {
  await gallery(page, 'only=drone.limpet');
  await page.keyboard.press('Alt+ArrowRight');
  await page.keyboard.press('ArrowLeft'); // (which goes to another model, so that it shows if the first did anything)
  await showsAlone(page, 'drone.boarder', 'Boarder');
});

test('the keyboard goes on from the model that was opened, and from the one that was left', async ({ page }) => {
  await gallery(page, 'kind=drones');
  await nameUnder(page, 'Limpet').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#strip a', { hasText: 'Limpet' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(nameUnder(page, 'Limpet')).toBeFocused();
});

test('a click on the tab that is open adds nothing for Back to go through', async ({ page }) => {
  await gallery(page, 'kind=drones');
  const before = await page.evaluate(() => history.length);
  await tab(page, 'Drones').click();
  expect(await page.evaluate(() => history.length)).toBe(before);
});

test('the wheel moves the strip sideways', async ({ page }) => {
  await gallery(page, 'only=iron_swarm');
  await page.locator('#strip').hover();
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.locator('#strip').evaluate((strip) => strip.scrollLeft)).toBeGreaterThan(200);
});

test('the strip shows its models in small pictures', async ({ page }) => {
  await gallery(page, 'only=drone.limpet');
  await expect(page.locator('#strip img')).toHaveCount(5, { timeout: 30_000 });
});

/** What the middle of the stage shows, which is clear of all buttons. */
async function middleOfStage(page: Page): Promise<Buffer> {
  const { width, height } = page.viewportSize()!;
  return page.screenshot({ clip: { x: width / 2 - 100, y: height / 2 - 100, width: 200, height: 200 } });
}
/** The wreck, which nothing moves, once it is drawn. Gives what it looks like. */
async function wreckOnStage(page: Page): Promise<Buffer> {
  await page.goto('tools/model-gallery.html?spin=0&only=hazard.wreck');
  await expect(page.locator('canvas')).toBeVisible();
  const BLACK = 2000; // (bytes: more than a picture of nothing takes, and far less than one of the wreck)
  await expect.poll(async () => (await middleOfStage(page)).length).toBeGreaterThan(BLACK);
  return middleOfStage(page);
}

test('a model is drawn, and differently from above', async ({ page }) => {
  const tipped = await wreckOnStage(page);
  await page.getByRole('button', { name: 'From above' }).click();
  await expect.poll(async () => (await middleOfStage(page)).equals(tipped)).toBe(false);
});

test('models look as before once a GPU that was reset is back', async ({ page }) => {
  const before = await wreckOnStage(page);
  await page.evaluate(async () => {
    const canvas = document.querySelector('canvas')!,
      back = new Promise((done) => canvas.addEventListener('webglcontextrestored', done)),
      gone = new Promise((done) => canvas.addEventListener('webglcontextlost', done)),
      reset = canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
    reset.loseContext();
    await gone;
    setTimeout(() => reset.restoreContext());
    await back;
  });
  await expect.poll(async () => (await middleOfStage(page)).equals(before)).toBe(true);
});

test("no link in the strip has a label, which reports would take down with a player's name for a ship", async ({
  page,
}) => {
  await gallery(page, 'only=iron_swarm');
  await expect(page.locator('#strip a').first()).toHaveAccessibleName('Iron Swarm');
  await expect(page.locator('#strip [aria-label]')).toHaveCount(0);
});

for (const [width, height] of [
  [1024, 650],
  [667, 311],
  [756, 308],
]) {
  test(`a model with links on all sides fits at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await gallery(page, 'only=projectile.slug');
    expect(await layoutFaults(page)).toEqual([]);
  });
}

// (With saved tweaks, so that the note has a line under the ships.)
for (const [width, height] of [
  [1024, 650],
  [667, 311],
]) {
  test(`every ship's name is on screen, above the note, at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await savedBeforeLoad(page, { 'config/ships/talon_interceptor.json': { crew: 31 } });
    await gallery(page, 'kind=ships');
    await expect(page.locator('.model-name').last()).toHaveAttribute('style', /left/);
    const floor = (await page.locator('#note').boundingBox())!.y;
    const names = await page
      .locator('.model-name')
      .evaluateAll((all) => all.map((l) => ({ name: l.textContent, ...l.getBoundingClientRect().toJSON() })));
    expect(names.length).toBeGreaterThan(30);
    const outOfSight = names.filter((r) => r.left < 0 || r.right > width || r.top < 0 || r.bottom > floor);
    expect(outOfSight.map((r) => r.name)).toEqual([]);
  });
}

test('only the left button, without a drag, opens a model', async ({ page }) => {
  await gallery(page, 'kind=drones');
  const limpet = await spotOf(page, 'Limpet');
  await page.mouse.click(...limpet, { button: 'right' });
  await page.mouse.click(...limpet, { button: 'middle' });
  await page.mouse.move(limpet[0] - 40, limpet[1]);
  await page.mouse.down();
  await page.mouse.move(...limpet);
  await page.mouse.up();
  await page.mouse.down();
  await page.mouse.down({ button: 'right' });
  await page.mouse.up();
  await page.mouse.up({ button: 'right' });
  await expect(page.locator('#model-name')).toHaveCount(0);
  await page.mouse.click(...limpet);
  await showsAlone(page, 'drone.limpet', 'Limpet');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 667, height: 311 }, hasTouch: true, isMobile: true });

  test('only the first finger opens a model', async ({ page }) => {
    await gallery(page, 'kind=drones');
    const [x, y] = await spotOf(page, 'Limpet');
    const resting = { x: 5, y: 70, id: 1 }; // (beside the models, and lifted last, as the ids say)
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [resting] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [resting, { x, y, id: 0 }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.locator('#model-name')).toHaveCount(0);
    await page.touchscreen.tap(x, y);
    await showsAlone(page, 'drone.limpet', 'Limpet');
  });
});
