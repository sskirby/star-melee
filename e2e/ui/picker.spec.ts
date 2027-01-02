// The duel picker: the picked ships' stat cards, and sorting and filtering the lists.
import {
  test,
  expect,
  frames,
  middle,
  mouseNoticed,
  noPixels,
  openGame,
  press,
  setTouchUi,
  spill,
  startMatch,
  tick,
  tickUntil,
  waitForGame,
  column,
  drawn,
  scrollTo,
} from '../support/fixtures.ts';
import { plainPictures } from '../support/fakes/painter.ts';
import type { Locator, Page } from '@playwright/test';
import type { NetLink } from '../../src/online/net.ts';
import type { PlayerNumber } from '../../src/config/players.ts';

const WIDE = { width: 1366, height: 650 },
  NARROW = { width: 940, height: 720 };

const ship = (page: Page, i: number) =>
  page.evaluate((i) => {
    const k = window.starMelee,
      id = k.picks[i].ship;
    return { id, name: k.shipById(id)?.name ?? '' };
  }, i);
const choose = (page: Page, ...ids: string[]) =>
  page.evaluate((ids) => ids.forEach((id, i) => window.starMelee.choose(i as PlayerNumber, id)), ids);
const card = (page: Page, i: number) => page.locator(`.picked-sheet.p${i}`);
const row = (page: Page, i: number, id: string) => column(page, i).locator(`.ships li[data-id="${id}"]`);
const listed = (page: Page, i: number) =>
  column(page, i)
    .locator('.ships li[data-id]')
    .evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.id));

test("each picked ship's card stands beside its own column, follows the keys, and gives way to the ship under the mouse", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  await openGame(page);
  for (const [i, key] of [
    [0, 'KeyS'],
    [1, 'KeyK'],
  ] as const) {
    await press(page, key);
    await expect(card(page, i).locator('h3')).toContainText((await ship(page, i)).name);
  }
  await choose(page, 'red_marlin', 'hive_kraken');
  await row(page, 0, 'talon_interceptor').hover();
  const mouse = middle((await row(page, 0, 'talon_interceptor').boundingBox())!);
  await expect(card(page, 0).locator('h3')).toContainText('Talon Interceptor');
  await expect(card(page, 1).locator('h3')).toContainText('Hive Kraken');
  // The list scrolls under a mouse at rest: the card goes on following the keys.
  for (let n = 0; n < 4; n++) await press(page, 'KeyS');
  await mouseNoticed(page, mouse);
  await expect(card(page, 0).locator('h3')).toContainText((await ship(page, 0)).name);
  const at = (await row(page, 0, (await ship(page, 0)).id).boundingBox())!;
  await page.mouse.move(at.x + 20, at.y - 20); // it moves: the ship above
  await expect(card(page, 0).locator('h3')).not.toContainText((await ship(page, 0)).name);
  await page.mouse.move(700, 5);
  await expect(card(page, 0).locator('h3')).toContainText((await ship(page, 0)).name);
  // The wheel moves the list under a still mouse too, but on purpose.
  const list = (await column(page, 0).locator('.ships').boundingBox())!;
  await page.mouse.move(list.x + 50, list.y + 50);
  await press(page, 'KeyS');
  const picked = (await ship(page, 0)).name;
  await expect(card(page, 0).locator('h3')).toContainText(picked);
  await page.mouse.wheel(0, 400);
  await expect(card(page, 0).locator('h3')).not.toContainText(picked);
  await page.mouse.move(700, 5);
  // None for Random, for a team, or in a fight.
  await choose(page, 'random');
  await expect(card(page, 0)).toHaveCount(0);
  await expect(card(page, 1)).toBeVisible();
  await page.evaluate(() => window.starMelee.setMode('melee'));
  await expect(page.locator('.picked-sheet')).toHaveCount(0);
  await page.evaluate(() => window.starMelee.setMode('duel'));
  await startMatch(page);
  await expect(page.locator('.picked-sheet')).toHaveCount(0);
});

/**
 * Pick every ship for both players in turn, and say what is wrong with the cards: how narrow, what they go without, what
 * they lie over, how their stats are broken up, and whether their tops move.
 */
const faultsOfEveryCard = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      wrong: string[] = [],
      tops = new Set<number>();
    const box = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
    /** What is wrong with one line of a card: its label and its value. */
    const faultsOfStat = (r: Element) => {
      const faults: string[] = [];
      const [label, value] = [...r.children].map((x) => x.getBoundingClientRect());
      const lines = document.createRange();
      lines.selectNodeContents(r.children[1]);
      if (value.width < 30 && lines.getClientRects().length > 1) faults.push(`broken up: ${r.textContent}`);
      if (r.textContent!.startsWith('Crew cost') && r.getBoundingClientRect().height > 25)
        faults.push(`on two lines: ${r.textContent}`);
      if (value.top < label.bottom && value.left - label.right < 7) faults.push(`${r.textContent}`);
      return faults;
    };
    for (const s of k.config.ships) {
      for (const i of [0, 1]) k.choose(i as PlayerNumber, s.id);
      for (const i of [0, 1]) {
        const el = document.querySelector<HTMLElement>(`.picked-sheet.p${i}`)!,
          c = el.getBoundingClientRect();
        if (c.width < (innerWidth < 1280 ? 150 : 260)) wrong.push(`${s.id} ${i}: ${c.width} px wide`);
        tops.add(c.top);
        if (innerWidth >= 1280 && ('brief' in el.dataset || 'bare' in el.dataset))
          wrong.push(`${s.id} ${i}: without its picture or its words`);
        if (
          c.left < 0 ||
          c.top < 0 ||
          c.right > innerWidth ||
          c.bottom > innerHeight ||
          el.scrollHeight > el.clientHeight ||
          el.scrollWidth > el.clientWidth
        )
          wrong.push(`${s.id} ${i}: cut short`);
        for (const sel of [
          '[data-player="0"]',
          '[data-player="1"]',
          '#mode-tabs',
          '#btn-online',
          '#btn-fight',
          '#btn-how',
          '#arena-link',
          '#btn-settings',
          '#sound-toggle',
        ]) {
          if (window.overlapping(c, box(sel))) wrong.push(`${s.id} ${i}: over ${sel}`);
        }
        for (const r of el.querySelectorAll('.stat'))
          for (const fault of faultsOfStat(r)) wrong.push(`${s.id} ${i}: ${fault}`);
      }
    }
    if (tops.size > 1) wrong.push(`their tops move: ${[...tops]}`);
    return wrong;
  });

// (One test for all the ships at all the sizes, as opening the game and trying every ship takes seconds.)
test("every ship's card fits beside the columns, over nothing else, and all start at the same height", async ({
  page,
}) => {
  await openGame(page);
  for (const [width, height] of [
    [1024, 650],
    [1024, 768],
    [1280, 720],
    [1340, 650],
    [1366, 650],
    [1920, 1080],
  ]) {
    await page.setViewportSize({ width, height });
    expect(await faultsOfEveryCard(page), `${width}x${height}`).toEqual([]);
  }
});

/** The ships whose card doesn't show all there is (`less`), and where the cards start that aren't level with the columns (`off`). */
const cards = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      less: string[] = [],
      off: number[] = [],
      column = document.querySelector('.player')!.getBoundingClientRect().top;
    for (const { id } of k.config.ships) {
      k.choose(0 as PlayerNumber, id);
      const el = document.querySelector<HTMLElement>('.picked-sheet.p0')!,
        { top } = el.getBoundingClientRect();
      if ('brief' in el.dataset || 'bare' in el.dataset || el.scrollHeight > el.clientHeight) less.push(id);
      if (Math.abs(top - column) > 1) off.push(top);
    }
    return { less, off };
  });

for (const [what, width, height] of [
  ["a laptop's window", 1280, 720],
  ['a narrow window that is high enough', 1024, 1200],
] as const)
  test(`in ${what} every ship's card is whole`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openGame(page);
    expect((await cards(page)).less).toEqual([]);
  });

test("in a laptop's window the cards are level with the lists", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openGame(page);
  expect((await cards(page)).off).toEqual([]);
});

test('a card leaves out no more where scroll bars take room', async ({ page, playwright, launchOptions, baseURL }) => {
  /** What each ship's card goes without, in this page. */
  const without = async (page: Page) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await openGame(page);
    return page.evaluate(() =>
      window.starMelee.config.ships.map(({ id }) => {
        window.starMelee.choose(0 as PlayerNumber, id);
        return [id, ...Object.keys(document.querySelector<HTMLElement>('.picked-sheet.p0')!.dataset)].join(' ');
      }),
    );
  };
  const browser = await playwright.chromium.launch({ ...launchOptions, ignoreDefaultArgs: ['--hide-scrollbars'] }),
    withBars = await browser.newPage({ baseURL });
  try {
    const left = await without(withBars);
    expect(
      await withBars
        .locator('#players .ships')
        .first()
        .evaluate((el: HTMLElement) => el.offsetWidth - el.clientWidth),
      'there are scroll bars',
    ).toBeGreaterThan(5);
    expect(left).toEqual(await without(page));
  } finally {
    await browser.close();
  }
});

test('in a window of 1280 px no ship in the lists needs a line more for the wider cards', async ({ page }) => {
  await openGame(page);
  const heights = async (width: number) => {
    await page.setViewportSize({ width, height: 720 });
    return column(page, 0)
      .locator('.ships li')
      .evaluateAll((rows) => rows.map((r) => (r as HTMLElement).offsetHeight));
  };
  const wide = await heights(1400),
    narrow = await heights(1280);
  expect(narrow.length).toBe(wide.length);
  expect(narrow.flatMap((height, i) => (height > wide[i]! ? [`row ${i}: ${height} px, not ${wide[i]}`] : []))).toEqual(
    [],
  );
});

test('a narrow card has its stats in one column, and leaves out the words in a window too short for them', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await openGame(page);
  await choose(page, 'bastion_carrier', 'iron_swarm');
  const lefts = () =>
    card(page, 0)
      .locator('.stat')
      .evaluateAll((stats) => new Set(stats.map((s) => Math.round(s.getBoundingClientRect().left))).size);
  expect(await lefts()).toBe(1);
  await expect(card(page, 0).locator('.about')).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 600 });
  await expect(card(page, 0).locator('.about')).toBeHidden();
  await expect(card(page, 0)).toBeInViewport({ ratio: 1 });
  await page.setViewportSize(WIDE);
  await expect(card(page, 0).locator('.about')).toBeVisible();
  expect(await lefts()).toBe(2);
  // Without room for them, the card is the one under the mouse, as in a team list.
  await page.setViewportSize(NARROW);
  await expect(page.locator('.picked-sheet')).toHaveCount(0);
  await row(page, 0, 'bastion_carrier').hover();
  await expect(page.locator('#ship-tip')).toContainText('Bastion Carrier');
});

/**
 * Player 1's list passes over two ships to a third, which player 2 picks too, and drawing starts. What it returns says
 * which ships a picture was asked for since. (In one go: the cards of the first picks may be about to ask for theirs.)
 */
async function passOverShips(page: Page) {
  await page.evaluate(() => {
    const k = window.starMelee,
      ship = k.portraits.ship.bind(k.portraits);
    Object.assign(window, { asked: new Set<string>() });
    k.portraits.ship = (cfg) => {
      (window as unknown as { asked: Set<string> }).asked.add(cfg.id);
      return ship(cfg);
    };
    for (const id of ['talon_interceptor', 'iron_swarm', 'singularity_frigate']) k.choose(0 as PlayerNumber, id);
    k.choose(1 as PlayerNumber, 'singularity_frigate');
    k.setRendering(true);
  });
  return () => page.evaluate(() => [...(window as unknown as { asked: Set<string> }).asked]);
}

test("a ship's card shows a picture of it, unless the card is already too tall without one", async ({ page }) => {
  await plainPictures(page);
  await noPixels(page);
  await page.setViewportSize(WIDE);
  // (A role of the player's own, long enough that the pause sheet is too tall at the narrowest.)
  const role = 'Gravity manipulator of the far northern shipyards';
  await openGame(page, { tweaks: { 'config/ships/singularity_frigate.json': { role } } });
  // A list that passes over ships on its way asks for no picture of them.
  const asked = await passOverShips(page);
  const drawn = card(page, 0).locator('img.portrait');
  await tickUntil(page, () => drawn.isVisible());
  expect(await asked()).toEqual(['singularity_frigate']);
  // A pause sheet has it too, and at the narrowest, where it would make the screen scroll, does without it.
  await startMatch(page, { seed: 1 });
  await frames(page, 1);
  await page.keyboard.press('Escape');
  const sheet = page.locator('.pause-ship.p0 img.portrait');
  await tickUntil(page, () => sheet.isVisible());
  await page.setViewportSize({ width: 1024, height: 650 });
  await expect(sheet).toBeHidden();
  expect((await spill(page.locator('#pause'))).down).toBe(0);
});

const idsByName = (page: Page) =>
  page.evaluate(() =>
    window.starMelee.config.ships
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => s.id),
  );

test('each list has its own order, which the keys follow and the browser remembers', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await openGame(page);
  const config = () => page.evaluate(() => window.starMelee.config.ships.map((s) => s.id));
  const before = await config();
  await choose(page, 'red_marlin');
  await column(page, 0).getByRole('button', { name: 'Name' }).click();
  const names = await idsByName(page);
  expect(await listed(page, 0)).toEqual(['random', ...names]);
  expect(await listed(page, 1)).not.toEqual(['random', ...names]);
  expect(await config()).toEqual(before);
  await expect(row(page, 0, 'red_marlin'), 'the pick is still in view').toBeInViewport({ ratio: 0.95 });
  await press(page, 'KeyS');
  expect((await ship(page, 0)).id).toBe(names[names.indexOf('red_marlin') + 1]);
  await page.reload();
  await waitForGame(page);
  expect(await listed(page, 0)).toEqual(['random', ...names]);
});

/** All that a key might change by mistake. */
const pickerState = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    return {
      ships: k.picks.map((p) => p.ship),
      human: k.picks[0].human,
      mode: k.mode,
      muted: k.sound.muted,
      state: k.state,
      overlay: k.overlay,
    };
  });

/** An Enter that ends a composition, as browsers tell of it. */
const endCompositionWithEnter = async (box: Locator) => {
  for (const how of [{ isComposing: true }, { keyCode: 229 }])
    await box.evaluate(
      (el, how) =>
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...how })),
      how,
    );
};

const fightAndComeBack = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch();
    k.showMenu();
  });

const toTheMeleeAndBack = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.setMode('melee');
    k.setMode('duel');
  });

test('typing in a filter box picks nothing by itself; Enter picks the first ship found, and Esc lists them all', async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  await openGame(page);
  await choose(page, 'talon_interceptor', 'talon_interceptor');
  const box = column(page, 0).getByPlaceholder('Find a ship');
  const state = () => pickerState(page);
  const before = await state();
  await box.click();
  await page.keyboard.type('swadfgtm/.'); // every player's keys, the mode key and mute
  await tick(page);
  expect(await state()).toEqual(before);
  await expect(box).toHaveValue('swadfgtm/.');
  expect(await listed(page, 0)).toEqual([]);
  await expect(column(page, 0).locator('.ships')).toContainText('No ship');

  await box.fill('marlin');
  expect(await listed(page, 0)).toEqual(['red_marlin']);
  expect((await listed(page, 1)).length).toBeGreaterThan(30);
  await press(page, 'Enter');
  expect(await state(), 'it starts no fight').toEqual({ ...before, ships: ['red_marlin', 'talon_interceptor'] });
  await expect(box).toHaveValue('');
  await expect(box).not.toBeFocused();
  await expect(row(page, 0, 'red_marlin')).toBeInViewport({ ratio: 0.95 });

  // Enter picks the first ship on show, not Random, wherever the list was; punctuation finds nothing to pick.
  await choose(page, 'dawnstar_battleship');
  for (const typed of ['b', 'ra']) {
    await box.fill(typed);
    const [first] = await listed(page, 0);
    expect(first).not.toBe('random');
    await expect(row(page, 0, first!), typed).toBeInViewport({ ratio: 0.95 });
    await box.press('Enter');
    expect((await ship(page, 0)).id).toBe(first);
  }
  // Nor is the first one out of sight when a filter is left in the box, whatever the list went through since.
  await choose(page, 'dawnstar_battleship');
  await box.fill('b');
  const first = row(page, 0, (await listed(page, 0))[0]!);
  const top = () => expect(first).toBeInViewport({ ratio: 0.95 });
  await toTheMeleeAndBack(page);
  await top();
  await page.setViewportSize(NARROW);
  await expect(page.locator('.picked-sheet')).toHaveCount(0);
  await top();
  await page.setViewportSize(WIDE);
  await column(page, 0).getByRole('button', { name: 'Name' }).click();
  await expect(row(page, 0, (await listed(page, 0))[0]!)).toBeInViewport({ ratio: 0.95 });
  await column(page, 0).getByRole('button', { name: 'Score' }).click();
  await press(page, 'KeyW'); // the keys do move the list, to the pick...
  await expect(row(page, 0, (await ship(page, 0)).id)).toBeInViewport({ ratio: 0.95 });
  await box.focus(); // ...until the box is used again
  await top();

  await box.fill('-');
  await expect(row(page, 0, (await ship(page, 0)).id), 'no filter: the pick stays in view').toBeInViewport({
    ratio: 0.95,
  });
  await box.press('Enter');
  expect((await ship(page, 0)).id).not.toBe('random');
  // Nor does the Enter that ends a composition pick anything (in Safari it says so only by its keyCode).
  await box.fill('marlin');
  await endCompositionWithEnter(box);
  await expect(box).toHaveValue('marlin');

  // The keys go through what is listed.
  await box.fill('carrier');
  await box.blur();
  const found = await listed(page, 0);
  await press(page, 'KeyS');
  expect((await ship(page, 0)).id).toBe(found[0]);
  await box.press('Escape');
  await tick(page);
  expect(await state()).toMatchObject({ state: 'menu', overlay: 'menu' });
  await expect(box).toHaveValue('');
  // After a fight every ship is listed again.
  await box.fill('carrier');
  await fightAndComeBack(page);
  await expect(box).toHaveValue('');
});

/** Online as the host, noting what is sent. Gives the number of picks sent, once asked. */
async function goOnlineAndCountPicks(page: Page) {
  await page.evaluate(() => {
    const sent: { type: string }[] = [];
    Object.assign(window, { sent });
    window.starMelee.goingOnline.connect(
      {
        send: (m: { type: string }) => {
          sent.push(m);
        },
        close() {},
      } as unknown as NetLink,
      0 as PlayerNumber,
      'TEST',
    );
    window.starMelee.setRendering(false);
  });
  return () =>
    page.evaluate(
      () => (window as unknown as { sent: { type: string }[] }).sent.filter((m) => m.type === 'pick').length,
    );
}

/** This player has pressed Ready. */
const beReady = (page: Page) =>
  page.evaluate(() => {
    window.starMelee.picks[0].ready = true;
  });

test("online, sorting and filtering are this browser's own, and leave the opponent's pick alone", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await openGame(page);
  const sent = await goOnlineAndCountPicks(page);
  const theirs = await ship(page, 1);
  const before = await sent();
  await beReady(page);
  for (const i of [0, 1]) {
    await column(page, i).getByRole('button', { name: 'Name' }).click();
    await column(page, i).getByPlaceholder('Find a ship').fill('marlin');
  }
  expect(await sent()).toBe(before);
  expect(await page.evaluate(() => window.starMelee.picks[0].ready)).toBe(true);
  await column(page, 1).getByPlaceholder('Find a ship').press('Enter');
  expect(await ship(page, 1)).toEqual(theirs);
  await expect(column(page, 1).getByPlaceholder('Find a ship')).toHaveValue('');
  // The host's tweaks bring a guest back to the picker as it was: what is being typed stays.
  await page.evaluate(() => window.starMelee.showMenu());
  await expect(column(page, 0).getByPlaceholder('Find a ship')).toHaveValue('marlin');
  const again = await sent();
  await column(page, 0).getByPlaceholder('Find a ship').press('Enter');
  expect((await ship(page, 0)).id).toBe('red_marlin');
  expect(await sent()).toBe(again + 1);
  // Either set of keys moves this player's own pick through the list as sorted.
  const ids = await listed(page, 0);
  await press(page, 'KeyK');
  expect((await ship(page, 0)).id).toBe(ids[ids.indexOf('red_marlin') + 1]);
});

test('the card shows the ship picked by typing, with the mouse still over the list', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await openGame(page);
  await column(page, 0).getByPlaceholder('Find a ship').click();
  const mouse = middle((await column(page, 0).locator('.ships').boundingBox())!);
  await page.mouse.move(mouse.x, mouse.y);
  await page.keyboard.type('marlin');
  await page.keyboard.press('Enter');
  await mouseNoticed(page, mouse);
  await expect(card(page, 0).locator('h3')).toContainText('Red Marlin');
});

/** How far each player's card is from their column. */
const gapsBesideColumns = (page: Page) =>
  page.evaluate(() =>
    [0, 1].map((i) => {
      const c = document.querySelector(`.picked-sheet.p${i}`)!.getBoundingClientRect(),
        p = document.querySelector(`.player[data-player="${i}"]`)!.getBoundingClientRect();
      return Math.round(i ? c.left - p.right : p.left - c.right);
    }),
  );

/** Where player 1's card and the column beside it start. */
const cardAndColumnTops = (page: Page) =>
  page.evaluate(() =>
    ['.picked-sheet.p0', '.player'].map((sel) => Math.round(document.querySelector(sel)!.getBoundingClientRect().top)),
  );

test('the cards keep to their columns as the window changes and the menu scrolls, and sorting does not scroll it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await openGame(page);
  const gaps = () => gapsBesideColumns(page),
    tops = () => cardAndColumnTops(page);
  expect(await gaps()).toEqual([12, 12]);
  await page.setViewportSize({ width: 1500, height: 900 });
  await expect.poll(gaps).toEqual([12, 12]);
  await page.setViewportSize({ width: 1500, height: 450 });
  await choose(page, 'iron_swarm', 'iron_swarm');
  await scrollTo(page.locator('#menu'), 0);
  await page.evaluate(() => window.starMelee.setSort(0 as PlayerNumber, 'name'));
  expect(await page.locator('#menu').evaluate((el) => el.scrollTop)).toBe(0);
  const before = await tops();
  await scrollTo(page.locator('#menu'), 1000);
  await drawn(page);
  expect(await tops()).not.toEqual(before);
  const [sheet, player] = await tops();
  await page.evaluate(() => window.starMelee.render());
  expect(await tops(), 'a redraw moves nothing').toEqual([sheet, player]);
});

test("by touch, no picked ship's card shows", async ({ page }) => {
  await openGame(page);
  await setTouchUi(page, true);
  await page.setViewportSize({ width: 1024, height: 768 });
  expect(
    await column(page, 0).evaluate((el) => (el as HTMLElement).offsetWidth),
    'nor does a column make room for one',
  ).toBe(380);
  for (const size of [WIDE, { width: 1024, height: 768 }]) {
    await page.setViewportSize(size);
    await expect(page.locator('.picked-sheet')).toHaveCount(0);
  }
});

test("a mod's very long ship name wraps in its row and its card", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await openGame(page, { tweaks: { 'config/ships/red_marlin.json': { name: 'W'.repeat(60) } } });
  await choose(page, 'red_marlin');
  for (const el of [card(page, 0), row(page, 0, 'red_marlin'), column(page, 0).locator('.ships')])
    expect((await spill(el)).across).toBe(0);
});
