// The gauntlet's screens in a browser: buttons, focus, layout and touch. (A run's flow: integration/gauntlet/run.test.ts; its rules: unit/src/gauntlet/gauntlet.test.ts.)
import { test, expect, noPixels, openGame, waitForGame } from '../support/fixtures.ts';
import type { Locator, Page } from '@playwright/test';
import { hashOf, MARK_LENGTH, SEASON } from '../../src/leaderboard/sent-run.ts';
import { loadConfig } from '../../src/config/config.ts';
import { upgradeById, type Offer } from '../../src/gauntlet/gauntlet.ts';
import { readJson } from '../../unit/support/read-json.ts';

test.use({ viewport: { width: 1400, height: 900 } });
test.beforeEach(({ page }) => noPixels(page));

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
/** End the fight: player i's ship is destroyed, or both, the other left with this much crew. */
const destroy = async (page: Page, i: number, left = 5, both = false) => {
  await page.evaluate(
    ([i, left, both]) => {
      const w = window.starMelee.world!;
      w.ships[1 - i].crew = left;
      w.ships[1 - i].invuln = both ? 0 : 99; // (from whatever is flying about)
      for (const ship of both ? w.ships : [w.ships[i]]) w.damageShip(ship, 999);
    },
    [i, left, both] as const,
  );
  await tick(page, 230); // (a second longer than it takes the choice to come up, which clicks have to wait)
};
const openGauntlet = async (page: Page) => {
  await openGame(page);
  await page.getByRole('button', { name: 'Gauntlet' }).click();
  await page.locator('#players .ships [data-id="talon_interceptor"]').click();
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

test('Enter on a way that has the focus flies there, and Space only highlights it', async ({ page }) => {
  await openGauntlet(page);
  await page.locator('#btn-fight').click();
  await tick(page);
  await destroy(page, 1);
  await offers(page).nth(1).click();
  const way = page.locator('#gauntlet-between .ways button').nth(1);
  await way.focus();
  await page.keyboard.press('Space');
  await tick(page);
  expect(await state(page)).toBe('between');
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
  await openGauntlet(page);
  await page.locator('#btn-fight').click();
  await tick(page);
  await expect(page.locator('#run-line')).toHaveText('Stop 1 of 8 · 0 points');
  await destroy(page, 1);
  const name = await offers(page).nth(1).locator('span').first().textContent();
  await offers(page).nth(1).click();
  await page.locator('#gauntlet-between .ways button').nth(1).click();
  await tick(page);
  expect(await state(page)).toBe('between'); // (that only highlights it)
  await expect(page.locator('#gauntlet-between .ways button').nth(1)).toHaveClass(/\bsel\b/);
  await page.locator('#btn-fly').click();
  expect(await state(page)).toBe('playing');
  await destroy(page, 0);
  const runs = page.locator('.best-runs li'),
    picks = page.locator('.best-runs .picks');
  await expect(picks).toHaveText(name!); // the run just played shows them at once
  await page.locator('#btn-menu').click();
  await openBoard(page);
  await expect(runs).toHaveCount(1);
  await expect(picks).toHaveCount(0);
  await runs.getByRole('button', { name: 'Talon Interceptor' }).click();
  await expect(picks).toHaveText(name!);
  await press(page, 'Enter'); // closes the leaderboard: a click leaves no focus on the list
  await expect(page.locator('#leaderboard')).toHaveCount(0);
  await page.locator('#btn-fight').click();
  await tick(page);
  expect(await state(page)).toBe('playing');
  await page.reload();
  await waitForGame(page);
  await openBoard(page);
  await runs.getByRole('button').click();
  await expect(picks).toHaveText(name!);
  await runs.getByRole('button').click();
  await expect(picks).toHaveCount(0);
});

for (const [where, viewport, hasTouch] of [
  ['a full list', { width: 960, height: 640 }, false],
  ["a small phone's panel", { width: 568, height: 320 }, true],
] as const) {
  test.describe(where, () => {
    test.use({ viewport, hasTouch, isMobile: hasTouch });

    test('a run opened at the bottom scrolls into sight', async ({ page }) => {
      await page.addInitScript(() =>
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
      await openGame(page);
      await page.evaluate(() => window.starMelee.setMode('gauntlet'));
      await openBoard(page);
      const last = page.locator('.best-runs li').last().getByRole('button');
      await (hasTouch ? last.tap() : last.click());
      await expect(page.locator('.best-runs .picks')).toBeInViewport({ ratio: 1 });
    });
  });
}

/** Have the service answer with these days' runs, today's first, each with one player on its list. */
const answerDaily = async (page: Page, more: object = {}) => {
  const DAY = 20811,
    opponents = [
      'formic_breaker',
      'torch_corvette',
      'variable_kestrel',
      'grid_lightjet',
      'red_marlin',
      'teardrop_probe',
      'golden_improbability',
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
      headers: { 'access-control-allow-origin': '*' },
    });
  });
};

test('from the list of the day before to the settings for another name, and back to the same line', async ({
  page,
}) => {
  const secret = '1'.repeat(32),
    mark = (await hashOf(secret)).slice(0, MARK_LENGTH);
  await answerDaily(page, { mark, standIn: true });
  await page.addInitScript(
    (secret) =>
      localStorage.setItem(
        'starMelee.sentRuns',
        JSON.stringify([{ ship: 'iron_swarm', seed: 1, secret, arrived: true }]),
      ),
    secret,
  );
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
  await expect(page.locator('.who-comes li').first()).toContainText('Formic Breaker');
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
    'formic_breaker',
  ]);
  await destroy(page, 0);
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
  expect(await state(page)).toBe('menu');
});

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
    expect(await state(page)).toBe('playing');
  });
}

test('a player sees a mark on a run whose name was replaced, and gives it theirs in its line', async ({ page }) => {
  const secret = '1'.repeat(32),
    asked: unknown[] = [];
  const run = {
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
  };
  await page.route(/workers\.dev\/runs/, (route) => {
    const rename = route.request().url().endsWith('/rename');
    if (rename) asked.push(route.request().postDataJSON());
    return route.fulfill({
      json: rename ? { renamed: true } : { runs: [run] },
      headers: { 'access-control-allow-origin': '*' },
    });
  });
  await page.addInitScript(
    (secret) =>
      localStorage.setItem(
        'starMelee.sentRuns',
        JSON.stringify([{ ship: 'red_marlin', seed: 1, secret, arrived: true }]),
      ),
    secret,
  );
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
  let down = false;
  await page.route(/workers\.dev\/runs/, (route) =>
    down
      ? route.abort()
      : route.fulfill({
          json: { runs: route.request().url().endsWith(`=${SEASON}`) ? [] : old },
          headers: { 'access-control-allow-origin': '*' },
        }),
  );
  await openGauntlet(page);
  await openBoard(page);
  await expect(page.locator('#btn-season-before')).toBeVisible(); // or the first list is what fails
  down = true;
  await page.locator('#btn-season-before').click();
  const again = page.locator('#leaderboard').getByRole('button', { name: 'Try again' });
  await expect(again).toBeVisible();
  down = false;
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

test('the leaderboard: look at it from the menu, and send a run to it under a typed name', async ({ page }) => {
  const shown = Array.from({ length: 30 }, (_, i) => ({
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
  let refused = true,
    down = false,
    never = false;
  const sent: string[] = [],
    headers = { 'access-control-allow-origin': '*' };
  await page.route(/workers\.dev\/runs/, (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { runs: shown }, headers });
    sent.push(route.request().postDataJSON().name);
    return route.fulfill(
      never
        ? { status: 400, json: { error: 'not-a-run' }, headers }
        : down
          ? { status: 500, json: {}, headers }
          : refused
            ? { status: 400, json: { error: 'name' }, headers }
            : { status: 202, json: { taken: true }, headers },
    );
  });
  await openGauntlet(page);
  await inALine(page);
  await page.evaluate(() => {
    window.starMelee.gauntlet.leaderboard.balance = 4;
  });
  // A long list scrolls in its panel: switching to a shorter one moves nothing.
  const places = () =>
    Promise.all(
      ['#leaderboard', '#own-runs', '#all-runs', '#btn-panel-done'].map((at) => page.locator(at).boundingBox()),
    );
  await openBoard(page);
  const runs = page.locator('.shared-runs li');
  await expect(runs).toHaveCount(30);
  const before = await places();
  await boardSwitch(page, "Today's run").click();
  expect(await places()).toEqual(before);
  await boardSwitch(page, 'Custom run').click();
  // The player's own runs are marked there.
  await page.evaluate(({ id, name, ...own }) => {
    const g = window.starMelee;
    g.setMyName(name);
    g.gauntlet.bestRuns = [own];
    g.render();
  }, shown[0]);
  await expect(runs.first()).toHaveAttribute('aria-current', 'true');
  await page.evaluate(() => {
    const g = window.starMelee;
    g.gauntlet.bestRuns = [];
    g.setMyName('');
    g.render();
  });
  await runs.last().getByRole('button').click();
  await expect(page.locator('.shared-runs .picks')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.shared-runs .picks')).toHaveText('Gyros, 1 repair');
  const only = page.getByRole('button', { name: 'Only v4 runs' });
  await only.click();
  await expect(runs).toHaveCount(20);
  await expect(only).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => {
    const g = window.starMelee;
    g.gauntlet.leaderboard.balance = 5;
    g.render();
  });
  await expect(page.locator('#leaderboard')).toContainText('Nobody has a run on v5 yet');
  await page.getByRole('button', { name: 'Only v5 runs' }).click();
  await expect(runs).toHaveCount(30);
  // In a narrow list, each run still has one tag, in one piece, whatever the ship is called.
  await page.setViewportSize({ width: 960, height: 640 });
  const tags = await page.evaluate(async () => {
    const g = window.starMelee,
      { leaderboard } = g.gauntlet,
      found: number[][] = [];
    for (const name of ['Ann', 'Pilot', 'Christopher Lee']) {
      leaderboard.runs = g.config.ships.map((s, id) => ({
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
      for (const li of document.querySelectorAll('.shared-runs li'))
        found.push([...li.querySelectorAll('.version')].map((tag) => tag.getClientRects().length).filter(Boolean));
    }
    return found;
  });
  expect(tags.length).toBeGreaterThan(100);
  expect(tags.filter((lines) => lines.join() !== '1')).toEqual([]);
  await page.setViewportSize({ width: 1400, height: 900 });
  await expect(page.locator('#own-runs')).toContainText('None yet');
  await closeBoard(page);

  await page.locator('#btn-fight').click();
  await tick(page);
  await destroy(page, 1);
  await offers(page).first().click();
  await destroy(page, 0);
  // (The run just flown, with no name, is held where the build counts as a release, as on CI. It would go with the next.)
  await page.evaluate(() => window.starMelee.gauntlet.leaderboard.held.write([]));
  await page.evaluate(() => {
    const g = window.starMelee;
    g.gauntlet.toSend = {
      release: 'a'.repeat(40),
      ship: 'talon_interceptor',
      seed: 1,
      picks: [0],
      keys: 'AAAA',
      points: 9,
    };
    g.render();
  });
  await page.locator('#btn-send-run').click();
  await expect(page.locator('#send-run')).toContainText('Type a name first');
  await page.locator('#run-name').pressSequentially('Sam R');
  // Enter goes on to the button, which keeps the focus: no Enter starts a new run before this one is sent.
  await press(page, 'Enter');
  await expect(page.locator('#btn-send-run')).toBeFocused();
  await press(page, 'Enter');
  await expect(page.locator('#send-run')).toContainText('Try another');
  await expect(page.locator('#btn-send-run')).toBeFocused();
  refused = false;
  await press(page, 'Enter');
  await expect(page.locator('#send-run')).toHaveText(/^Sent! /);
  expect(await state(page)).toBe('over');
  expect(sent).toEqual(['Sam R', 'Sam R']);

  // Runs that didn't arrive have one button on the leaderboard.
  await page.evaluate(() => {
    const g = window.starMelee,
      { unsent } = g.gauntlet.leaderboard;
    for (const seed of [2, 3])
      unsent.add(
        { release: 'a'.repeat(40), ship: 'talon_interceptor', seed, picks: [0], keys: 'AAAA', points: 9 },
        'Sam R',
      );
    unsent.change(unsent.all[0].run, { tries: 3 });
    g.showMenu();
  });
  await openBoard(page);
  await page.locator('#btn-resend').focus();
  await press(page, 'Enter');
  await expect(page.locator('#leaderboard .unsent')).toHaveText('All your runs are sent.');
  expect(sent).toHaveLength(4);
  // The button is gone, and one more Enter meant for it does nothing. The next closes the leaderboard, and the one after is the menu's again.
  await press(page, 'Enter');
  await expect(page.locator('#leaderboard')).toBeVisible();
  await press(page, 'Enter');
  await expect(page.locator('#leaderboard')).toHaveCount(0);
  expect(await state(page)).toBe('menu');
  await page.locator('#btn-fight').focus();
  await press(page, 'Enter');
  expect(await state(page)).toBe('playing');

  // The same where nothing is left to say: that a run was refused stays until OK is pressed, not by an Enter too many.
  await destroy(page, 0);
  await page.evaluate(() => {
    const g = window.starMelee,
      { unsent } = g.gauntlet.leaderboard,
      run = { release: 'a'.repeat(40), ship: 'talon_interceptor', seed: 5, picks: [0], keys: 'AAAA', points: 9 };
    unsent.add(run, 'Sam R');
    unsent.change(run, { tries: 3 });
    g.showMenu();
  });
  never = true;
  await openBoard(page);
  await page.locator('#btn-resend').focus();
  await press(page, 'Enter');
  await expect(page.locator('#btn-forget-over')).toBeVisible();
  await press(page, 'Enter');
  await expect(page.locator('#leaderboard .unsent')).toContainText("can't take a run");
  never = false;
  await page.locator('#btn-forget-over').focus();
  await press(page, 'Enter');
  await expect(page.locator('#btn-forget-over')).toHaveCount(0);
  await press(page, 'Enter');
  await expect(page.locator('#leaderboard')).toBeVisible();
  await closeBoard(page);
  await page.locator('#btn-fight').click();
  await tick(page);

  // The same for a run that couldn't be sent.
  down = true;
  await destroy(page, 0);
  await page.evaluate(() => {
    const g = window.starMelee;
    g.gauntlet.toSend = {
      release: 'a'.repeat(40),
      ship: 'talon_interceptor',
      seed: 4,
      picks: [0],
      keys: 'AAAA',
      points: 9,
    };
    g.render();
  });
  await page.locator('#btn-send-run').focus();
  await press(page, 'Enter');
  await expect(page.locator('#send-run')).toContainText('sent by itself later');
  await press(page, 'Enter');
  expect(await state(page)).toBe('over');
  await press(page, 'Enter');
  expect(await state(page)).toBe('playing');

  // A run that waits for a name goes once the settings are left with one.
  down = false;
  await destroy(page, 0);
  await page.evaluate(() => {
    const g = window.starMelee;
    g.setMyName('');
    g.gauntlet.leaderboard.hold({
      release: 'a'.repeat(40),
      ship: 'talon_interceptor',
      seed: 6,
      picks: [0],
      keys: 'AAAA',
      points: 9,
    });
    g.showMenu();
  });
  await page.locator('#btn-settings').click();
  await page.locator('#settings-name').pressSequentially('Kim');
  const sentBefore = sent.length;
  expect(await page.evaluate(() => localStorage.getItem('starMelee.heldRuns'))).not.toBeNull(); // the name may be half typed
  await page.locator('#btn-settings-close').click();
  await expect.poll(() => sent.slice(sentBefore), { timeout: 15_000 }).toContain('Kim');
});

test('runs are deleted by holding a button', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  let deleted = 0,
    reached = false;
  await page.route(/workers\.dev\/runs/, async (route) => {
    const headers = { 'access-control-allow-origin': '*' };
    if (!route.request().url().endsWith('/delete'))
      return route.fulfill({
        json: {
          runs: Array.from({ length: 30 }, (_, i) => ({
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
        },
        headers,
      });
    deleted++;
    return route.fulfill(
      reached ? { json: { deleted: [1] }, headers } : { status: 429, json: { error: 'too-often' }, headers },
    );
  });
  await openGauntlet(page);
  await page.evaluate(() => {
    const g = window.starMelee,
      { sent, unsent } = g.gauntlet.leaderboard,
      run = (seed: number) => ({
        release: 'a'.repeat(40),
        ship: 'talon_interceptor',
        seed,
        picks: [0],
        keys: 'AAAA',
        points: 9,
      });
    for (const seed of [1, 2, 3]) sent.secretOf(run(seed));
    unsent.add(run(3), 'Sam R');
    unsent.change(run(3), { badName: true }); // the most there can be above the list
    g.render();
  });
  const button = page.locator('#btn-delete-runs'),
    note = page.locator('#delete-note');
  await openBoard(page);
  await expect(page.locator('.shared-runs li')).toHaveCount(30);
  const [list, panel] = [
    (await page.locator('.shared-runs').boundingBox())!,
    (await page.locator('#all-runs').boundingBox())!,
  ];
  expect(list.height).toBeGreaterThanOrEqual(60);
  expect(
    await page.evaluate(
      ([x, y]) => !!document.elementFromPoint(x, y)?.closest('#all-runs'),
      [panel.x + panel.width / 2, panel.y + panel.height + 4],
    ),
    'nothing lies over what is below',
  ).toBe(false);
  await page.evaluate(() => {
    const { unsent } = window.starMelee.gauntlet.leaderboard;
    unsent.write([]);
    window.starMelee.render();
  });
  await page.evaluate(() => {
    const g = window.starMelee;
    g.gauntlet.leaderboard.balance = 1;
    g.render();
  }); // (a build without git's history has none)
  expect((await page.locator('.shared-runs').boundingBox())!.height).toBeGreaterThanOrEqual(60);
  expect(
    await page.locator('#all-runs').evaluate((el) => el.scrollHeight - el.clientHeight),
    'all of it is in view',
  ).toBeLessThanOrEqual(0);
  await expect(note).toContainText('3 runs sent');
  // A run whose name was refused gets another in a box above the list, and the next Enter sends it.
  await page.evaluate((seed) => {
    const g = window.starMelee,
      { unsent } = g.gauntlet.leaderboard,
      run = { release: 'a'.repeat(40), ship: 'talon_interceptor', seed, picks: [0], keys: 'AAAA', points: 9 };
    unsent.add(run, 'Rude');
    unsent.change(run, { badName: true });
    g.render();
  }, 3);
  await expect(page.locator('#own-runs .unsent')).toContainText('refuses the name');
  await expect(page.locator('.name-box')).toHaveCount(1);
  await page.locator('#unsent-name').fill('Bob');
  await press(page, 'Enter');
  await expect(page.locator('#btn-resend'), 'where the next Enter sends it').toBeFocused();
  await page.evaluate(() => {
    const g = window.starMelee;
    g.gauntlet.leaderboard.unsent.write([]);
    g.setMyName('');
    g.render();
  });

  // Let go too early, by any means, it does nothing.
  await expect(button).toHaveText('Delete my runs (hold)');
  await button.click();
  await button.press('Enter');
  await button.evaluate((b) => (b as HTMLButtonElement).click());
  await tick(page, 70);
  await button.hover();
  await page.mouse.down();
  await page.mouse.move(0, 0);
  await tick(page, 70);
  await page.mouse.up();
  await button.hover();
  await page.mouse.down({ button: 'right' });
  await tick(page, 70);
  await page.mouse.up({ button: 'right' });
  await button.focus();
  await page.keyboard.down(' ');
  await button.blur();
  await tick(page, 70);
  await page.keyboard.up(' ');
  expect(await page.evaluate(() => window.starMelee.gauntlet.leaderboard.deleting), 'nothing was asked for').toBeNull();
  expect(deleted).toBe(0);

  // Held on after that has failed, it is not a second press.
  await button.focus();
  await page.keyboard.down(' ');
  await tick(page, 70);
  await expect(note).toContainText('Try again in a minute');
  await page.keyboard.down(' ');
  await tick(page, 70);
  await page.keyboard.up(' ');
  await expect(note).toContainText('Try again in a minute');
  expect(deleted).toBe(1);

  // The focus doesn't get lost as the button goes, or Enter would start a run.
  reached = true;
  await button.hover();
  await button.focus();
  await page.keyboard.down('Enter');
  await page.mouse.move(0, 0); // as when the button moves from under a resting mouse: it cuts no key's hold short
  await tick(page, 70);
  await expect(page.locator('.delete-runs')).toHaveText('Your runs are deleted.');
  await page.keyboard.down('Enter'); // repeats, as it is still held
  await page.keyboard.up('Enter');
  await press(page, 'Enter');
  expect(await state(page)).toBe('menu');
  await expect(page.locator('.shared-runs li').first()).toContainText('Pilot 1');
  // A player who has moved on keeps the focus.
  await page.evaluate(() => {
    const g = window.starMelee;
    g.gauntlet.leaderboard.sent.secretOf({ release: '', ship: 'x', seed: 9, picks: [], keys: '', points: 0 });
    g.render();
  });
  await button.focus();
  await page.locator('#btn-panel-done').focus();
  await page.evaluate(() => {
    const g = window.starMelee;
    g.gauntlet.leaderboard.sent.write([]);
    g.render();
  });
  await expect(page.locator('#btn-panel-done')).toBeFocused();
});

test.describe('with a finger', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('runs are deleted by holding the button, also beside a finger that rests elsewhere', async ({ page }) => {
    await page.route(/workers\.dev\/runs/, (route) =>
      route.fulfill({
        json: route.request().url().endsWith('/delete') ? { deleted: [] } : { runs: [] },
        headers: { 'access-control-allow-origin': '*' },
      }),
    );
    await openGauntlet(page);
    await page.locator('#btn-board').tap();
    const cdp = await page.context().newCDPSession(page),
      rest = { x: 20, y: 200, id: 1 };
    for (const resting of [[], [rest]]) {
      await page.evaluate(() => {
        const g = window.starMelee;
        g.gauntlet.leaderboard.nextRun();
        g.gauntlet.leaderboard.sent.secretOf({ release: '', ship: 'x', seed: 9, picks: [], keys: '', points: 0 });
        g.render();
      });
      const button = page.locator('#btn-delete-runs');
      expect((await button.locator('small').boundingBox())!.width, 'a finger sees the bar instead').toBeLessThanOrEqual(
        1,
      );
      await button.scrollIntoViewIfNeeded();
      const { x, y, width, height } = (await button.boundingBox())!,
        finger = { x: x + width / 2, y: y + height / 2, id: 2 };
      if (resting.length) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: resting });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [...resting, finger] });
      await tick(page, 30);
      await expect(button).toHaveAttribute('style', /accent\) (49|50|51)(\.\d+)?%/);
      await page.evaluate(() => dispatchEvent(new PointerEvent('pointerup', { pointerId: 999 }))); // another finger lifts (CDP can't lift one of two)
      await tick(page, 40);
      await expect(page.locator('.delete-runs')).toHaveText('Your runs are deleted.');
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
  });

  test('a finger that slides off "End the run" while holding it does not end the run', async ({ page }) => {
    await openGauntlet(page);
    await page.locator('#btn-fight').tap();
    await tick(page);
    await destroy(page, 1);
    const cdp = await page.context().newCDPSession(page),
      button = page.locator('#btn-between-quit');
    // Chromium takes any slide for scrolling, which ends the touch. An iPhone does only where something can scroll.
    await button.evaluate((el) => {
      el.style.touchAction = 'none';
    });
    const { x, y, width, height } = (await button.boundingBox())!,
      finger = { x: x + width / 2, y: y + height / 2, id: 1 };
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...touchPoints: (typeof finger)[]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    await touch('touchStart', finger);
    await tick(page, 20);
    await touch('touchMove', { ...finger, x: finger.x + 5 }); // still on it
    await tick(page, 20);
    await expect(button).toHaveAttribute('style', /accent\) 6\d(\.\d+)?%/);
    for (const by of [40, 80, 120]) await touch('touchMove', { ...finger, x: x + width + by });
    await tick(page, 90);
    expect(await state(page)).toBe('between');
    await expect(button).not.toHaveAttribute('style', /accent/);
    await touch('touchEnd');
    await touch('touchStart', finger); // and held to the end it still works
    await tick(page, 70);
    expect(await state(page)).toBe('menu');
    await touch('touchEnd');
  });
});

test.describe('by touch', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('no upgrade looks picked until a key picks one', async ({ page }) => {
    await openGauntlet(page);
    await page.locator('#btn-fight').tap();
    await tick(page);
    await destroy(page, 1);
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
  await destroy(page, 1);
  // The button comes after the choices, of which there are three or four: some ships have no special to give.
  const choices = await offers(page).count();
  for (let i = 0; i <= choices; i++) await page.keyboard.press('Tab');
  await expect(page.locator('#btn-between-quit')).toBeFocused();
  await press(page, 'KeyA');
  await expect(offers(page).nth(choices - 2)).toHaveClass(/sel/);
  await press(page, 'Enter');
  expect(await state(page)).toBe('playing');
});

for (const [hasTouch, sizes] of [
  [
    true,
    [
      [667, 311],
      [844, 390],
      [1024, 768],
    ],
  ],
  [
    false,
    [
      [1024, 650],
      [1280, 650],
      [1280, 720],
      [1366, 650],
      [1920, 1080],
    ],
  ],
] as const) {
  test.describe(hasTouch ? 'on a phone or tablet' : 'on a computer', () => {
    test.use({ hasTouch, isMobile: hasTouch });

    test("switching to the gauntlet and to today's run moves nothing in the menu, and its words fit, with nothing over them", async ({
      page,
    }) => {
      await answerDaily(page);
      await openGame(page);
      const layout = () =>
        page.evaluate(() =>
          ['#menu h1', '#mode-tabs', '#players', '#players > :first-child', '#players > :last-child', '#menu-bar'].map(
            (sel) => {
              const { x, y, width } = document.querySelector(sel)!.getBoundingClientRect();
              return [sel, Math.round(x), Math.round(y), Math.round(width)];
            },
          ),
        );
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        await page.evaluate(() => window.starMelee.setMode('duel'));
        const duel = await layout();
        await page.evaluate(() => window.starMelee.setMode('gauntlet'));
        // (The lit tab's bolder name takes a few pixels, more in some fonts.)
        const moved = (await layout()).filter((box, i) =>
          box.some((v, j) => typeof v === 'number' && Math.abs(v - (duel[i][j] as number)) > 8),
        );
        expect(moved, `${width}x${height}`).toEqual([]);
        const picking = await layout();
        /** How far the words over the columns reach out of their box. */
        const spill = () => page.locator('#menu .intro').evaluate((el) => el.scrollHeight - el.clientHeight);
        expect(await spill(), `the text for one fits at ${width}x${height}`).toBeLessThanOrEqual(0);
        await page.evaluate(() => window.starMelee.gauntlet.setToday(true));
        await expect(page.locator('.who-comes')).toBeVisible();
        expect(await layout(), `today's run at ${width}x${height}`).toEqual(picking);
        expect(await spill(), `the text of today's run fits at ${width}x${height}`).toBeLessThanOrEqual(0);
        expect(
          await page
            .locator('#players > *')
            .evaluateAll((panels) =>
              panels.filter((p) => p.scrollWidth > p.clientWidth + 1).map((p) => p.id || p.className),
            ),
          `nothing is wider than its panel at ${width}x${height}`,
        ).toEqual([]);
        await page.evaluate(() => window.starMelee.gauntlet.setToday(false));
        const covering = () =>
          page.evaluate(() => {
            const k = window.starMelee,
              range = document.createRange(),
              hit: string[] = [];
            let cards = 0;
            range.selectNodeContents(document.querySelector('#menu .intro')!);
            const text = range.getBoundingClientRect();
            for (const { id } of k.config.ships) {
              for (const i of k.coop.isPicked ? [0, 1] : [0]) k.choose(i, id);
              for (const card of document.querySelectorAll('.picked-sheet')) {
                const c = card.getBoundingClientRect();
                if (c.width) cards++;
                if (c.width && c.right > text.left && c.left < text.right && c.bottom > text.top && c.top < text.bottom)
                  hit.push(id);
              }
            }
            return { hit, cards: cards / k.config.ships.length };
          });
        // (By touch there is no card beside the list to cover anything.)
        expect(await covering(), `${width}x${height}`).toEqual({ hit: [], cards: hasTouch ? 0 : 1 });
        // For two nothing moves either. (By touch alone it is for one.)
        if (hasTouch) continue;
        await page.locator('#btn-add-player').click();
        await expect(page.locator('#players .player')).toHaveCount(2);
        const two = (await layout()).filter((box, i) =>
          box.some((v, j) => typeof v === 'number' && Math.abs(v - (picking[i][j] as number)) > 2),
        );
        expect(two, `for two at ${width}x${height}`).toEqual([]);
        expect(await spill(), `the text for two fits at ${width}x${height}`).toBeLessThanOrEqual(0);
        expect(await covering(), `for two at ${width}x${height}`).toEqual({ hit: [], cards: 2 });
        await page.locator('#btn-remove-player').click();
      }
      if (!hasTouch) return;
      await page.locator('#btn-fight').tap();
      await tick(page);
      const line = (await page.locator('#run-line').boundingBox())!,
        pause = (await page.locator('#touch-pause').boundingBox())!;
      expect(line.y, 'clear of the pause button').toBeGreaterThanOrEqual(pause.y + pause.height);
    });
  });
}

test.describe('on a small phone', () => {
  test.use({ viewport: { width: 568, height: 320 }, hasTouch: true, isMobile: true });

  for (const [what, sel] of [
    ['the first choice', '#gauntlet-between .offers button'],
    ['End the run', '#btn-between-quit'],
  ]) {
    test(`a thumb still flying, or lifting off the stick, does not press ${what}`, async ({ page }) => {
      await openGame(page);
      await inALine(page);
      const begin = async () => {
        await page.evaluate(() => {
          const k = window.starMelee;
          k.setMode('gauntlet');
          k.choose(0, 'talon_interceptor');
          k.startMatch({ seed: 5 });
        });
        await tick(page);
      };
      await begin();
      await destroy(page, 1);
      const button = (await page.locator(sel).first().boundingBox())!,
        stick = await page.evaluate(() => innerWidth / 2);
      const thumb = { x: Math.min(button.x + button.width / 2, stick - 10), y: button.y + button.height / 2, id: 1 }; // over the button, and the stick before it
      await begin();
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [thumb] });
      await destroy(page, 1);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await tick(page);
      expect(await state(page), 'lifted').toBe('between');
      await page.evaluate(() => {
        window.starMelee.dialogGrace = 1;
      }); // as it comes up
      await page.touchscreen.tap(thumb.x, thumb.y);
      await tick(page);
      expect(await state(page), 'tapped at once').toBe('between');
      await tick(page, 70);
      await page.touchscreen.tap(thumb.x, thumb.y);
      if (sel === '#btn-between-quit') {
        // which has to be held
        await tick(page, 70);
        expect(await state(page), 'tapped').toBe('between');
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [thumb] });
        await tick(page, 70);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      }
      expect(await state(page)).not.toBe('between');
    });
  }
});

test('two players pick between fights with the mouse or their keys', async ({ page }) => {
  await noPixels(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openGame(page);
  await inALine(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setMode('gauntlet');
    k.coop.setTogether(true);
    k.startMatch({ seed: 5 });
    // As much on the screen as there can be: upgrades that all differ on both sides, and a ship that was lost.
    while (k.coop.run!.won < 6) {
      k.coop.run!.record([9, 0]);
      for (const i of [0, 1])
        k.coop.run!.pick(
          i,
          k.coop.run!.offers(i).findLastIndex((o) => 'upgrade' in o && !o.upgrade.graft),
        );
    }
    for (const s of k.world!.ships.slice(1)) k.world!.damageShip(s, 999);
    while (k.state === 'playing') k.tick(1 / 60);
    while (k.dialogGrace > 0) k.tick(1 / 60);
  });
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
  const between = page.locator('#gauntlet-between'),
    column = (i: number) => between.locator(`[data-player="${i}"]`);
  await expect(column(1)).toContainText('towed home');
  // Online there is a bar of buttons at the bottom as well, and a line about the other player. (With both, the longest choices scroll a little in the lowest window.)
  await between.evaluate((el) => {
    el.style.paddingBottom = '84px';
  });
  const { scrollHeight, clientHeight } = await between.evaluate(({ scrollHeight, clientHeight }) => ({
    scrollHeight,
    clientHeight,
  }));
  expect(scrollHeight).toBeLessThanOrEqual(clientHeight);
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
    await destroy(page, 1);
    await page.evaluate(() => window.starMelee.gauntlet.choose(1));
    await expect(page.locator('.run-map')).toBeVisible();
  };
  const way = (page: Page) => page.evaluate(() => window.starMelee.gauntlet.run!.path[1]);

  test('a stop on the map itself can be clicked, as its card can', async ({ page }) => {
    await atTheFork(page);
    await page.locator('.run-map [data-stop="1.1"]').click();
    await page.locator('#btn-fly').click();
    expect([await state(page), await way(page)]).toEqual(['playing', 1]);
  });

  test('a stop that no way leads to yet does nothing', async ({ page }) => {
    await atTheFork(page);
    await page.locator('.run-map [data-stop="3.0"]').click();
    expect(await state(page)).toBe('between');
  });
});

test('with more choices than a small window holds, what the keys move to is in view', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 560 });
  await openGame(page, { tweaks: { 'config/gauntlet.json': { choices: 6 } } });
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setMode('gauntlet');
    k.coop.setTogether(true);
    k.startMatch({ seed: 5 });
    for (const s of k.world!.ships.slice(2)) k.world!.damageShip(s, 999);
    while (k.state === 'playing') k.tick(1 / 60);
  });
  const last = page.locator('#gauntlet-between [data-offer="1.5"]');
  for (let i = 0; i < 5; i++) await press(page, 'KeyK');
  await expect(last).toHaveClass(/\bsel\b/);
  await expect(last).toBeInViewport({ ratio: 1 });
});
