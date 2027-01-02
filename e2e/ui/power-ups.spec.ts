// What a player is shown of power-ups: a pointer to one out of view, and what is at work on each ship. The same pointers show the ships of a melee.
import { test, expect, openGame, press, startCrowd, startDuel, stopDrawing, tick } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';

/** A duel of two players, in which the first power-up is there at once. */
const startWithAPowerUp = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 5 });
    k.world!.powerUpTimer = 0;
    k.tick(1 / 60);
  });

/** Double damage is at work on the second ship, for 3.5 s more. */
const giveDoubleDamage = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      w = k.world!;
    w.ships[1].boost = { what: w.game.powerUps.kinds.find((x) => x.damageMultiplier)!, t: 3.5, duration: 6 };
    k.tick(1 / 60);
  });

/** Both ships at rest side by side, `x` along, with a power-up all there at the middle of the arena's top half. */
const placeBesideThePowerUp = (page: Page, x: number) =>
  page.evaluate((x) => {
    const k = window.starMelee,
      w = k.world!;
    w.ships.forEach((s, i) => Object.assign(s, { x: x + i * 300, y: 700, vx: 0, vy: 0 }));
    Object.assign(w.powerUps[0], { x: 0, y: 700, vx: 0, vy: 0, presence: 1 });
    k.renderer.updateCamera(w, 'at once');
    k.tick(1 / 60);
  }, x);

test('a power-up out of view is pointed to, and one at work on a ship is named with its seconds left', async ({
  page,
}) => {
  await openGame(page);
  await startWithAPowerUp(page);
  const pointer = page.locator('#power-up-pointer');
  const name = await page.evaluate(() => window.starMelee.world!.powerUps[0].what.name);

  await placeBesideThePowerUp(page, 1500);
  await expect(pointer).toBeVisible();
  await expect(pointer).toContainText(name);
  // Not over the pause menu.
  await press(page, 'Escape');
  await expect(page.locator('#pause')).toBeVisible();
  await expect(pointer).toBeHidden();
  await page.keyboard.press('Escape');
  await placeBesideThePowerUp(page, 1500);
  await expect(pointer).toBeVisible();
  const box = (await pointer.boundingBox())!,
    { width } = page.viewportSize()!;
  expect(box.x, 'at the left edge, and all on the screen').toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThan(width / 2);
  await placeBesideThePowerUp(page, -150 - 200);
  await expect(pointer).toBeHidden();

  const boosts = page.locator('#hud .boost');
  await expect(boosts.nth(0)).toBeHidden();
  await giveDoubleDamage(page);
  await expect(boosts.nth(1)).toHaveText('Double damage 4');
  await expect(boosts.nth(0)).toBeHidden();
  await tick(page, 4 * 60);
  await expect(boosts.nth(1)).toBeHidden();
});

/** Four ships, the second `y` up. */
const placeFourShips = (page: Page, y: number) =>
  page.evaluate((y) => {
    const k = window.starMelee,
      w = k.world!;
    [
      [0, -850],
      [0, y],
      [100, -800],
      [300, 0],
    ].forEach(([x, y], i) => Object.assign(w.ships[i], { x, y, vx: 0, vy: 0 }));
    k.renderer.updateCamera(w, 'at once');
    k.tick(1 / 60);
  }, y);

test("in a melee, a player's ship out of view is pointed to by name, in their colour, until it is in view", async ({
  page,
}) => {
  await openGame(page);
  await stopDrawing(page);
  await startDuel(page, { ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 5, frames: 0 });
  await startCrowd(page, 4);
  const pointer = page.locator('#ship-pointer-1');
  await placeFourShips(page, 850);
  await expect(pointer).toBeVisible();
  await expect(pointer).toContainText('P2');
  await expect(page.locator('#ship-pointer-0')).toBeHidden();
  await placeFourShips(page, -500);
  await expect(pointer).toBeHidden();
});

/**
 * Point to a power-up all the way round, and say where the pointer is wrong. `there`: what it has to be clear of.
 * `everySide`: it must get to each edge somewhere.
 */
const sweepPointer = (page: Page, there: string[], everySide = false) =>
  page.evaluate(
    ([there, everySide]) => {
      const k = window.starMelee,
        w = k.world!,
        r = k.renderer,
        pointer = document.getElementById('power-up-pointer')!;
      const what = w.game.powerUps.kinds,
        was = w.powerUps.splice(0),
        wrong: string[] = [],
        sides = new Set<string>();
      document.getElementById('fps')!.textContent = '60 fps'; // (it is empty until it has counted for a while)
      const boxes = there.map((s) => [s, document.querySelector(s)?.getBoundingClientRect()] as const);
      for (const [s, box] of boxes) if (!box?.width) wrong.push(`no ${s}`);
      const pointAt = (name: string, turn: number) => {
        const a = (turn / 180) * Math.PI;
        Object.assign(r.view, { x: 0, y: 0, h: 700 });
        w.powerUps[0] = {
          x: 1340 * Math.cos(a),
          y: 1340 * Math.sin(a),
          r: 10,
          what: what.find((q) => q.name === name)!,
        } as (typeof w.powerUps)[0];
        k.hud.updatePointers();
      };
      const gapsToTheEdges = (b: DOMRect) =>
        Object.entries({ left: b.left, right: innerWidth - b.right, top: b.top, bottom: innerHeight - b.bottom });
      /** Which of the boxes is closest to this one, and how far apart they are. */
      const nearestTo = (b: DOMRect) =>
        boxes
          .map(
            ([s, q]) =>
              [
                s,
                q ? Math.max(q.left - b.right, b.left - q.right, q.top - b.bottom, b.top - q.bottom) : Infinity,
              ] as const,
          )
          .sort((p, q) => p[1] - q[1])[0];
      for (const name of ['Shield', 'Double damage'])
        for (let turn = 0; turn < 360; turn += 5) {
          pointAt(name, turn);
          const b = pointer.getBoundingClientRect(),
            gaps = gapsToTheEdges(b),
            over = nearestTo(b);
          const edge = Math.min(...gaps.map(([, gap]) => gap));
          for (const [side, gap] of gaps) if (gap < 11) sides.add(side);
          if (
            pointer.hidden ||
            pointer.textContent !== `${name}➤` ||
            edge < 9 ||
            over[1] < 3 ||
            (edge > 11 && over[1] > 6)
          )
            wrong.push(`${name} at ${turn}: ${edge} from the edge, ${over[1]} from ${over[0]}`);
        }
      w.powerUps.splice(0, 1, ...was);
      return [
        ...wrong,
        ...['left', 'right', 'top', 'bottom'].filter((s) => everySide && !sides.has(s)).map((s) => `never at the ${s}`),
      ];
    },
    [there, everySide] as const,
  );

/** A fight of `n` ships, player 1's flown from here, with a power-up at work on each. */
const startBoostedFight = (page: Page, n: number, practice = false) =>
  page.evaluate(
    ([n, practice]) => {
      const k = window.starMelee,
        { ships } = k.config;
      k.toastText = null;
      k.enter(practice ? k.practice : k.duel);
      k.newWorld(
        ships.slice(0, n).map((ship, i) => ({ ship, human: !i })),
        5,
        { practice },
      );
      k.flyers = { ...k.flyers, crowd: n > 2 ? Array.from({ length: n }, () => ({ ...k.pair[0] })) : null };
      k.beginPlaying();
      for (const s of k.world!.ships) s.boost = { what: k.config.game.powerUps.kinds[1], t: 9, duration: 9 };
      k.tick(1 / 60);
      k.tick(1 / 60);
    },
    [n, practice] as const,
  );

/** The fight is won, and five frames of it are watched again. */
const winAndWatchAgain = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.world!.damageShip(k.world!.ships[1], 9999);
    for (let i = 0; i < 60 * 20 && k.state !== 'over'; i++) k.tick(1 / 60);
    k.rewatch.watch();
    for (let i = 0; i < 5; i++) k.tick(1 / 60);
  });

for (const [where, phone, viewport] of [
  ['a computer', false, { width: 1280, height: 720 }],
  ['a phone', true, { width: 667, height: 375 }],
] as const)
  test.describe(`on ${where}`, () => {
    test.use({ hasTouch: phone, isMobile: phone, viewport });

    test('the pointer to a power-up is at the edge of the screen, or up against what is there, all the way round, in every kind of fight', async ({
      page,
    }) => {
      await openGame(page, { query: '?fps' });
      const sweep = (there: string[], everySide = false) => sweepPointer(page, there, everySide);
      const always = ['#hud .p0', '#hud .p1', '#sound-toggle', '#fps'],
        flying = [...always, ...(phone ? ['#touch-pause'] : [])];

      await startDuel(page, { ships: ['red_marlin', 'bastion_carrier'], seed: 5 });
      expect(await sweep(flying, true), 'a duel').toEqual([]);
      await page.evaluate(() => {
        window.starMelee.toast('The other player is back.');
      });
      expect(await sweep([...flying, '#toast']), 'a message').toEqual([]);
      await startBoostedFight(page, 4);
      expect(await sweep([...flying, '#hud .p2', '#hud .p3']), 'a melee').toEqual([]);
      await startBoostedFight(page, 2, true);
      expect(await sweep([...flying, '#practice-bar']), 'the practice range').toEqual([]);

      // A replay, and the settings opened from it.
      await startBoostedFight(page, 2);
      await winAndWatchAgain(page);
      expect(await sweep([...always, '#replay > [data-keep-clear]', '#btn-settings']), 'a replay').toEqual([]);
      await page.locator('#btn-settings').click();
      await expect(page.locator('#btn-settings-close')).toBeVisible();
      await expect(page.locator('#power-up-pointer')).toHaveCount(0);
    });
  });
