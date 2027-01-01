// What a player is shown of power-ups: a pointer to one out of view, and what is at work on each ship. The same pointers show the ships of a melee.
import { test, expect, openGame } from '../support/fixtures.ts';

test('a power-up out of view is pointed to, and one at work on a ship is named with its seconds left', async ({
  page,
}) => {
  await openGame(page);
  /** Both ships at rest side by side, `x` along, with a power-up all there at the middle of the arena's top half. */
  const place = (x: number) =>
    page.evaluate((x) => {
      const k = window.starMelee,
        w = k.world!;
      w.ships.forEach((s, i) => Object.assign(s, { x: x + i * 300, y: 700, vx: 0, vy: 0 }));
      Object.assign(w.powerUps[0], { x: 0, y: 700, vx: 0, vy: 0, presence: 1 });
      k.renderer.updateCamera(w, 0, true);
      k.tick(1 / 60);
    }, x);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 5 });
    k.world!.powerUpTimer = 0;
    k.tick(1 / 60);
  });
  const pointer = page.locator('#power-up-pointer');
  const name = await page.evaluate(() => window.starMelee.world!.powerUps[0].what.name);

  await place(1500);
  await expect(pointer).toBeVisible();
  await expect(pointer).toContainText(name);
  // Not over the pause menu.
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    window.starMelee.tick(1 / 60);
  });
  await expect(page.locator('#pause')).toBeVisible();
  await expect(pointer).toBeHidden();
  await page.keyboard.press('Escape');
  await place(1500);
  await expect(pointer).toBeVisible();
  const box = (await pointer.boundingBox())!,
    { width } = page.viewportSize()!;
  expect(box.x, 'at the left edge, and all on the screen').toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThan(width / 2);
  await place(-150 - 200);
  await expect(pointer).toBeHidden();

  const boosts = page.locator('#hud .boost');
  await expect(boosts.nth(0)).toBeHidden();
  await page.evaluate(() => {
    const k = window.starMelee,
      w = k.world!;
    w.ships[1].boost = { what: w.game.powerUps.kinds.find((x) => x.damageMultiplier)!, t: 3.5, duration: 6 };
    k.tick(1 / 60);
  });
  await expect(boosts.nth(1)).toHaveText('Double damage 4');
  await expect(boosts.nth(0)).toBeHidden();
  await page.evaluate(() => {
    for (let i = 0; i < 4 * 60; i++) window.starMelee.tick(1 / 60);
  });
  await expect(boosts.nth(1)).toBeHidden();
});

test("in a melee, a player's ship out of view is pointed to by name, in their colour, until it is in view", async ({
  page,
}) => {
  await openGame(page);
  /** Four ships, the second `y` up. */
  const place = (y: number) =>
    page.evaluate((y) => {
      const k = window.starMelee,
        w = k.world!;
      [
        [0, -850],
        [0, y],
        [100, -800],
        [300, 0],
      ].forEach(([x, y], i) => Object.assign(w.ships[i], { x, y, vx: 0, vy: 0 }));
      k.renderer.updateCamera(w, 0, true);
      k.tick(1 / 60);
    }, y);
  await page.evaluate(() => {
    const k = window.starMelee,
      { ships } = k.config;
    k.setRendering(false);
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 5 });
    k.newWorld(
      ships.slice(0, 4).map((ship, i) => ({ ship, human: !i })),
      5,
    );
    k.fightCrowd = [0, 1, 2, 3].map(() => ({ ...k.pair[0] }));
    k.beginPlaying();
  });
  const pointer = page.locator('#ship-pointer-1');
  await place(850);
  await expect(pointer).toBeVisible();
  await expect(pointer).toContainText('P2');
  await expect(page.locator('#ship-pointer-0')).toBeHidden();
  await place(-500);
  await expect(pointer).toBeHidden();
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
      /** Point to a power-up all the way round, and say where the pointer is wrong. `there`: what it has to be clear of. `everySide`: it must get to each edge somewhere. */
      const sweep = (there: string[], everySide = false) =>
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
            for (const name of ['Shield', 'Double damage'])
              for (let turn = 0; turn < 360; turn += 5) {
                const a = (turn / 180) * Math.PI;
                Object.assign(r.view, { x: 0, y: 0, h: 700 });
                w.powerUps[0] = {
                  x: 1340 * Math.cos(a),
                  y: 1340 * Math.sin(a),
                  r: 10,
                  what: what.find((q) => q.name === name)!,
                } as (typeof w.powerUps)[0];
                k.hud.updatePointers();
                const b = pointer.getBoundingClientRect(),
                  gaps = Object.entries({
                    left: b.left,
                    right: innerWidth - b.right,
                    top: b.top,
                    bottom: innerHeight - b.bottom,
                  });
                const over = boxes
                  .map(
                    ([s, q]) =>
                      [
                        s,
                        q ? Math.max(q.left - b.right, b.left - q.right, q.top - b.bottom, b.top - q.bottom) : Infinity,
                      ] as const,
                  )
                  .sort((p, q) => p[1] - q[1])[0];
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
              ...['left', 'right', 'top', 'bottom']
                .filter((s) => everySide && !sides.has(s))
                .map((s) => `never at the ${s}`),
            ];
          },
          [there, everySide] as const,
        );
      const always = ['#hud .p0', '#hud .p1', '#sound-toggle', '#fps'],
        flying = [...always, ...(phone ? ['#touch-pause'] : [])];
      /** A fight of `n` ships, player 1's flown from here, with a power-up at work on each. */
      const fight = (n: number, practice = false) =>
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
            k.fightCrowd = n > 2 ? Array.from({ length: n }, () => ({ ...k.pair[0] })) : null;
            k.beginPlaying();
            for (const s of k.world!.ships) s.boost = { what: k.config.game.powerUps.kinds[1], t: 9, duration: 9 };
            k.tick(1 / 60);
            k.tick(1 / 60);
          },
          [n, practice] as const,
        );

      await page.evaluate(() => {
        const k = window.starMelee;
        k.setRendering(false);
        k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, false], seed: 5 });
        k.tick(1 / 60);
      });
      expect(await sweep(flying, true), 'a duel').toEqual([]);
      await page.evaluate(() => {
        window.starMelee.toast('The other player is back.');
      });
      expect(await sweep([...flying, '#toast']), 'a message').toEqual([]);
      await fight(4);
      expect(await sweep([...flying, '#hud .p2', '#hud .p3']), 'a melee').toEqual([]);
      await fight(2, true);
      expect(await sweep([...flying, '#practice-bar']), 'the practice range').toEqual([]);

      // A replay, and the settings opened from it.
      await fight(2);
      await page.evaluate(() => {
        const k = window.starMelee;
        k.world!.damageShip(k.world!.ships[1], 9999);
        for (let i = 0; i < 60 * 20 && k.state !== 'over'; i++) k.tick(1 / 60);
        k.rewatch.watch();
        for (let i = 0; i < 5; i++) k.tick(1 / 60);
      });
      expect(await sweep([...always, '#replay > [data-keep-clear]', '#btn-settings']), 'a replay').toEqual([]);
      await page.locator('#btn-settings').click();
      await expect(page.locator('#btn-settings-close')).toBeVisible();
      await expect(page.locator('#power-up-pointer')).toHaveCount(0);
    });
  });
