// The menu and the overlays (drawn by src/ui/ui.tsx) follow the game's state and drive it with clicks.
import {
  test,
  expect,
  destroy,
  isMuted,
  noPixels,
  openGame,
  pickedShip,
  press,
  resize,
  spill,
  startDuel,
  tick,
  tickUntil,
} from '../support/fixtures.ts';
import { penOn } from '../support/fingers.ts';
import type { Locator, Page } from '@playwright/test';
import { type PlayerNumber, SPECTATOR } from '../../src/config/players.ts';

test.use({ viewport: { width: 1400, height: 900 } });

/** Where this part of the pause screen is. */
const onPauseScreen = async (page: Page, sel: string) => (await page.locator(`#pause ${sel}`).boundingBox())!;

test('clicking picks a ship and switches human / computer', async ({ page }) => {
  await openGame(page);
  const p2 = page.locator('#players .player').nth(1);
  const id = await page.evaluate(() => window.starMelee.config.ships[3].id);
  await p2.locator(`.ships li[data-id="${id}"]`).click();
  await expect(p2.locator('.ships li.sel')).toHaveAttribute('data-id', id);
  expect(await pickedShip(page, 1)).toBe(id);

  await expect(p2.locator('.skill')).toBeVisible();
  await p2.getByRole('button', { name: 'Human' }).click();
  await expect(p2.getByRole('button', { name: 'Human' })).toHaveAttribute('aria-pressed', 'true');
  await expect(p2.locator('.skill')).toBeHidden(); // that is for the computer
});

/** The name of the first ship of the first player's team. */
const firstOfTheTeam = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    return k.ship(k.picks[0].team[0]).name;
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
  const name = await firstOfTheTeam(page);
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
  const pen = await penOn(page);
  /** Near the upper left corner of it. */
  const penTap = async (on: Locator) => {
    const { x, y } = (await on.boundingBox())!;
    await pen.tap({ x: x + 20, y: y + 10 });
  };
  await penTap(first);
  await expect(page.locator('#ship-tip')).toContainText('Tap to close');
  await expect(keep).toHaveText('Kept');
  await penTap(page.locator('#ship-tip'));
  await expect(page.locator('#ship-tip')).toHaveCount(0);
});

/** Which way each bar of this player's box shades. */
const barShading = (page: Page, player: string) =>
  page
    .locator(`#hud ${player} .fill`)
    .evaluateAll((els) => els.map((el) => /to \w+/.exec(getComputedStyle(el).backgroundImage)?.[0]));

/** How solid the background of something is, 0 to 1. */
const opacityOfGround = (of: Locator) =>
  of.evaluate((el) => Number(/\/ ([\d.]+)\)$/.exec(getComputedStyle(el).backgroundColor)?.[1]));

test('a duel shows the HUD, pauses on Esc, and ends on the result screen', async ({ page }) => {
  await openGame(page);
  await startDuel(page, { seed: 1, frames: 2 });
  await expect(page.locator('#menu')).toHaveCount(0);
  await expect(page.locator('#hud .p0 .ship')).toHaveText(
    await page.evaluate(() => window.starMelee.config.ships[0].name),
  );
  await expect(page.locator('#hud .p1 .ship')).toContainText('(CPU)');
  await expect(page.locator('#hud .p0 .crew .label')).toHaveText(/^Crew \d+$/);
  // Each player's bars are dark at the end their label is on.
  expect(await barShading(page, '.p0')).toEqual(['to right', 'to right']);
  expect(await barShading(page, '.p1')).toEqual(['to left', 'to left']);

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
  const alpha = await opacityOfGround(page.locator('#pause .pause-ship.p0'));
  expect(alpha).toBeGreaterThan(0.6);
  expect(alpha).toBeLessThan(0.85);
  const [left, menu, right] = await Promise.all(
    ['.pause-ship.p0', '#btn-resume', '.pause-ship.p1'].map(async (sel) => (await onPauseScreen(page, sel)).x),
  );
  expect(left).toBeLessThan(menu);
  expect(menu).toBeLessThan(right);
  // Too narrow for three columns: the sheets go side by side under the menu.
  await resize(page, 900, 700);
  const [quit, p0, p1] = await Promise.all(
    ['#btn-quit', '.pause-ship.p0', '.pause-ship.p1'].map((sel) => onPauseScreen(page, sel)),
  );
  expect(p0.y).toBeGreaterThan(quit.y);
  expect(p1.y).toBe(p0.y);
  expect(p0.x).toBeLessThan(p1.x);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.getByRole('button', { name: /Resume/ }).click();
  await expect(page.locator('#pause')).toHaveCount(0);

  await destroy(page, 1); // player 1 wins
  await expect(page.locator('#over h1')).toHaveText('You win!');
  await page.getByRole('button', { name: /Change ships/ }).click();
  await expect(page.locator('#menu')).toBeVisible();
});

test("two players' pause cards stay three across, or both go under the menu, beside a scrollbar", async ({ page }) => {
  await openGame(page);
  await startDuel(page, { humans: [true, true], seed: 1, frames: 2 });
  await press(page, 'Escape');
  await expect(page.locator('#pause .pause-ship.p1')).toContainText('Player 2');
  await expect(page.locator('#pause .pause-ship.p1')).not.toContainText('(CPU)');
  // The test browser hides scrollbars; a desktop one takes about 15px off a short screen that scrolls.
  await page.addStyleTag({ content: '#pause { padding-right: 15px }' });
  for (const width of [1200, 1215, 1240, 1300]) {
    await resize(page, width, 400);
    const [p0, p1] = await Promise.all(['.pause-ship.p0', '.pause-ship.p1'].map((sel) => onPauseScreen(page, sel)));
    expect(p1.y, `at ${width}px`).toBe(p0.y);
  }
});

/**
 * Bring up every ship's stat card in turn, and give its words and its rows of stats. (In one go: hovering over each with
 * the mouse takes ten times as long.)
 */
const everyStatCard = (page: Page) =>
  page.evaluate(async () => {
    const cards = [];
    for (const { id, name, role } of window.starMelee.config.ships) {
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
        role,
        text: tip.textContent,
        stats: [...tip.querySelectorAll('.stat')].map((r) => {
          const [label, value] = [...r.children].map((c) => c.getBoundingClientRect());
          return { text: r.textContent, height: r.getBoundingClientRect().height, gap: value.left - label.right };
        }),
      });
    }
    return cards;
  });

test("every ship's stat card is written out in words", async ({ page }) => {
  await page.setViewportSize({ width: 940, height: 720 }); // (wider, and the picker has its own place for it: picker.spec)
  await openGame(page);
  const cards = await everyStatCard(page);
  expect(cards.length).toBeGreaterThan(30);
  for (const { id, name, role, text, stats } of cards) {
    expect(text).toContain(name);
    expect(text).toContain(role);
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
  const before = await isMuted(page);
  const key = await page.evaluate(() => window.starMelee.config.controls.mute!);
  await page.locator('#join-code').press(key);
  await tick(page);
  expect(await isMuted(page)).toBe(before);

  await page.locator('#join-code').blur();
  await press(page, key);
  expect(await isMuted(page)).toBe(!before);
  await expect(page.locator('#join-code')).toBeVisible(); // the dialog stays open
});

test('Esc closes Play online while the room code box has focus', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/controls.json': { pause: 'KeyP' } } }); // the button says Esc whatever the pause key is
  await page.getByRole('button', { name: 'Play online' }).click();
  await page.locator('#join-code').click();
  await page.keyboard.type('pm'); // the pause and mute keys
  await tick(page);
  await expect(page.locator('#join-code')).toHaveValue('pm');
  expect(await isMuted(page)).toBe(false);
  await press(page, 'Escape');
  await expect(page.locator('#online')).toHaveCount(0);
  await expect(page.locator('#menu')).toBeVisible();
});

const pressTimes = async (page: Page, key: string, times: number) => {
  for (let i = 0; i < times; i++) await press(page, key);
};

/** On the melee's tab, with the first side's budget as high as it goes. */
const meleeWithTheLargestTeam = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.setMode('melee');
    for (let i = 0; i < 20; i++) k.seating.stepBudget(0 as PlayerNumber, 1);
  });

const startAFightAndLeaveIt = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch();
    k.showMenu();
  });

const firstPlayers = async (page: Page, sel: string) =>
  (await page.locator(`#players .player:first-child ${sel}`).boundingBox())!;

/** The ship that player 1's keys are on shows in its list, and in a window of this height. */
async function expectShipInSight(page: Page, height: number): Promise<void> {
  const ship = await firstPlayers(page, 'li.on'),
    list = (await page.locator('.team-list').first().boundingBox())!;
  expect(ship.y, 'li.on').toBeGreaterThanOrEqual(list.y - 1);
  expect(ship.y + ship.height, 'li.on').toBeLessThanOrEqual(Math.min(height, list.y + list.height) + 1);
}

/** The budget that player 1's keys are on shows in a window of this height. */
async function expectBudgetInSight(page: Page, height: number): Promise<void> {
  const budget = await firstPlayers(page, '.budget.on');
  expect(budget.y, '.budget.on').toBeGreaterThanOrEqual(0);
  expect(budget.y + budget.height, '.budget.on').toBeLessThanOrEqual(height + 1);
}

test('the ship that the keys are on in a melee stays in sight, in a low window and after a match', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await openGame(page);
  await meleeWithTheLargestTeam(page);
  await pressTimes(page, 'KeyS', 8);
  await expectShipInSight(page, 420);
  await pressTimes(page, 'KeyW', 12);
  await expectBudgetInSight(page, 420);
  await pressTimes(page, 'KeyS', 8);
  await page.setViewportSize({ width: 1280, height: 720 });
  await startAFightAndLeaveIt(page);
  await expectShipInSight(page, 720);
});

/** A melee of three on which the first player's ship, their last, has just been shot down. */
const beShotOutOfAMelee = (page: Page) =>
  page.evaluate(() => {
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

test('a player who is out of a melee can press a button to get to the result', async ({ page }) => {
  await openGame(page);
  await beShotOutOfAMelee(page);
  await tick(page);
  await expect(page.locator('#out-note')).toContainText("You're out");
  await page.getByRole('button', { name: 'See the result' }).click();
  await tickUntil(page, () => page.locator('#over').isVisible());
});

/** From where to where the first player's picked ship, and the list it is in, reach down the screen. */
const pickedRowAndList = (page: Page) =>
  page
    .locator('#players .player')
    .first()
    .evaluate((el) => {
      const box = (sel: string) => {
        const r = el.querySelector(sel)!.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom };
      };
      return { card: box('.ships li.sel'), list: box('.ships') };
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
      await pressTimes(page, key, times);
      const { card, list } = await pickedRowAndList(page);
      expect(card.top, `${times} × ${key}`).toBeGreaterThanOrEqual(list.top - 1);
      expect(card.bottom, `${times} × ${key}`).toBeLessThanOrEqual(list.bottom + 1);
      expect(card.top, `${times} × ${key}`).toBeGreaterThanOrEqual(-1);
      expect(card.bottom, `${times} × ${key}`).toBeLessThanOrEqual(height + 1);
    }
  });

/**
 * Redraw as when an online opponent draws a new team, and count the stat cards in the same turn: where the redraw puts
 * another element under the resting mouse, the browser then sends it a mouseover, which opens the new ship's card.
 */
const cardsAfterANewFirstShip = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      p = k.picks[1];
    p.team = [k.config.ships.find((s) => s.id !== p.team[0])!.id, ...p.team.slice(1)];
    k.render();
    return document.querySelectorAll('#ship-tip').length;
  });

test("the stat card goes when its row becomes another ship's", async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.setMode('melee'));
  await page.locator('#players .player').nth(1).locator('.team-list li').first().hover();
  await expect(page.locator('#ship-tip')).toBeVisible();
  expect(await cardsAfterANewFirstShip(page)).toBe(0);
});

/** As a mod might: a ship with two modes is given a very long word for one of them. Gives the ship. */
const giveAModeALongName = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      ship = k.config.ships.find((s) => s.secondary?.type === 'transform')!;
    Object.assign(ship.secondary!, { modes: ['W'.repeat(60), 'Guardian'] });
    return ship.id;
  });

test("a mod's very long word wraps inside the stat card, hovered or picked", async ({ page }) => {
  await page.setViewportSize({ width: 940, height: 720 });
  await openGame(page);
  const id = await giveAModeALongName(page);
  await page.locator('#players .player').first().locator(`.ships li[data-id="${id}"]`).hover();
  const tip = page.locator('#ship-tip');
  await expect(tip).toContainText('WWWW');
  expect((await spill(tip)).across).toBe(0);
  await page.evaluate((id) => window.starMelee.choose(0 as PlayerNumber, id), id);
  for (const width of [1024, 1366]) {
    await page.setViewportSize({ width, height: 768 });
    const card = page.locator('.picked-sheet.p0');
    await expect(card).toContainText('WWWW');
    expect((await spill(card)).across, `${width} px wide`).toBe(0);
  }
});

/** Each ship's two abilities: what they are called, what they cost, and whether they pour out all there is. */
const abilitiesOfShips = (page: Page) =>
  page.evaluate(() =>
    window.starMelee.world!.ships.map((s) =>
      [s.cfg.primary!, s.cfg.secondary!].map((a) => ({
        name: a.name!,
        cost: a.energyCost,
        pours: 'scalesWithEnergy' in a && a.scalesWithEnergy,
      })),
    ),
  );

/** In one turn of the page's script, as a player goes from touch to keys: the labels are made anew. */
const goFromTouchToKeys = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    for (const touch of [true, false]) {
      k.touchUi = touch;
      k.render();
    }
  });

/** A match between a hull given the Kestrel's two modes and the Kestrel itself. */
const startWithGraftedModes = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      kestrel = k.shipById('variable_kestrel')!,
      grafted = { ...k.shipById('talon_interceptor')!, id: 'grafted', secondary: kestrel.secondary };
    k.config.ships.push(grafted);
    k.startMatch({ ships: ['grafted', 'variable_kestrel'], humans: [true, true], seed: 1 });
  });

/** The second ability of the second ship, which has modes. */
const secondShipsSecondary = (page: Page) =>
  page.evaluate(() => window.starMelee.world!.ships[1].cfg.secondary as { name: string; modes: string[] });

/** Every ship is in the second mode of its abilities. */
const switchToTheSecondMode = (page: Page) =>
  page.evaluate(() => {
    for (const s of window.starMelee.world!.ships) s.mode = 1;
  });

async function setEnergyOfAll(page: Page, energy: number): Promise<void> {
  await page.evaluate((energy) => {
    for (const s of window.starMelee.world!.ships) s.energy = energy;
  }, energy);
  await tick(page);
}

/** As much energy as every ship in the fight can hold. */
const smallestFullEnergy = (page: Page) =>
  page.evaluate(() => Math.min(...window.starMelee.world!.ships.map((s) => s.cfg.energy.max)));

test("the HUD names each player's abilities, with keys and energy costs, and dims what there isn't the energy for", async ({
  page,
}) => {
  await openGame(page);
  const start = (humans: [boolean, boolean]) =>
    startDuel(page, { ships: ['talon_interceptor', 'dawnstar_battleship'], humans, seed: 1 });
  const label = (i: number, slot: string) => page.locator(`#hud .p${i} .ability[data-slot="${slot}"]`);
  await start([true, true]);
  const abilities = await abilitiesOfShips(page);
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
  await setEnergyOfAll(page, 0);
  for (const i of [0, 1]) await expect(label(i, 'secondary')).toHaveCSS('opacity', '0.45');
  // New ones come up dimmed, before the next frame.
  await goFromTouchToKeys(page);
  await expect(label(0, 'secondary')).toHaveCSS('opacity', '0.45');
  await setEnergyOfAll(page, await smallestFullEnergy(page));
  for (const i of [0, 1]) await expect(label(i, 'secondary')).toHaveCSS('opacity', '1');

  // The one that switches a ship between two modes says which it is in, but for the hull that shows it.
  await startWithGraftedModes(page);
  await tick(page);
  const mode = await secondShipsSecondary(page);
  await expect(label(0, 'secondary').locator('.name')).toHaveText(`${mode.name}: ${mode.modes[0]}`);
  await switchToTheSecondMode(page);
  await tick(page);
  await expect(label(0, 'secondary').locator('.name')).toHaveText(`${mode.name}: ${mode.modes[1]}`);
  await expect(label(1, 'secondary').locator('.name')).toHaveText(mode.name);
  // Nor does the mode stay there for the next ship in that seat.
  await startDuel(page, { ships: ['variable_kestrel', 'grafted'], humans: [true, true], seed: 1 });
  await expect(label(0, 'secondary').locator('.name')).toHaveText(mode.name);

  // Nothing for the computer's ship, nor in a replay, where the keys do nothing.
  await start([true, false]);
  await expect(page.locator('#hud .p0 .ability')).toHaveCount(2);
  await expect(page.locator('#hud .p1 .ability')).toHaveCount(0);
  await destroy(page, 1, { frames: 300 });
  await page.locator('#btn-replay').click();
  await tick(page, 5);
  await expect(page.locator('#replay-timeline')).toBeVisible();
  await expect(page.locator('#hud .ability')).toHaveCount(0);
});

/**
 * A match in the ship with a held ability, with no energy for it, and whose other ability has no name.
 * Gives which slot is which.
 */
const startOutOfEnergyForTheHeldOne = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      jet = k.ship('grid_racer');
    const held = jet.primary?.type === 'channel' ? 'primary' : 'secondary',
      other = held === 'primary' ? 'secondary' : 'primary';
    jet[other]!.name = '';
    k.startMatch({ ships: [jet.id, jet.id], humans: [true, false], seed: 1 });
    k.world!.ships[0].energy = 0;
    return { held, other };
  });

test('the HUD dims a held ability, and names one that has no name', async ({ page }) => {
  await openGame(page);
  const slot = await startOutOfEnergyForTheHeldOne(page);
  await tick(page);
  const held = page.locator(`#hud .ability[data-slot="${slot.held}"]`);
  await expect(held.locator('.cost')).toHaveText(/^\d+\/s$/);
  await expect(held).toHaveCSS('opacity', '0.45');
  const fallback = slot.other === 'primary' ? 'Primary' : 'Special';
  await expect(page.locator(`#hud .ability[data-slot="${slot.other}"] .name`)).toHaveText(fallback);
});

/** A paused match whose first player's ship has a very long name, as a mod might give it, and the second's a short one. */
const pauseWithOneLongName = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      [a, b] = k.config.ships;
    a.name = b.name = 'W'.repeat(60);
    k.setRendering(false);
    k.startMatch({ ships: [a.id, b.id], humans: [true, false], seed: 1 });
    k.tick(1 / 60);
    k.world!.ships[1].cfg = { ...k.world!.ships[1].cfg, name: 'Talon' };
    k.togglePause(); // draws the HUD with the second player's name short again
  });

test('a ship name too long for the HUD stays inside its panel', async ({ page }) => {
  await openGame(page);
  await pauseWithOneLongName(page);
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

  /** On an iPhone, where the hint for full screen shows, the other player has paused a match online. */
  const theirPauseOnAnIPhone = (page: Page) =>
    page.evaluate(() => {
      Object.defineProperty(document, 'fullscreenEnabled', { value: false });
      const k = window.starMelee,
        define = (o: object, values: object) => {
          for (const [name, value] of Object.entries(values)) Object.defineProperty(o, name, { value });
        };
      k.homeHint = true;
      k.startMatch();
      const { world } = k;
      k.goingOnline.connect(window.silentLink(), 0 as PlayerNumber, 'ABCDEF');
      define(k.online!.inTouch, { rtt: 38 });
      define(k.online!, { match: { flies: 0, start: {}, wentAway: [false, false] } });
      define(k.online!.fight, { paused: true, pausedBy: 1, hostTicks: { pausedBy: 1, delayTicks: 3, world } });
      define(k, { countdownSeconds: 0 });
      k.state = 'playing';
      k.setOverlay('pause');
    });

  test('how to get full screen on an iPhone is clear of the status line of an online match that is paused', async ({
    page,
  }) => {
    await noPixels(page);
    await openGame(page);
    await theirPauseOnAnIPhone(page);
    await expect(page.locator('#pause')).toContainText('paused the game');
    expect(await page.locator('#pause .home-hint span').evaluate(inView)).toBe(true);
  });

  /** Watching the result of a fight online, after a player has left: their place is free. */
  const watchAResultWithAFreePlace = (page: Page, mode: 'duel' | 'gauntlet') =>
    page.evaluate(
      ([mode, spectator]) => {
        const k = window.starMelee;
        k.goingOnline.connect(window.silentLink(), spectator, 'TEST');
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
      },
      [mode, SPECTATOR] as const,
    );

  for (const mode of ['duel', 'gauntlet'] as const) {
    test(`whoever watches sees the button for the free place on the result screen without scrolling, after a ${mode === 'duel' ? 'duel' : 'run for two'}`, async ({
      page,
    }) => {
      await noPixels(page);
      await openGame(page);
      await watchAResultWithAFreePlace(page, mode);
      expect(await page.locator('#over #btn-take-seat').evaluate(inView), 'the button').toBe(true);
      expect(await page.locator('#over').getByText('take their place').evaluate(inView), 'what it is for').toBe(true);
    });
  }
});
