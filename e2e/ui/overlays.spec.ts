// The menu and the overlays (drawn by src/ui/ui.tsx) follow the game's state and drive it with clicks.
import { test, expect, noPixels, openGame, resize, tickUntil } from '../support/fixtures.ts';
import type { Locator, Page } from '@playwright/test';
import type { NetLink } from '../../src/online/net.ts';

test.use({ viewport: { width: 1400, height: 900 } });

// State checks only: the 3D view isn't drawn, which would make hundreds of steps very slow.
const tick = (page: Page, n = 1) =>
  page.evaluate((n) => {
    const k = window.starMelee;
    k.setRendering(false);
    for (let i = 0; i < n; i++) k.tick(1 / 60);
  }, n);

test('clicking picks a ship and switches human / computer', async ({ page }) => {
  await openGame(page);
  const p2 = page.locator('#players .player').nth(1);
  const id = await page.evaluate(() => window.starMelee.config.ships[3].id);
  await p2.locator(`.ships li[data-id="${id}"]`).click();
  await expect(p2.locator('.ships li.sel')).toHaveAttribute('data-id', id);
  expect(await page.evaluate(() => window.starMelee.picks[1].ship)).toBe(id);

  await expect(p2.locator('.skill')).toBeVisible();
  await p2.getByRole('button', { name: 'Human' }).click();
  await expect(p2.getByRole('button', { name: 'Human' })).toHaveAttribute('aria-pressed', 'true');
  await expect(p2.locator('.skill')).toBeHidden(); // that is for the computer
});

test('the team picker changes budget and shows the stat card on hover', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.pickSides('free'));
  const p1 = page.locator('#players .player').first();
  const before = Number(await p1.locator('.budget .val').textContent());
  await p1.getByTitle('Bigger budget').click();
  const after = await page.evaluate(() => window.starMelee.picks[0].budget);
  expect(after).toBeGreaterThan(before);
  await expect(p1.locator('.budget .val')).toHaveText(String(after));
  await p1.getByTitle('Smaller budget').click();
  await expect(p1.locator('.budget .val')).toHaveText(String(before));

  const first = p1.locator('.team-list li').first();
  const name = await page.evaluate(() => {
    const k = window.starMelee;
    return k.ship(k.picks[0].team[0]).name;
  });
  await first.hover();
  await expect(page.locator('#ship-tip h3')).toContainText(name);
  // A click keeps the ship, and so does its button; New leaves it.
  await first.click();
  const keep = first.getByRole('button', { name: `Keep ${name}` });
  await expect(keep).toHaveText('Kept');
  await keep.click();
  await expect(keep).toHaveText('Keep');
  await keep.click();
  await p1.getByRole('button', { name: 'New', exact: true }).click();
  await expect(first).toContainText(name);
  await expect(keep).toHaveText('Kept');
  // A pen's tap on the ship is for its stats, and its next on the card closes them. (Not the mouse:
  // coming over the card is a hover over no ship, which closes it before a click can land.)
  const pen = await page.context().newCDPSession(page);
  const penTap = async (on: Locator) => {
    const { x, y } = (await on.boundingBox())!;
    for (const type of ['mousePressed', 'mouseReleased'] as const)
      await pen.send('Input.dispatchMouseEvent', {
        type,
        x: x + 20,
        y: y + 10,
        button: 'left',
        clickCount: 1,
        pointerType: 'pen',
      });
  };
  await penTap(first);
  await expect(page.locator('#ship-tip')).toContainText('Tap to close');
  await expect(keep).toHaveText('Kept');
  await penTap(page.locator('#ship-tip'));
  await expect(page.locator('#ship-tip')).toHaveCount(0);
});

test('a duel shows the HUD, pauses on Esc, and ends on the result screen', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 1 });
  });
  await tick(page, 2);
  await expect(page.locator('#menu')).toHaveCount(0);
  await expect(page.locator('#hud .p0 .ship')).toHaveText(
    await page.evaluate(() => window.starMelee.config.ships[0].name),
  );
  await expect(page.locator('#hud .p1 .ship')).toContainText('(CPU)');
  await expect(page.locator('#hud .p0 .crew .label')).toHaveText(/^Crew \d+$/);
  // Each player's bars are dark at the end their label is on.
  const gradient = (p: string) =>
    page
      .locator(`#hud ${p} .fill`)
      .evaluateAll((els) => els.map((el) => /to \w+/.exec(getComputedStyle(el).backgroundImage)?.[0]));
  expect(await gradient('.p0')).toEqual(['to right', 'to right']);
  expect(await gradient('.p1')).toEqual(['to left', 'to left']);

  await page.keyboard.press('Escape');
  await tick(page);
  await expect(page.locator('#pause h1')).toHaveText('Paused');
  // How to play has the keys, and goes back here.
  await page.locator('#btn-how').click();
  await expect(page.locator('#how-to-play')).toContainText('A / D');
  await page.locator('#btn-how-close').click();
  // Both fighting ships' full stat sheets, the computer's too, on their players' sides.
  const ships = await page.evaluate(() => window.starMelee.config.ships.slice(0, 2));
  for (const [i, s] of ships.entries()) {
    const sheet = page.locator(`#pause .pause-ship.p${i}`);
    await expect(sheet.locator('h3')).toContainText(s.name);
    await expect(sheet).toContainText(`Player ${i + 1}${i ? ' (CPU)' : ''}`);
    await expect(sheet).toContainText(`Primary: ${s.primary!.name}`);
    await expect(sheet).toContainText(`Special: ${s.secondary!.name}`);
  }
  // The sheets are a little see-through, so a ship under one still shows (the hover card isn't).
  const alpha = await page
    .locator('#pause .pause-ship.p0')
    .evaluate((el) => Number(/\/ ([\d.]+)\)$/.exec(getComputedStyle(el).backgroundColor)?.[1]));
  expect(alpha).toBeGreaterThan(0.6);
  expect(alpha).toBeLessThan(0.85);
  const [left, menu, right] = await Promise.all(
    ['.pause-ship.p0', '#btn-resume', '.pause-ship.p1'].map(
      async (sel) => (await page.locator(`#pause ${sel}`).boundingBox())!.x,
    ),
  );
  expect(left).toBeLessThan(menu);
  expect(menu).toBeLessThan(right);
  // Too narrow for three columns: the sheets go side by side under the menu.
  await resize(page, 900, 700);
  const box = (sel: string) =>
    page
      .locator(`#pause ${sel}`)
      .boundingBox()
      .then((b) => b!);
  const [quit, p0, p1] = await Promise.all([box('#btn-quit'), box('.pause-ship.p0'), box('.pause-ship.p1')]);
  expect(p0.y).toBeGreaterThan(quit.y);
  expect(p1.y).toBe(p0.y);
  expect(p0.x).toBeLessThan(p1.x);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.getByRole('button', { name: /Resume/ }).click();
  await expect(page.locator('#pause')).toHaveCount(0);

  // Blow up player 2's ship: player 1 wins.
  await page.evaluate(() => {
    const w = window.starMelee.world!;
    w.damageShip(w.ships[1], 999);
  });
  await tick(page, 200);
  await expect(page.locator('#over h1')).toHaveText('You win!');
  await page.getByRole('button', { name: /Change ships/ }).click();
  await expect(page.locator('#menu')).toBeVisible();
});

test("two players' pause cards stay three across, or both go under the menu, beside a scrollbar", async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, true], seed: 1 });
  });
  await tick(page, 2);
  await page.keyboard.press('Escape');
  await tick(page);
  await expect(page.locator('#pause .pause-ship.p1')).toContainText('Player 2');
  await expect(page.locator('#pause .pause-ship.p1')).not.toContainText('(CPU)');
  // The test browser hides scrollbars; a desktop one takes about 15px off a short screen that scrolls.
  await page.addStyleTag({ content: '#pause { padding-right: 15px }' });
  const box = (sel: string) =>
    page
      .locator(`#pause ${sel}`)
      .boundingBox()
      .then((b) => b!);
  for (const width of [1200, 1215, 1240, 1300]) {
    await resize(page, width, 400);
    const [p0, p1] = await Promise.all([box('.pause-ship.p0'), box('.pause-ship.p1')]);
    expect(p1.y, `at ${width}px`).toBe(p0.y);
  }
});

test("every ship's stat card is written out in words", async ({ page }) => {
  await page.setViewportSize({ width: 940, height: 720 }); // (wider, and the picker has its own place for it: picker.spec)
  await openGame(page);
  // (In one go: hovering over each with the mouse takes ten times as long.)
  const cards = await page.evaluate(async () => {
    const cards = [];
    for (const { id, name } of window.starMelee.config.ships) {
      const row = document.querySelector(`#players .player .ships li[data-id="${id}"]`)!;
      row.scrollIntoView({ block: 'nearest' });
      row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      const card = () => document.querySelector('#ship-tip'),
        giveUp = Date.now() + 5000;
      while (!card()?.textContent.includes(name) && Date.now() < giveUp) await new Promise((next) => setTimeout(next));
      const tip = card();
      if (!tip) throw new Error(`no card for ${id}`);
      cards.push({
        id,
        name,
        text: tip.textContent,
        stats: [...tip.querySelectorAll('.stat')].map((r) => {
          const [label, value] = [...r.children].map((c) => c.getBoundingClientRect());
          return { text: r.textContent, height: r.getBoundingClientRect().height, gap: value.left - label.right };
        }),
      });
    }
    return cards;
  });
  expect(cards.length).toBeGreaterThan(30);
  for (const { id, name, text, stats } of cards) {
    expect(text).toContain(name);
    expect(text, id).not.toMatch(/\[object|undefined|NaN/);
    // Laid out to be read: a value never touches its label, and only a long list takes more than a line or two.
    expect(stats.length, id).toBeGreaterThan(8);
    expect(
      stats.filter((r) => r.height > 60 || r.gap < 7),
      id,
    ).toEqual([]);
  }
});

test('the mute key works on the Play online screen, but not while typing a room code', async ({ page }) => {
  await openGame(page);
  await page.getByRole('button', { name: 'Play online' }).click();
  await expect(page.locator('#join-code')).toBeVisible();
  const muted = () => page.evaluate(() => window.starMelee.sound.muted);
  const before = await muted();
  const key = await page.evaluate(() => window.starMelee.config.controls.mute!);
  await page.locator('#join-code').press(key);
  await tick(page);
  expect(await muted()).toBe(before);

  await page.locator('#join-code').blur();
  await page.keyboard.press(key);
  await tick(page);
  expect(await muted()).toBe(!before);
  await expect(page.locator('#join-code')).toBeVisible(); // the dialog stays open
});

test('Esc closes Play online while the room code box has focus', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/controls.json': { pause: 'KeyP' } } }); // the button says Esc whatever the pause key is
  await page.getByRole('button', { name: 'Play online' }).click();
  await page.locator('#join-code').click();
  await page.keyboard.type('pm'); // the pause and mute keys
  await tick(page);
  await expect(page.locator('#join-code')).toHaveValue('pm');
  expect(await page.evaluate(() => window.starMelee.sound.muted)).toBe(false);
  await page.keyboard.press('Escape');
  await tick(page);
  await expect(page.locator('#online')).toHaveCount(0);
  await expect(page.locator('#menu')).toBeVisible();
});

test('the ship that the keys are on in a melee stays in sight, in a low window and after a match', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setMode('melee');
    for (let i = 0; i < 20; i++) k.seating.stepBudget(0, 1);
  });
  const inSight = async (sel: string, height = 420) => {
    const at = await page.locator(`#players .player:first-child ${sel}`).boundingBox(),
      list = (await page.locator('.team-list').first().boundingBox())!;
    expect(at!.y, sel).toBeGreaterThanOrEqual(sel === 'li.on' ? list.y - 1 : 0);
    expect(at!.y + at!.height, sel).toBeLessThanOrEqual(
      Math.min(height, sel === 'li.on' ? list.y + list.height : height) + 1,
    );
  };
  const press = async (key: string, times: number) => {
    for (let i = 0; i < times; i++) {
      await page.keyboard.press(key);
      await tick(page);
    }
  };
  await press('KeyS', 8);
  await inSight('li.on');
  await press('KeyW', 12);
  await inSight('.budget.on');
  await press('KeyS', 8);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch();
    k.showMenu();
  });
  await inSight('li.on', 720);
});

test('a player who is out of a melee can press a button to get to the result', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setMode('melee');
    while (k.seating.crowd.length < 3) k.seating.addSeat('computer');
    k.startMatch({ seed: 3 });
    const w = k.world!,
      own = w.ships[0];
    (w.fleets as unknown as unknown[][])[0].length = 1;
    own.arriving = own.shield = own.invuln = 0;
    w.damageShip(own, 999);
  });
  await tick(page);
  await expect(page.locator('#out-note')).toContainText("You're out");
  await page.getByRole('button', { name: 'See the result' }).click();
  await tickUntil(page, () => page.locator('#over').isVisible());
});

for (const height of [720, 500])
  test(`picking a ship with the keys keeps it in sight, in a window ${height}px high`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height });
    await openGame(page);
    expect(await page.locator('#menu').evaluate((el) => el.scrollTop)).toBe(0);
    for (const [key, times] of [
      ['KeyS', 12],
      ['KeyW', 9],
      ['KeyW', 6],
    ] as const) {
      // down, up, and round to the end
      for (let i = 0; i < times; i++) {
        await page.keyboard.press(key);
        await tick(page);
      }
      const { card, list } = await page
        .locator('#players .player')
        .first()
        .evaluate((el) => {
          const box = (sel: string) => {
            const r = el.querySelector(sel)!.getBoundingClientRect();
            return { top: r.top, bottom: r.bottom };
          };
          return { card: box('.ships li.sel'), list: box('.ships') };
        });
      expect(card.top, `${times} × ${key}`).toBeGreaterThanOrEqual(list.top - 1);
      expect(card.bottom, `${times} × ${key}`).toBeLessThanOrEqual(list.bottom + 1);
      expect(card.top, `${times} × ${key}`).toBeGreaterThanOrEqual(-1);
      expect(card.bottom, `${times} × ${key}`).toBeLessThanOrEqual(height + 1);
    }
  });

test("the stat card goes when its row becomes another ship's", async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.setMode('melee'));
  await page.locator('#players .player').nth(1).locator('.team-list li').first().hover();
  await expect(page.locator('#ship-tip')).toBeVisible();
  // As when an online opponent draws a new team. Looked at in the same turn: where the redraw puts another element under the resting
  // mouse, the browser then sends it a mouseover, which opens the new ship's card.
  const cards = await page.evaluate(() => {
    const k = window.starMelee,
      p = k.picks[1];
    p.team = [k.config.ships.find((s) => s.id !== p.team[0])!.id, ...p.team.slice(1)];
    k.render();
    return document.querySelectorAll('#ship-tip').length;
  });
  expect(cards).toBe(0);
});

test("a mod's very long word wraps inside the stat card, hovered or picked", async ({ page }) => {
  await page.setViewportSize({ width: 940, height: 720 });
  await openGame(page);
  const id = await page.evaluate(() => {
    const k = window.starMelee,
      ship = k.config.ships.find((s) => s.secondary?.type === 'transform')!;
    Object.assign(ship.secondary!, { modes: ['W'.repeat(60), 'Guardian'] });
    return ship.id;
  });
  await page.locator('#players .player').first().locator(`.ships li[data-id="${id}"]`).hover();
  const tip = page.locator('#ship-tip');
  await expect(tip).toContainText('WWWW');
  expect(await tip.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.evaluate((id) => window.starMelee.choose(0, id), id);
  for (const width of [1024, 1366]) {
    await page.setViewportSize({ width, height: 768 });
    const card = page.locator('.picked-sheet.p0');
    await expect(card).toContainText('WWWW');
    expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth), `${width} px wide`).toBe(0);
  }
});

test("the HUD names each player's abilities, with keys and energy costs, and dims what there isn't the energy for", async ({
  page,
}) => {
  await openGame(page);
  const start = (humans: [boolean, boolean]) =>
    page.evaluate((humans) => {
      const k = window.starMelee;
      k.startMatch({ ships: ['talon_interceptor', 'dawnstar_battleship'], humans, seed: 1 });
    }, humans);
  const label = (i: number, slot: string) => page.locator(`#hud .p${i} .ability[data-slot="${slot}"]`);
  const setEnergy = async (energy: number) => {
    await page.evaluate((energy) => {
      for (const s of window.starMelee.world!.ships) s.energy = energy;
    }, energy);
    await tick(page);
  };
  await start([true, true]);
  await tick(page);
  const abilities = await page.evaluate(() =>
    window.starMelee.world!.ships.map((s) =>
      [s.cfg.primary!, s.cfg.secondary!].map((a) => ({
        name: a.name!,
        cost: a.energyCost,
        pours: 'scalesWithEnergy' in a && a.scalesWithEnergy,
      })),
    ),
  );
  const keys = [
    ['F', 'G'],
    [';', "'"],
  ];
  for (const i of [0, 1]) {
    for (const [n, slot] of ['primary', 'secondary'].entries()) {
      const { name, cost, pours } = abilities[i][n];
      await expect(label(i, slot).locator('.key')).toHaveText(keys[i][n]);
      await expect(label(i, slot).locator('.name')).toHaveText(name);
      await expect(label(i, slot).locator('.cost')).toHaveText(`${cost}${pours ? '+' : ''}`);
    }
  }
  await setEnergy(0);
  for (const i of [0, 1]) await expect(label(i, 'secondary')).toHaveCSS('opacity', '0.45');
  // New ones (here as a player goes from touch to keys) come up dimmed, before the next frame.
  await page.evaluate(() => {
    const k = window.starMelee;
    for (const touch of [true, false]) {
      k.touchUi = touch;
      k.render();
    }
  });
  await expect(label(0, 'secondary')).toHaveCSS('opacity', '0.45');
  await setEnergy(await page.evaluate(() => Math.min(...window.starMelee.world!.ships.map((s) => s.cfg.energy.max))));
  for (const i of [0, 1]) await expect(label(i, 'secondary')).toHaveCSS('opacity', '1');

  // The one that switches a ship between two modes says which it is in, but for the hull that shows it.
  await page.evaluate(() => {
    const k = window.starMelee,
      kestrel = k.shipById('variable_kestrel')!,
      grafted = { ...k.shipById('talon_interceptor')!, id: 'grafted', secondary: kestrel.secondary };
    k.config.ships.push(grafted);
    k.startMatch({ ships: ['grafted', 'variable_kestrel'], humans: [true, true], seed: 1 });
  });
  await tick(page);
  const mode = await page.evaluate(
    () => window.starMelee.world!.ships[1].cfg.secondary as { name: string; modes: string[] },
  );
  await expect(label(0, 'secondary').locator('.name')).toHaveText(`${mode.name}: ${mode.modes[0]}`);
  await page.evaluate(() => {
    for (const s of window.starMelee.world!.ships) s.mode = 1;
  });
  await tick(page);
  await expect(label(0, 'secondary').locator('.name')).toHaveText(`${mode.name}: ${mode.modes[1]}`);
  await expect(label(1, 'secondary').locator('.name')).toHaveText(mode.name);
  // Nor does the mode stay there for the next ship in that seat.
  await page.evaluate(() =>
    window.starMelee.startMatch({ ships: ['variable_kestrel', 'grafted'], humans: [true, true], seed: 1 }),
  );
  await tick(page);
  await expect(label(0, 'secondary').locator('.name')).toHaveText(mode.name);

  // Nothing for the computer's ship, nor in a replay, where the keys do nothing.
  await start([true, false]);
  await tick(page);
  await expect(page.locator('#hud .p0 .ability')).toHaveCount(2);
  await expect(page.locator('#hud .p1 .ability')).toHaveCount(0);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.world!.damageShip(k.world!.ships[1], 999);
  });
  await tick(page, 300);
  await page.locator('#btn-replay').click();
  await tick(page, 5);
  await expect(page.locator('#replay-timeline')).toBeVisible();
  await expect(page.locator('#hud .ability')).toHaveCount(0);
});

test('the HUD dims a held ability, and names one that has no name', async ({ page }) => {
  await openGame(page);
  const slot = await page.evaluate(() => {
    const k = window.starMelee,
      jet = k.ship('grid_lightjet');
    const held = jet.primary?.type === 'channel' ? 'primary' : 'secondary',
      other = held === 'primary' ? 'secondary' : 'primary';
    jet[other]!.name = '';
    k.startMatch({ ships: [jet.id, jet.id], humans: [true, false], seed: 1 });
    k.world!.ships[0].energy = 0;
    return { held, other };
  });
  await tick(page);
  const held = page.locator(`#hud .ability[data-slot="${slot.held}"]`);
  await expect(held.locator('.cost')).toHaveText(/^\d+\/s$/);
  await expect(held).toHaveCSS('opacity', '0.45');
  const fallback = slot.other === 'primary' ? 'Primary' : 'Special';
  await expect(page.locator(`#hud .ability[data-slot="${slot.other}"] .name`)).toHaveText(fallback);
});

test('a ship name too long for the HUD stays inside its panel', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee,
      [a, b] = k.config.ships;
    a.name = b.name = 'W'.repeat(60); // as a mod might
    k.setRendering(false);
    k.startMatch({ ships: [a.id, b.id], humans: [true, false], seed: 1 });
    k.tick(1 / 60);
    k.world!.ships[1].cfg = { ...k.world!.ships[1].cfg, name: 'Talon' };
    k.togglePause(); // draws the HUD with the second player's name short again
  });
  // The other player's panel keeps its own height.
  const height = async (p: string) => (await page.locator(`#hud ${p}`).boundingBox())!.height;
  expect(await height('.p1')).toBeLessThan(await height('.p0'));
  for (const p of ['.p0', '.p1']) {
    const panel = (await page.locator(`#hud ${p}`).boundingBox())!;
    const box = (await page.locator(`#hud ${p} .ship`).boundingBox())!;
    expect(box.x, p).toBeGreaterThanOrEqual(panel.x);
    expect(box.x + box.width, p).toBeLessThanOrEqual(panel.x + panel.width);
  }
});

test.describe('on the smallest phone that we support', () => {
  test.use({ viewport: { width: 667, height: 311 }, hasTouch: true, isMobile: true }); // (an iPhone SE in Safari)

  /** Is it on the screen before any scrolling, with nothing over it? */
  const inView = (el: Element) => {
    const { x, width, top, bottom } = el.getBoundingClientRect(),
      end = document.querySelector('#net-info')?.getBoundingClientRect().top ?? innerHeight;
    return top >= 0 && bottom <= end && el.contains(document.elementFromPoint(x + width / 2, (top + bottom) / 2));
  };

  test('how to get full screen on an iPhone is clear of the status line of an online match that is paused', async ({
    page,
  }) => {
    await noPixels(page);
    await openGame(page);
    await page.evaluate(() => {
      Object.defineProperty(document, 'fullscreenEnabled', { value: false });
      const k = window.starMelee,
        define = (o: object, values: object) => {
          for (const [name, value] of Object.entries(values)) Object.defineProperty(o, name, { value });
        };
      k.homeHint = true;
      k.startMatch();
      const { world } = k;
      k.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'ABCDE');
      define(k.online!, { rtt: 38, paused: true, pausedBy: 1, hostTicks: { pausedBy: 1, delayTicks: 3, world } });
      define(k, { countdownSeconds: 0 });
      k.state = 'playing';
      k.setOverlay('pause');
    });
    await expect(page.locator('#pause')).toContainText('paused the game');
    expect(await page.locator('#pause .home-hint span').evaluate(inView)).toBe(true);
  });

  for (const mode of ['duel', 'gauntlet'] as const) {
    test(`whoever watches sees the button for the free place on the result screen without scrolling, after a ${mode === 'duel' ? 'duel' : 'run for two'}`, async ({
      page,
    }) => {
      await noPixels(page);
      await openGame(page);
      await page.evaluate((mode) => {
        const k = window.starMelee;
        k.connectOnline({ send() {}, close() {} } as unknown as NetLink, -1 /* SPECTATOR */, 'TEST');
        const watching = k.online!;
        k.online = null;
        k.setMode(mode);
        if (mode === 'gauntlet') k.coop.setTogether(true);
        k.startMatch({ seed: 5 });
        for (const s of k.world!.ships.slice(0, mode === 'gauntlet' ? 2 : 1)) {
          s.invuln = 0;
          k.world!.damageShip(s, 9999);
        }
        for (let i = 0; i < 900 && k.state !== 'over'; i++) k.tick(1 / 60);
        // (As if they had watched it online, and then a player left.)
        Object.defineProperty(watching, 'waiting', { value: true });
        k.online = watching;
        k.render();
      }, mode);
      expect(await page.locator('#over #btn-take-seat').evaluate(inView), 'the button').toBe(true);
      expect(await page.locator('#over').getByText('take their place').evaluate(inView), 'what it is for').toBe(true);
    });
  }
});
