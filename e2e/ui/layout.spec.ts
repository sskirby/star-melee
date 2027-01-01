// Every screen of the game at every size that we support: nothing is covered, cut off, out of reach or drawn over something else, and what should fit has
// nothing to scroll. What counts as a fault is in e2e/support/layout.ts. For a new screen, or a new state of one that can hold more than before, add a line to the
// test of its part of the game here, with as much on it as there can be: that takes a tenth of a second, a test of its own several seconds.
//
// A test here is a walk through many screens, as opening the page is what takes the time. A failure names the screen and the size.
import {
  editorText,
  expect,
  noPixels,
  openGame,
  setEditorText,
  test,
  WELL_EQUIPPED,
  toEditor,
} from '../support/fixtures.ts';
import type { Page } from '@playwright/test';
import type { NetLink } from '../../src/online/net.ts';
import type { OnlineSession } from '../../src/online/online.ts';
import type { Received, StartInfo } from '../../src/online/protocol.ts';
import { loadConfig } from '../../src/config/config.ts';
import { upgradeById, type Offer } from '../../src/gauntlet/gauntlet.ts';
import { readJson } from '../../unit/support/read-json.ts';
import { layoutFaults } from '../support/layout.ts';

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

for (const device of ['computer', 'touch'] as const)
  test.describe(device === 'touch' ? 'on phones and tablets' : 'on computers', () => {
    test.use({ viewport: { width: 1024, height: 768 }, hasTouch: device === 'touch', isMobile: device === 'touch' });

    /** Each fault that `look` found, and where it did. */
    const found = new Map<string, string[]>();
    test.beforeEach(() => found.clear());
    test.afterEach(() => {
      expect([...found].map(([fault, at]) => `${fault} (${at.join(', ')})`)).toEqual([]);
    });
    /** Look at what is on the screen now, at each size. `fits`: on which of them nothing may have to be scrolled ('with some room': not on phones, nor in the lowest window of a computer). */
    const look = (
      page: Page,
      screen: string,
      {
        fits = 'nowhere',
        sizes = SIZES[device],
      }: {
        fits?: 'everywhere' | 'but on phones' | 'with some room' | 'nowhere';
        sizes?: readonly (readonly [number, number, number?])[];
      } = {},
    ) =>
      test.step(screen, async () => {
        for (const [width, height, notch = 0] of sizes) {
          await page.setViewportSize({ width, height });
          await notched(page, notch);
          await page.evaluate(() => {
            const g = window.starMelee;
            if (g.state === 'playing') g.hud.updatePointers();
          }); // (as the next frame would)
          const phone = device === 'touch' && isPhone(height),
            lowest = phone || (width === 1024 && height === 650);
          const faults = await layoutFaults(page, {
            fits: { everywhere: true, 'but on phones': !phone, 'with some room': !lowest, nowhere: false }[fits],
          });
          for (const fault of faults)
            found.set(`${screen}: ${fault}`, [...(found.get(`${screen}: ${fault}`) ?? []), `${width}x${height}`]);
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
    const goOnline = (page: Page) =>
      page.evaluate(() =>
        window.starMelee.connectOnline(
          { send() {}, close() {}, onMessage() {}, onClose() {} } as unknown as NetLink,
          0,
          'ABCDE',
        ),
      );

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

    test('the menu', async ({ page }) => {
      await open(page, { tweaks: { 'config/game.json': { arena: { width: 4700 } } } }); // (the gear has its wrench)
      for (const online of [false, true]) {
        if (online) await goOnline(page);
        const where = online ? ', online' : '';
        for (const mode of ['duel', 'melee', 'gauntlet'] as const) {
          await page.evaluate((mode) => window.starMelee.setMode(mode), mode);
          if (device === 'touch' && !online && mode !== 'gauntlet')
            await expectShips(page, mode === 'duel' ? '.ships' : '.team-list', mode === 'duel' ? 90 : 55);
          await look(page, `${mode}${where}`, {
            sizes: MENU_SIZES[device],
            fits: online && mode === 'melee' ? 'but on phones' : 'everywhere',
          });
        }
        if (online) await message(page, 'in the menu online');
        else {
          await page.evaluate(() => {
            const g = window.starMelee;
            g.setMode('duel');
            g.setTarget();
          });
          await look(page, 'the practice range', { sizes: MENU_SIZES[device], fits: 'everywhere' });
          if (device === 'touch') await expectShips(page, '.ships', 90);
        }
        await page.evaluate(() => {
          const g = window.starMelee;
          g.setMode('melee');
          g.seating.addSeat('player 2');
          for (let i = 0; i < 3; i++) g.seating.addSeat('computer');
        });
        for (const sides of ['teams', 'pve', 'free'] as const) {
          await page.evaluate((sides) => window.starMelee.seating.setSides(sides), sides);
          await look(page, `a full melee (${sides})${where}`, {
            sizes: MENU_SIZES[device],
            fits: online || sides === 'pve' ? 'but on phones' : 'everywhere',
          });
          if (sides === 'teams')
            for (const kind of ['tug', 'convoy', 'tow'] as const) {
              await page.evaluate((kind) => window.starMelee.seating.setGoal({ kind }), kind);
              await look(page, `a full melee (${kind})${where}`, {
                sizes: MENU_SIZES[device],
                fits: online ? 'but on phones' : 'everywhere',
              });
            }
        }
        if (device === 'touch' && online) {
          // With a guest in the second seat, the host sees no line under their name there, which leaves the room to their ships.
          await page.evaluate(() => {
            const g = window.starMelee;
            g.seating.crowd[1].human = true;
            g.render();
          });
          await expectShips(page, '.team-list', 60);
        }
      }
    });

    test('the options of each mode, under its tab', async ({ page }) => {
      await open(page);
      /** The words on the tab, which may not be cut. (That they end in dots is for a tweak's long names.) */
      const cut = () =>
        page.locator('#mode-tabs .picked').evaluate((el) => (el.scrollWidth > el.clientWidth ? el.textContent : null));
      const options = (what: string, fits: 'everywhere' | 'but on phones' = 'everywhere') =>
        look(page, `the options of ${what}`, { sizes: MENU_SIZES[device], fits });
      for (const online of [false, true]) {
        if (online) await goOnline(page);
        const where = online ? ', online' : '';
        await page.evaluate(() => {
          const g = window.starMelee;
          g.setMode('duel');
          g.setArena({ rule: 'batteries', hazards: g.customHazards });
          g.showOptions(true);
        });
        await options(`a duel${where}`);
        for (const sides of ['free', 'pve', 'teams'] as const) {
          await page.evaluate((sides) => window.starMelee.pickSides(sides), sides);
          await options(`a melee (${sides})${where}`, online ? 'but on phones' : 'everywhere'); // (as the menu itself)
        }
        for (const kind of ['tug', 'convoy', 'tow'] as const) {
          await page.evaluate((kind) => window.starMelee.seating.setGoal({ kind }), kind);
          await options(`a melee (${kind})${where}`, online ? 'but on phones' : 'everywhere');
        }
        if (online) continue;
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
        await page.evaluate(() => {
          const g = window.starMelee;
          g.setMode('gauntlet');
          g.showOptions(true);
        });
        await options('a gauntlet');
      }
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
      await page.route(/\/runs\/daily/, (route) =>
        route.fulfill({
          json: {
            today: 20811,
            left: 3_600_000,
            run: route.request().url().includes('players=2')
              ? {
                  day: 20811,
                  seed: 3,
                  ship: 'chrome_raider',
                  partner: 'golden_improbability',
                  opponents: opponents.flatMap((id) => [id, id]),
                }
              : { day: 20811, seed: 3, ship: 'chrome_raider', opponents },
            runs: [],
          },
          headers: { 'access-control-allow-origin': '*' },
        }),
      );
    };

    test('the menu of a gauntlet: for two, of today, and with full lists of runs', async ({ page }) => {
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
      await page.route(/workers\.dev\/runs/, (route) =>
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
      await runsOfToday(page);
      await open(page);
      await page.evaluate(() => window.starMelee.setMode('gauntlet'));
      await look(page, 'for one', { sizes: MENU_SIZES[device], fits: 'everywhere' });
      await page.evaluate(() => window.starMelee.gauntlet.openBoard());
      await expect(page.locator('.shared-runs li')).toHaveCount(30);
      await look(page, 'the best runs', { sizes: MENU_SIZES[device], fits: 'everywhere' });
      await page.locator('.best-runs li button').last().click();
      await look(page, 'the best runs with one opened', { sizes: MENU_SIZES[device], fits: 'everywhere' });
      // The most there can be above the shared list.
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
        unsent.change(run(3), { badName: true });
        g.gauntlet.leaderboard.balance = 1;
        g.render();
      });
      await look(page, 'the leaderboard with most over it', { sizes: MENU_SIZES[device], fits: 'everywhere' });
      await page.evaluate(() => {
        const g = window.starMelee;
        g.gauntlet.leaderboard.runs = [];
        g.render();
      });
      await look(page, 'the leaderboard of an empty season', { sizes: MENU_SIZES[device], fits: 'everywhere' });
      await page.evaluate(() => window.starMelee.gauntlet.showBoard({ today: true }));
      await expect(page.locator('.day')).toBeVisible();
      await look(page, "the leaderboard of today's run", { sizes: MENU_SIZES[device], fits: 'everywhere' });
      await page.evaluate(() => {
        const g = window.starMelee;
        g.openSidePage(null);
        g.gauntlet.setToday(true);
      });
      await expect(page.locator('.who-comes')).toBeVisible();
      await look(page, "today's run", { sizes: MENU_SIZES[device], fits: 'everywhere' });
      await page.evaluate(() => {
        const g = window.starMelee;
        g.gauntlet.setToday(false);
        g.coop.setTogether(true);
      });
      if (device === 'computer') {
        // (A word that is refused, as that is said below the box.)
        await page.evaluate(() => {
          const g = window.starMelee;
          g.setMyName('WWWWWWWWWWW fuck');
          g.coop.setPartnerName('WWWWWWWWWWW fuck');
        });
        await look(page, 'for two', { sizes: MENU_SIZES[device], fits: 'everywhere' });
        await page.evaluate(() => window.starMelee.gauntlet.setToday(true));
        await expect(page.locator('.who-comes')).toBeVisible();
        await look(page, "today's run for two", { sizes: MENU_SIZES[device], fits: 'everywhere' });
        await page.evaluate(() => {
          const g = window.starMelee;
          g.gauntlet.setToday(false);
          g.setMyName('');
        });
      }
      await page.evaluate(() => {
        const { gauntlet } = window.starMelee;
        gauntlet.openBoard();
        gauntlet.showBoard({ two: true });
      });
      await look(page, 'the best runs of two', { sizes: MENU_SIZES[device], fits: 'everywhere' });
      await page.evaluate(() => {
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
          partner: own,
        }));
        g.render();
      });
      await look(page, 'the leaderboard of two', { sizes: MENU_SIZES[device], fits: 'everywhere' });
      if (device === 'touch') return; // (there it is only for two online)
      await page.evaluate(() => {
        const g = window.starMelee;
        g.openSidePage(null);
        g.coop.setToday(true);
      });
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

    test('the pages beside the menu', async ({ page }) => {
      await open(page, { tweaks: { 'config/game.json': { arena: { width: 4700 } } } }); // (for the settings to say so, and to have their box for them on phones)
      await page.evaluate(() => window.starMelee.pickKeyLayout('numpad')); // (the keys with the longest names)
      for (const online of [false, true]) {
        if (online) await goOnline(page);
        const where = online ? ', online' : '';
        for (const [side, fits] of [
          ['howToPlay', 'with some room'],
          ['settings', 'but on phones'],
          ['keys', 'but on phones'],
          ['arena', 'everywhere'],
          ['customHazards', 'everywhere'],
        ] as const) {
          await page.evaluate((side) => window.starMelee.openSidePage(side), side);
          await look(page, `${side}${where}`, { fits: online && side === 'howToPlay' ? 'nowhere' : fits });
          if (side !== 'howToPlay') continue;
          await page.evaluate(() => {
            const g = window.starMelee;
            g.howTab = 'modes';
            g.render();
          });
          await look(page, `${side}, modes${where}`, { fits: online ? 'nowhere' : fits });
        }
        await page.evaluate(() => {
          const g = window.starMelee;
          g.setMode('melee');
          g.openSidePage('arena');
        }); // (which asks one thing more there)
        await look(page, `arena of a melee${where}`, { fits: 'everywhere' });
        await page.evaluate(() => window.starMelee.setMode('duel'));
      }
      await page.evaluate(() => window.starMelee.leaveOnline()); // (or the reload would open the room again)
      await page.reload();
      await page.waitForFunction(() => window.starMelee);
      await page.locator('#btn-online').click();
      await look(page, 'Play online');
      await page.evaluate(() => {
        const { lobby } = window.starMelee;
        lobby.showCode('ABCDE');
        lobby.setStatus('Waiting for your opponent to join...');
      });
      await expect(page.locator('#room-code')).toBeVisible();
      await look(page, 'Play online, with a room code');
    });

    test('a fight, paused and over', async ({ page }) => {
      await open(page);
      await soundOn(page);
      for (const mode of ['duel', 'melee', 'teams', 'pve', 'tug', 'convoy', 'tow', 'practice'] as const) {
        await page.evaluate((mode) => {
          const g = window.starMelee,
            long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length).map((s) => s.id);
          g.showMenu();
          g.setMode(mode === 'practice' || mode === 'duel' ? 'duel' : 'melee');
          if (mode === 'melee') g.seating.setSides('free');
          if (mode === 'teams') {
            g.seating.setSides('teams');
            g.seating.setGoal({ kind: 'last' });
          }
          g.setHuman(0, true);
          if (mode === 'melee') {
            g.seating.addSeat('player 2');
            for (let i = 0; i < 2; i++) g.seating.addSeat('computer');
          }
          if (mode === 'pve') {
            g.seating.setSides('pve');
            g.seating.setMission({ id: 'storm' });
          }
          if (mode === 'tug' || mode === 'convoy' || mode === 'tow') {
            g.seating.setSides('teams');
            g.seating.setGoal({ kind: mode });
          }
          for (const i of g.picks.keys()) g.choose(i, long[i]);
          if (mode === 'melee' || mode === 'pve')
            g.seating.crowd.forEach((p, i) => {
              p.team = [long[i]];
            });
          for (const fleet of g.seating.inTeams ? g.seating.fleets : []) fleet.team = long.slice(0, 5);
          if (mode === 'practice') g.setTarget();
          g.setArena({ rule: 'slippery' }); // (which says so at first)
          g.startMatch();
          g.startsIn = 0;
          g.tick(1 / 60);
        }, mode);
        await look(page, mode);
        // By the time a power-up adds its line to a ship's box, the rule is no longer shown. (It stays away until the look is over, as the page can draw itself again meanwhile.)
        const rule = await page.evaluate(() => window.starMelee.fightRule);
        await page.evaluate(() => {
          const g = window.starMelee;
          if (g.state !== 'playing') throw new Error('it is over');
          for (const line of [...document.querySelectorAll<HTMLElement>('#hud .boost')].slice(0, 2)) {
            line.hidden = false;
            line.textContent = 'Overdrive 5';
          }
          g.fightRule = null;
          g.render();
        });
        await look(page, `${mode}, with power-ups`);
        await page.evaluate((rule) => {
          const g = window.starMelee;
          g.fightRule = rule;
          g.render();
        }, rule);
        if (mode === 'duel' || mode === 'practice') await message(page, `in a ${mode} with a special rule`);
        await page.evaluate(() => window.starMelee.togglePause());
        await look(page, `${mode}, paused`, { sizes: PAUSE_SIZES[device] });
        // (Without the line about the rule the buttons are the widest thing between the ships' sheets.)
        await page.evaluate(() => {
          const g = window.starMelee;
          g.fightRule = null;
          g.render();
        });
        if (mode === 'duel') await look(page, 'duel without a rule, paused', { sizes: PAUSE_SIZES[device] });
        if (mode === 'practice') continue;
        // Whoever flies here has lost their last ship, and two of the others fly on: the note that says so, with its button.
        if (mode === 'melee') {
          await page.evaluate(() => {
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
          await expect(page.locator('#btn-skip-fight')).toBeVisible();
          await look(page, 'a melee with its players out');
          await message(page, 'with its players out');
          await page.evaluate(() => window.starMelee.togglePause());
        }
        await page.evaluate(() => {
          const g = window.starMelee;
          g.togglePause();
          g.startsIn = 0;
          for (let i = 0; i < 60 && g.overlay !== 'over'; i++) {
            const w = g.world!;
            for (const s of g.seating.inMission ? w.ships : w.ships.slice(1)) {
              s.invuln = 0;
              w.damageShip(s, 9999, s.x, s.y, { what: 'centralBody', speed: 999 });
            }
            for (let n = 0; n < 60; n++) g.tick(1 / 60);
          }
        });
        // (With the button for the highlights, which these fights don't all have.)
        await page.evaluate(() => {
          const g = window.starMelee;
          g.rewatch.highlights = [{ start: 0, end: 1, moments: [] }];
          g.render();
        });
        await expect(page.locator('#btn-highlights')).toBeAttached();
        await look(page, `${mode}, over`);
        // The longest that the running score gets, as online.
        if (mode !== 'melee' && mode !== 'teams') continue;
        await page.evaluate(() => {
          const g = window.starMelee;
          g.fightNames = g.fightNames.map(() => 'W'.repeat(16));
          g.tally = { ...g.tally, wins: g.tally.wins.map(() => 88), draws: 88 };
          g.render();
        });
        await expect(page.locator('#tally')).toContainText('88 draws');
        await look(page, `${mode}, over, with a long score`);
      }
    });

    test('between the fights of a gauntlet, and after it', async ({ page }) => {
      const config = loadConfig(readJson),
        { does } = config.campaign.blueprints.grafts;
      /** The longest choices that can meet: this ship's signature, two upgrades, and the most wordy special in place of `own`. */
      const longest = (ship: string, own: string): Offer[] => {
        const from = Object.keys(does).reduce((a, b) => (does[b].length > does[a].length ? b : a));
        return [`signature:${ship}`, 'swing', 'armor', `graft:${from}`].map((id) => {
          const upgrade = upgradeById(config, id)!;
          return {
            upgrade: upgrade.graft ? { ...upgrade, description: `${does[from]}. In place of your ${own}` } : upgrade,
          };
        });
      };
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
              upgrades: ['reactor'],
              repairs: 1,
            })),
          ),
        ),
      );
      // Every ship has its longest record.
      await page.addInitScript(
        (ids) =>
          localStorage.setItem(
            'starMelee.gauntletShips',
            JSON.stringify(Object.fromEntries(ids.map((id) => [id, { points: 88888, cleared: true }]))),
          ),
        config.ships.map((s) => s.id),
      );
      await open(page);
      await soundOn(page);
      await page.evaluate(() => window.starMelee.setMode('gauntlet'));
      await look(page, 'the menu of a gauntlet with records');
      await page.evaluate(() => {
        const g = window.starMelee;
        g.choose(0, 'talon_interceptor');
        g.startMatch({ seed: 5 });
        g.tick(1 / 60);
      });
      await look(page, 'a fight of a run');
      // With all the upgrades that a run can have.
      await page.evaluate(
        (offers) => {
          const g = window.starMelee,
            run = g.gauntlet.run!,
            w = g.world!;
          const left = ['reactor', 'focus', 'bunks', 'engine', 'stripped', 'armor'];
          while (run.won < 6) {
            run.record(9);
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
        },
        longest('ravager_hulk', 'Boarding Harpoons'),
      );
      await expect(page.locator('#gauntlet-between .offers button')).toHaveCount(4);
      await look(page, 'the choice', { fits: 'everywhere' });
      await longestWays(page);
      await look(page, 'the choice of a way', { fits: 'everywhere' });
      // (The second way is a tug of war, which says most of how it stands.)
      await page.evaluate(() => {
        const g = window.starMelee;
        g.gauntlet.choose(1);
        g.tick(1 / 60);
      });
      await expect(page.locator('#hold-clock')).toBeVisible();
      await look(page, 'a mission of a run');
      // (A convoy raid has a line more.)
      await page.evaluate(() => {
        const g = window.starMelee,
          spec = g.config.missions.convoys,
          { stop } = g.gauntlet.run!;
        Object.assign(g.world!, {
          hulks: [],
          tug: undefined,
          convoys: [
            {
              id: 9001,
              kind: 'convoy',
              side: 1,
              spec,
              x: 0,
              y: 1300,
              angle: 0,
              length: 3400,
              count: 3,
              sent: 3,
              caught: 1,
              away: 1,
              wins: 2,
              t: 0,
            },
          ],
        });
        stop.mission = { id: 'convoy', worth: 10 };
        g.render();
        g.tick(1 / 60);
      });
      await expect(page.locator('#hold-clock')).toContainText('got away');
      await look(page, 'a convoy raid of a run');
      // Lost by a crash, with runs that could not be sent.
      await page.evaluate(() => {
        const g = window.starMelee;
        g.quitMatch();
        g.startMatch({ seed: 5 });
        const w = g.world!,
          [me] = w.ships;
        w.damageShip(me, 999, me.x, me.y, { what: 'centralBody', speed: 999 });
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
      await expect(page.locator('#send-run')).toContainText('Send again');
      await look(page, 'the end of a run', { fits: 'everywhere' });
      // With its place among others, under the longest names.
      await page.evaluate(() => {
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
      await expect(page.locator('#over .place')).toContainText('this season');
      await look(page, 'the end of a run with its place', { fits: 'everywhere' });
      // (And once a send is pressed without a name, which is said under the form.)
      await page.evaluate(() => {
        const g = window.starMelee;
        g.gauntlet.leaderboard.unsent.write([]);
        g.gauntlet.leaderboard.sending = 'nameless';
        g.render();
      });
      await look(page, 'the end of a run that wants a name', { fits: 'everywhere' });
      if (device === 'touch') return; // (there a run is for one)
      await page.evaluate(
        (offers) => {
          const g = window.starMelee;
          g.showMenu();
          g.coop.setTogether(true);
          g.startMatch({ seed: 5 });
          const run = g.coop.run!;
          // Upgrades that all differ on both sides, and a ship that was lost.
          while (run.won < 6) {
            run.record([9, 0]);
            while (run.choosing)
              for (const i of [0, 1])
                run.pick(
                  i,
                  run.ways.length ? 0 : run.offers(i).findLastIndex((o) => 'upgrade' in o && !o.upgrade.graft),
                );
          }
          for (const s of g.world!.ships.slice(1)) g.world!.damageShip(s, 999);
          while (g.state === 'playing') g.tick(1 / 60);
          offers.forEach((own, i) => {
            run.runs[i].offers = own;
          });
          g.render();
        },
        [longest('variable_kestrel', 'Transporter Charge'), longest('ravager_hulk', 'Boarding Harpoons')],
      );
      await expect(page.locator('#gauntlet-between [data-player="1"]')).toContainText('towed home');
      await look(page, 'the choice of two', { fits: 'everywhere' });
      await longestWays(page);
      await look(page, 'the choice of a way for two', { fits: 'everywhere' });
      await page.evaluate(() => {
        const g = window.starMelee;
        for (const i of [0, 1]) g.coop.choose(i, 1);
      });
      await expect(page.locator('#run-line')).toBeVisible();
      await look(page, 'a fight of two');
    });

    test('the end of a run of two', async ({ page }) => {
      await open(page);
      // On phones only online, as there is one keyboard. The host's page sends the run, so it has the most to say.
      for (const online of device === 'touch' ? [true] : [false, true]) {
        if (online) await goOnline(page);
        await page.evaluate(() => {
          const g = window.starMelee;
          localStorage.removeItem('starMelee.coopRuns');
          g.setMode('gauntlet');
          g.coop.setTogether(true);
          for (const [i, ship] of ['variable_kestrel', 'nova_ascendant'].entries()) g.choose(i, ship);
          const room = g.online as OnlineSession | null;
          if (room) {
            Object.assign(room, { names: ['W'.repeat(16), 'W'.repeat(16)], guestConfig: room.configHash });
            for (const p of g.picks) p.ready = true;
            room.maybeStart();
          } else g.startMatch({ seed: 5 });
          const run = g.coop.run!;
          while (run.won < 5) {
            run.record([9, 9]);
            while (run.choosing)
              for (const i of [0, 1])
                run.pick(
                  i,
                  run.ways.length ? 0 : run.offers(i).findLastIndex((o) => 'upgrade' in o && !o.upgrade.graft),
                );
          }
          run.record([0, 0]);
          g.coop.save(run);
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
        await expect(page.locator('#over .place')).toContainText('this season');
        for (const [sending, what] of [
          ['taken', 'sent'],
          ['sending', 'on its way'],
          ['down', 'that could not be sent'],
          ['nameless', 'that wants a name'],
        ] as const) {
          await page.evaluate((sending) => {
            const g = window.starMelee;
            g.gauntlet.leaderboard.sending = sending;
            g.render();
          }, sending);
          await look(page, `the end of a run of two ${what}${online ? ', online' : ''}`, { fits: 'everywhere' });
        }
      }
    });

    if (device === 'touch')
      test("the bar over the campaign's map stays one line high as the alarm rises", async ({ page }) => {
        await open(page);
        await page.setViewportSize({ width: 667, height: 311 });
        const heights = await page.evaluate(() => {
          const g = window.starMelee;
          g.setMode('campaign');
          window.setOut(7);
          const { state } = g.campaign.run!;
          Object.assign(state, { metal: 999, crew: 999, turn: 40 });
          for (const p of state.places) p.held = true; // (which bring something every turn)
          return [0, 7, 19, 20].map((alarm) => {
            state.alarm = alarm;
            g.render();
            return document.getElementById('map-alarm')!.parentElement!.offsetHeight;
          });
        });
        expect(new Set(heights).size, String(heights)).toBe(1);
        expect(heights[0]).toBeLessThan(45);
      });

    test('the campaign', async ({ page }) => {
      await page.addInitScript(() =>
        localStorage.setItem(
          'starMelee.campaignStarts',
          JSON.stringify({
            unlocked: ['wing-leaders', 'one-small-ship', 'with-unlikely', 'with-alliance'],
            wins: { first: { easy: 100 }, 'one-small-ship': { normal: 100 }, 'with-unlikely': { normal: 100 } },
          }),
        ),
      );
      await open(page);
      await soundOn(page);
      await page.evaluate(() => {
        const g = window.starMelee;
        g.setMode('campaign');
        g.campaign.pickDifficulty('easy');
      });
      await look(page, 'how to set off', { fits: 'but on phones' });
      await page.evaluate(() => {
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
      if (device === 'computer')
        await page.evaluate(() => {
          /* (two fly, which says more of each ship) */ const g = window.starMelee;
          g.campaign.wingman = true;
          g.render();
        });
      await look(page, 'the map');
      for (const list of ['ships', 'ark'] as const) {
        await page.evaluate((list) => window.starMelee.campaign.showList(list), list);
        await look(page, `the list: ${list}`);
      }
      await page.evaluate(() => {
        const g = window.starMelee;
        g.campaign.showList(null);
        g.campaign.showImprovements('');
      });
      await look(page, 'the improvements');
      await page.evaluate(() => {
        const g = window.starMelee,
          { fleet } = g.campaign.run!.state;
        g.campaign.showImprovements(null);
        while (fleet.length < 24) fleet.push({ ...fleet[0] });
        g.showMenu();
      });
      await look(page, 'the menu with a large fleet', { fits: 'but on phones' });
      await page.evaluate(() => {
        const g = window.starMelee,
          { state } = g.campaign.kept!;
        Object.assign(state, { over: 'lost', tookBack: undefined, before: structuredClone(state) });
        g.render();
      });
      await expect(page.locator('#btn-take-back')).toBeVisible();
      await look(page, 'the menu after a lost battle that can be taken back', { fits: 'but on phones' });
      // Battles: against the flagship (three a side), and a duel, with the longest names there are.
      for (const duel of [false, true]) {
        await page.evaluate(
          ({ duel, mods }) => {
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
            if (duel) {
              const {
                campaign: { help },
                world,
              } = g;
              g.newWorld([{ ship: long, human: true }, { ship: long }], 5, {
                wayOut: world!.wayOut,
                help: g.setup!.help,
              });
              g.campaign.help = help;
            }
            g.startsIn = 0;
            for (const s of g.world!.ships) s.invuln = 999;
            g.tick(1 / 60);
          },
          {
            duel,
            mods: [
              ...WELL_EQUIPPED.map((m) =>
                m.id === 'crates' ? { ...m, level: 3 } : m,
              ) /* (with how many are left on the button) */,
              { id: 'codes', level: 1 },
            ],
          },
        );
        await expect(page.locator('#ark-bar button').first()).toBeVisible();
        const what = `a battle, ${duel ? 'one' : 'three'} a side`;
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
      }
      // As in the other kinds of battle: each with the longest that its clock says.
      const says = (what: string, change: () => void) =>
        test.step(what, async () => {
          await page.evaluate(change);
          await expect(page.locator('#hold-clock')).toBeVisible();
          await look(page, what);
        });
      await says('holding out', () => {
        const g = window.starMelee;
        Object.assign(g.world!, { holdOut: { side: 0, seconds: g.world!.time + 80 } });
        g.render();
      });
      await says('taking over a ship', () => {
        const g = window.starMelee;
        g.campaign.takeOvers = [{ player: 0, from: 0, seat: 0, since: 0, until: 999 }];
        g.render();
      });
      await says('a convoy', () => {
        const g = window.starMelee,
          spec = g.config.missions.convoys;
        g.campaign.takeOvers = [];
        Object.assign(g.world!, {
          holdOut: undefined,
          convoys: [
            {
              id: 9001,
              kind: 'convoy',
              side: 1,
              spec,
              x: 0,
              y: 1300,
              angle: 0,
              length: 3400,
              count: 3,
              sent: 3,
              caught: 1,
              away: 1,
              t: 0,
            },
          ],
        });
        g.render();
      });
      await says('leaving', () => {
        const g = window.starMelee;
        Object.assign(g.world!, { leaving: 0 });
        g.render();
      });
      await says('a wreck', () => {
        const g = window.starMelee,
          w = g.world!,
          spec = g.config.missions.tugs;
        Object.assign(w, {
          convoys: [],
          leaving: null,
          tug: { side: 0, spec },
          hulks: [
            {
              id: 9004,
              kind: 'hulk',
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
      await page.evaluate(() => {
        const g = window.starMelee,
          { state } = g.campaign.run!;
        Object.assign(state, {
          battle: null,
          fleet: [],
          before: structuredClone(state),
          mods: [{ id: 'time', level: 1 }],
        });
        g.showResult();
      });
      await expect(page.locator('#btn-take-back')).toBeVisible();
      await look(page, 'a lost battle to take back');
      await page.evaluate(() => {
        const g = window.starMelee,
          c = g.campaign.run!,
          { state } = c,
          long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length)[0].id;
        Object.assign(state, {
          over: 'won',
          battle: null,
          turn: 100,
          battles: 100,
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
        g.connectOnline({ send() {}, close() {}, onMessage() {}, onClose() {} } as unknown as NetLink, me, 'ABCDE');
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

    test('an online match, for a player and for who watches', async ({ page }) => {
      await open(page);
      await soundOn(page);
      for (const me of [0, -1]) {
        const who = me ? 'watching: ' : '';
        await withRival(page, me);
        if (!me) {
          await page.evaluate(() => {
            const g = window.starMelee;
            g.setMyName('W'.repeat(16));
            g.online!.receive({ type: 'away', who: 1, away: true } as Received);
            g.setMode('duel');
            for (const p of g.picks) p.ready = true;
            g.render();
          });
          await look(page, 'both ready, one away', { fits: 'everywhere' });
          await page.evaluate(() => {
            for (const p of window.starMelee.picks) p.ready = false;
          });
        } else {
          await page.evaluate(() => {
            const g = window.starMelee;
            Object.defineProperty(g.online!, 'waiting', { value: true, configurable: true, writable: true });
            g.render();
          });
          await expect(page.locator('#btn-take-seat')).toBeVisible();
          await look(page, 'watching: a free seat', { fits: 'everywhere' });
          await page.evaluate(() => {
            Object.assign(window.starMelee.online!, { waiting: false });
          });
        }
        for (const mode of ['duel', 'gauntlet'] as const) {
          await startOnline(page, mode);
          if (mode === 'duel') {
            await look(page, `${who}${mode}`);
            // The other player's keys don't come.
            await page.evaluate(() => {
              const g = window.starMelee;
              g.config.net.connectTimeoutSeconds = 20;
              g.online!.pace.stalled = g.online!.pace.waitShown = 5;
              g.online!.heard = performance.now() - 5000;
              g.render();
            });
            await expect(page.locator('#net-wait')).toBeVisible();
            await look(page, `${who}${mode}, waiting for the other`);
            await page.evaluate(() => {
              const g = window.starMelee;
              g.fightRule = g.config.game.arenaRules.find((r) => r.id === 'slippery')!;
              g.render();
            });
            await look(page, `${who}${mode} with a special rule, waiting`);
            await page.evaluate(() => {
              const g = window.starMelee;
              g.fightRule = null;
              g.render();
            });
            await page.evaluate(() => {
              const g = window.starMelee;
              Object.assign(g.online!.hostTicks!, { paused: true, pausedBy: 1 });
              g.setOverlay('pause');
            });
            if (me) {
              await page.evaluate(() => {
                const g = window.starMelee;
                Object.assign(g.online!, { absent: true });
                g.render();
              });
              await expect(page.locator('#net-wait')).toContainText('lost connection');
              await look(page, `${who}${mode}, waiting in a pause, lost`, { sizes: PAUSE_SIZES[device] });
              await page.evaluate(() => {
                Object.assign(window.starMelee.online!, { absent: false });
              });
            }
            for (const away of [true, false]) {
              await page.evaluate(
                (away) => window.starMelee.online!.receive({ type: 'away', who: 1, away } as Received),
                away,
              );
              await look(page, `${who}${mode}, waiting in a pause${away ? ', switched away' : ''}`, {
                sizes: PAUSE_SIZES[device],
              });
            }
            await page.evaluate(() => {
              const g = window.starMelee;
              g.online!.pace.stalled = g.online!.pace.waitShown = 0;
              g.render();
            });
            await look(page, `${who}${mode}, paused`);
            await page.evaluate(() => {
              const g = window.starMelee;
              g.online!.hostTicks!.paused = false;
              g.setOverlay(null);
            });
          } else {
            await page.evaluate(() => window.starMelee.coop.fightOver({ crew: [5, 0, 0, 0] } as never));
            await expect(page.locator('#gauntlet-between')).toBeVisible();
            await look(page, `${who}between two fights`);
          }
          await page.evaluate((mode) => {
            const g = window.starMelee;
            if (mode === 'gauntlet') {
              while (g.coop.run!.choosing) for (const i of [0, 1]) g.coop.run!.pick(i, 0);
              g.coop.fightOver({ crew: [0, 0, 5, 5] } as never);
              return;
            }
            const w = g.world!;
            w.damageShip(w.ships[0], 9999);
            while (!w.over) w.step([]);
            g.showResult();
          }, mode);
          await expect(page.locator('#over')).toBeVisible();
          await look(page, `${who}${mode}, over`);
        }
      }
      // A melee with the clock of a goal, which has two lines.
      for (const me of [1, -1]) {
        await withRival(page, me);
        const what = me === 1 ? 'a convoy between two teams' : 'watching: a convoy between two teams';
        await page.evaluate(() => {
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
        await expect(page.locator('#hold-clock')).toBeVisible();
        await expect(page.locator('#fight-rule')).toBeVisible();
        await look(page, what);
      }
    });

    test('between two fights of a gauntlet online', async ({ page }) => {
      await open(page);
      await soundOn(page);
      await withRival(page);
      await page.evaluate(() => {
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
        run.record([9, 9]);
        while (run.choosing) for (const i of [0, 1]) run.pick(i, 0);
        g.coop.fightOver({ crew: [9, 0, 0, 0], failed: true });
      });
      await longestWays(page);
      await expect(page.locator('#gauntlet-between .towed')).toBeVisible();
      await look(page, 'the choice of a way online, after a failed mission', { fits: 'but on phones' });
      if (device === 'computer') return;
      // (On the lowest phones only the button to leave has to be scrolled to.)
      await page.setViewportSize({ width: 667, height: 311 });
      const bottom = (selector: string, edge: 'top' | 'bottom') =>
        page
          .locator(selector)
          .last()
          .evaluate((el, edge) => el.getBoundingClientRect()[edge], edge);
      expect(await bottom('#gauntlet-between .ways button', 'bottom')).toBeLessThan(await bottom('#net-info', 'top'));
      await expect(page.locator('#btn-fly')).toBeInViewport({ ratio: 1 });
    });

    test('when the other player is gone', async ({ page }) => {
      await open(page);
      await soundOn(page);
      await withRival(page);
      // In the room, which stays open.
      await page.evaluate(() => {
        const g = window.starMelee,
          link = { send() {}, close() {} } as unknown as NetLink;
        Object.defineProperty(g.online, 'watcherCount', { value: 2 });
        g.lobby.reopen(link, 'ABCDE', 'Sam lost the connection and did not come back.', 'back');
        g.setOverlay('online');
      });
      await expect(page.locator('#room-watchers')).toBeVisible();
      await look(page, 'the room, open again', { fits: 'everywhere' });
      for (const mode of ['duel', 'gauntlet'] as const) {
        await page.evaluate(() => window.starMelee.showMenu());
        await withRival(page);
        await startOnline(page, mode);
        if (mode === 'gauntlet')
          await page.evaluate(() => window.starMelee.coop.fightOver({ crew: [5, 0, 0, 0] } as never));
        await page.evaluate(() => {
          const g = window.starMelee;
          g.online!.receive({ type: 'bye' } as Received);
          g.tick(1 / 60);
        });
        await expect(page.locator(mode === 'gauntlet' ? '#gauntlet-between' : '#stopped')).toContainText(
          'left the game',
        );
        await look(page, `gone in a ${mode === 'gauntlet' ? 'run, between two fights' : 'duel'}`);
      }
    });

    test('the highlights of a fight, with the longest names and lines, and word from the opponent', async ({
      page,
    }) => {
      await open(page, { highlights: true });
      await soundOn(page);
      await page.evaluate(() => {
        const g = window.starMelee,
          longest = g.config.ships.toSorted((a, b) => b.name.length - a.name.length)[0];
        g.startMatch({ ships: [longest.id, longest.id], humans: [true, true], seed: 1 });
        for (let i = 0; i < 300; i++) g.tick(1 / 60);
        const w = g.world!,
          s = w.ships[1];
        Object.assign(s, { shield: 0, invuln: 0 });
        w.damageShip(s, 999, s.x, s.y, { what: 'centralBody', speed: 999 });
        for (let i = 0; i < 900 && !g.rewatch.toldMoment; i++) g.tick(1 / 60);
        const { lines } = g.config.game.highlights,
          long = [...Object.values(lines).flat(), ...g.config.game.jokes.centralBody].toSorted(
            (a, b) => b.length - a.length,
          )[0];
        g.rewatch.highlight!.moments[0].line = long
          .replace('{ship}', longest.name)
          .replace('{other}', longest.name)
          .replace('{killer}', longest.name);
        g.parted = { reason: 'The other player left the game. The room is closed.' };
        g.render();
      });
      await expect(page.locator('#btn-skip-highlights')).toBeVisible();
      await look(page, 'the highlights');
      await page.evaluate(() => {
        const g = window.starMelee;
        g.config.controls.mute = 'MediaTrackPrevious'; /* (the longest name) */
        g.sound.toggleMute();
        g.render();
      });
      await look(page, 'the highlights, with the sound off');
      await page.locator('#btn-skip-highlights').click();
      await expect(page.locator('#btn-highlights')).toBeVisible();
      await look(page, 'the result, with a button for the highlights');
    });

    test('a replay, a message over each screen, and the config editor', async ({ page }) => {
      await open(page, { tweaks: { 'config/game.json': { arena: { width: 4700 } } } });
      await soundOn(page);
      await message(page, 'in the menu');
      await page.evaluate(() => {
        const g = window.starMelee;
        g.startMatch({ seed: 1 });
        for (let i = 0; i < 60; i++) g.tick(1 / 60);
      });
      await page.evaluate(() => {
        const g = window.starMelee,
          w = g.world!;
        w.damageShip(w.ships[1], 999);
        for (let i = 0; i < 600 && g.state === 'playing'; i++) g.tick(1 / 60);
        g.rewatch.watch();
        for (let i = 0; i < 600 && g.overlay !== 'replay'; i++) g.tick(1 / 60);
      });
      await expect(page.locator('#btn-replay-back')).toBeVisible();
      await look(page, 'a replay');
      await page.evaluate(() => {
        const g = window.starMelee;
        g.config.controls.mute = 'MediaTrackPrevious'; /* (the longest name) */
        g.sound.toggleMute();
        g.render();
      });
      await look(page, 'a replay, muted');
      await page.evaluate(() => {
        const g = window.starMelee;
        g.sound.toggleMute();
        g.render();
      });
      await page.evaluate(() => window.starMelee.showMenu());
      await toEditor(page);
      await expect(page.locator('#tweaks .cm-content')).toBeVisible();
      await look(page, 'the config editor');
      await page.locator('#tweaks .files button[title^="config/ships/golden_improbability.json"]').click();
      await look(page, 'the config editor, with a ship of the longest name and its link');
      await page.locator('#tweaks .files button[title^="config/game.json"]').click();
      await setEditorText(page, (await editorText(page)).replace(/"(\w+)":/g, '"wrong$1":'));
      await page.locator('#tweaks .btn-save').click();
      await expect(page.locator('#tweaks .btn-anyway')).toBeVisible();
      await look(page, 'the config editor, with a list of mistakes');
    });

    test.describe('after an error', () => {
      test.use({ allowedErrors: /W{300}/ });
      test('what says that the game stopped', async ({ page }) => {
        await open(page, { tweaks: { 'config/game.json': { arena: { width: 4700 } } } });
        await page.evaluate(() => {
          const g = window.starMelee;
          g.world!.step = () => {
            throw new Error('W'.repeat(300));
          };
          g.setManual(false);
        });
        await expect(page.locator('#fatal')).toBeVisible();
        await look(page, 'the message');
      });
    });
  });
