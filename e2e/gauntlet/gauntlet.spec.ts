// The gauntlet's screens in a browser: buttons, focus, layout and touch. (A run's flow: integration/gauntlet/run.test.ts; its rules: unit/src/gauntlet/gauntlet.test.ts.)
import {
  test,
  expect,
  gameState,
  hold,
  middleOf,
  noPixels,
  openGame,
  press,
  spill,
  tick,
  waitForGame,
} from '../support/fixtures.ts';
import { fingersOn } from '../support/fingers.ts';
import type { Locator, Page } from '@playwright/test';
import { hashOf, MARK_LENGTH, SEASON } from '../../src/leaderboard/sent-run.ts';
import { loadConfig } from '../../src/config/config.ts';
import { upgradeById, type Offer } from '../../src/gauntlet/gauntlet.ts';
import { readJson } from '../../unit/support/read-json.ts';
import type { PlayerNumber } from '../../src/config/players.ts';

test.use({ viewport: { width: 1400, height: 900 } });
test.beforeEach(({ page }) => noPixels(page));

/** The fight is over: the ship of `loser` is destroyed, and the other is left with 5 crew. */
const endFight = async (page: Page, loser: 0 | 1) => {
  await page.evaluate((loser) => {
    const w = window.starMelee.world!,
      winner = w.ships[1 - loser];
    winner.crew = 5;
    winner.invuln = 99; // (from whatever is flying about)
    w.damageShip(w.ships[loser], 999);
  }, loser);
  await tick(page, 230); // (a second longer than it takes the choice to come up, which clicks have to wait)
};
const winFight = (page: Page) => endFight(page, 1);
const loseFight = (page: Page) => endFight(page, 0);
const pressTimes = async (page: Page, key: string, times: number) => {
  for (let i = 0; i < times; i++) await press(page, key);
};
const openGauntlet = async (page: Page) => {
  await openGame(page);
  await page.getByRole('button', { name: 'Gauntlet' }).click();
  await page.locator('#players .ships [data-id="talon_interceptor"]').click();
};
/** The first fight of a run, from the menu. */
const beginRun = async (page: Page) => {
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setMode('gauntlet');
    k.choose(0 as PlayerNumber, 'talon_interceptor');
    k.startMatch({ seed: 5 });
  });
  await tick(page);
};
/** They pick one of the runs under the Gauntlet tab, and close that box again. */
const pickRun = async (page: Page, name: "Today's run" | 'Custom run') => {
  const tab = page.locator('[data-mode="gauntlet"]');
  await tab.click();
  await page.locator('#run-switch').getByRole('button', { name }).click();
  await tab.click();
  await expect(page.locator('#run-switch')).toHaveCount(0);
};
const openBoard = (page: Page) => page.locator('#btn-board').click();
const closeBoard = (page: Page) => page.locator('#btn-panel-done').click();
/** One of the leaderboard's switches. */
const boardSwitch = (page: Page, name: string) =>
  page.locator('#leaderboard').getByRole('button', { name, exact: true });
/** The runs from here on are a plain line of fights, for what has nothing to do with the map. */
const inALine = (page: Page) =>
  page.evaluate(() => {
    for (const fight of window.starMelee.config.gauntlet.fights) {
      delete fight.stops;
      delete fight.boss;
    }
  });
/** The longest choices that can meet: this ship's signature, two upgrades, and the most wordy special in place of `own`. */
const longOffers = async (ship: string, own: string): Promise<Offer[]> => {
  const config = loadConfig(readJson),
    { does } = config.campaign.blueprints.grafts;
  const from = Object.keys(does).reduce((a, b) => (does[b].length > does[a].length ? b : a));
  return [`signature:${ship}`, 'swing', 'armor', `graft:${from}`].map((id) => {
    const upgrade = upgradeById(config, id)!;
    return { upgrade: upgrade.graft ? { ...upgrade, description: `${does[from]}. In place of your ${own}` } : upgrade };
  });
};
/** Press Enter on a button that goes once it has done its job, and again: that one, meant for it, must not start a run. */
const enterTwice = async (page: Page, button: Locator) => {
  const at = () => page.evaluate(() => [window.starMelee.overlay, window.starMelee.sidePage]),
    before = await at();
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(button).toHaveCount(0);
  await page.keyboard.press('Enter');
  await tick(page, 2);
  expect(await at()).toEqual(before);
};
const offers = (page: Page) => page.locator('#gauntlet-between .offers button');
/** What the leaderboard's service answers has to say for a page of another address to read it. */
const ANYONE = { 'access-control-allow-origin': '*' };
/** A run of the gauntlet as it is sent. */
const aRun = (seed: number) => ({
  release: 'a'.repeat(40),
  ship: 'talon_interceptor',
  seed,
  picks: [0],
  keys: 'AAAA',
  points: 9,
});

test('Enter on a way that has the focus flies there, and Space only highlights it', async ({ page }) => {
  await openGauntlet(page);
  await page.locator('#btn-fight').click();
  await tick(page);
  await winFight(page);
  await offers(page).nth(1).click();
  const way = page.locator('#gauntlet-between .ways button').nth(1);
  await way.focus();
  await page.keyboard.press('Space');
  await tick(page);
  expect(await gameState(page)).toBe('between');
  await way.focus();
  await page.keyboard.press('Enter');
  await tick(page, 2);
  expect(await page.evaluate(() => [window.starMelee.state, window.starMelee.gauntlet.run!.path])).toEqual([
    'playing',
    [0, 1],
  ]);
});

test('a run by mouse: pick a ship, win, take an upgrade and a way, lose, and see what was picked on the list, now and after a reload', async ({
  page,
}) => {
  const runs = page.locator('.best-runs li'),
    picks = page.locator('.best-runs .picks');
  let name = '';
  await test.step('win a fight, take an upgrade and a way', async () => {
    await openGauntlet(page);
    await page.locator('#btn-fight').click();
    await tick(page);
    await expect(page.locator('#run-line')).toHaveText('Stop 1 of 8 · 0 points');
    await winFight(page);
    name = (await offers(page).nth(1).locator('span').first().textContent())!;
    await offers(page).nth(1).click();
    await page.locator('#gauntlet-between .ways button').nth(1).click();
    await tick(page);
    expect(await gameState(page)).toBe('between'); // (that only highlights it)
    await expect(page.locator('#gauntlet-between .ways button').nth(1)).toHaveClass(/\bsel\b/);
    await page.locator('#btn-fly').click();
    expect(await gameState(page)).toBe('playing');
  });
  await test.step('lose, and see what was picked', async () => {
    await loseFight(page);
    await expect(picks).toHaveText(name); // the run just played shows them at once
    await page.locator('#btn-menu').click();
    await openBoard(page);
    await expect(runs).toHaveCount(1);
    await expect(picks).toHaveCount(0);
    await runs.getByRole('button', { name: 'Talon Interceptor' }).click();
    await expect(picks).toHaveText(name);
    await press(page, 'Enter'); // closes the leaderboard: a click leaves no focus on the list
    await expect(page.locator('#leaderboard')).toHaveCount(0);
    await page.locator('#btn-fight').click();
    await tick(page);
    expect(await gameState(page)).toBe('playing');
  });
  await test.step('after a reload it is still there', async () => {
    await page.reload();
    await waitForGame(page);
    await openBoard(page);
    await runs.getByRole('button').click();
    await expect(picks).toHaveText(name);
    await runs.getByRole('button').click();
    await expect(picks).toHaveCount(0);
  });
});

/** This browser has ten runs of its own, each with more upgrades than fit on its line. */
const saveTenBestRuns = (page: Page) =>
  page.addInitScript(() =>
    localStorage.setItem(
      'starMelee.gauntlet',
      JSON.stringify(
        Array.from({ length: 10 }, (_, i) => ({
          at: i,
          ship: 'talon_interceptor',
          points: 900 - i,
          won: 7,
          of: 8,
          upgrades: ['reactor', 'gyros', 'engine', 'armor', 'stripped', 'bunks'],
          repairs: 1,
        })),
      ),
    ),
  );
for (const [where, viewport, hasTouch, open] of [
  ['a full list', { width: 960, height: 640 }, false, (run: Locator) => run.click()],
  ["a small phone's panel", { width: 568, height: 320 }, true, (run: Locator) => run.tap()],
] as const) {
  test.describe(where, () => {
    test.use({ viewport, hasTouch, isMobile: hasTouch });

    test('a run opened at the bottom scrolls into sight', async ({ page }) => {
      await saveTenBestRuns(page);
      await openGame(page);
      await page.evaluate(() => window.starMelee.setMode('gauntlet'));
      await openBoard(page);
      await open(page.locator('.best-runs li').last().getByRole('button'));
      await expect(page.locator('.best-runs .picks')).toBeInViewport({ ratio: 1 });
    });
  });
}

/** Have the service answer with these days' runs, today's first, each with one player on its list. */
const answerDaily = async (page: Page, more: object = {}) => {
  const DAY = 20811,
    opponents = [
      'chain_breaker',
      'torch_corvette',
      'variable_kestrel',
      'grid_racer',
      'red_marlin',
      'teardrop_probe',
      'golden_longshot',
      'zealot_lantern',
    ];
  await page.route(/\/runs\/daily/, (route) => {
    const day = Number(new URL(route.request().url()).searchParams.get('day') ?? DAY),
      ship = day === DAY ? 'chrome_raider' : 'iron_swarm';
    const run = {
      id: 1,
      name: day === DAY ? 'Vega' : 'Orbit',
      ship,
      points: 900,
      won: 6,
      of: 8,
      upgrades: [],
      repairs: 0,
      at: 0,
      balance: 1,
      mark: null,
      ...more,
    };
    const two = route.request().url().includes('players=2') && {
      partner: 'talon_interceptor',
      opponents: opponents.flatMap((id) => [id, id]),
    };
    return route.fulfill({
      json: { today: DAY, left: 3_600_000, run: { day, seed: 3, ship, opponents, ...two }, runs: [run] },
      headers: ANYONE,
    });
  });
};
/** This browser sent a run of this ship with this secret, which arrived. */
const hasSent = (page: Page, ship: string, secret: string) =>
  page.addInitScript((sent) => localStorage.setItem('starMelee.sentRuns', JSON.stringify([sent])), {
    ship,
    seed: 1,
    secret,
    arrived: true,
  });

test('from the list of the day before to the settings for another name, and back to the same line', async ({
  page,
}) => {
  const secret = '1'.repeat(32),
    mark = (await hashOf(secret)).slice(0, MARK_LENGTH);
  await answerDaily(page, { mark, standIn: true });
  await hasSent(page, 'iron_swarm', secret);
  await openGauntlet(page);
  await pickRun(page, "Today's run");
  await openBoard(page);
  await page.getByRole('button', { name: 'The day before' }).click();
  await page.locator('.shared-runs li', { hasText: 'Orbit' }).getByRole('button').click();
  await page.getByRole('button', { name: 'Set my name' }).click();
  await page.locator('#settings-name').fill('Juno');
  await page.locator('#btn-settings-close').click();
  await expect(page.locator('#btn-rename')).toHaveText('Rename to Juno');
  await expect(page.locator('.shared-runs li')).toContainText('Orbit');
});

test("today's run by mouse: see who comes and the list of the day and of the day before, fly it, and go back to picking a ship", async ({
  page,
}) => {
  await answerDaily(page);
  await openGauntlet(page);
  await pickRun(page, "Today's run");
  await expect(page.locator('.who-comes li')).toHaveCount(8);
  await expect(page.locator('.who-comes li').first()).toContainText('Chain Breaker');
  await openBoard(page);
  await expect(page.locator('#leaderboard')).toContainText('Vega');
  await page.getByRole('button', { name: 'The day before' }).click();
  await expect(page.locator('#leaderboard')).toContainText('Orbit');
  await page.getByRole('button', { name: 'The day after' }).click();
  await expect(page.locator('#leaderboard')).toContainText('Vega');
  await closeBoard(page);
  await page.locator('#btn-fight').click();
  await tick(page);
  expect(await page.evaluate(() => window.starMelee.world!.ships.map((s) => s.cfg.id))).toEqual([
    'chrome_raider',
    'chain_breaker',
  ]);
  await loseFight(page);
  await page.locator('#btn-menu').click();
  await pickRun(page, 'Custom run');
  await expect(page.locator('#players .ships [data-id="talon_interceptor"]')).toHaveClass(/sel/);
});

test('the leaderboard by mouse: from the list of one player to those of two, which leaves the menu as it was', async ({
  page,
}) => {
  await answerDaily(page);
  await openGauntlet(page);
  await openBoard(page);
  await boardSwitch(page, 'Two players').click();
  await expect(page.locator('#all-runs')).toContainText('nobody is on its list yet');
  await boardSwitch(page, "Today's run").click();
  await expect(page.locator('#all-runs')).toContainText('Vega');
  await closeBoard(page);
  await expect(page.locator('#players .player')).toHaveCount(1);
  await expect(page.locator('[data-mode="gauntlet"]')).toContainText('Custom run');
});

test('whoever opens and closes the leaderboard by key gets the focus back on its button', async ({ page }) => {
  await answerDaily(page);
  await openGauntlet(page);
  await page.locator('#btn-board').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#btn-panel-done')).toBeFocused();
  await press(page, 'Escape');
  await expect(page.locator('#btn-board')).toBeFocused();
});

test("Enter again after player 2's seat was taken or left by key doesn't start a run", async ({ page }) => {
  await openGauntlet(page);
  await enterTwice(page, page.locator('#btn-add-player'));
  await expect(page.locator('#players .player')).toHaveCount(2);
  await enterTwice(page, page.locator('#btn-remove-player'));
  await expect(page.locator('#players .player')).toHaveCount(1);
});

test('a computer takes the open seat, and flies', async ({ page }) => {
  await openGauntlet(page);
  await page.locator('#btn-add-wingman').click();
  await page.locator('.player[data-player="1"]').getByRole('button', { name: 'Hard' }).click();
  await page.locator('#btn-fight').click();
  await tick(page);
  await expect(page.locator('#hud')).toContainText('Wingman (Hard)');
  expect(await page.evaluate(() => window.starMelee.coop.run!.wingman)).toBe('hard');
});

/** The first fight with a wingman is won, and both ships are offered something. */
async function choosingWithWingman(page: Page) {
  await openGauntlet(page);
  await page.evaluate(() => {
    const g = window.starMelee;
    g.coop.addWingman();
    g.startMatch({ seed: 5 });
    for (const s of g.world!.ships.slice(0, 2)) s.invuln = 99;
    for (const s of g.world!.ships.slice(2)) g.world!.damageShip(s, 999);
    while (g.state === 'playing') g.tick(1 / 60);
    for (let i = 0; i < 70; i++) g.tick(1 / 60);
  });
  await expect(page.locator('#gauntlet-between')).toBeVisible();
}

test('with a wingman, Enter picks what the arrows went to, and not the button that Tab went to', async ({ page }) => {
  await choosingWithWingman(page);
  await page.locator('[data-offer="0.0"]').focus();
  await press(page, 'ArrowRight');
  await press(page, 'Enter');
  expect(await page.evaluate(() => window.starMelee.coop.run!.picked)).toEqual([null, 0]);
});

test("nor while today's run for two is still on its way", async ({ page }) => {
  await answerDaily(page);
  await openGauntlet(page);
  await pickRun(page, "Today's run");
  await expect(page.locator('.todays-run li')).toHaveCount(1);
  const add = page.locator('#btn-add-player');
  await add.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.todays-run li')).toHaveCount(2);
  await page.keyboard.press('Enter');
  await tick(page, 2);
  expect(await gameState(page)).toBe('menu');
});

/** Today's run with a wingman is on the menu: the card of the ship that the wingman flies. */
async function wingmansCard(page: Page) {
  await answerDaily(page);
  await openGauntlet(page);
  await page.evaluate(() => {
    window.starMelee.coop.addWingman();
    window.starMelee.runMode.setToday(true);
  });
  await expect(page.locator('.todays-run .skill')).toBeVisible();
  return page.locator('.todays-run li').nth(1);
}

for (const [what, use] of [
  ['a computer', { viewport: { width: 1366, height: 768 } }],
  ['a phone', { viewport: { width: 667, height: 311 }, hasTouch: true, isMobile: true }],
] as const) {
  test.describe(`the ✕ of today's wingman on ${what}`, () => {
    test.use(use);

    test("is in the upper right corner of their ship's card", async ({ page }) => {
      const card = await wingmansCard(page),
        box = (await card.boundingBox())!,
        remove = (await card.getByRole('button', { name: 'Remove the wingman' }).boundingBox())!;
      expect(remove.y - box.y, 'at the top').toBeLessThan(18);
      expect(box.x + box.width - (remove.x + remove.width), 'at the right edge').toBeLessThan(18);
    });

    test('sends them off at a press, with no area of the skill over it', async ({ page }) => {
      const card = await wingmansCard(page);
      await card.getByRole('button', { name: 'Remove the wingman' }).click();
      await expect(page.locator('#btn-add-wingman')).toBeVisible();
    });

    test("leaves them at a press just over it, on the card of player 1's ship", async ({ page }) => {
      const card = await wingmansCard(page),
        remove = (await card.getByRole('button', { name: 'Remove the wingman' }).boundingBox())!;
      await page.mouse.click(remove.x + remove.width / 2, (await card.boundingBox())!.y - 2);
      await tick(page);
      await expect(card.getByRole('button', { name: 'Remove the wingman' })).toBeVisible();
    });
  });
}

test("two players by mouse: player 2 takes the open seat, and they fly today's run for two", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await answerDaily(page);
  await openGauntlet(page);
  await page.locator('#btn-add-player').click();
  await expect(page.locator('.player[data-player="1"] .ships')).toBeVisible();
  await page.locator('#btn-remove-player').click();
  await expect(page.locator('#players .player')).toHaveCount(1);
  await page.locator('#btn-add-player').click();
  await pickRun(page, "Today's run");
  await expect(page.locator('.todays-run li')).toHaveCount(2);
  const [map, card] = await Promise.all(
    ['#todays-map', '.picked-sheet.p1'].map((at) => page.locator(at).boundingBox()),
  );
  expect(card!.x, "the card of player 2's ship is right of the map").toBeGreaterThanOrEqual(map!.x + map!.width);
  await page.locator('#btn-fight').click();
  await tick(page);
  expect(await page.evaluate(() => window.starMelee.world!.ships.slice(0, 2).map((s) => s.cfg.id))).toEqual([
    'chrome_raider',
    'talon_interceptor',
  ]);
});

/** The daily run can't be reached, until what this returns is called. */
const dailyDown = async (page: Page) => {
  let down = true;
  await page.route(/\/runs\/daily/, (route) => (down ? route.abort() : route.fallback()));
  return () => {
    down = false;
  };
};

test('Enter again after "Try again" has brought today\'s run doesn\'t start it', async ({ page }) => {
  await answerDaily(page);
  const back = await dailyDown(page);
  await openGauntlet(page);
  await pickRun(page, "Today's run");
  const again = page.locator('#players').getByRole('button', { name: 'Try again' });
  await expect(again).toBeVisible();
  back();
  await enterTwice(page, again);
  await expect(page.locator('.who-comes li')).toHaveCount(8);
});

test('what took the focus from "Try again" still has it after a look at another window', async ({ page }) => {
  await answerDaily(page);
  const back = await dailyDown(page);
  await openGauntlet(page);
  await pickRun(page, "Today's run");
  const again = page.getByRole('button', { name: 'Try again' });
  await expect(again).toBeVisible();
  back();
  await again.focus();
  await page.keyboard.press('Enter');
  const run = page.locator('.todays-run');
  await expect(run).toBeFocused();
  await run.evaluate((h) => h.dispatchEvent(new FocusEvent('blur'))); // as when the window loses the focus: the page's own stays
  await expect(run).toBeFocused();
});

test('Enter again after "Try again" has brought the list of another day doesn\'t start a run', async ({ page }) => {
  await answerDaily(page);
  await openGauntlet(page);
  await pickRun(page, "Today's run");
  await openBoard(page);
  await expect(page.locator('#leaderboard')).toContainText('Vega');
  const back = await dailyDown(page);
  await page.getByRole('button', { name: 'The day before' }).click();
  const again = page.locator('#leaderboard').getByRole('button', { name: 'Try again' });
  await expect(again).toBeVisible();
  back();
  await enterTwice(page, again);
  await expect(page.locator('.shared-runs li')).toContainText('Orbit');
});

for (const what of ['.todays-run .name', '#todays-map h2']) {
  test(`a click on ${what} takes no Enter from the start of today's run`, async ({ page }) => {
    await answerDaily(page);
    await openGauntlet(page);
    await pickRun(page, "Today's run");
    await page.locator(what).click();
    await page.keyboard.press('Enter');
    await tick(page);
    expect(await gameState(page)).toBe('playing');
  });
}

/** The leaderboard has this one run, and renames it when asked. What it was asked is in what this returns. */
const answerWithRun = async (page: Page, run: object) => {
  const asked: unknown[] = [];
  await page.route(/workers\.dev\/runs/, (route) => {
    const rename = route.request().url().endsWith('/rename');
    if (rename) asked.push(route.request().postDataJSON());
    return route.fulfill({ json: rename ? { renamed: true } : { runs: [run] }, headers: ANYONE });
  });
  return asked;
};

test('a player sees a mark on a run whose name was replaced, and gives it theirs in its line', async ({ page }) => {
  const secret = '1'.repeat(32);
  const asked = await answerWithRun(page, {
    id: 1,
    name: 'Pilot 4821',
    ship: 'red_marlin',
    points: 900,
    won: 6,
    of: 8,
    upgrades: [],
    repairs: 0,
    at: 0,
    balance: 1,
    mark: (await hashOf(secret)).slice(0, MARK_LENGTH),
    standIn: true,
  });
  await hasSent(page, 'red_marlin', secret);
  await openGauntlet(page);
  await openBoard(page);
  await expect(page.locator('.stand-in')).toHaveAttribute('title', /looked rude/);
  await page.locator('.shared-runs li').getByRole('button').click();
  await page.getByRole('button', { name: 'Set my name' }).click();
  await page.locator('#settings-name').fill('Juno');
  await page.locator('#btn-settings-close').click(); // (back to the same line)
  await page.locator('#btn-rename').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.rename-run')).toHaveText('It will be called Juno soon.');
  await expect(page.locator('.rename-run')).toBeFocused(); // or the next Enter would start a run
  await expect(page.locator('.stand-in')).toHaveCount(0);
  expect(asked).toEqual([{ secret, name: 'Juno', sameDay: [] }]);
});

/** Nobody is on the list of the season that is on, and these are on that of the one before. It can be taken down. */
const answerBySeason = async (page: Page, before: object[]) => {
  const service = { down: false };
  await page.route(/workers\.dev\/runs/, (route) => {
    if (service.down) return route.abort();
    const now = route.request().url().endsWith(`=${SEASON}`);
    return route.fulfill({ json: { runs: now ? [] : before }, headers: ANYONE });
  });
  return service;
};

test('the leaderboard: an empty new season, the season before it, and back', async ({ page }) => {
  const old = [
    {
      id: 1,
      name: 'Ann',
      ship: 'red_marlin',
      points: 900,
      won: 8,
      of: 8,
      upgrades: ['gyros'],
      repairs: 1,
      at: 1,
      balance: 3,
    },
  ];
  const service = await answerBySeason(page, old);
  await openGauntlet(page);
  await openBoard(page);
  await expect(page.locator('#btn-season-before')).toBeVisible(); // or the first list is what fails
  service.down = true;
  await page.locator('#btn-season-before').click();
  const again = page.locator('#leaderboard').getByRole('button', { name: 'Try again' });
  await expect(again).toBeVisible();
  service.down = false;
  await enterTwice(page, again);
  await expect(page.locator('.shared-runs li')).toHaveCount(1);
  await page.getByRole('button', { name: 'The season after' }).click();
  await enterTwice(page, page.locator('#btn-season-before'));
  await page.getByRole('button', { name: 'The season after' }).click();
  await expect(page.locator('#leaderboard')).toContainText(`Season ${SEASON}, now`);
  // The next look begins with the newest season.
  await page.getByRole('button', { name: 'The season before' }).click();
  await closeBoard(page);
  await openBoard(page);
  await expect(page.locator('#btn-season-before')).toBeVisible();
});

/** Runs of the leaderboard of which every third is of version 3, and the rest of version 4. */
const listedRuns = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    name: i ? `Pilot ${i}` : 'Ann',
    ship: 'red_marlin',
    points: 3000 - i,
    won: 8,
    of: 8,
    upgrades: ['gyros'],
    repairs: 1,
    at: i,
    balance: i % 3 ? 4 : 3,
  }));
/** What the service says to a run that is sent to it. */
const SAYS = {
  taken: { status: 202, json: { taken: true } },
  'bad name': { status: 400, json: { error: 'name' } },
  down: { status: 500, json: {} },
  'not a run': { status: 400, json: { error: 'not-a-run' } },
};
/** A leaderboard with these runs. What it says to a run sent to it can be changed, and the names it was sent under are kept. */
const leaderboardService = async (page: Page, runs: object[]) => {
  const service = { says: 'taken' as keyof typeof SAYS, sentAs: [] as string[] };
  await page.route(/workers\.dev\/runs/, (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { runs }, headers: ANYONE });
    service.sentAs.push(route.request().postDataJSON().name);
    return route.fulfill({ ...SAYS[service.says], headers: ANYONE });
  });
  return service;
};
/** Where the leaderboard's panel, its two lists and its button are. */
const placesOnBoard = (page: Page) =>
  Promise.all(
    ['#leaderboard', '#own-runs', '#all-runs', '#btn-panel-done'].map((at) => page.locator(at).boundingBox()),
  );
/** The game is of this balance version. */
const setBalance = (page: Page, balance: number) =>
  page.evaluate((balance) => {
    const g = window.starMelee;
    g.gauntlet.leaderboard.balance = balance;
    g.render();
  }, balance);
/** The player is called this, and these are their own best runs. */
const playAs = (page: Page, name: string, best: object[]) =>
  page.evaluate(
    ({ name, best }) => {
      const g = window.starMelee;
      g.setMyName(name);
      g.gauntlet.bestRuns = best as typeof g.gauntlet.bestRuns;
      g.render();
    },
    { name, best },
  );
/**
 * The list has a run of every ship, each under this name. For each run on the list, how many lines each of its tags is
 * on.
 */
const tagLines = (page: Page, name: string) =>
  page.evaluate(async (name) => {
    const g = window.starMelee;
    g.gauntlet.leaderboard.runs = g.config.ships.map((s, id) => ({
      id,
      name,
      ship: s.id,
      points: 3000,
      won: 8,
      of: 8,
      upgrades: [],
      repairs: 0,
      at: 0,
      balance: 5,
    }));
    g.render();
    await new Promise(requestAnimationFrame);
    return [...document.querySelectorAll('.shared-runs li')].map((li) =>
      [...li.querySelectorAll('.version')].map((tag) => tag.getClientRects().length).filter(Boolean),
    );
  }, name);
/** The run that was just over is this one, and has yet to be sent. */
const finishedRun = (page: Page, seed: number) =>
  page.evaluate((run) => {
    const g = window.starMelee;
    g.gauntlet.toSend = run;
    g.render();
  }, aRun(seed));
/** Back on the menu with these runs waiting to be sent, the first of which has failed for long. */
const waitingRuns = (page: Page, ...seeds: number[]) =>
  page.evaluate((runs) => {
    const g = window.starMelee,
      { unsent } = g.gauntlet.leaderboard;
    for (const run of runs) unsent.add(run, 'Sam R');
    unsent.change(runs[0], { tries: 3 });
    g.showMenu();
  }, seeds.map(aRun));
/** Back on the menu, with this run held because the player has no name yet. */
const heldRun = (page: Page, seed: number) =>
  page.evaluate((run) => {
    const g = window.starMelee;
    g.setMyName('');
    g.gauntlet.leaderboard.keep(run);
    g.showMenu();
  }, aRun(seed));

const dropKeptRuns = (page: Page) => page.evaluate(() => window.starMelee.gauntlet.leaderboard.unnamed.write([]));

const savedKeptRuns = (page: Page) => page.evaluate(() => localStorage.getItem('starMelee.heldRuns'));

test('the leaderboard: look at it from the menu, and send a run to it under a typed name', async ({ page }) => {
  const shown = listedRuns(30),
    service = await leaderboardService(page, shown),
    runs = page.locator('.shared-runs li');
  service.says = 'bad name';

  await test.step('a long list scrolls in its panel: switching to a shorter one moves nothing', async () => {
    await openGauntlet(page);
    await inALine(page);
    await setBalance(page, 4);
    await openBoard(page);
    await expect(runs).toHaveCount(30);
    const before = await placesOnBoard(page);
    await boardSwitch(page, "Today's run").click();
    expect(await placesOnBoard(page)).toEqual(before);
    await boardSwitch(page, 'Custom run').click();
  });

  await test.step("the player's own runs are marked there", async () => {
    const { id: _id, name, ...own } = shown[0];
    await playAs(page, name, [own]);
    await expect(runs.first()).toHaveAttribute('aria-current', 'true');
    await playAs(page, '', []);
  });

  await test.step('a run opens at the bottom', async () => {
    await runs.last().getByRole('button').click();
    await expect(page.locator('.shared-runs .picks')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.shared-runs .picks')).toHaveText('Gyros, 1 repair');
  });

  await test.step('only the runs of the latest version can be shown', async () => {
    const only = page.getByRole('button', { name: 'Only v4 runs' });
    await only.click();
    await expect(runs).toHaveCount(20);
    await expect(only).toHaveAttribute('aria-pressed', 'true');
    await setBalance(page, 5);
    await expect(page.locator('#leaderboard')).toContainText('Nobody has a run on v5 yet');
    await page.getByRole('button', { name: 'Only v5 runs' }).click();
    await expect(runs).toHaveCount(30);
  });

  await test.step('in a narrow list, each run still has one tag, in one piece, whatever the ship is called', async () => {
    await page.setViewportSize({ width: 960, height: 640 });
    const tags = [
      ...(await tagLines(page, 'Ann')),
      ...(await tagLines(page, 'Pilot')),
      ...(await tagLines(page, 'Christopher Lee')),
    ];
    expect(tags.length).toBeGreaterThan(100);
    expect(tags.filter((lines) => lines.join() !== '1')).toEqual([]);
    await page.setViewportSize({ width: 1400, height: 900 });
    await expect(page.locator('#own-runs')).toContainText('None yet');
    await closeBoard(page);
  });

  await test.step('a run is sent under a typed name', async () => {
    await page.locator('#btn-fight').click();
    await tick(page);
    await winFight(page);
    await offers(page).first().click();
    await loseFight(page);
    // (The run just flown, with no name, is held where the build counts as a release, as on CI. It would go with the next.)
    await dropKeptRuns(page);
    await finishedRun(page, 1);
    await page.locator('#btn-send-run').click();
    await expect(page.locator('#send-run')).toContainText('Type a name first');
    await page.locator('#run-name').pressSequentially('Sam R');
    // Enter goes on to the button, which keeps the focus: no Enter starts a new run before this one is sent.
    await press(page, 'Enter');
    await expect(page.locator('#btn-send-run')).toBeFocused();
    await press(page, 'Enter');
    await expect(page.locator('#send-run')).toContainText('Try another');
    await expect(page.locator('#btn-send-run')).toBeFocused();
    service.says = 'taken';
    await press(page, 'Enter');
    await expect(page.locator('#send-run')).toHaveText(/^Sent! /);
    expect(await gameState(page)).toBe('over');
    expect(service.sentAs).toEqual(['Sam R', 'Sam R']);
  });

  await test.step("runs that didn't arrive have one button on the leaderboard", async () => {
    await waitingRuns(page, 2, 3);
    await openBoard(page);
    await page.locator('#btn-resend').focus();
    await press(page, 'Enter');
    await expect(page.locator('#leaderboard .unsent')).toHaveText('All your runs are sent.');
    expect(service.sentAs).toHaveLength(4);
    // The button is gone, and one more Enter meant for it does nothing. The next closes the leaderboard, and the one after is the menu's again.
    await press(page, 'Enter');
    await expect(page.locator('#leaderboard')).toBeVisible();
    await press(page, 'Enter');
    await expect(page.locator('#leaderboard')).toHaveCount(0);
    expect(await gameState(page)).toBe('menu');
    await page.locator('#btn-fight').focus();
    await press(page, 'Enter');
    expect(await gameState(page)).toBe('playing');
  });

  await test.step('that a run was refused stays until OK is pressed, not by an Enter too many', async () => {
    await loseFight(page);
    await waitingRuns(page, 5);
    service.says = 'not a run';
    await openBoard(page);
    await page.locator('#btn-resend').focus();
    await press(page, 'Enter');
    await expect(page.locator('#btn-forget-over')).toBeVisible();
    await press(page, 'Enter');
    await expect(page.locator('#leaderboard .unsent')).toContainText("can't take a run");
    service.says = 'taken';
    await page.locator('#btn-forget-over').focus();
    await press(page, 'Enter');
    await expect(page.locator('#btn-forget-over')).toHaveCount(0);
    await press(page, 'Enter');
    await expect(page.locator('#leaderboard')).toBeVisible();
    await closeBoard(page);
    await page.locator('#btn-fight').click();
    await tick(page);
  });

  await test.step("the same for a run that couldn't be sent", async () => {
    service.says = 'down';
    await loseFight(page);
    await finishedRun(page, 4);
    await page.locator('#btn-send-run').focus();
    await press(page, 'Enter');
    await expect(page.locator('#send-run')).toContainText('sent by itself later');
    await press(page, 'Enter');
    expect(await gameState(page)).toBe('over');
    await press(page, 'Enter');
    expect(await gameState(page)).toBe('playing');
  });

  await test.step('a run that waits for a name goes once the settings are left with one', async () => {
    service.says = 'taken';
    await loseFight(page);
    await heldRun(page, 6);
    await page.locator('#btn-settings').click();
    await page.locator('#settings-name').pressSequentially('Kim');
    const sentBefore = service.sentAs.length;
    expect(await savedKeptRuns(page)).not.toBeNull(); // the name may be half typed
    await page.locator('#btn-settings-close').click();
    await expect.poll(() => service.sentAs.slice(sentBefore), { timeout: 15_000 }).toContain('Kim');
  });
});

/** A leaderboard of thirty runs, that says it was asked too often for a deletion, until it is `reached`. */
const leaderboardToDeleteFrom = async (page: Page) => {
  const runs = Array.from({ length: 30 }, (_, i) => ({
      id: i + 1,
      name: `Pilot ${i}`,
      ship: 'red_marlin',
      points: 3000 - i,
      won: 8,
      of: 8,
      upgrades: [],
      repairs: 1,
      at: i,
      balance: 1,
    })),
    service = { reached: false, deletions: 0 };
  await page.route(/workers\.dev\/runs/, (route) => {
    if (!route.request().url().endsWith('/delete')) return route.fulfill({ json: { runs }, headers: ANYONE });
    service.deletions++;
    return route.fulfill(
      service.reached
        ? { json: { deleted: [1] }, headers: ANYONE }
        : { status: 429, json: { error: 'too-often' }, headers: ANYONE },
    );
  });
  return service;
};
/** This browser has sent three runs, and the name of the third was refused: the most there can be above the list. */
const threeSentOneRefused = (page: Page) =>
  page.evaluate(
    (runs) => {
      const g = window.starMelee,
        { sent, unsent } = g.gauntlet.leaderboard;
      for (const run of runs) sent.secretOf(run);
      unsent.add(runs[2], 'Sam R');
      unsent.change(runs[2], { badName: true });
      g.render();
    },
    [aRun(1), aRun(2), aRun(3)],
  );
/** No run waits to be sent any more. */
const dropUnsent = (page: Page) =>
  page.evaluate(() => {
    window.starMelee.gauntlet.leaderboard.unsent.write([]);
    window.starMelee.render();
  });
/** This run waits to be sent under a name that was refused. */
const refusedName = (page: Page, seed: number) =>
  page.evaluate((run) => {
    const g = window.starMelee,
      { unsent } = g.gauntlet.leaderboard;
    unsent.add(run, 'Rude');
    unsent.change(run, { badName: true });
    g.render();
  }, aRun(seed));
/** A run that the browser has sent and can delete, though there is no such run. */
const ANOTHER_RUN = { release: '', ship: 'x', seed: 9, picks: [], keys: '', points: 0 };
const sentAnother = (page: Page) =>
  page.evaluate((run) => {
    const g = window.starMelee;
    g.gauntlet.leaderboard.sent.secretOf(run);
    g.render();
  }, ANOTHER_RUN);
/** Is the list of everyone's runs what is seen at this spot? */
const allRunsAt = (page: Page, x: number, y: number) =>
  page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('#all-runs'), [x, y]);

async function allRunsReachBelowTheirPanel(page: Page): Promise<boolean> {
  const panel = (await page.locator('#all-runs').boundingBox())!;
  return allRunsAt(page, panel.x + panel.width / 2, panel.y + panel.height + 4);
}

/** A click that no mouse or key has a part in. */
const clickByScript = (button: Locator) => button.evaluate((b) => (b as HTMLButtonElement).click());

/** Each of these holds a button for longer than it takes, but not as it has to be held. */
async function holdAndSlideAway(page: Page, button: Locator): Promise<void> {
  await button.hover();
  await page.mouse.down();
  await page.mouse.move(0, 0);
  await tick(page, 70);
  await page.mouse.up();
}
async function holdWithTheRightButton(page: Page, button: Locator): Promise<void> {
  await button.hover();
  await page.mouse.down({ button: 'right' });
  await tick(page, 70);
  await page.mouse.up({ button: 'right' });
}
async function holdSpaceAndLoseTheFocus(page: Page, button: Locator): Promise<void> {
  await button.focus();
  await page.keyboard.down(' ');
  await button.blur();
  await tick(page, 70);
  await page.keyboard.up(' ');
}

const deletionUnderWay = (page: Page) => page.evaluate(() => window.starMelee.gauntlet.leaderboard.deleting);

const forgetTheSentRuns = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee;
    g.gauntlet.leaderboard.sent.write([]);
    g.render();
  });

test('runs are deleted by holding a button', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const service = await leaderboardToDeleteFrom(page),
    button = page.locator('#btn-delete-runs'),
    note = page.locator('#delete-note');

  await test.step('the list stays in its place, whatever is above it', async () => {
    await openGauntlet(page);
    await threeSentOneRefused(page);
    await openBoard(page);
    await expect(page.locator('.shared-runs li')).toHaveCount(30);
    expect((await page.locator('.shared-runs').boundingBox())!.height).toBeGreaterThanOrEqual(60);
    expect(await allRunsReachBelowTheirPanel(page), 'nothing lies over what is below').toBe(false);
    await dropUnsent(page);
    await setBalance(page, 1); // (a build without git's history has none)
    expect((await page.locator('.shared-runs').boundingBox())!.height).toBeGreaterThanOrEqual(60);
    expect((await spill(page.locator('#all-runs'))).down, 'all of it is in view').toBeLessThanOrEqual(0);
    await expect(note).toContainText('3 runs sent');
  });

  await test.step('a run whose name was refused gets another in a box above the list, and Enter sends it', async () => {
    await refusedName(page, 3);
    await expect(page.locator('#own-runs .unsent')).toContainText('refuses the name');
    await expect(page.locator('.name-box')).toHaveCount(1);
    await page.locator('#unsent-name').fill('Bob');
    await press(page, 'Enter');
    await expect(page.locator('#btn-resend'), 'where the next Enter sends it').toBeFocused();
    await dropUnsent(page);
    await page.evaluate(() => window.starMelee.setMyName(''));
  });

  await test.step('let go too early, by any means, it does nothing', async () => {
    await expect(button).toHaveText('Delete my runs (hold)');
    await button.click();
    await button.press('Enter');
    await clickByScript(button);
    await tick(page, 70);
    await holdAndSlideAway(page, button);
    await holdWithTheRightButton(page, button);
    await holdSpaceAndLoseTheFocus(page, button);
    expect(await deletionUnderWay(page), 'nothing was asked for').toBeNull();
    expect(service.deletions).toBe(0);
  });

  await test.step('held on after that has failed, it is not a second press', async () => {
    await button.focus();
    await page.keyboard.down(' ');
    await tick(page, 70);
    await expect(note).toContainText('Try again in a minute');
    await page.keyboard.down(' ');
    await tick(page, 70);
    await page.keyboard.up(' ');
    await expect(note).toContainText('Try again in a minute');
    expect(service.deletions).toBe(1);
  });

  await test.step("the focus doesn't get lost as the button goes, or Enter would start a run", async () => {
    service.reached = true;
    await button.hover();
    await button.focus();
    await page.keyboard.down('Enter');
    await page.mouse.move(0, 0); // as when the button moves from under a resting mouse: it cuts no key's hold short
    await tick(page, 70);
    await expect(page.locator('.delete-runs')).toHaveText('Your runs are deleted.');
    await page.keyboard.down('Enter'); // repeats, as it is still held
    await page.keyboard.up('Enter');
    await press(page, 'Enter');
    expect(await gameState(page)).toBe('menu');
    await expect(page.locator('.shared-runs li').first()).toContainText('Pilot 1');
  });

  await test.step('a player who has moved on keeps the focus', async () => {
    await sentAnother(page);
    await button.focus();
    await page.locator('#btn-panel-done').focus();
    await forgetTheSentRuns(page);
    await expect(page.locator('#btn-panel-done')).toBeFocused();
  });
});

test.describe('with a finger', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  /** The style of a held button whose bar is about half, or a little over 60%, of the way. */
  const HALF_FILLED = /accent\) (49|50|51)(\.\d+)?%/,
    SIXTY_PERCENT_FILLED = /accent\) 6\d(\.\d+)?%/;
  /** As the page hears of it when a finger that is not on the button lifts. */
  const liftAnotherFinger = (page: Page) =>
    page.evaluate(() => dispatchEvent(new PointerEvent('pointerup', { pointerId: 999 })));
  /** Chromium takes any slide for scrolling, which ends the touch. An iPhone does only where something can scroll. */
  const neverScroll = (on: Locator) =>
    on.evaluate((el) => {
      el.style.touchAction = 'none';
    });

  /**
   * The player has a run to delete, and holds the button with a finger until it is done, while some other finger lifts
   * halfway.
   */
  const deleteByFinger = async (page: Page, fingers: Awaited<ReturnType<typeof fingersOn>>) => {
    await page.evaluate(() => window.starMelee.gauntlet.leaderboard.nextRun());
    await sentAnother(page);
    const button = page.locator('#btn-delete-runs');
    expect((await button.locator('small').boundingBox())!.width, 'a finger sees the bar instead').toBeLessThanOrEqual(
      1,
    );
    await button.scrollIntoViewIfNeeded();
    await fingers.down('#btn-delete-runs');
    await tick(page, 30);
    await expect(button, 'half filled').toHaveAttribute('style', HALF_FILLED);
    await liftAnotherFinger(page);
    await tick(page, 40);
    await expect(page.locator('.delete-runs')).toHaveText('Your runs are deleted.');
    await fingers.liftAll();
  };

  test('runs are deleted by holding the button, also beside a finger that rests elsewhere', async ({ page }) => {
    await page.route(/workers\.dev\/runs/, (route) =>
      route.fulfill({
        json: route.request().url().endsWith('/delete') ? { deleted: [] } : { runs: [] },
        headers: ANYONE,
      }),
    );
    await openGauntlet(page);
    await page.locator('#btn-board').tap();
    const fingers = await fingersOn(page);
    await test.step('one finger', () => deleteByFinger(page, fingers));
    await test.step('beside a finger that rests elsewhere', async () => {
      await fingers.down({ x: 20, y: 200 });
      await deleteByFinger(page, fingers);
    });
  });

  test('a finger that slides off "End the run" while holding it does not end the run', async ({ page }) => {
    await openGauntlet(page);
    await page.locator('#btn-fight').tap();
    await tick(page);
    await winFight(page);
    const fingers = await fingersOn(page),
      button = page.locator('#btn-between-quit');
    await neverScroll(button);
    const { x, width } = (await button.boundingBox())!,
      on = await middleOf(button),
      finger = await fingers.down(on);
    await tick(page, 20);
    await finger.moveTo({ x: on.x + 5, y: on.y }); // still on it
    await tick(page, 20);
    await expect(button).toHaveAttribute('style', SIXTY_PERCENT_FILLED);
    await finger.moveTo({ x: x + width + 40, y: on.y });
    await finger.moveTo({ x: x + width + 80, y: on.y });
    await finger.moveTo({ x: x + width + 120, y: on.y });
    await tick(page, 90);
    expect(await gameState(page)).toBe('between');
    await expect(button).not.toHaveAttribute('style', /accent/);
    await finger.lift();
    const again = await fingers.down(on); // and held to the end it still works
    await tick(page, 70);
    expect(await gameState(page)).toBe('menu');
    await again.lift();
  });
});

test.describe('on an iPhone SE', () => {
  test.use({ viewport: { width: 667, height: 311 }, hasTouch: true, isMobile: true });

  /** A fight of the gauntlet is won, and the upgrades are up. */
  const choosing = async (page: Page) => {
    await openGame(page);
    await beginRun(page);
    await winFight(page);
    return fingersOn(page);
  };

  test('letting go of "End the run" does not press "Fight!", which comes up under the finger', async ({ page }) => {
    const fingers = await choosing(page),
      { x, y, height } = (await page.locator('#btn-between-quit').boundingBox())!,
      spot = { x: x + 10, y: y + height - 8 };
    await fingers.down(spot);
    await tick(page, 70);
    const under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.id, spot);
    expect(under).toBe('btn-fight');
    await fingers.liftAll();
    expect(await gameState(page), 'let go').toBe('menu');
    await fingers.tap(spot);
    expect(await gameState(page), 'tapped').toBe('playing');
  });

  test('on the pause screen "End the run" ends the run only if it is held', async ({ page }) => {
    await openGame(page);
    await beginRun(page);
    await page.locator('#touch-pause').tap();
    const quit = page.locator('#btn-quit');
    await quit.tap();
    await tick(page, 70);
    expect(await gameState(page), 'tapped').toBe('paused');
    await hold(page, quit);
    expect(await gameState(page), 'held').toBe('menu');
  });

  test('a thumb picks an upgrade while another finger rests on "End the run"', async ({ page }) => {
    const fingers = await choosing(page),
      thumb = await fingers.down(await middleOf(page.locator('#gauntlet-between .offers button').first()));
    await fingers.down('#btn-between-quit');
    await thumb.lift();
    await expect(page.locator('#gauntlet-between')).toContainText('Choose your way');
  });
});

test.describe('by touch', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('no upgrade looks picked until a key picks one', async ({ page }) => {
    await openGauntlet(page);
    await page.locator('#btn-fight').tap();
    await tick(page);
    await winFight(page);
    const ring = () =>
      page.locator('#gauntlet-between .offers button.sel').evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(await ring()).toBe('none');
    await press(page, 'ArrowRight');
    expect(await ring()).toBe('solid');
  });
});

test('the player\'s keys take the focus back from "End the run"', async ({ page }) => {
  await openGauntlet(page);
  await inALine(page);
  await press(page, 'Enter');
  await winFight(page);
  // The button comes after the choices, of which there are three or four: some ships have no special to give.
  const choices = await offers(page).count();
  await pressTimes(page, 'Tab', choices + 1);
  await expect(page.locator('#btn-between-quit')).toBeFocused();
  await press(page, 'KeyA');
  await expect(offers(page).nth(choices - 2)).toHaveClass(/sel/);
  await press(page, 'Enter');
  expect(await gameState(page)).toBe('playing');
});

type Box = [string, number, number, number];
/** Where the parts of the menu are: left, top and width. */
const menuLayout = (page: Page): Promise<Box[]> =>
  page.evaluate(() =>
    ['#menu h1', '#mode-tabs', '#players', '#players > :first-child', '#players > :last-child', '#menu-bar'].map(
      (sel): Box => {
        const { x, y, width } = document.querySelector(sel)!.getBoundingClientRect();
        return [sel, Math.round(x), Math.round(y), Math.round(width)];
      },
    ),
  );
/** The parts that are now more than `most` pixels from where they were, or as much narrower or wider. */
const movedSince = (was: Box[], now: Box[], most: number): Box[] =>
  now.filter(([, ...at], i) => {
    const [, ...before] = was[i];
    return at.some((v, j) => Math.abs(v - before[j]) > most);
  });
/** How far the words over the columns reach out of their box. */
const introSpill = async (page: Page) => (await spill(page.locator('#menu .intro'))).down;
/**
 * Pick every ship in turn. Which ships' cards beside the list lie over the words above the columns, and how many cards
 * there are.
 */
const cardsOverWords = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      range = document.createRange(),
      hit: string[] = [];
    let cards = 0;
    range.selectNodeContents(document.querySelector('#menu .intro')!);
    const text = range.getBoundingClientRect();
    for (const { id } of k.config.ships) {
      for (const i of k.coop.isPicked ? [0, 1] : [0]) k.choose(i as PlayerNumber, id);
      for (const card of document.querySelectorAll('.picked-sheet')) {
        const c = card.getBoundingClientRect();
        if (c.width) cards++;
        if (c.width && window.overlapping(c, text)) hit.push(id);
      }
    }
    return { hit, cards: cards / k.config.ships.length };
  });
/** At this size, neither the gauntlet nor today's run moves anything in the menu, and all fits. */
const checkMenuForOne = async (page: Page, width: number, height: number, cards: number) => {
  await page.setViewportSize({ width, height });
  await page.evaluate(() => window.starMelee.setMode('duel'));
  const duel = await menuLayout(page);
  await page.evaluate(() => window.starMelee.setMode('gauntlet'));
  // (The lit tab's bolder name takes a few pixels, more in some fonts.)
  expect(movedSince(duel, await menuLayout(page), 8), `${width}x${height}`).toEqual([]);
  const picking = await menuLayout(page);
  expect(await introSpill(page), `the text for one fits at ${width}x${height}`).toBeLessThanOrEqual(0);
  await page.evaluate(() => window.starMelee.gauntlet.setToday(true));
  await expect(page.locator('.who-comes')).toBeVisible();
  expect(await menuLayout(page), `today's run at ${width}x${height}`).toEqual(picking);
  expect(await introSpill(page), `the text of today's run fits at ${width}x${height}`).toBeLessThanOrEqual(0);
  expect(
    await page
      .locator('#players > *')
      .evaluateAll((panels) => panels.filter((p) => p.scrollWidth > p.clientWidth + 1).map((p) => p.id || p.className)),
    `nothing is wider than its panel at ${width}x${height}`,
  ).toEqual([]);
  await page.evaluate(() => window.starMelee.gauntlet.setToday(false));
  expect(await cardsOverWords(page), `${width}x${height}`).toEqual({ hit: [], cards });
};
/** At this size, player 2 taking a seat moves nothing either, and all still fits. */
const checkMenuForTwo = async (page: Page, width: number, height: number) => {
  const alone = await menuLayout(page);
  await page.locator('#btn-add-player').click();
  await expect(page.locator('#players .player')).toHaveCount(2);
  expect(movedSince(alone, await menuLayout(page), 2), `for two at ${width}x${height}`).toEqual([]);
  expect(await introSpill(page), `the text for two fits at ${width}x${height}`).toBeLessThanOrEqual(0);
  expect(await cardsOverWords(page), `for two at ${width}x${height}`).toEqual({ hit: [], cards: 2 });
  await page.locator('#btn-remove-player').click();
};
const openMenuWithDaily = async (page: Page) => {
  await answerDaily(page);
  await openGame(page);
};
const MENU_FITS =
  "switching to the gauntlet and to today's run moves nothing in the menu, and its words fit, with nothing over them";

test.describe('on a phone or tablet', () => {
  test.use({ hasTouch: true, isMobile: true });

  test(MENU_FITS, async ({ page }) => {
    await openMenuWithDaily(page);
    // (By touch there is no card beside the list to cover anything, and a gauntlet is for one.)
    for (const [width, height] of [
      [667, 311],
      [844, 390],
      [1024, 768],
    ]) {
      await checkMenuForOne(page, width, height, 0);
    }
    await page.locator('#btn-fight').tap();
    await tick(page);
    const line = (await page.locator('#run-line').boundingBox())!,
      pause = (await page.locator('#touch-pause').boundingBox())!;
    expect(line.y, 'clear of the pause button').toBeGreaterThanOrEqual(pause.y + pause.height);
  });
});

test.describe('on a computer', () => {
  test.use({ hasTouch: false, isMobile: false });

  test(MENU_FITS, async ({ page }) => {
    await openMenuWithDaily(page);
    for (const [width, height] of [
      [1024, 650],
      [1280, 650],
      [1280, 720],
      [1366, 650],
      [1920, 1080],
    ]) {
      await checkMenuForOne(page, width, height, 1);
      await checkMenuForTwo(page, width, height);
    }
  });
});

test.describe('on a small phone', () => {
  test.use({ viewport: { width: 568, height: 320 }, hasTouch: true, isMobile: true });

  type Thumb = { x: number; y: number };
  type Fingers = Awaited<ReturnType<typeof fingersOn>>;
  /** Where a thumb of the stick is over this button, once the fight is won and the button is there. */
  const thumbOver = async (page: Page, sel: string): Promise<Thumb> => {
    await beginRun(page);
    await winFight(page);
    const button = (await page.locator(sel).first().boundingBox())!,
      stick = await page.evaluate(() => innerWidth / 2);
    return { x: Math.min(button.x + button.width / 2, stick - 10), y: button.y + button.height / 2 };
  };
  /** The screen between two fights has only just come up, and takes no press yet. */
  const asTheScreenComesUp = (page: Page) =>
    page.evaluate(() => {
      window.starMelee.goingOnline.dialogGrace = 1;
    });
  const tapIt = (page: Page, thumb: Thumb) => page.touchscreen.tap(thumb.x, thumb.y);
  /** A button that has to be held: a tap does nothing. */
  const holdIt = async (page: Page, thumb: Thumb, fingers: Fingers) => {
    await tapIt(page, thumb);
    await tick(page, 70);
    expect(await gameState(page), 'tapped').toBe('between');
    await fingers.down(thumb);
    await tick(page, 70);
    await fingers.liftAll();
  };

  for (const [what, sel, pressIt] of [
    ['the first choice', '#gauntlet-between .offers button', tapIt],
    ['End the run', '#btn-between-quit', holdIt],
  ] as const) {
    test(`a thumb still flying, or lifting off the stick, does not press ${what}`, async ({ page }) => {
      await openGame(page);
      await inALine(page);
      const thumb = await thumbOver(page, sel); // over the button, and the stick before it
      await beginRun(page);
      const fingers = await fingersOn(page);
      await fingers.down(thumb);
      await winFight(page);
      await fingers.liftAll();
      await tick(page);
      expect(await gameState(page), 'lifted').toBe('between');
      await asTheScreenComesUp(page);
      await tapIt(page, thumb);
      await tick(page);
      expect(await gameState(page), 'tapped at once').toBe('between');
      await tick(page, 70);
      await pressIt(page, thumb, fingers);
      expect(await gameState(page)).not.toBe('between');
    });
  }
});

/** A run for two has won six fights, and the screen between two is up. */
const winSixFightsTogether = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.setMode('gauntlet');
    k.coop.setTogether(true);
    k.startMatch({ seed: 5 });
    const takeTheLastUpgrades = () => {
      const run = k.coop.run!;
      for (const i of [0, 1])
        run.pick(
          i as PlayerNumber,
          run.offers(i as PlayerNumber).findLastIndex((o) => 'upgrade' in o && !o.upgrade.graft),
        );
    };
    while (k.coop.run!.won < 6) {
      k.coop.run!.finishFight([9, 0]);
      takeTheLastUpgrades();
    }
    for (const s of k.world!.ships.slice(1)) k.world!.damageShip(s, 999);
    while (k.state === 'playing') k.tick(1 / 60);
    while (k.goingOnline.dialogGrace > 0) k.tick(1 / 60);
  });

/**
 * Two players have won six fights, and the second ship was lost in the last. As much is on the screen as there can be:
 * upgrades that all differ on both sides, and the longest choices.
 */
const fullScreenBetween = async (page: Page) => {
  await openGame(page);
  await inALine(page);
  await winSixFightsTogether(page);
  const longest = [
    await longOffers('variable_kestrel', 'Transporter Charge'),
    await longOffers('ravager_hulk', 'Boarding Harpoons'),
  ];
  await page.evaluate((offers) => {
    const k = window.starMelee;
    offers.forEach((own, i) => {
      k.coop.run!.runs[i].offers = own;
    });
    k.render();
  }, longest);
};

test('two players pick between fights with the mouse or their keys', async ({ page }) => {
  await noPixels(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await fullScreenBetween(page);
  const between = page.locator('#gauntlet-between'),
    column = (i: number) => between.locator(`[data-player="${i}"]`);
  await expect(column(1)).toContainText('towed home');
  // Online there is a bar of buttons at the bottom as well, and a line about the other player. (With both, the longest choices scroll a little in the lowest window.)
  await between.evaluate((el) => {
    el.style.paddingBottom = '84px';
  });
  expect((await spill(between)).down).toBeLessThanOrEqual(0);
  await column(0).locator('.offers button').nth(1).click();
  await expect(column(0).locator('.state')).toHaveText('Ready');
  // (The button that was clicked must not keep player 2's keys, or Enter.)
  await page.keyboard.press('KeyK');
  await tick(page);
  await expect(column(1).locator('.offers button').nth(1)).toHaveClass(/\bsel\b/);
  await page.keyboard.press('Semicolon');
  await tick(page);
  expect(await page.evaluate(() => window.starMelee.state)).toBe('playing');
  await expect(page.locator('#run-line')).toContainText('Stop 8 of 8');
});

test.describe('on the map', () => {
  /** The first fight is won and the upgrade picked, so that the ways are up. */
  const atTheFork = async (page: Page) => {
    await openGauntlet(page);
    await page.evaluate(() => window.starMelee.startMatch({ seed: 5 }));
    await winFight(page);
    await page.evaluate(() => window.starMelee.gauntlet.choose(1));
    await expect(page.locator('.run-map')).toBeVisible();
  };
  const way = (page: Page) => page.evaluate(() => window.starMelee.gauntlet.run!.path[1]);

  test('a stop on the map itself can be clicked, as its card can', async ({ page }) => {
    await atTheFork(page);
    await page.locator('.run-map [data-stop="1.1"]').click();
    await page.locator('#btn-fly').click();
    expect([await gameState(page), await way(page)]).toEqual(['playing', 1]);
  });

  test('a stop that no way leads to yet does nothing', async ({ page }) => {
    await atTheFork(page);
    await page.locator('.run-map [data-stop="3.0"]').click();
    expect(await gameState(page)).toBe('between');
  });
});

const winAFightTogether = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.setMode('gauntlet');
    k.coop.setTogether(true);
    k.startMatch({ seed: 5 });
    for (const s of k.world!.ships.slice(2)) k.world!.damageShip(s, 999);
    while (k.state === 'playing') k.tick(1 / 60);
  });

test('with more choices than a small window holds, what the keys move to is in view', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 560 });
  await openGame(page, { tweaks: { 'config/gauntlet.json': { choices: 6 } } });
  await winAFightTogether(page);
  const last = page.locator('#gauntlet-between [data-offer="1.5"]');
  await pressTimes(page, 'KeyK', 5);
  await expect(last).toHaveClass(/\bsel\b/);
  await expect(last).toBeInViewport({ ratio: 1 });
});
