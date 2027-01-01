// A local match from the picker to its result, and what a browser does with the keys, the mouse and the
// focus on the way. (The rest of the flow: integration/match/match-flow.test.ts.)
import { test, expect, noPixels, openGame, tickUntil } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';

test.use({ viewport: { width: 1400, height: 900 } });

// State checks only: nothing is drawn.
const tick = (page: Page, n = 1) =>
  page.evaluate((n) => {
    const k = window.starMelee;
    k.setRendering(false);
    for (let i = 0; i < n; i++) k.tick(1 / 60);
  }, n);
const press = async (page: Page, key: string) => {
  await page.keyboard.press(key);
  await tick(page);
};
const state = (page: Page) => page.evaluate(() => window.starMelee.state);
const humans = (page: Page) => page.evaluate(() => window.starMelee.picks.map((p) => p.human));
const teams = (page: Page) => page.evaluate(() => window.starMelee.picks.map((p) => p.team.join()));
const column = (page: Page, i: number) => page.locator('#players .player').nth(i);
const clickPilot = async (page: Page, i: number, name: 'Human' | 'Computer') => {
  await column(page, i).getByRole('button', { name }).click();
  await tick(page);
};
/** Destroy player i's ship and play on until the duel is called. */
const destroy = async (page: Page, i: number) => {
  await page.evaluate((i) => {
    const w = window.starMelee.world!;
    w.damageShip(w.ships[i], 999);
  }, i);
  await tick(page, 200);
};

test('Space does not press Computer again after a click on it', async ({ page }) => {
  await openGame(page);
  await clickPilot(page, 1, 'Human');
  await clickPilot(page, 1, 'Computer');
  await press(page, 'Quote');
  await press(page, 'Space');
  expect(await humans(page)).toEqual([true, true]);
  expect(await state(page)).toBe('menu');
});

test('Enter starts the match as it is shown, without pressing the last button clicked again', async ({ page }) => {
  await openGame(page);
  await clickPilot(page, 1, 'Human');
  await clickPilot(page, 1, 'Computer');
  await press(page, 'Quote'); // back to human by key
  expect(await humans(page)).toEqual([true, true]);
  await press(page, 'Enter');
  expect(await state(page)).toBe('playing');
  expect(await humans(page)).toEqual([true, true]);

  await page.evaluate(() => {
    window.starMelee.showMenu();
    window.starMelee.setMode('melee');
  });
  for (const name of ['New', 'Raise budget', 'Lower budget']) {
    const before = await teams(page);
    await column(page, 0).getByRole('button', { name, exact: true }).click();
    const shown = await teams(page);
    expect(shown[0], name).not.toBe(before[0]);
    await press(page, 'Enter');
    expect(await state(page), name).toBe('playing');
    expect(await teams(page), name).toEqual(shown);
    await page.evaluate(() => window.starMelee.showMenu());
  }
});

test("practising: Target, Fight!, another ship by its button, and the fire keys stay the ship's", async ({ page }) => {
  await openGame(page);
  await column(page, 1).getByRole('button', { name: 'Target' }).click();
  await page.locator('#btn-fight').click();
  await tick(page);
  expect(await state(page)).toBe('playing');
  const flown = () => page.evaluate(() => window.starMelee.world!.ships[0].cfg.id);
  const first = await flown();
  await page.locator('#btn-ship-next').click();
  const second = await flown();
  expect(second).not.toBe(first);
  await press(page, 'Space');
  await press(page, 'Enter');
  expect(await flown(), 'the button has no focus').toBe(second);
  await page.locator('#btn-ship-before').click();
  expect(await flown()).toBe(first);
  await press(page, 'Escape');
  await page.locator('#btn-quit').click();
  expect(await state(page)).toBe('menu');
});

test('Enter and the buttons start a match, a rematch, and go back to the picker', async ({ page }) => {
  await openGame(page);
  const enter = () => press(page, 'Enter'),
    click = (id: string) => () => page.locator(id).click();
  for (const [fight, rematch, menu] of [
    [enter, enter, () => press(page, 'Escape')],
    [click('#btn-fight'), click('#btn-rematch'), click('#btn-menu')],
  ]) {
    await fight();
    expect(await state(page)).toBe('playing');
    await destroy(page, 1);
    expect(await state(page)).toBe('over');
    await rematch();
    expect(await state(page)).toBe('playing');
    expect(await page.evaluate(() => window.starMelee.world!.ships.every((s) => s.alive))).toBe(true);
    await destroy(page, 1);
    await menu();
    expect(await state(page)).toBe('menu');
    await expect(page.locator('#menu')).toBeVisible();
  }
});

/** What has the focus: a button's id or else its words, or BODY for nothing. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement!;
    return el === document.body ? 'BODY' : el.id || el.textContent;
  });
/** Press Tab until the button with this id has the focus. */
const tabTo = async (page: Page, id: string) => {
  for (let i = 0; i < 40; i++) {
    if ((await focused(page)) === id) return;
    await press(page, 'Tab');
  }
  throw new Error(`Tab never reached #${id}`);
};

test('a melee between two teams goes from the picker to the result, whose score goes on through a rematch', async ({
  page,
}) => {
  await openGame(page);
  await page.locator('[data-mode="melee"]').click(); // (its options, as it is on already)
  await page.locator('[data-sides="teams"]').click();
  await page.locator('#hazard-level').getByRole('button', { name: 'High' }).click();
  await page.locator('#btn-fight').click();
  expect(await page.evaluate(() => window.starMelee.arena.hazards)).toBe('high');
  /** Destroy the ships of the orange team until there are no more. */
  const win = () =>
    page.evaluate(() => {
      const k = window.starMelee;
      k.setRendering(false);
      for (let i = 0; i < 3000 && k.state === 'playing'; i++) {
        for (const s of k.world!.ships) {
          if (s.side === 1) {
            s.invuln = 0;
            k.world!.damageShip(s, 9999);
          } else s.invuln = 99;
        }
        k.tick(1 / 60);
      }
    });
  await win();
  await expect(page.locator('#over h1')).toHaveText('Your team wins!');
  await expect(page.locator('#tally')).toHaveText('Blue team 1 – 0 Orange team');

  await page.locator('#btn-replay').click();
  await tickUntil(page, async () => (await page.locator('#btn-replay-pause').count()) === 1);
  await page.locator('#btn-replay-pause').click();
  await expect(page.locator('#btn-replay-pause')).toHaveText(/Play/);
  await page.locator('#btn-replay-back').click();
  await expect(page.locator('#over')).toBeVisible();

  await page.locator('#btn-rematch').click();
  await win();
  await expect(page.locator('#tally')).toHaveText('Blue team 2 – 0 Orange team');
});

test("Tab reaches the menu's buttons, and Enter and Space press the one it is on", async ({ page }) => {
  await openGame(page);
  const mode = () => page.evaluate(() => window.starMelee.mode);
  await press(page, 'Tab');
  expect(await focused(page), 'in the top left corner').toBe('btn-how');
  await press(page, 'Tab');
  expect(await focused(page)).toMatch(/^Melee/);
  await press(page, 'Tab');
  await press(page, 'Enter');
  expect(await mode()).toBe('gauntlet');
  expect(await state(page), 'Enter pressed the button only').toBe('menu');
  await page.keyboard.press('Shift+Tab');
  await press(page, 'Space');
  expect(await mode()).toBe('duel');
  await tabTo(page, 'btn-settings');
  await press(page, 'Enter');
  await tabTo(page, 'btn-tweaks');
  await press(page, 'Enter');
  await expect(page.locator('#tweaks')).toBeVisible();
  expect(await state(page)).toBe('menu');
  await press(page, 'Escape');
  await expect(page.locator('#settings')).toBeVisible();
  await press(page, 'Escape');
  await expect(page.locator('#menu')).toBeVisible();
  await tabTo(page, 'btn-fight');
  await press(page, 'Enter');
  expect(await state(page)).toBe('playing');
});

test('in a fight Tab moves nothing and no button keeps the focus', async ({ page }) => {
  await openGame(page);
  await tabTo(page, 'sound-toggle');
  await page.evaluate(() => window.starMelee.startMatch());
  expect(await focused(page)).toBe('BODY');
  for (let i = 0; i < 3; i++) {
    await press(page, 'Tab');
    expect(await focused(page)).toBe('BODY');
  }
});

test('pressing the mouse on a button and letting go elsewhere leaves no focus on it', async ({ page }) => {
  await openGame(page);
  for (const start of [false, true]) {
    if (start) await page.evaluate(() => window.starMelee.startMatch());
    const box = (await page.locator('#sound-toggle').boundingBox())!;
    await page.mouse.move(box.x + 8, box.y + 8);
    await page.mouse.down();
    await page.mouse.move(300, 300);
    await page.mouse.up();
    expect(await focused(page)).toBe('BODY');
  }
});

test('a click leaves no focus ring on the button the next screen gives the focus', async ({ page }) => {
  await openGame(page);
  const ring = () => page.locator('#btn-how-close').evaluate((el) => getComputedStyle(el).outlineStyle);
  await page.locator('#btn-how').click();
  expect(await focused(page)).toBe('btn-how-close');
  expect(await ring()).toBe('none');
  await press(page, 'Tab');
  await page.keyboard.press('Shift+Tab');
  expect(await ring()).toBe('solid');
});

test('the sound button can be pressed by key, and the key that turns the sound on does not mute it', async ({
  page,
}) => {
  await openGame(page);
  const muted = () => page.evaluate(() => window.starMelee.sound.muted);
  await page.locator('#sound-toggle').focus(); // (Tab would be a key press already)
  // Sound is on a moment before the browser says so and the button is drawn again: a press in that moment counts too.
  await page.evaluate(() => {
    window.starMelee.sound.onChange = null;
  });
  await page.keyboard.down('Space');
  await expect.poll(() => page.evaluate(() => window.starMelee.sound.status)).toBe('on');
  for (let i = 0; i < 3; i++) await page.keyboard.down('Space'); // held, so it repeats
  await page.keyboard.up('Space');
  expect(await muted()).toBe(false);
  await press(page, 'Enter');
  expect(await muted()).toBe(true);
  await press(page, 'Space');
  expect(await muted()).toBe(false);
});

test('the pause screen has one highlight, which Tab and the flight keys both move, and Enter presses it', async ({
  page,
}) => {
  await openGame(page);
  const selected = page.locator('#pause button.sel');
  const pause = async () => {
    await page.evaluate(() => window.starMelee.startMatch());
    await tick(page);
    await press(page, 'Escape');
  };
  await pause();
  await tabTo(page, 'btn-quit');
  await expect(selected).toHaveText('Quit to menu');
  for (const past of ['btn-quit', 'sound-toggle']) {
    // whichever button Tab got to, a flight key takes over
    await tabTo(page, past);
    const rings = await page
      .locator('button')
      .evaluateAll((all) => all.filter((b) => getComputedStyle(b).outlineStyle !== 'none').map((b) => b.id));
    expect(rings, 'only the button that Enter presses has a ring').toEqual([past]);
    await press(page, 'KeyW');
    await expect(selected).toContainText('Resume');
    await press(page, 'Enter');
    expect(await state(page), past).toBe('playing');
    await press(page, 'Escape');
  }
  await page.evaluate(() => window.starMelee.showMenu());
  await pause();
  await tabTo(page, 'btn-quit');
  await press(page, 'Enter');
  expect(await state(page)).toBe('menu');
});

test('Space does not press the last clicked budget or team button again', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.setMode('melee'));
  for (const name of ['Raise budget', 'Lower budget', 'New']) {
    await column(page, 0).getByRole('button', { name, exact: true }).click();
    const before = await teams(page);
    await press(page, 'Space');
    expect(await teams(page), name).toEqual(before);
  }
});

test('the HUD bars show the crew and energy each ship has left', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, true], seed: 1 });
  });
  await tick(page);
  /** How full the bar is drawn, 0 to 1. */
  const bar = (i: number, what: string) =>
    page
      .locator(`#hud .p${i} .${what} .fill`)
      .evaluate((el) => el.getBoundingClientRect().width / el.parentElement!.clientWidth);
  for (const i of [0, 1])
    for (const what of ['crew', 'energy']) await expect.poll(() => bar(i, what)).toBeCloseTo(1, 1);

  const left = await page.evaluate(() => {
    const k = window.starMelee,
      [a, b] = k.world!.ships;
    k.world!.damageShip(a, Math.floor(a.crew / 2));
    b.energy = b.cfg.energy.max / 4;
    k.tick(1 / 60);
    return { crew: a.crew, crewShare: a.crew / a.cfg.crew, energyShare: b.energy / b.cfg.energy.max };
  });
  expect(left.crewShare).toBeLessThan(0.7);
  await expect.poll(() => bar(0, 'crew')).toBeCloseTo(left.crewShare, 1);
  await expect.poll(() => bar(1, 'energy')).toBeCloseTo(left.energyShare, 1);
  await expect.poll(() => bar(1, 'crew')).toBeCloseTo(1, 1);
  await expect(page.locator('#hud .p0 .crew .label')).toHaveText(`Crew ${left.crew}`);

  await destroy(page, 0);
  await expect.poll(() => bar(0, 'crew')).toBe(0);
  const dead = page.locator('#hud .dead');
  await expect(dead).toHaveCount(1);
  await expect(dead).toHaveClass(/^p0 /);
});

test('the countdown of two people at one keyboard has a number for each, which comes out of their ship, clear of the other and of the cards', async ({
  page,
}) => {
  await noPixels(page);
  await openGame(page, { countdown: true });
  await clickPilot(page, 1, 'Human');
  for (const together of [false, true]) {
    // (a run for two has both their cards on one side)
    await page.evaluate((together) => {
      const k = window.starMelee;
      k.showMenu();
      if (together) {
        k.setMode('gauntlet');
        k.coop.together = true;
      }
      k.render();
    }, together);
    await page.locator('#btn-fight').click();
    const numbers = page.locator('[data-launch] span');
    await page.evaluate(() => {
      const k = window.starMelee;
      k.setRendering(true);
      k.tick(1 / 60);
      k.tick(1 / 60);
    });
    await expect(numbers).toHaveText(['3', '3']);
    const off = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-launch]')].map((el) => {
        const { x, y, width, height } = el.querySelector('span')!.getBoundingClientRect(),
          ship = window.starMelee.launchSpot(Number(el.dataset.launch))!;
        return Math.hypot(
          x + width / 2 + parseFloat(el.style.getPropertyValue('--dx')) - ship.x,
          y + height / 2 + parseFloat(el.style.getPropertyValue('--dy')) - ship.y,
        );
      }),
    ); // (motion is reduced here: the number is where it comes to rest)
    expect(Math.max(...off)).toBeLessThan(2);
    await tick(page, 185);
    await expect(numbers).toHaveText(['Go!', 'Go!']);
    for (const [width, height] of [
      [1400, 900],
      [1000, 600],
      [640, 480],
    ]) {
      await page.setViewportSize({ width, height });
      expect(
        await page.evaluate(() => {
          const [one, two, ...cards] = ['[data-launch] span', '#hud [data-keep-clear]'].flatMap((what) =>
            [...document.querySelectorAll(what)].map((el) => el.getBoundingClientRect()),
          );
          return (
            [
              [one, [two, ...cards]],
              [two, cards],
            ] as [DOMRect, DOMRect[]][]
          ).flatMap(([a, others]) =>
            others.filter(
              (b) => b.width && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom,
            ),
          ).length;
        }),
        `${together ? 'a run for two' : 'a duel'} at ${width} x ${height}`,
      ).toBe(0);
    }
    await page.setViewportSize({ width: 1400, height: 900 });
  }
});
