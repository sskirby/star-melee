// The kit that /verify checks are written with (tools/pictures/verify-kit.ts): it plays with real keys and takes pictures.
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { gameState, noReflections } from './fixtures.ts';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openKit } from '../../tools/pictures/verify-kit.ts';
import { plainPictures } from './fakes/painter.ts';

// Small: software GL pays per pixel.
const context = { viewport: { width: 320, height: 200 } };
const match = { ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, true], seed: 5 };

/** A JPEG's width and height, from its frame header. */
function jpegSize(jpg: Buffer): { width: number; height: number } {
  let i = 2;
  while (jpg[i + 1] < 0xc0 || jpg[i + 1] > 0xc2) i += 2 + jpg.readUInt16BE(i + 2);
  return { width: jpg.readUInt16BE(i + 7), height: jpg.readUInt16BE(i + 5) };
}

/** The fight behind the menu, and the first two ships there are. */
const demoFight = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    return {
      state: k.state,
      seed: k.world!.seed,
      ships: k.world!.ships.map((s) => s.cfg.id),
      first: k.config.ships.slice(0, 2).map((s) => s.id),
    };
  });

const shotsInTheAir = (page: Page) => page.evaluate(() => window.starMelee.world!.projectiles.length);

/** How far the fight has got, and how it is looked at. */
const fightAndView = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      { x, y, h } = k.renderer.view;
    return {
      time: k.world!.time,
      energy: k.world!.ships[0].energy,
      view: { x, y, h },
      scale: k.renderer.gl.getPixelRatio(),
    };
  });

/** Put both ships far from where the camera is, and blow up the first where it now is. */
const blowUpFarFromTheCamera = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.world!.ships.forEach((s, i) => Object.assign(s, { x: 900 + 300 * i, y: 600, vx: 0, vy: 0 }));
    k.renderer.explosions.ship(
      { x: 900, y: 600 },
      50,
      '#ffffff',
      k.renderer.shipView(k.world!.ships[0].id)!.obj.clone(),
    );
  });

const debrisFlying = (page: Page) => page.evaluate(() => window.starMelee.renderer.explosions.debris.length);

/** How far the camera still is from where it is heading. */
const cameraStillToGo = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      was = { ...k.renderer.view };
    k.renderer.updateCamera(k.world, 'at once');
    const to = { ...k.renderer.view };
    Object.assign(k.renderer.view, was);
    return Math.hypot(to.x - was.x, to.y - was.y);
  });

const pauseMask = (page: Page) =>
  page.evaluate(() => document.querySelector<HTMLElement>('.veil:has(+ #pause)')!.style.maskImage);

/** Note the dimming's mask each time it changes from here on, and return a reader of those noted. */
async function noteMasks(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const seen: string[] = [],
      veil = document.querySelector<HTMLElement>('.veil:has(+ #pause)')!;
    new MutationObserver(() => seen.push(veil.style.maskImage)).observe(veil, { attributes: true });
    (window as unknown as { masks: string[] }).masks = seen;
  });
  return () => page.evaluate(() => (window as unknown as { masks: string[] }).masks);
}

/** Where the camera looks, which way the first ship points, and how fast the second moves sideways. */
const viewAndShips = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      { x, y } = k.renderer.view;
    return { x, y, angle: k.world!.ships[0].angle, vx: k.world!.ships[1].vx };
  });

/** Is a match on, how many textures are still being made, and how strongly does each picture of the sky show? */
const skyOfTheMatch = (page: Page) =>
  page.evaluate(() => {
    const r = window.starMelee.renderer;
    return {
      state: window.starMelee.state,
      pending: r.texturesPending,
      pictures: [r.sky!.picture, ...r.sky!.galaxies].map((m) => m.material.opacity),
    };
  });

/** The page throws an error that nothing catches. */
const throwInThePage = (page: Page) =>
  Promise.all([
    page.waitForEvent('pageerror'),
    page.evaluate(() => {
      setTimeout(() => {
        throw new Error('boom');
      });
    }),
  ]);

/** What closing fails with ('' if it closes without a complaint). */
const complaintOnClosing = (kit: { close: () => Promise<unknown> }) =>
  kit.close().then(
    () => '',
    (err: Error) => err.message,
  );

// One test, as opening the game takes most of the time, and CI deals tests out to different machines.
test('playing: keys, time, stills, close-ups, placed ships and errors', async ({ baseURL }) => {
  const out = await mkdtemp(path.join(tmpdir(), 'verify-kit-')),
    v = await openKit({
      url: baseURL,
      out,
      asAPlayer: false /* e2e/pages/as-a-player.spec.ts does */,
      setUp: async (page) => {
        await plainPictures(page);
        await noReflections(page);
      },
      context,
    });
  let closed = false;
  try {
    await test.step('the menu shows the same demo fight every time, and a tapped key fires', async () => {
      const demo = await demoFight(v.page);
      expect(demo).toMatchObject({ state: 'menu', seed: 1, ships: demo.first });
      await v.startMatch(match);
      await v.press('KeyF');
      expect(await shotsInTheAir(v.page)).toBeGreaterThan(0);
    });

    await test.step('time moves only while playing, with the keys held, and stills change nothing', async () => {
      await v.startMatch(match);
      const start = await fightAndView(v.page);
      expect(start.time).toBe(0);

      await v.play(0.5, ['KeyF']);
      const fired = await fightAndView(v.page);
      expect(fired.time).toBeCloseTo(0.5, 1);
      expect(fired.energy).toBeLessThan(start.energy);

      await v.still('whole');
      await v.still('close', { closeUp: { ship: 0, height: 300 } });
      expect(await fightAndView(v.page)).toEqual(fired);
      // Sharp: two pixels to a page pixel.
      expect(jpegSize(await readFile(path.join(out, 'whole.jpg')))).toEqual({ width: 640, height: 400 });
      expect((await readFile(path.join(out, 'close.jpg'))).equals(await readFile(path.join(out, 'whole.jpg')))).toBe(
        false,
      );

      await v.press('Escape');
      expect(await gameState(v.page)).toBe('paused');
    });

    await test.step('the camera and explosions keep up through play that is not drawn', async () => {
      await v.startMatch(match);
      await blowUpFarFromTheCamera(v.page);
      await v.play(0.1);
      expect(await debrisFlying(v.page)).toBeGreaterThan(0);
      await v.play(4.9);
      // Where drawing every frame would have taken it: all the way to the ships, at the speed it is limited to.
      expect(await cameraStillToGo(v.page)).toBeLessThan(40);
      await v.play(5);
      expect(await debrisFlying(v.page)).toBe(0);
    });

    await test.step('a close-up of a paused game has the clear circle on the ship', async () => {
      await v.startMatch(match);
      await v.press('Escape');
      // (The still puts the mask back afterwards.)
      const masks = await noteMasks(v.page);
      const before = await pauseMask(v.page);
      await v.still('paused', { closeUp: { ship: 0, height: 300 } });
      expect((await masks())[0]).toContain('at 160px 100px'); // the middle of the window
      expect(await pauseMask(v.page)).toBe(before);
    });

    await test.step('placed ships are in the middle of the picture', async () => {
      await v.startMatch(match);
      await v.place({ x: 800, y: 500, angle: 90 }, { x: 1200, y: 500 });
      const at = await viewAndShips(v.page);
      // Between them, a little towards the bigger ship.
      expect(Math.abs(at.x - 1000)).toBeLessThan(50);
      expect(at.y).toBeCloseTo(500, 0);
      expect(at.angle).toBeCloseTo(Math.PI / 2);
      expect(at.vx).toBe(0);
    });

    await test.step('a match started by clicking has its own sky in the next still, not a black one', async () => {
      await v.page.evaluate(() => window.starMelee.showMenu());
      await v.page.getByRole('button', { name: /^Fight/ }).click();
      await v.still('sky');
      const sky = await skyOfTheMatch(v.page);
      expect(sky).toMatchObject({ state: 'playing', pending: 0 });
      for (const opacity of sky.pictures) expect(opacity).toBeGreaterThan(0.1);
    });

    // (Last, as it closes the page they share.)
    await test.step('closing fails if the page reported an error, and that one is all there was', async () => {
      await throwInThePage(v.page);
      const failed = await complaintOnClosing(v);
      closed = true;
      expect(failed).toBe('the page reported errors:\nboom');
    });
  } finally {
    await rm(out, { recursive: true, force: true });
    if (!closed) await v.close().catch((err) => console.error(err)); // (a step has failed, and its own error is the one to show)
  }
});

test('the game is first played as a player does, but not the one from before a change', async ({ baseURL }) => {
  const out = await mkdtemp(path.join(tmpdir(), 'verify-kit-'));
  /** What openKit says of a game that isn't there. */
  const said = () =>
    openKit({
      url: `${baseURL}no/game/here/`,
      out,
      setUp: async (page) => {
        await page.context().browser()!.close();
        throw new Error('went on');
      },
    }).then(
      () => 'fine',
      (e: Error) => e.message,
    );
  const side = process.env.VERIFY_SIDE;
  try {
    delete process.env.VERIFY_SIDE;
    expect(await said()).toMatch(
      /^Played as a player does, the game went wrong:\n.*no\/game\/here\/\?quality=low answered 404/s,
    );
    process.env.VERIFY_SIDE = 'before';
    expect(await said()).toBe('went on');
  } finally {
    delete process.env.VERIFY_SIDE;
    if (side !== undefined) process.env.VERIFY_SIDE = side;
    await rm(out, { recursive: true, force: true });
  }
});
