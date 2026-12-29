// What the HUD shows of what changes every frame (src/hud.ts): which way its arrows point, its colours and its bars.
// Where the pointers go: e2e/power-ups.spec.ts. By touch: e2e/touch.spec.ts.
import { test, expect, noPixels, openGame } from './fixtures.ts';
import type { Page } from '@playwright/test';

/** A duel that stands still, with no rocks and nothing drawn. */
async function still(page: Page) {
  await noPixels(page);
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee, { game } = k.config;
    k.setRendering(false);
    k.config.game = { ...game, asteroids: { ...game.asteroids, count: [0, 0] } };
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 5 });
  });
}

/** One player who protects a ship, and a rock `away` from it that will hit it. The view is on that ship, or far to the left of it. */
const protecting = (page: Page, away: number, inView: boolean) => page.evaluate(([away, inView]) => {
  const k = window.kirbyMelee, { missions, ships } = k.config, spec = missions.wards, look = ships.find((s) => s.id === spec.ship)!;
  k.newWorld([{ ship: ships[0], side: 0 }], 4, { holdOut: { side: 0, seconds: 60, toTheEnd: true }, ward: { side: 0, spec: { ...spec, rocks: { ...spec.rocks, first: 99 } }, look } });
  const w = k.world!, [e] = w.wards, out = w.arena.bearing(w.centralBody, e);
  w.spawnAsteroid({ ...w.arena.pointFrom(e, out, away), vx: -Math.cos(out) * 200, vy: -Math.sin(out) * 200, r: 30 });
  k.render();
  k.setRendering(true); // (the marks go by what is drawn)
  k.tick(1 / 60);
  k.setRendering(false);
  Object.assign(k.renderer.view, inView ? { x: e.x, y: e.y, h: 400 } : { x: e.x - 2000, y: e.y, h: 400 });
  k.hud.update();
  return out;
}, [away, inView] as const);

test('the arrow of a pointer shows the way to what is out of view, all round', async ({ page }) => {
  await still(page);
  const ways = await page.evaluate(() => {
    const k = window.kirbyMelee, w = k.world!, what = w.game.powerUps.kinds[0];
    return [0, 90, 180, 270].map((turn) => {
      const a = turn / 180 * Math.PI;
      Object.assign(k.renderer.view, { x: 0, y: 0, h: 700 });
      w.powerUps[0] = { x: 1340 * Math.cos(a), y: 1340 * Math.sin(a), r: 10, what } as typeof w.powerUps[0];
      k.hud.updatePointers();
      const { a: right, b: down } = new DOMMatrix(document.querySelector<HTMLElement>('#power-up-pointer .arrow')!.style.transform);
      return `${Math.round(right)} right, ${Math.round(down)} down`.replaceAll('-0', '0');
    });
  });
  expect(ways).toEqual(['1 right, 0 down', '0 right, -1 down', '-1 right, 0 down', '0 right, 1 down']);
});

test('a pointer has the colour of the power-up that it points to', async ({ page }) => {
  await still(page);
  const [pointers, kinds] = await page.evaluate(() => {
    const k = window.kirbyMelee, w = k.world!, kinds = w.game.powerUps.kinds.slice(0, 2), el = document.getElementById('power-up-pointer')!, probe = document.createElement('i');
    Object.assign(k.renderer.view, { x: 0, y: 0, h: 700 });
    return [kinds.map((what) => {
      w.powerUps[0] = { x: 1340, y: 0, r: 10, what } as typeof w.powerUps[0];
      k.hud.updatePointers();
      return el.style.color;
    }), kinds.map(({ color }) => { probe.style.color = color; return probe.style.color; })];
  });
  expect(pointers).toEqual(kinds);
});

test('a ship to protect is pointed to while it is out of view', async ({ page }) => {
  await still(page);
  await protecting(page, 1200, false);
  await expect(page.locator('#ward-pointer')).toBeVisible();
  await expect(page.locator('#ward-pointer')).toHaveText('Ship to protect➤');
  await protecting(page, 1200, true);
  await expect(page.locator('#ward-pointer')).toBeHidden();
});

test('the arrow of a rock out of view points the way that the rock flies', async ({ page }) => {
  await still(page);
  const out = await protecting(page, 600, true);
  const turn = await page.locator('#rock-marks > :not([hidden]) span').first().evaluate((el) => { const m = new DOMMatrix(el.style.transform.replace(/translate\([^)]*\)/, '')); return [m.a, m.b]; });
  expect(turn[0]).toBeCloseTo(-Math.cos(out), 1);
  expect(turn[1]).toBeCloseTo(Math.sin(out), 1); // (down on the page is less in the arena)
});

test('the mark of a rock gets redder as the rock comes closer', async ({ page }) => {
  await still(page);
  const green = async (away: number) => {
    await protecting(page, away, true);
    return page.locator('#rock-marks > :not([hidden])').first().evaluate((el) => Number(el.style.color.match(/\d+/g)![1]));
  };
  expect(await green(300)).toBeLessThan(await green(900));
});

test('the energy bar shows what the player has used, before the host has said so', async ({ page }) => {
  await still(page);
  const filled = await page.evaluate(() => {
    const k = window.kirbyMelee, w = k.world!, [s, ...rest] = w.ships;
    s.energy = 9;
    // (As a guest's screen does, which plays ahead of the host: src/foresight.ts.)
    Object.defineProperty(k, 'shown', { configurable: true, value: Object.create(w, { ships: { value: [Object.create(s, { energy: { value: 4 } }), ...rest] } }) });
    k.hud.update();
    return parseFloat(document.querySelector<HTMLElement>('#hud .p0 .energy .fill')!.style.width) / 100 * s.cfg.energy.max;
  });
  expect(filled).toBeCloseTo(4, 2);
  await expect(page.locator('#hud .p0 .energy .label')).toHaveText('Energy 4');
});

test('the line of a power-up at work has its colour', async ({ page }) => {
  await still(page);
  const [line, color] = await page.evaluate(() => {
    const k = window.kirbyMelee, w = k.world!, what = w.game.powerUps.kinds[1], probe = document.createElement('i');
    w.ships[0].boost = { what, t: 3, duration: 6 };
    k.hud.update();
    probe.style.color = what.color;
    return [document.querySelector<HTMLElement>('#hud .p0 .boost')!.style.color, probe.style.color];
  });
  expect(line).toBe(color);
});

test('a player\'s box fades while a ship is behind it', async ({ page }) => {
  await still(page);
  const faded = () => page.evaluate(() => [...document.querySelectorAll('#hud [data-panel]')].map((p) => p.hasAttribute('data-behind')));
  /** Draw a frame with the first ship at this place on the screen and the other in the middle. */
  const at = (x: number, y: number) => page.evaluate(([x, y]) => {
    const k = window.kirbyMelee, [s, other] = k.world!.ships, view = { x: 0, y: 0, h: 700 }, scale = view.h / innerHeight;
    Object.assign(s, { x: (x - innerWidth / 2) * scale, y: (innerHeight / 2 - y) * scale });
    Object.assign(other, { x: 0, y: -150 });
    k.render();
    k.setRendering(true); // (a box fades by where the ships are drawn)
    k.tick(0);
    k.setRendering(false);
    Object.assign(k.renderer.view, view);
    k.hud.update();
  }, [x, y] as const);
  await at(100, 40);
  expect(await faded()).toEqual([true, false]);
  await at(400, 300);
  expect(await faded()).toEqual([false, false]);
});

test('the crew bar of a ship that is nearly lost is marked low', async ({ page }) => {
  await still(page);
  const low = await page.evaluate(() => {
    const k = window.kirbyMelee, [s] = k.world!.ships;
    return [s.cfg.crew, 1].map((crew) => {
      s.crew = crew;
      k.hud.update();
      return document.querySelector('#hud .p0 .crew')!.hasAttribute('data-low');
    });
  });
  expect(low).toEqual([false, true]);
});

test('the crew that a hit took stay on the bar, pale, for a moment', async ({ page }) => {
  await still(page);
  const widths = () => page.evaluate(() => ['.fill', '.lost'].map((part) => document.querySelector(`#hud .p0 .crew ${part}`)!.getBoundingClientRect().width));
  const hit = (share: number) => page.evaluate((share) => {
    const k = window.kirbyMelee, [s] = k.world!.ships;
    s.crew = Math.round(s.cfg.crew * share);
    k.hud.update();
  }, share);
  await hit(1);
  await expect.poll(async () => (await widths())[1]).toBeGreaterThan(200);
  const [, full] = await widths();
  await hit(0.5);
  await expect.poll(async () => (await widths())[0]).toBeLessThan(full * 0.6);
  expect((await widths())[1]).toBeGreaterThan(full * 0.9);
  await expect.poll(async () => (await widths())[1]).toBeLessThan(full * 0.6);
});
