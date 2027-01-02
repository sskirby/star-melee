// For the layout tests (layout.*.spec.ts): every screen of the game at every size that we support, where nothing may be covered, cut off, out of reach or drawn over something else, and what should fit has
// nothing to scroll. What counts as a fault is in e2e/support/layout.ts.
import { expect, goOnline as joinRoom, noPixels, openGame, test } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';
import { layoutFaults } from '../support/layout.ts';

/** "Supported screens" in CLAUDE.md: the least of each kind, and a window just wide enough for the next shape of a screen. The third number: how
 * wide the strip on each side is that an iPhone with a notch keeps clear (the smallest since 2022, in Safari). */
export const SIZES = {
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
export const PAUSE_SIZES = { computer: SIZES.computer, touch: [...SIZES.touch, [1280, 800]] } as const;
const isPhone = (height: number) => height <= 500;
/** On which sizes nothing may have to be scrolled ('with some room': not on phones, nor in the lowest window of a computer). */
export type Fits = 'everywhere' | 'but on phones' | 'with some room' | 'nowhere';
/** As the next frame of a fight would: the arrows to what is out of view go where this size puts them. */
const placePointers = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee;
    if (g.state === 'playing') g.hud.updatePointers();
  });
/** Keep a strip this wide on each side of the screen clear, as on a phone with a notch. */
const notched = async (page: Page, side: number) => {
  const devtools = await page.context().newCDPSession(page),
    bottom = side && 20;
  await devtools.send('Emulation.setSafeAreaInsetsOverride', {
    insets: { left: side, leftMax: side, right: side, rightMax: side, bottom, bottomMax: bottom },
  });
};
export const open = async (page: Page, options: Parameters<typeof openGame>[1] = {}) => {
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
/** Play online with someone who never says a word: enough to see this side's screens. */
export const goOnline = (page: Page) => joinRoom(page, 0, 'ABCDEF');
/** This browser has its list of best runs full: ten, each with these upgrades. */
export const keepTenBestRuns = (page: Page, upgrades: string[]) =>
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
export const addWingman = (page: Page) => page.evaluate(() => window.starMelee.coop.addWingman());
export const dropRule = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee;
    g.fightRule = null;
    g.render();
  });

/** Put the longest choice of ways on the screen that there can be: three, with the most wordy mission and the longest names. */
export const longestWays = async (page: Page) => {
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

/** On a computer, or by touch: how the tests of a device look at its screens. */
type Device = 'computer' | 'touch';

/** These tests on computers, and again on phones and tablets. What they are given looks at the screens of that device. */
export function onEachDevice(tests: (on: ReturnType<typeof screensOf>) => void): void {
  for (const device of ['computer', 'touch'] as const)
    test.describe(device === 'touch' ? 'on phones and tablets' : 'on computers', () => {
      test.use({ viewport: { width: 1024, height: 768 }, hasTouch: device === 'touch', isMobile: device === 'touch' });
      tests(screensOf(device));
    });
}

/** What looks at the screens of this device, and fails the test afterwards for each fault that it found. */
function screensOf(device: Device) {
  /** Each fault that `look` found, and where it did. */
  const found = new Map<string, string[]>();
  test.beforeEach(() => found.clear());
  test.afterEach(() => {
    expect([...found].map(([fault, at]) => `${fault} (${at.join(', ')})`)).toEqual([]);
  });
  /** Note that `fault` is there at this size. */
  const note = (fault: string, size: string) => found.set(fault, [...(found.get(fault) ?? []), size]);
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
  /** The first key or tap lets the sound on: its button is small from then. */
  const soundOn = (page: Page) => (device === 'touch' ? page.touchscreen.tap(5, 150) : page.keyboard.press('Shift'));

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

  return { device, look, soundOn, message };
}
