// The layout of the menu with the options of each mode, and the pages beside it, at every size that we support (layout.set-up.ts). For a new screen, or a new state of one that can hold more than before,
// add a line to the test of its part of the game, with as much on it as there can be: that takes a tenth of a second, a test of its own several seconds.
//
// A test here is a walk through many screens, as opening the page is what takes the time. A failure names the screen and the size.
import { expect, test } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';
import { onEachDevice, SIZES, type Fits, open, goOnline, keepTenBestRuns, addWingman } from './layout.set-up.ts';

onEachDevice(({ device, look, message }) => {
  /** The menu has a shape of its own on larger ones too. */
  const MENU_SIZES = { computer: [...SIZES.computer, [1920, 1080]], touch: [...SIZES.touch, [932, 430]] } as const;

  /** The keys with the longest names, for both players. (Those with media keys take a tweak.) */
  const LONG_KEYS = {
    players: [
      {
        thrust: 'BracketLeft',
        down: 'BracketRight',
        left: 'NumpadDecimal',
        right: 'NumpadDivide',
        primary: 'NumpadMultiply',
        secondary: 'NumpadSubtract',
      },
      {
        thrust: 'ArrowUp',
        down: 'MediaTrackNext',
        left: 'MediaTrackPrevious',
        right: 'PageDown',
        primary: 'NumpadAdd',
        secondary: 'NumpadEnter',
      },
    ],
  };

  /** On the lowest phones, player 2's list of ships (whose column holds the most else) shows more than a line of them. */
  const expectShips = async (page: Page, list: string, least: number) => {
    for (const [width, height] of SIZES.touch.slice(0, 2)) {
      await page.setViewportSize({ width, height });
      expect(
        (await page.locator(`#players ${list}`).nth(1).boundingBox())!.height,
        `${list} at ${width}x${height}`,
      ).toBeGreaterThan(least);
    }
  };

  const lookAtMenu = (page: Page, screen: string, fits: Fits) =>
    look(page, screen, { sizes: MENU_SIZES[device], fits });
  const setMode = (page: Page, mode: 'duel' | 'melee' | 'gauntlet') =>
    page.evaluate((mode) => window.starMelee.setMode(mode), mode);
  /** A melee with two players and three computers, with each kind of sides and of goal. */
  const lookAtFullMelee = async (page: Page, where: string, fits: Fits) => {
    await page.evaluate(() => {
      const g = window.starMelee;
      g.setMode('melee');
      g.seating.addSeat('player 2');
      for (let i = 0; i < 3; i++) g.seating.addSeat('computer');
    });
    const setSides = (sides: 'teams' | 'pve' | 'free') =>
      page.evaluate((sides) => window.starMelee.seating.setSides(sides), sides);
    await setSides('teams');
    await lookAtMenu(page, `a full melee (teams)${where}`, fits);
    for (const kind of ['tug', 'convoy', 'tow'] as const) {
      await page.evaluate((kind) => window.starMelee.seating.setGoal({ kind }), kind);
      await lookAtMenu(page, `a full melee (${kind})${where}`, fits);
    }
    await setSides('pve');
    await lookAtMenu(page, `a full melee (pve)${where}`, 'but on phones');
    await setSides('free');
    await lookAtMenu(page, `a full melee (free)${where}`, fits);
  };
  /** With a guest in the second seat, the host sees no line under their name there, which leaves the room to their ships. */
  const seatGuest = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.seating.crowd[1].human = true;
      g.render();
    });

  const openPracticeRange = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.setMode('duel');
      g.setTarget();
    });

  test('the menu', async ({ page }) => {
    await open(page, { tweaks: { 'config/game.json': { arena: { width: 4700 } } } }); // (the gear has its wrench)

    await setMode(page, 'duel');
    if (device === 'touch') await expectShips(page, '.ships', 90);
    await lookAtMenu(page, 'duel', 'everywhere');
    await setMode(page, 'melee');
    if (device === 'touch') await expectShips(page, '.team-list', 55);
    await lookAtMenu(page, 'melee', 'everywhere');
    await setMode(page, 'gauntlet');
    await lookAtMenu(page, 'gauntlet', 'everywhere');
    await openPracticeRange(page);
    await lookAtMenu(page, 'the practice range', 'everywhere');
    if (device === 'touch') await expectShips(page, '.ships', 90);
    await lookAtFullMelee(page, '', 'everywhere');

    await goOnline(page);
    await setMode(page, 'duel');
    await lookAtMenu(page, 'duel, online', 'everywhere');
    await setMode(page, 'melee');
    await lookAtMenu(page, 'melee, online', 'but on phones');
    await setMode(page, 'gauntlet');
    await lookAtMenu(page, 'gauntlet, online', 'everywhere');
    await message(page, 'in the menu online');
    await lookAtFullMelee(page, ', online', 'but on phones');
    if (device === 'computer') return;
    await seatGuest(page);
    await expectShips(page, '.team-list', 60);
  });

  const lookAtOptions = (page: Page, what: string, fits: Fits) => lookAtMenu(page, `the options of ${what}`, fits);
  /** The options of a duel with a special rule, and of a melee with each kind of sides and of goal. */
  const lookAtFightOptions = async (page: Page, where: string, meleeFits: Fits) => {
    await page.evaluate(() => {
      const g = window.starMelee;
      g.setMode('duel');
      g.setArena({ rule: 'batteries', hazards: g.customHazards });
      g.showOptions(true);
    });
    await lookAtOptions(page, `a duel${where}`, 'everywhere');
    for (const sides of ['free', 'pve', 'teams'] as const) {
      await page.evaluate((sides) => window.starMelee.pickSides(sides), sides);
      await lookAtOptions(page, `a melee (${sides})${where}`, meleeFits);
    }
    for (const kind of ['tug', 'convoy', 'tow'] as const) {
      await page.evaluate((kind) => window.starMelee.seating.setGoal({ kind }), kind);
      await lookAtOptions(page, `a melee (${kind})${where}`, meleeFits);
    }
  };
  /**
   * With each kind of arena and of goal, the words on the melee's tab are whole. (That they end in dots is for a
   * tweak's long names.)
   */
  const expectTabUncut = async (page: Page) => {
    const cut = () =>
      page.locator('#mode-tabs .picked').evaluate((el) => (el.scrollWidth > el.clientWidth ? el.textContent : null));
    const [width, height] = SIZES[device][0];
    await page.setViewportSize({ width, height });
    // (The longest word that there is for the arena, "Changing", stands beside each of the others.)
    for (const arena of [
      { rule: null, hazards: 'normal', changing: false },
      { rule: null, changing: true },
      { rule: 'batteries' },
    ] as const)
      for (const kind of ['last', 'tug', 'convoy', 'tow'] as const) {
        await page.evaluate(
          ([arena, kind]) => {
            const g = window.starMelee;
            g.setArena(arena);
            g.seating.setGoal({ kind });
          },
          [arena, kind] as const,
        );
        expect(await cut(), `${width}x${height}`).toBeNull();
      }
  };

  const showGauntletOptions = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.setMode('gauntlet');
      g.showOptions(true);
    });

  test('the options of each mode, under its tab', async ({ page }) => {
    await open(page);
    await lookAtFightOptions(page, '', 'everywhere');
    await expectTabUncut(page);
    await showGauntletOptions(page);
    await lookAtOptions(page, 'a gauntlet', 'everywhere');
    await goOnline(page);
    await lookAtFightOptions(page, ', online', 'but on phones'); // (a melee's as the menu itself)
  });

  if (device === 'computer')
    test('the menu, with keys that have long names', async ({ page }) => {
      await open(page, { tweaks: { 'config/controls.json': LONG_KEYS } });
      for (const mode of ['duel', 'melee', 'gauntlet'] as const) {
        await page.evaluate((mode) => {
          const g = window.starMelee;
          g.setMode(mode);
          if (mode === 'melee') g.seating.addSeat('player 2');
        }, mode);
        await look(page, mode, { sizes: MENU_SIZES.computer });
      }
    });

  /** The service has a run for one and one for two today, with nobody on their lists. */
  const runsOfToday = async (page: Page) => {
    const opponents = [
      'formic_breaker',
      'torch_corvette',
      'variable_kestrel',
      'grid_lightjet',
      'red_marlin',
      'teardrop_probe',
      'golden_improbability',
      'zealot_lantern',
    ];
    const forOne = { day: 20811, seed: 3, ship: 'chrome_raider', opponents };
    const forTwo = { ...forOne, partner: 'golden_improbability', opponents: opponents.flatMap((id) => [id, id]) };
    await page.route(/\/runs\/daily/, (route) =>
      route.fulfill({
        json: {
          today: 20811,
          left: 3_600_000,
          run: route.request().url().includes('players=2') ? forTwo : forOne,
          runs: [],
        },
        headers: { 'access-control-allow-origin': '*' },
      }),
    );
  };
  /** The shared leaderboard has thirty runs, under long names. */
  const serveSharedRuns = (page: Page) =>
    page.route(/workers\.dev\/runs/, (route) =>
      route.fulfill({
        json: {
          runs: Array.from({ length: 30 }, (_, i) => ({
            id: i + 1,
            name: `Christopher L ${i}`,
            ship: 'basilica_dreadnought',
            points: 3000 - i,
            won: 8,
            of: 8,
            upgrades: ['gyros'],
            repairs: 1,
            at: i,
            balance: 1,
          })),
        },
        headers: { 'access-control-allow-origin': '*' },
      }),
    );
  /** The most there can be above the shared list: runs sent, one not sent for its name, and an older balance. */
  const fillAboveSharedList = (page: Page) =>
    page.evaluate(() => {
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
      unsent.change(run(3), { badName: true });
      g.gauntlet.leaderboard.balance = 1;
      g.render();
    });
  const emptySeason = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.gauntlet.leaderboard.runs = [];
      g.render();
    });
  const openTodaysRun = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.openSidePage(null);
      g.gauntlet.setToday(true);
    });
  /** A gauntlet for two, not of today's run. */
  const chooseForTwo = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.gauntlet.setToday(false);
      g.coop.setTogether(true);
    });
  /** Both names hold a word that is refused, which is said below the box. */
  const typeRefusedNames = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.setMyName('WWWWWWWWWWW fuck');
      g.coop.setPartnerName('WWWWWWWWWWW fuck');
    });
  const leaveTodaysRunUnnamed = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.gauntlet.setToday(false);
      g.setMyName('');
    });
  const openBestRunsOfTwo = (page: Page) =>
    page.evaluate(() => {
      const { gauntlet, coop } = window.starMelee;
      gauntlet.setToday(false);
      coop.setTogether(false);
      gauntlet.openBoard();
      gauntlet.showBoard({ two: true });
    });
  /** The leaderboard of two is full, of the longest names and the ship with the longest. Every other partner was the computer. */
  const fillLeaderboardOfTwo = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee,
        name = (id: string) => g.shipById(id)!.name.length,
        ship = g.config.ships.map((s) => s.id).sort((a, b) => name(b) - name(a))[0];
      const own = { ship, upgrades: [], repairs: 0 };
      g.gauntlet.leaderboard.two = true;
      g.gauntlet.leaderboard.runs = Array.from({ length: 30 }, (_, i) => ({
        id: i + 1,
        name: 'WWWWWWWWWWWWWWWWWWWW & WWWWWWWWWWWWWWWWWWWW',
        points: 12345,
        won: 7,
        of: 8,
        at: 1,
        balance: 1,
        ...own,
        partner: { ...own, ...(i % 2 && { computer: 'normal' as const }) },
      }));
      g.render();
    });
  const openTodaysRunOfTwo = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.openSidePage(null);
      g.coop.setTogether(true);
      g.coop.setToday(true);
    });

  test('the menu of a gauntlet: for two, of today, and with full lists of runs', async ({ page }) => {
    await keepTenBestRuns(page, ['reactor', 'gyros', 'engine', 'armor', 'stripped', 'bunks']);
    await serveSharedRuns(page);
    await runsOfToday(page);
    await open(page);
    await page.evaluate(() => window.starMelee.setMode('gauntlet'));
    await look(page, 'for one', { sizes: MENU_SIZES[device], fits: 'everywhere' });
    await page.evaluate(() => window.starMelee.gauntlet.openBoard());
    await expect(page.locator('.shared-runs li')).toHaveCount(30);
    await look(page, 'the best runs', { sizes: MENU_SIZES[device], fits: 'everywhere' });
    await page.locator('.best-runs li button').last().click();
    await look(page, 'the best runs with one opened', { sizes: MENU_SIZES[device], fits: 'everywhere' });
    await fillAboveSharedList(page);
    await look(page, 'the leaderboard with most over it', { sizes: MENU_SIZES[device], fits: 'everywhere' });
    await emptySeason(page);
    await look(page, 'the leaderboard of an empty season', { sizes: MENU_SIZES[device], fits: 'everywhere' });
    await page.evaluate(() => window.starMelee.gauntlet.showBoard({ today: true }));
    await expect(page.locator('.day')).toBeVisible();
    await look(page, "the leaderboard of today's run", { sizes: MENU_SIZES[device], fits: 'everywhere' });
    await openTodaysRun(page);
    await expect(page.locator('.who-comes')).toBeVisible();
    await look(page, "today's run", { sizes: MENU_SIZES[device], fits: 'everywhere' });
    await chooseForTwo(page);
    if (device === 'computer') {
      await typeRefusedNames(page);
      await look(page, 'for two', { sizes: MENU_SIZES[device], fits: 'everywhere' });
      await page.evaluate(() => window.starMelee.gauntlet.setToday(true));
      await expect(page.locator('.who-comes')).toBeVisible();
      await look(page, "today's run for two", { sizes: MENU_SIZES[device], fits: 'everywhere' });
      await leaveTodaysRunUnnamed(page);
    }
    await addWingman(page);
    await look(page, 'with a wingman', { sizes: MENU_SIZES[device], fits: 'everywhere' });
    await page.evaluate(() => window.starMelee.gauntlet.setToday(true));
    await expect(page.locator('.todays-run .skill')).toBeVisible();
    await look(page, "today's run with a wingman", { sizes: MENU_SIZES[device], fits: 'everywhere' });
    await openBestRunsOfTwo(page);
    await look(page, 'the best runs of two', { sizes: MENU_SIZES[device], fits: 'everywhere' });
    await fillLeaderboardOfTwo(page);
    await look(page, 'the leaderboard of two', { sizes: MENU_SIZES[device], fits: 'everywhere' });
    if (device === 'touch') return; // (there it is only for two online)
    await openTodaysRunOfTwo(page);
    await expect(page.locator('.todays-run li').nth(1)).toBeVisible();
    await look(page, "today's run for two", { sizes: MENU_SIZES[device], fits: 'everywhere' });
  });

  test('the menu of a gauntlet online', async ({ page }) => {
    await runsOfToday(page);
    await open(page);
    await goOnline(page);
    await page.evaluate(() => window.starMelee.setMode('gauntlet'));
    await look(page, 'for two online', { sizes: MENU_SIZES[device], fits: 'everywhere' });
    await page.evaluate(() => window.starMelee.gauntlet.openBoard());
    await look(page, 'the leaderboard of two online', { sizes: MENU_SIZES[device], fits: 'everywhere' });
    await page.evaluate(() => {
      const g = window.starMelee;
      g.openSidePage(null);
      g.coop.setToday(true);
    });
    await expect(page.locator('.todays-run li').nth(1)).toBeVisible();
    await look(page, "today's run for two online", { sizes: MENU_SIZES[device], fits: 'everywhere' });
  });

  const showHowToPlayModes = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.howTab = 'modes';
      g.render();
    });
  /** The arena page asks one thing more for a melee. */
  const openArenaOfMelee = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.setMode('melee');
      g.openSidePage('arena');
    });
  /** The lobby waits for a guest, with the code of its room up. */
  const showRoomCode = (page: Page) =>
    page.evaluate(() => {
      const { lobby } = window.starMelee;
      lobby.showCode('ABCDEF');
      lobby.setStatus('Waiting for your opponent to join...');
    });
  /** Each page beside the menu. How to play, with its tabs, is allowed more to scroll online. */
  const lookAtSidePages = async (page: Page, where: string, howToPlayFits: Fits) => {
    const openSide = (side: 'howToPlay' | 'settings' | 'keys' | 'arena' | 'customHazards') =>
      page.evaluate((side) => window.starMelee.openSidePage(side), side);
    await openSide('howToPlay');
    await look(page, `howToPlay${where}`, { fits: howToPlayFits });
    await showHowToPlayModes(page);
    await look(page, `howToPlay, modes${where}`, { fits: howToPlayFits });
    for (const [side, fits] of [
      ['settings', 'but on phones'],
      ['keys', 'but on phones'],
      ['arena', 'everywhere'],
      ['customHazards', 'everywhere'],
    ] as const) {
      await openSide(side);
      await look(page, `${side}${where}`, { fits });
    }
    await openArenaOfMelee(page);
    await look(page, `arena of a melee${where}`, { fits: 'everywhere' });
    await page.evaluate(() => window.starMelee.setMode('duel'));
  };

  test('the pages beside the menu', async ({ page }) => {
    await open(page, { tweaks: { 'config/game.json': { arena: { width: 4700 } } } }); // (for the settings to say so, and to have their box for them on phones)
    await page.evaluate(() => window.starMelee.pickKeyLayout('numpad')); // (the keys with the longest names)
    await lookAtSidePages(page, '', 'with some room');
    await goOnline(page);
    await lookAtSidePages(page, ', online', 'nowhere');
    await page.evaluate(() => window.starMelee.leaveOnline()); // (or the reload would open the room again)
    await page.reload();
    await page.waitForFunction(() => window.starMelee);
    await page.locator('#btn-online').click();
    await look(page, 'Play online');
    await showRoomCode(page);
    await expect(page.locator('#room-code')).toBeVisible();
    await look(page, 'Play online, with a room code');
  });
});
