// Every screen of the game at every size that we support: nothing is covered, cut off, out of reach or drawn over something else, and what should fit has
// nothing to scroll. What counts as a fault is in e2e/support/layout.ts. For a new screen, or a new state of one that can hold more than before, add a line to the
// test of its part of the game here, with as much on it as there can be: that takes a tenth of a second, a test of its own several seconds.
//
// A test here is a walk through many screens, as opening the page is what takes the time. A failure names the screen and the size.
import {
  editorText,
  expect,
  goOnline as joinRoom,
  noPixels,
  openGame,
  setEditorText,
  startMatch,
  test,
  tick,
  WELL_EQUIPPED,
  fillStorage,
  toEditor,
} from '../support/fixtures.ts';
import type { Page } from '@playwright/test';
import type { OnlineSession } from '../../src/online/online.ts';
import type { Received, StartInfo } from '../../src/online/protocol.ts';
import { loadConfig } from '../../src/config/config.ts';
import { exportTweaks, SHIP_LIST } from '../../src/config/tweaks.ts';
import { upgradeById, type Offer } from '../../src/gauntlet/gauntlet.ts';
import { readJson } from '../../unit/support/read-json.ts';
import { layoutFaults } from '../support/layout.ts';
import { showConvoy } from '../support/missions.ts';

/** "Supported screens" in CLAUDE.md: the least of each kind, and a window just wide enough for the next shape of a screen. The third number: how
 * wide the strip on each side is that an iPhone with a notch keeps clear (the smallest since 2022, in Safari). */
const SIZES = {
  computer: [
    [1024, 650],
    [1280, 720],
    [1366, 650],
  ],
  touch: [
    [667, 311],
    [756, 308],
    [1024, 768],
    [812, 311, 50],
  ],
} as const;
/** The ships' sheets stand beside the buttons of a pause on a tablet as wide as this. */
const PAUSE_SIZES = { computer: SIZES.computer, touch: [...SIZES.touch, [1280, 800]] } as const;
/** The menu has a shape of its own on larger ones too. */
const MENU_SIZES = { computer: [...SIZES.computer, [1920, 1080]], touch: [...SIZES.touch, [932, 430]] } as const;
const isPhone = (height: number) => height <= 500;
/** On which sizes nothing may have to be scrolled ('with some room': not on phones, nor in the lowest window of a computer). */
type Fits = 'everywhere' | 'but on phones' | 'with some room' | 'nowhere';

for (const device of ['computer', 'touch'] as const)
  test.describe(device === 'touch' ? 'on phones and tablets' : 'on computers', () => {
    test.use({ viewport: { width: 1024, height: 768 }, hasTouch: device === 'touch', isMobile: device === 'touch' });

    /** Each fault that `look` found, and where it did. */
    const found = new Map<string, string[]>();
    test.beforeEach(() => found.clear());
    test.afterEach(() => {
      expect([...found].map(([fault, at]) => `${fault} (${at.join(', ')})`)).toEqual([]);
    });
    /** Note that `fault` is there at this size. */
    const note = (fault: string, size: string) => found.set(fault, [...(found.get(fault) ?? []), size]);
    /** As the next frame of a fight would: the arrows to what is out of view go where this size puts them. */
    const placePointers = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        if (g.state === 'playing') g.hud.updatePointers();
      });
    /** Look at what is on the screen now, at each size. `fits`: on which of them nothing may have to be scrolled. */
    const look = (
      page: Page,
      screen: string,
      {
        fits = 'nowhere',
        sizes = SIZES[device],
      }: {
        fits?: Fits;
        sizes?: readonly (readonly [number, number, number?])[];
      } = {},
    ) =>
      test.step(screen, async () => {
        for (const [width, height, notch = 0] of sizes) {
          await page.setViewportSize({ width, height });
          await notched(page, notch);
          await placePointers(page);
          const phone = device === 'touch' && isPhone(height),
            lowest = phone || (width === 1024 && height === 650);
          const faults = await layoutFaults(page, {
            fits: { everywhere: true, 'but on phones': !phone, 'with some room': !lowest, nowhere: false }[fits],
          });
          for (const fault of faults) note(`${screen}: ${fault}`, `${width}x${height}`);
        }
      });
    /** Keep a strip this wide on each side of the screen clear, as on a phone with a notch. */
    const notched = async (page: Page, side: number) => {
      const devtools = await page.context().newCDPSession(page),
        bottom = side && 20;
      await devtools.send('Emulation.setSafeAreaInsetsOverride', {
        insets: { left: side, leftMax: side, right: side, rightMax: side, bottom, bottomMax: bottom },
      });
    };
    const open = async (page: Page, options: Parameters<typeof openGame>[1] = {}) => {
      await noPixels(page);
      await page.addInitScript(() => {
        Object.defineProperty(document, 'fullscreenEnabled', { value: true });
      }); // (its button is there then)
      await page.addInitScript(() => {
        Element.prototype.requestFullscreen = async () => {};
      }); // (a page that goes full screen has a size of its own)
      await page.addInitScript(() =>
        localStorage.setItem('starMelee.settings', JSON.stringify({ frameRate: true, shipMarks: 'on' })),
      ); // (the boxes over a fight are wider with a marker)
      await openGame(page, options);
      await page.evaluate(() => window.starMelee.setRendering(false));
    };
    /** The first key or tap lets the sound on: its button is small from then. */
    const soundOn = (page: Page) => (device === 'touch' ? page.touchscreen.tap(5, 150) : page.keyboard.press('Shift'));
    /** Play online with someone who never says a word: enough to see this side's screens. */
    const goOnline = (page: Page) => joinRoom(page, 0, 'ABCDEF');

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

    /** Look at the screen with a message over it, on phones: on a larger screen it may lie over other things for as long as it is there. */
    const message = async (page: Page, where: string) => {
      if (device === 'computer') return;
      await page.evaluate(() =>
        window.starMelee.toast('The other player left. The host is waiting for someone else to join.'),
      );
      await look(page, `a message ${where}`, { sizes: SIZES.touch.filter(([, height]) => isPhone(height)) });
      await page.evaluate(() => {
        const g = window.starMelee;
        g.toastText = null;
        g.render();
      });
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
    /** This browser has its list of best runs full: ten, each with these upgrades. */
    const keepTenBestRuns = (page: Page, upgrades: string[]) =>
      page.addInitScript((upgrades) => {
        const runs = Array.from({ length: 10 }, (_, i) => ({
          at: i,
          ship: 'talon_interceptor',
          points: 900 - i,
          won: 7,
          of: 8,
          upgrades,
          repairs: 1,
        }));
        localStorage.setItem('starMelee.gauntlet', JSON.stringify(runs));
      }, upgrades);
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
    const addWingman = (page: Page) => page.evaluate(() => window.starMelee.coop.addWingman());
    const sitTogether = (page: Page) => page.evaluate(() => window.starMelee.coop.setTogether(true));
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

    /** Back on the menu, for a duel. */
    const menuOfADuel = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.showMenu();
        g.setMode('duel');
        g.choosePilot(0, 'human');
      });
    /** Back on the menu, for a melee of all against all: two players and two computers. */
    const menuOfAFreeMelee = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.showMenu();
        g.setMode('melee');
        g.seating.setSides('free');
        g.choosePilot(0, 'human');
        g.seating.addSeat('player 2');
        for (let i = 0; i < 2; i++) g.seating.addSeat('computer');
      });
    /** Back on the menu, for a melee of the seats as they are, against the computer's mission. */
    const menuOfAMission = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.showMenu();
        g.setMode('melee');
        g.choosePilot(0, 'human');
        g.seating.setSides('pve');
        g.seating.setMission({ id: 'storm' });
      });
    /** Back on the menu, for a melee of the seats as they are, in two teams with this goal. */
    const menuOfTeams = (page: Page, kind: 'last' | 'tug' | 'convoy' | 'tow') =>
      page.evaluate((kind) => {
        const g = window.starMelee;
        g.showMenu();
        g.setMode('melee');
        g.seating.setSides('teams');
        g.seating.setGoal({ kind });
        g.choosePilot(0, 'human');
      }, kind);
    /** Each player picks one of the ships with the longest names. */
    const pickLongNames = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee,
          long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length).map((s) => s.id);
        for (const i of g.picks.keys()) g.choose(i, long[i]);
      });
    /** So does each seat of a melee. */
    const seatLongNames = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee,
          long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length).map((s) => s.id);
        g.seating.crowd.forEach((p, i) => {
          p.team = [long[i]];
        });
      });
    /** The fight begins, with a special rule, which says so at first. Fleets are of the five longest names. */
    const startWithRule = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee,
          long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length).map((s) => s.id);
        for (const fleet of g.seating.inTeams ? g.seating.fleets : []) fleet.team = long.slice(0, 5);
        g.setArena({ rule: 'slippery' });
        g.startMatch();
        g.startsIn = 0;
        g.tick(1 / 60);
      });
    const dropRule = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.fightRule = null;
        g.render();
      });
    /** Two ships' boxes have the line that a power-up adds. By then the rule is no longer shown. */
    const addPowerUpLines = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        if (g.state !== 'playing') throw new Error('it is over');
        for (const line of [...document.querySelectorAll<HTMLElement>('#hud .boost')].slice(0, 2)) {
          line.hidden = false;
          line.textContent = 'Overdrive 5';
        }
        g.fightRule = null;
        g.render();
      });
    /** The fight as it starts, and with what power-ups add to it. */
    const lookAtFight = async (page: Page, fight: string) => {
      await look(page, fight);
      // The rule stays away until the look is over, as the page can draw itself again meanwhile.
      const rule = await page.evaluate(() => window.starMelee.fightRule);
      await addPowerUpLines(page);
      await look(page, `${fight}, with power-ups`);
      await page.evaluate((rule) => {
        const g = window.starMelee;
        g.fightRule = rule;
        g.render();
      }, rule);
    };
    /** Paused, and then without the line about the rule: the buttons are the widest thing between the ships' sheets. */
    const pauseAndDropRule = async (page: Page, fight: string) => {
      await page.evaluate(() => window.starMelee.togglePause());
      await look(page, `${fight}, paused`, { sizes: PAUSE_SIZES[device] });
      await dropRule(page);
    };
    /** Whoever flies here has lost their last ship, and two of the others fly on. The names of the fight are the longest. */
    const losePlayersShips = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.togglePause();
        g.startsIn = 0;
        g.fightNames = g.fightNames.map(() => 'W'.repeat(16));
        const w = g.world!;
        for (const i of g.playersHere()) {
          (w.fleets as unknown as unknown[][])[i].length = 1;
          w.ships[i].invuln = w.ships[i].arriving = w.ships[i].shield = 0;
          w.damageShip(w.ships[i], 9999);
        }
        g.tick(1 / 60);
      });
    /** The note that says so, with its button. */
    const lookWithPlayersOut = async (page: Page) => {
      await losePlayersShips(page);
      await expect(page.locator('#btn-skip-fight')).toBeVisible();
      await look(page, 'a melee with its players out');
      await message(page, 'with its players out');
      await page.evaluate(() => window.starMelee.togglePause());
    };
    /** Go on from the pause, and lose every other ship (in a mission, every ship) until the result is up. */
    const playToTheResult = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.togglePause();
        g.startsIn = 0;
        for (let i = 0; i < 60 && g.overlay !== 'over'; i++) {
          const w = g.world!;
          for (const s of g.seating.inMission ? w.ships : w.ships.slice(1)) {
            s.invuln = 0;
            w.damageShip(s, 9999, { crash: { what: 'centralBody', speed: 999 } });
          }
          for (let n = 0; n < 60; n++) g.tick(1 / 60);
        }
      });
    /** The result has the button for the highlights, which these fights don't all have by themselves. */
    const offerHighlights = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.rewatch.highlights = [{ start: 0, end: 1, moments: [] }];
        g.render();
      });
    /** Go on from the pause, and look at the result once the others are lost. */
    const lookAtEnd = async (page: Page, fight: string) => {
      await playToTheResult(page);
      await offerHighlights(page);
      await expect(page.locator('#btn-highlights')).toBeAttached();
      await look(page, `${fight}, over`);
    };
    /** The longest that the running score gets, as online. */
    const showLongScore = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.fightNames = g.fightNames.map(() => 'W'.repeat(16));
        g.tally = { ...g.tally, wins: g.tally.wins.map(() => 88), draws: 88 };
        g.render();
      });
    const lookAtLongScore = async (page: Page, fight: string) => {
      await showLongScore(page);
      await expect(page.locator('#tally')).toContainText('88 draws');
      await look(page, `${fight}, over, with a long score`);
    };

    test('a fight, paused and over', async ({ page }) => {
      await open(page);
      await soundOn(page);

      await menuOfADuel(page);
      await pickLongNames(page);
      await startWithRule(page);
      await lookAtFight(page, 'duel');
      await message(page, 'in a duel with a special rule');
      await pauseAndDropRule(page, 'duel');
      await look(page, 'duel without a rule, paused', { sizes: PAUSE_SIZES[device] });
      await lookAtEnd(page, 'duel');

      await menuOfAFreeMelee(page);
      await pickLongNames(page);
      await seatLongNames(page);
      await startWithRule(page);
      await lookAtFight(page, 'melee');
      await pauseAndDropRule(page, 'melee');
      await lookWithPlayersOut(page);
      await lookAtEnd(page, 'melee');
      await lookAtLongScore(page, 'melee');

      await menuOfTeams(page, 'last');
      await pickLongNames(page);
      await startWithRule(page);
      await lookAtFight(page, 'teams');
      await pauseAndDropRule(page, 'teams');
      await lookAtEnd(page, 'teams');
      await lookAtLongScore(page, 'teams');

      await menuOfAMission(page);
      await pickLongNames(page);
      await seatLongNames(page);
      await startWithRule(page);
      await lookAtFight(page, 'pve');
      await pauseAndDropRule(page, 'pve');
      await lookAtEnd(page, 'pve');

      for (const goal of ['tug', 'convoy', 'tow'] as const) {
        await menuOfTeams(page, goal);
        await pickLongNames(page);
        await startWithRule(page);
        await lookAtFight(page, goal);
        await pauseAndDropRule(page, goal);
        await lookAtEnd(page, goal);
      }

      await menuOfADuel(page);
      await pickLongNames(page);
      await page.evaluate(() => window.starMelee.setTarget());
      await startWithRule(page);
      await lookAtFight(page, 'practice');
      await message(page, 'in a practice with a special rule');
      await pauseAndDropRule(page, 'practice');
    });

    /** The longest choices that can meet: this ship's signature, two upgrades, and the most wordy special in place of `own`. */
    const longestOffers = (ship: string, own: string): Offer[] => {
      const config = loadConfig(readJson),
        { does } = config.campaign.blueprints.grafts;
      const from = Object.keys(does).reduce((a, b) => (does[b].length > does[a].length ? b : a));
      return [`signature:${ship}`, 'swing', 'armor', `graft:${from}`].map((id) => {
        const upgrade = upgradeById(config, id)!;
        return {
          upgrade: upgrade.graft ? { ...upgrade, description: `${does[from]}. In place of your ${own}` } : upgrade,
        };
      });
    };
    /** Every ship has its longest record. */
    const keepLongestShipRecords = (page: Page) =>
      page.addInitScript(
        (ids) =>
          localStorage.setItem(
            'starMelee.gauntletShips',
            JSON.stringify(Object.fromEntries(ids.map((id) => [id, { points: 88888, cleared: true }]))),
          ),
        loadConfig(readJson).ships.map((s) => s.id),
      );
    const beginRun = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.choose(0, 'talon_interceptor');
        g.startMatch({ seed: 5 });
        g.tick(1 / 60);
      });
    /** The run has six wins and all the upgrades that it can have, and these are on offer. */
    const offerAfterSixWins = (page: Page, offers: Offer[]) =>
      page.evaluate((offers) => {
        const g = window.starMelee,
          run = g.gauntlet.run!,
          w = g.world!;
        const left = ['reactor', 'focus', 'bunks', 'engine', 'stripped', 'armor'];
        while (run.won < 6) {
          run.finishFight(9);
          for (; run.choosing; run.take(0))
            if (run.offers.length) {
              const id = left.shift();
              run.offers = [id ? { upgrade: run.rules.upgrades.find((u) => u.id === id)! } : { repair: 0 }];
            }
        }
        w.ships[0].invuln = 99;
        w.damageShip(w.ships[1], 999);
        for (let i = 0; i < 230; i++) g.tick(1 / 60);
        run.offers = offers;
        g.render();
      }, offers);
    /** The second way is a tug of war, which says most of how it stands. */
    const takeSecondWay = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.gauntlet.choose(1);
        g.tick(1 / 60);
      });
    /** A convoy raid has a line more than the other missions. */
    const showConvoyRaid = async (page: Page) => {
      await showConvoy(page, { wrecks: [], tug: undefined });
      await page.evaluate(() => {
        const g = window.starMelee,
          { stop } = g.gauntlet.run!;
        g.world!.convoys[0].wins = 2;
        stop.mission = { id: 'convoy', worth: 10 };
        g.render();
        g.tick(1 / 60);
      });
    };
    /** The run is lost by a crash, with runs that could not be sent: one after three tries, one for its name. */
    const loseRunUnsent = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.quitMatch();
        g.startMatch({ seed: 5 });
        const w = g.world!,
          [me] = w.ships;
        w.damageShip(me, 999, { crash: { what: 'centralBody', speed: 999 } });
        for (let i = 0; i < 230; i++) g.tick(1 / 60);
        const run = (g.gauntlet.toSend = {
            release: 'a'.repeat(40),
            ship: 'talon_interceptor',
            seed: 1,
            picks: [],
            keys: 'AAAA',
            points: 9,
          }),
          older = { ...run, seed: 2 },
          { leaderboard } = g.gauntlet;
        leaderboard.sending = 'down';
        leaderboard.unsent.add(run, 'Sam R');
        leaderboard.unsent.change(run, { tries: 3 });
        leaderboard.unsent.add(older, 'Rude');
        leaderboard.unsent.change(older, { badName: true });
        g.render();
      });
    /** The run has its place among others, under the longest names. */
    const tellPlaceAmongLongNames = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.gauntlet.listThen = Array.from({ length: 30 }, (_, i) => ({
          id: i,
          name: 'W'.repeat(16),
          ship: 'variable_kestrel',
          points: 39 - i,
          won: 8,
          of: 8,
          upgrades: [],
          repairs: 0,
          at: 0,
          balance: null,
        }));
        g.render();
      });
    /** A send has been pressed without a name, which is said under the form. */
    const sendWithoutName = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.gauntlet.leaderboard.unsent.write([]);
        g.gauntlet.leaderboard.sending = 'nameless';
        g.render();
      });
    /** With a wingman on phones, as a second person would need a keyboard. */
    const takeSecondSeat = device === 'touch' ? addWingman : sitTogether;
    /** Win fights of a run of two until it has `won`, each ending with this crew, taking upgrades that all differ on both sides. */
    const winFightsOfTwo = (page: Page, won: number, crew: [number, number]) =>
      page.evaluate(
        ({ won, crew }) => {
          const run = window.starMelee.coop.run!;
          while (run.won < won) {
            run.finishFight(crew);
            while (run.choosing)
              for (const i of [0, 1])
                run.pick(
                  i,
                  run.ways.length ? 0 : run.offers(i).findLastIndex((o) => 'upgrade' in o && !o.upgrade.graft),
                );
          }
        },
        { won, crew },
      );
    /**
     * A ship of the run of two is lost in the fight that is on, and these are on offer to each. With `alone`, the choice is
     * for the lost ship, so there is the most to say.
     */
    const offerAfterLosingAShip = (page: Page, offers: Offer[][], alone: boolean) =>
      page.evaluate(
        ({ offers, alone }) => {
          const g = window.starMelee,
            run = g.coop.run!;
          for (const s of g.world!.ships.slice(1)) g.world!.damageShip(s, 999);
          while (g.state === 'playing') g.tick(1 / 60);
          offers.forEach((own, i) => {
            run.runs[i].offers = own;
          });
          if (alone) g.coop.choosingFor = 1;
          g.render();
        },
        { offers, alone },
      );
    const takeSecondWayForTwo = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        for (const i of [0, 1]) g.coop.choose(i, 1);
      });

    test('between the fights of a gauntlet, and after it', async ({ page }) => {
      await keepTenBestRuns(page, ['reactor']);
      await keepLongestShipRecords(page);
      await open(page);
      await soundOn(page);
      await page.evaluate(() => window.starMelee.setMode('gauntlet'));
      await look(page, 'the menu of a gauntlet with records');
      await beginRun(page);
      await look(page, 'a fight of a run');
      await offerAfterSixWins(page, longestOffers('ravager_hulk', 'Boarding Harpoons'));
      await expect(page.locator('#gauntlet-between .offers button')).toHaveCount(4);
      await look(page, 'the choice', { fits: 'everywhere' });
      await longestWays(page);
      await look(page, 'the choice of a way', { fits: 'everywhere' });
      await takeSecondWay(page);
      await expect(page.locator('#hold-clock')).toBeVisible();
      await look(page, 'a mission of a run');
      await showConvoyRaid(page);
      await expect(page.locator('#hold-clock')).toContainText('got away');
      await look(page, 'a convoy raid of a run');
      await loseRunUnsent(page);
      await expect(page.locator('#send-run')).toContainText('Send again');
      await look(page, 'the end of a run', { fits: 'everywhere' });
      await tellPlaceAmongLongNames(page);
      await expect(page.locator('#over .place')).toContainText('this season');
      await look(page, 'the end of a run with its place', { fits: 'everywhere' });
      await sendWithoutName(page);
      await look(page, 'the end of a run that wants a name', { fits: 'everywhere' });
      await page.evaluate(() => window.starMelee.showMenu());
      await takeSecondSeat(page);
      await startHere(page);
      await winFightsOfTwo(page, 6, [9, 0]);
      await offerAfterLosingAShip(
        page,
        [longestOffers('variable_kestrel', 'Transporter Charge'), longestOffers('ravager_hulk', 'Boarding Harpoons')],
        device === 'touch',
      );
      await expect(page.locator('#gauntlet-between [data-player="1"]')).toContainText('towed home');
      await look(page, 'the choice of two', { fits: 'everywhere' });
      if (device === 'touch') {
        await page.locator('[data-offers-of="0"]').tap();
        await expect(page.locator('[data-offer="0.0"]')).toBeVisible();
        await look(page, 'the other choice of two', { fits: 'everywhere' });
      }
      await longestWays(page);
      await look(page, 'the choice of a way for two', { fits: 'everywhere' });
      if (device === 'touch') return;
      await takeSecondWayForTwo(page);
      await expect(page.locator('#run-line')).toBeVisible();
      await look(page, 'a fight of two');
    });

    /** Two have picked their ships for a gauntlet, and have no runs of their own yet. */
    const pickRunOfTwo = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        localStorage.removeItem('starMelee.coopRuns');
        g.setMode('gauntlet');
        g.coop.setTogether(true);
        for (const [i, ship] of ['variable_kestrel', 'nova_ascendant'].entries()) g.choose(i, ship);
      });
    const startHere = (page: Page) => startMatch(page, { seed: 5 });
    /** This page hosts, and both are ready. */
    const startAsHost = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee,
          room = g.online as OnlineSession;
        Object.assign(room, { names: ['W'.repeat(16), 'W'.repeat(16)], guestConfig: room.configHash });
        for (const p of g.picks) p.ready = true;
        room.maybeStart();
      });
    /** The result of a run of two, with its place among others under the longest names. */
    const showResultWithPlaceOfTwo = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.coop.toSend = {
          release: 'a'.repeat(40),
          ship: 'variable_kestrel',
          seed: 5,
          picks: [],
          keys: 'AAAA',
          points: 9,
          partner: { ship: 'nova_ascendant', picks: [], keys: 'AAAA' },
        };
        g.coop.listThen = Array.from({ length: 30 }, (_, i) => ({
          id: i,
          name: `${'W'.repeat(16)} & ${'W'.repeat(16)}`,
          ship: 'variable_kestrel',
          partner: { ship: 'variable_kestrel', upgrades: [], repairs: 0 },
          points: 39 - i,
          won: 8,
          of: 8,
          upgrades: [],
          repairs: 0,
          at: 0,
          balance: null,
        }));
        g.showResult();
      });
    /** The run that has begun is lost after five wins. */
    const loseRunOfTwo = async (page: Page) => {
      await winFightsOfTwo(page, 5, [9, 9]);
      await page.evaluate(() => {
        const g = window.starMelee,
          run = g.coop.run!;
        run.finishFight([0, 0]);
        g.coop.save(run);
      });
      await showResultWithPlaceOfTwo(page);
    };
    const setSending = (page: Page, sending: 'taken' | 'sending' | 'down' | 'nameless') =>
      page.evaluate((sending) => {
        const g = window.starMelee;
        g.gauntlet.leaderboard.sending = sending;
        g.render();
      }, sending);
    /** The result, whatever has become of sending the run. */
    const lookAtEndOfTwo = async (page: Page, where: string) => {
      await expect(page.locator('#over .place')).toContainText('this season');
      for (const [sending, what] of [
        ['taken', 'sent'],
        ['sending', 'on its way'],
        ['down', 'that could not be sent'],
        ['nameless', 'that wants a name'],
      ] as const) {
        await setSending(page, sending);
        await look(page, `the end of a run of two ${what}${where}`, { fits: 'everywhere' });
      }
    };

    test('the end of a run of two', async ({ page }) => {
      await open(page);
      // On phones two people only play online, as there is one keyboard. The host's page sends the run, so it has the most to say.
      await pickRunOfTwo(page);
      if (device === 'touch') await addWingman(page);
      await startHere(page);
      await loseRunOfTwo(page);
      await lookAtEndOfTwo(page, device === 'touch' ? ', with a wingman' : '');
      await goOnline(page);
      await pickRunOfTwo(page);
      await startAsHost(page);
      await loseRunOfTwo(page);
      await lookAtEndOfTwo(page, ', online');
    });

    /** A campaign on its map with the most on the bar over it. */
    const setOutWithBusyBar = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.setMode('campaign');
        window.setOut(7);
        const { state } = g.campaign.run!;
        Object.assign(state, { metal: 999, crew: 999, turn: 40 });
        for (const p of state.places) p.ours = true; // (which bring something every turn)
      });
    /** How high the bar over the map is, at each of these alarms. */
    const barHeights = (page: Page, alarms: number[]) =>
      page.evaluate((alarms) => {
        const g = window.starMelee,
          { state } = g.campaign.run!;
        return alarms.map((alarm) => {
          state.alarm = alarm;
          g.render();
          return document.getElementById('map-alarm')!.parentElement!.offsetHeight;
        });
      }, alarms);

    if (device === 'touch')
      test("the bar over the campaign's map stays one line high as the alarm rises", async ({ page }) => {
        await open(page);
        await page.setViewportSize({ width: 667, height: 311 });
        await setOutWithBusyBar(page);
        const heights = await barHeights(page, [0, 7, 19, 20]);
        expect(new Set(heights).size, String(heights)).toBe(1);
        expect(heights[0]).toBeLessThan(45);
      });

    /**
     * A new campaign attacks the flagship, with four of the ship with the longest name and an ark with the most on its
     * bar.
     */
    const attackFlagship = (page: Page) =>
      page.evaluate(
        (mods) => {
          const g = window.starMelee;
          window.setOut(7);
          const { state } = g.campaign.run!,
            long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length)[0];
          Object.assign(state, {
            fleet: Array.from({ length: 4 }, () => ({ ...state.fleet[0], id: long.id })),
            ark: { ...state.flagship },
            mods,
          });
          state.escorts.length = 2;
          g.campaign.onMap((x) => x.attackFlagship());
        },
        [
          ...WELL_EQUIPPED.map((m) =>
            m.id === 'crates' ? { ...m, level: 3 } : m,
          ) /* (with how many are left on the button) */,
          { id: 'codes', level: 1 },
        ],
      );
    /** The fight that is on has one ship a side, and the same help from the ark. */
    const makeItADuel = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee,
          long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length)[0],
          {
            campaign: { help },
            world,
          } = g;
        g.newWorld([{ ship: long, human: true }, { ship: long }], 5, { wayOut: world!.wayOut, help: g.setup!.help });
        g.campaign.help = help;
      });
    /** Past the countdown, with no ship that can be hurt. */
    const fightOn = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.startsIn = 0;
        for (const s of g.world!.ships) s.invuln = 999;
        g.tick(1 / 60);
      });
    /** The fight, then asking the ark, then paused. It goes on afterwards. */
    const lookAtCampaignFight = async (page: Page, what: string) => {
      await expect(page.locator('#ark-bar button').first()).toBeVisible();
      await look(page, what);
      await page.evaluate(() => {
        const g = window.starMelee;
        g.campaign.askArk();
        g.render();
      });
      await look(page, `${what}, asking the ark`);
      await page.evaluate(() => {
        const g = window.starMelee;
        g.campaign.askArk();
        g.togglePause();
      });
      await look(page, `${what}, paused`);
      await page.evaluate(() => {
        const g = window.starMelee;
        g.togglePause();
        g.startsIn = 0;
        g.tick(1 / 60);
      });
    };

    /** This browser has unlocked ways to set off, and won with some. */
    const keepUnlockedStarts = (page: Page) =>
      page.addInitScript(() =>
        localStorage.setItem(
          'starMelee.campaignStarts',
          JSON.stringify({
            unlocked: ['wing-leaders', 'one-small-ship', 'with-unlikely', 'with-alliance'],
            wins: { first: { easy: 100 }, 'one-small-ship': { normal: 100 }, 'with-unlikely': { normal: 100 } },
          }),
        ),
      );
    const chooseEasyCampaign = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.setMode('campaign');
        g.campaign.pickDifficulty('easy');
      });
    /** A campaign on its map with as much as there can be: of money, alarm, blueprints, the ark's gear, offers and ships. */
    const setOutWithEverything = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        window.setOut(7);
        const { state } = g.campaign.run!;
        Object.assign(state, {
          metal: 500,
          crew: 500,
          turn: 40,
          alarm: 19,
          blueprints: g.config.ships.map((s) => s.id),
          mods: [
            ...['bays', 'cradle', 'stealth', 'sensors', 'sickbay'].map((id, i) => ({ id, level: 3 - (i % 2) })),
            { id: 'time', level: 1 },
            { id: 'hive', level: 1 },
          ],
          tookBack: 39,
          modOffers: [['scramble', 'codes', 'crates']],
          offers: [['engine', 'gyros', 'mass']],
          improved: Object.fromEntries(state.fleet.map((s) => [s.id, ['engine', 'gyros', 'focus']])),
        });
        while (state.fleet.length < 7) state.fleet.push({ ...state.fleet[0], id: 'dominion_wedge', crew: 32 });
        Object.assign(state.fleet[0], { name: 'Old Grudge', perk: 'reactor' });
        g.render();
      });
    /** Two fly, which says more of each ship. */
    const takeWingmanAlong = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.campaign.wingman = true;
        g.render();
      });
    const showImprovements = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.campaign.showList(null);
        g.campaign.showImprovements('');
      });
    const showMenuWithLargeFleet = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee,
          { fleet } = g.campaign.run!.state;
        g.campaign.showImprovements(null);
        while (fleet.length < 24) fleet.push({ ...fleet[0] });
        g.showMenu();
      });
    /** The campaign that the menu keeps is lost, with a fight to take back. */
    const loseKeptCampaign = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee,
          { state } = g.campaign.kept!;
        Object.assign(state, { over: 'lost', tookBack: undefined, before: structuredClone(state) });
        g.render();
      });
    const holdOut = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        Object.assign(g.world!, { holdOut: { side: 0, seconds: g.world!.time + 80 } });
        g.render();
      });
    const takeOverShip = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.campaign.takeOvers = [{ player: 0, from: 0, seat: 0, since: 0, until: 999 }];
        g.render();
      });
    /** A convoy, and nothing of the clocks before it. */
    const showConvoyAlone = async (page: Page) => {
      await page.evaluate(() => {
        window.starMelee.campaign.takeOvers = [];
      });
      await showConvoy(page, { holdOut: undefined });
    };
    const leave = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        Object.assign(g.world!, { leaving: 0 });
        g.render();
      });
    /** Both sides fight over a wreck, which is in tow. */
    const fightOverWreck = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee,
          w = g.world!,
          spec = g.config.missions.tugs;
        Object.assign(w, {
          convoys: [],
          leaving: null,
          tug: { side: 0, spec },
          wrecks: [
            {
              id: 9004,
              kind: 'wreck',
              spec,
              x: 0,
              y: 1300,
              vx: 0,
              vy: 0,
              r: 46,
              mass: 60,
              alive: true,
              angle: 0,
              by: w.ships[1].id,
              length: 100,
            },
          ],
        });
        g.render();
      });
    /** A fight is over, and every ship came home with fewer people. */
    const comeHomeShortOfCrew = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.campaign.run!.state.fight = null;
        g.showResult();
        g.campaign.crewLosses = g.world!.fleets[0].map(() => ({ before: 100, after: 88 }));
        g.render();
      });
    /** The whole fleet is lost in a fight, and there is a fight to take back. */
    const loseFleet = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee,
          { state } = g.campaign.run!;
        Object.assign(state, {
          fight: null,
          fleet: [],
          before: structuredClone(state),
          mods: [{ id: 'time', level: 1 }],
        });
        g.showResult();
      });
    /** The campaign is won, with as much as there can be to tell of it. */
    const winWithMostToTell = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee,
          c = g.campaign.run!,
          { state } = c,
          long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length)[0].id;
        Object.assign(state, {
          over: 'won',
          fight: null,
          turn: 100,
          fights: 100,
          difficulty: 'normal',
          questsDone: 10,
          shipsLost: 100,
          acesLost: Array(6).fill('Old Grudge'),
        });
        state.fleet = Array.from({ length: 6 }, () => ({ id: long, crew: 9, name: 'Old Grudge' }));
        for (const f of state.factions!) f.step = 3;
        g.campaign.fewestBefore = 101;
        g.campaign.unlockedNow = g.config.campaign.starts.slice(0, 5);
        g.showResult();
      });
    /** Put a clock up over the fight, and look at it. */
    const lookAtClock = (page: Page, what: string, putUp: (page: Page) => Promise<void>) =>
      test.step(what, async () => {
        await putUp(page);
        await expect(page.locator('#hold-clock')).toBeVisible();
        await look(page, what);
      });

    test('the campaign', async ({ page }) => {
      await keepUnlockedStarts(page);
      await open(page);
      await soundOn(page);
      await chooseEasyCampaign(page);
      await look(page, 'how to set off', { fits: 'but on phones' });
      await setOutWithEverything(page);
      if (device === 'computer') await takeWingmanAlong(page);
      await look(page, 'the map');
      for (const list of ['ships', 'ark'] as const) {
        await page.evaluate((list) => window.starMelee.campaign.showList(list), list);
        await look(page, `the list: ${list}`);
      }
      await showImprovements(page);
      await look(page, 'the improvements');
      await showMenuWithLargeFleet(page);
      await look(page, 'the menu with a large fleet', { fits: 'but on phones' });
      await loseKeptCampaign(page);
      await expect(page.locator('#btn-take-back')).toBeVisible();
      await look(page, 'the menu after a lost fight that can be taken back', { fits: 'but on phones' });
      // Fights: against the flagship (three a side), and a duel, with the longest names there are.
      await attackFlagship(page);
      await fightOn(page);
      await lookAtCampaignFight(page, 'a fight, three a side');
      await comeHomeShortOfCrew(page);
      await expect(page.locator('#over')).toContainText('100 to 88');
      await look(page, 'a fight that cost crew');
      await attackFlagship(page);
      await makeItADuel(page);
      await fightOn(page);
      await lookAtCampaignFight(page, 'a fight, one a side');
      // As in the other kinds of fight: each with the longest that its clock says.
      await lookAtClock(page, 'holding out', holdOut);
      await lookAtClock(page, 'taking over a ship', takeOverShip);
      await lookAtClock(page, 'a convoy', showConvoyAlone);
      await lookAtClock(page, 'leaving', leave);
      await lookAtClock(page, 'a wreck', fightOverWreck);
      await loseFleet(page);
      await expect(page.locator('#btn-take-back')).toBeVisible();
      await look(page, 'a lost fight to take back');
      await winWithMostToTell(page);
      await expect(page.locator('#campaign-recap')).toBeVisible();
      await look(page, 'the end of the campaign');
    });

    /** Put the longest choice of ways on the screen that there can be: three, with the most wordy mission and the longest names. */
    const longestWays = async (page: Page) => {
      await page.evaluate(() => {
        const g = window.starMelee,
          coop = g.coop.run,
          runs = coop?.runs ?? [g.gauntlet.run!],
          [a, b] = [...g.config.ships].sort((a, b) => b.name.length - a.name.length);
        const { missions } = g.config.gauntlet,
          stop = (kind: 'ace' | 'mission', y: number, id?: string) => ({
            kind,
            y,
            to: [0],
            mission: missions.find((m) => m.id === id),
          });
        (runs[0].map as unknown[])[runs[0].won] = [
          stop('ace', 1 / 6),
          stop('mission', 0.5, 'tug'),
          stop('mission', 5 / 6, 'hold-out'),
        ];
        runs.forEach((run, i) => {
          run.offers = [];
          run.ways = [0, 1, 2];
          (run.aces as unknown[])[run.won] = i ? b : a;
        });
        g.render();
      });
      await expect(page.locator('#gauntlet-between .ways button')).toHaveCount(3);
    };

    /** Online as `me` (-1 watches), with someone who has the longest name there can be, and no real connection. */
    const withRival = (page: Page, me = 0) =>
      page.evaluate((me) => {
        const g = window.starMelee;
        if (g.online) g.leaveOnline();
        g.connectOnline(window.silentLink(), me, 'ABCDEF');
        for (const who of [0, 1])
          if (who !== me) g.online!.receive({ type: 'name', who, name: 'W'.repeat(16) } as Received);
        Object.assign(g.online!, { rtt: 238, watchers: 8 }); // (the longest that the status line gets)
        g.render();
      }, me);
    const startOnline = (page: Page, mode: 'duel' | 'gauntlet') =>
      page.evaluate((mode) => {
        const g = window.starMelee,
          long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length)[0].id;
        g.online!.beginMatch({
          seed: 1,
          mode,
          ships: [long, long],
          teams: null,
          arena: { hazards: 'normal', rule: null },
          delayTicks: 3,
          tune: g.config.net,
          hashEvery: 60,
          countdown: 0,
        } as StartInfo);
        g.online!.hostTicks!.resyncs = 3;
        g.tick(1 / 60);
      }, mode);
    /** Both are ready for a duel, and the other has switched away. */
    const readyWithOtherAway = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.setMyName('W'.repeat(16));
        g.online!.receive({ type: 'away', who: 1, away: true } as Received);
        g.setMode('duel');
        for (const p of g.picks) p.ready = true;
        g.render();
      });
    const unready = (page: Page) =>
      page.evaluate(() => {
        for (const p of window.starMelee.picks) p.ready = false;
      });
    /** A player's room: both are ready for a duel, and the other has switched away. */
    const lookAtBothReady = async (page: Page) => {
      await readyWithOtherAway(page);
      await look(page, 'both ready, one away', { fits: 'everywhere' });
      await unready(page);
    };
    /** One of the two seats can be taken. */
    const freeASeat = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        Object.defineProperty(g.online!, 'waiting', { value: true, configurable: true, writable: true });
        g.render();
      });
    const fillTheSeat = (page: Page) =>
      page.evaluate(() => {
        Object.assign(window.starMelee.online!, { waiting: false });
      });
    /** A watcher's room, where one of the two seats can be taken. */
    const lookAtFreeSeat = async (page: Page) => {
      await freeASeat(page);
      await expect(page.locator('#btn-take-seat')).toBeVisible();
      await look(page, 'watching: a free seat', { fits: 'everywhere' });
      await fillTheSeat(page);
    };
    const setFightRule = (page: Page, id: string) =>
      page.evaluate((id) => {
        const g = window.starMelee;
        g.fightRule = g.config.game.arenaRules.find((r) => r.id === id)!;
        g.render();
      }, id);
    /** The other player's keys have not come for a while. */
    const stall = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.config.net.connectTimeoutSeconds = 20;
        g.online!.pace.stalled = g.online!.pace.waitShown = 5;
        g.online!.heard = performance.now() - 5000;
        g.render();
      });
    /** The duel, and then with the other player's keys not coming. */
    const lookAtStalledDuel = async (page: Page, who: string) => {
      await look(page, `${who}duel`);
      await stall(page);
      await expect(page.locator('#net-wait')).toBeVisible();
      await look(page, `${who}duel, waiting for the other`);
      await setFightRule(page, 'slippery');
      await look(page, `${who}duel with a special rule, waiting`);
      await dropRule(page);
    };
    /** The other player has paused, and the keys still don't come. */
    const pauseByOther = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        Object.assign(g.online!.hostTicks!, { paused: true, pausedBy: 1 });
        g.setOverlay('pause');
      });
    const loseTheOther = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        Object.assign(g.online!, { guestLost: true });
        g.render();
      });
    const findTheOther = (page: Page) =>
      page.evaluate(() => {
        Object.assign(window.starMelee.online!, { guestLost: false });
      });
    const lookAtLostInPause = async (page: Page, who: string) => {
      await loseTheOther(page);
      await expect(page.locator('#net-wait')).toContainText('lost connection');
      await look(page, `${who}duel, waiting in a pause, lost`, { sizes: PAUSE_SIZES[device] });
      await findTheOther(page);
    };
    const otherIsAway = (page: Page, away: boolean) =>
      page.evaluate((away) => window.starMelee.online!.receive({ type: 'away', who: 1, away } as Received), away);
    const keysComeAgain = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.online!.pace.stalled = g.online!.pace.waitShown = 0;
        g.render();
      });
    const playOn = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.online!.hostTicks!.paused = false;
        g.setOverlay(null);
      });
    /** The pause while the other has switched away, is back, and plays on time again. The fight goes on afterwards. */
    const lookAtPauseOnline = async (page: Page, who: string) => {
      await otherIsAway(page, true);
      await look(page, `${who}duel, waiting in a pause, switched away`, { sizes: PAUSE_SIZES[device] });
      await otherIsAway(page, false);
      await look(page, `${who}duel, waiting in a pause`, { sizes: PAUSE_SIZES[device] });
      await keysComeAgain(page);
      await look(page, `${who}duel, paused`);
      await playOn(page);
    };
    const lookAtOver = async (page: Page, screen: string) => {
      await expect(page.locator('#over')).toBeVisible();
      await look(page, screen);
    };
    const playDuelToItsEnd = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee,
          w = g.world!;
        w.damageShip(w.ships[0], 9999);
        while (!w.over) w.step([]);
        g.showResult();
      });
    const lookAtDuelOver = async (page: Page, who: string) => {
      await playDuelToItsEnd(page);
      await lookAtOver(page, `${who}duel, over`);
    };
    const winFirstFightOnline = (page: Page) =>
      page.evaluate(() => window.starMelee.coop.fightOver({ crew: [5, 0, 0, 0] } as never));
    const loseBothInNextFight = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        while (g.coop.run!.choosing) for (const i of [0, 1]) g.coop.run!.pick(i, 0);
        g.coop.fightOver({ crew: [0, 0, 5, 5] } as never);
      });
    /** A run of two online: between its first two fights, and once both ships are lost in the second. */
    const lookAtRunOnline = async (page: Page, who: string) => {
      await startOnline(page, 'gauntlet');
      await winFirstFightOnline(page);
      await expect(page.locator('#gauntlet-between')).toBeVisible();
      await look(page, `${who}between two fights`);
      await loseBothInNextFight(page);
      await lookAtOver(page, `${who}gauntlet, over`);
    };
    /** A melee of two fleets over a convoy, with a special rule. */
    const startConvoyOnline = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee,
          long = [...g.config.ships]
            .sort((a, b) => b.name.length - a.name.length)
            .slice(0, 2)
            .map((s) => s.id);
        g.online!.beginMatch({
          seed: 1,
          mode: 'melee',
          ships: long,
          teams: [long, long],
          sides: [0, 1],
          goal: { kind: 'convoy', attackers: 0 },
          pilots: [{ human: true }, { human: true }],
          arena: { hazards: 'normal', rule: 'slippery' },
          delayTicks: 3,
          tune: g.config.net,
          hashEvery: 60,
          countdown: 0,
        } as unknown as StartInfo);
        g.tick(1 / 60);
      });
    /** A melee with the clock of a goal, which has two lines. */
    const lookAtConvoyOnline = async (page: Page, what: string) => {
      await startConvoyOnline(page);
      await expect(page.locator('#hold-clock')).toBeVisible();
      await expect(page.locator('#fight-rule')).toBeVisible();
      await look(page, what);
    };

    test('an online match, for a player and for who watches', async ({ page }) => {
      await open(page);
      await soundOn(page);

      await withRival(page, 0);
      await lookAtBothReady(page);
      await startOnline(page, 'duel');
      await lookAtStalledDuel(page, '');
      await pauseByOther(page);
      await lookAtPauseOnline(page, '');
      await lookAtDuelOver(page, '');
      await lookAtRunOnline(page, '');

      await withRival(page, -1);
      await lookAtFreeSeat(page);
      await startOnline(page, 'duel');
      await lookAtStalledDuel(page, 'watching: ');
      await pauseByOther(page);
      await lookAtLostInPause(page, 'watching: '); // (only a watcher is told so)
      await lookAtPauseOnline(page, 'watching: ');
      await lookAtDuelOver(page, 'watching: ');
      await lookAtRunOnline(page, 'watching: ');

      await withRival(page, 1);
      await lookAtConvoyOnline(page, 'a convoy between two teams');
      await withRival(page, -1);
      await lookAtConvoyOnline(page, 'watching: a convoy between two teams');
    });

    /** A run of two online, in its second fight, whose mission then fails. */
    const failAMissionOnline = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee,
          [a, b] = [...g.config.ships].sort((a, b) => b.name.length - a.name.length);
        g.online!.beginMatch({
          seed: 5,
          at: 1,
          mode: 'gauntlet',
          ships: [a.id, b.id],
          teams: null,
          arena: { hazards: 'normal', rule: null },
          delayTicks: 3,
          tune: g.config.net,
          hashEvery: 60,
          countdown: 0,
        } as StartInfo);
        const run = g.coop.run!;
        run.finishFight([9, 9]);
        while (run.choosing) for (const i of [0, 1]) run.pick(i, 0);
        g.coop.fightOver({ crew: [9, 0, 0, 0], failed: true });
      });
    /** How far down the screen an edge of the last of these is. */
    const edgeOf = (page: Page, selector: string, edge: 'top' | 'bottom') =>
      page
        .locator(selector)
        .last()
        .evaluate((el, edge) => el.getBoundingClientRect()[edge], edge);

    test('between two fights of a gauntlet online', async ({ page }) => {
      await open(page);
      await soundOn(page);
      await withRival(page);
      await failAMissionOnline(page);
      await longestWays(page);
      await expect(page.locator('#gauntlet-between .towed')).toBeVisible();
      await look(page, 'the choice of a way online, after a failed mission', { fits: 'but on phones' });
      if (device === 'computer') return;
      // (On the lowest phones only the button to leave has to be scrolled to.)
      await page.setViewportSize({ width: 667, height: 311 });
      expect(await edgeOf(page, '#gauntlet-between .ways button', 'bottom')).toBeLessThan(
        await edgeOf(page, '#net-info', 'top'),
      );
      await expect(page.locator('#btn-fly')).toBeInViewport({ ratio: 1 });
    });

    /** The other player says goodbye. */
    const otherLeaves = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.online!.receive({ type: 'bye' } as Received);
        g.tick(1 / 60);
      });

    /** The guest is lost, and the room, with two watching, is open again. */
    const reopenRoom = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        Object.defineProperty(g.online, 'watcherCount', { value: 2 });
        g.lobby.reopen(window.silentLink(), 'ABCDEF', 'Sam lost the connection and did not come back.', 'back');
        g.setOverlay('online');
      });

    test('when the other player is gone', async ({ page }) => {
      await open(page);
      await soundOn(page);
      await withRival(page);
      // In the room, which stays open.
      await reopenRoom(page);
      await expect(page.locator('#room-watchers')).toBeVisible();
      await look(page, 'the room, open again', { fits: 'everywhere' });

      await page.evaluate(() => window.starMelee.showMenu());
      await withRival(page);
      await startOnline(page, 'duel');
      await otherLeaves(page);
      await expect(page.locator('#stopped')).toContainText('left the game');
      await look(page, 'gone in a duel');

      await page.evaluate(() => window.starMelee.showMenu());
      await withRival(page);
      await startOnline(page, 'gauntlet');
      await winFirstFightOnline(page);
      await otherLeaves(page);
      await expect(page.locator('#gauntlet-between')).toContainText('left the game');
      await look(page, 'gone in a run, between two fights');
    });

    /** Two of the ship with the longest name have fought, one has crashed, and the highlights are telling of it. */
    const playToTheHighlights = async (page: Page) => {
      await page.evaluate(() => {
        const g = window.starMelee,
          longest = g.config.ships.toSorted((a, b) => b.name.length - a.name.length)[0];
        g.startMatch({ ships: [longest.id, longest.id], humans: [true, true], seed: 1 });
      });
      await tick(page, 300);
      await page.evaluate(() => {
        const g = window.starMelee,
          w = g.world!,
          s = w.ships[1];
        Object.assign(s, { shield: 0, invuln: 0 });
        w.damageShip(s, 999, { crash: { what: 'centralBody', speed: 999 } });
        for (let i = 0; i < 900 && !g.rewatch.toldMoment; i++) g.tick(1 / 60);
      });
    };
    /** The moment shown is told with the longest line there is, and the opponent has sent word that they left. */
    const tellLongestLine = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee,
          longest = g.config.ships.toSorted((a, b) => b.name.length - a.name.length)[0];
        const { lines } = g.config.game.highlights,
          long = [...Object.values(lines).flat(), ...g.config.game.jokes.centralBody].toSorted(
            (a, b) => b.length - a.length,
          )[0];
        g.rewatch.highlight!.moments[0].line = long
          .replace('{ship}', longest.name)
          .replace('{other}', longest.name)
          .replace('{killer}', longest.name);
        g.stranded = { reason: 'The other player left the game. The room is closed.' };
        g.render();
      });
    /** The sound is off, and the key that turns it on has the longest name. */
    const muteUnderLongestKey = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.config.controls.mute = 'MediaTrackPrevious';
        g.sound.toggleMute();
        g.render();
      });
    const unmute = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.sound.toggleMute();
        g.render();
      });

    test('the highlights of a fight, with the longest names and lines, and word from the opponent', async ({
      page,
    }) => {
      await open(page, { highlights: true });
      await soundOn(page);
      await playToTheHighlights(page);
      await tellLongestLine(page);
      await expect(page.locator('#btn-skip-highlights')).toBeVisible();
      await look(page, 'the highlights');
      await muteUnderLongestKey(page);
      await look(page, 'the highlights, with the sound off');
      await page.locator('#btn-skip-highlights').click();
      await expect(page.locator('#btn-highlights')).toBeVisible();
      await look(page, 'the result, with a button for the highlights');
    });

    /** A second of a fight. */
    const startFight = async (page: Page) => {
      await startMatch(page, { seed: 1 });
      await tick(page, 60);
    };
    /** The other ship is lost, and the fight is being watched again. */
    const watchReplay = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee,
          w = g.world!;
        w.damageShip(w.ships[1], 999);
        for (let i = 0; i < 600 && g.state === 'playing'; i++) g.tick(1 / 60);
        g.rewatch.watch();
        for (let i = 0; i < 600 && g.overlay !== 'replay'; i++) g.tick(1 / 60);
      });
    const openFile = (page: Page, file: string) => page.locator(`#tweaks .files button[title^="${file}"]`).click();
    /** Import a file that describes all the ships otherwise than the player's own tweaks do. */
    const importWithManyConflicts = async (page: Page) => {
      const described = (letter: string) =>
        Object.fromEntries(
          readJson(SHIP_LIST).ships.map((id: string) => [
            `config/ships/${id}.json`,
            { description: letter.repeat(200) },
          ]),
        );
      await page.evaluate((mine) => window.starMelee.editor!.edits.store.save(mine), described('W'));
      const buffer = Buffer.from(JSON.stringify(exportTweaks(described('M'))));
      await page.setInputFiles('#tweaks .import-file', { name: 'theirs.json', mimeType: 'application/json', buffer });
    };
    /** Save the file that is open with every key in it misspelled. */
    const saveWithEveryKeyWrong = async (page: Page) => {
      await setEditorText(page, (await editorText(page)).replace(/"(\w+)":/g, '"wrong$1":'));
      await page.locator('#tweaks .btn-save').click();
    };

    test('a replay, a message over each screen, and the config editor', async ({ page }) => {
      await open(page, { tweaks: { 'config/game.json': { arena: { width: 4700 } } } });
      await soundOn(page);
      await message(page, 'in the menu');
      await startFight(page);
      await watchReplay(page);
      await expect(page.locator('#btn-replay-back')).toBeVisible();
      await look(page, 'a replay');
      await muteUnderLongestKey(page);
      await look(page, 'a replay, muted');
      await unmute(page);
      await page.evaluate(() => window.starMelee.showMenu());
      await toEditor(page);
      await expect(page.locator('#tweaks .cm-content')).toBeVisible();
      await look(page, 'the config editor');
      await openFile(page, 'config/ships/golden_improbability.json');
      await look(page, 'the config editor, with a ship of the longest name and its link');
      await importWithManyConflicts(page);
      await expect(page.getByRole('button', { name: 'All theirs' })).toBeVisible();
      await look(page, 'the config editor, with the conflicts of an import');
      await fillStorage(page);
      await page.getByRole('button', { name: 'All theirs' }).click();
      await page.locator('#tweaks .btn-finish').click();
      await expect(page.locator('#tweaks .conflicts .problem')).toBeVisible();
      await look(page, 'the config editor, with an import that could not be saved');
      await page.getByRole('button', { name: 'Cancel import' }).click();
      await openFile(page, 'config/game.json');
      await saveWithEveryKeyWrong(page);
      await expect(page.locator('#tweaks .btn-anyway')).toBeVisible();
      await look(page, 'the config editor, with a list of mistakes');
    });

    test.describe('after an error', () => {
      test.use({ allowedErrors: /W{300}/ });
      /** The next step of the game throws, with a long message. */
      const breakTheGame = (page: Page) =>
        page.evaluate(() => {
          const g = window.starMelee;
          g.world!.step = () => {
            throw new Error('W'.repeat(300));
          };
          g.setManual(false);
        });
      test('what says that the game stopped', async ({ page }) => {
        await open(page, { tweaks: { 'config/game.json': { arena: { width: 4700 } } } });
        await breakTheGame(page);
        await expect(page.locator('#fatal')).toBeVisible();
        await look(page, 'the message');
      });
    });
  });
