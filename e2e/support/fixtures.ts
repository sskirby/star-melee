// Shared helpers for the UI tests.
import { test as base, expect } from '@playwright/test';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { chanceSeed } from '../../unit/support/chance-seed.ts';
import { exportTweaks } from '../../src/config/tweaks.ts';
import type { NetLink } from '../../src/online/net.ts';
import type { TweakFiles } from '../../src/config/types.ts';
import type { PlayerNumber } from '../../src/config/players.ts';

export { expect };

declare global {
  interface Window {
    /** Set by a test's script-injection payload if it ever runs, which it must not. */
    __pwned?: number;
    /** Set by `doubleClicks`. */
    doubleClickRule?: boolean;
    /** What a helper has to do to the game before its first frame (noReflections). */
    onGame?: (game: Window['starMelee']) => void;
    /** Start this new campaign, and leave the ark's first mod: the map is up, with nothing in front of it. */
    setOut(seed: number): void;
    /**
     * Do this without painting: for frames on the way to the one that a test looks at. three.js does all its work, but the software GPU gets
     * none, which it might still be at in the next test. What is painted once and kept stays blank if it falls in here: the pictures of ships and
     * places, and what hulls mirror (in the first frame, and in the first after the GPU was reset), which `renderer.prepare()` paints beforehand.
     * `frames` can't be async: what comes after its first `await` would be painted.
     */
    unpainted(frames: () => void): void;
    /** A link to other players who never say a word, for `connectOnline`. */
    silentLink(): NetLink;
    /** Do these boxes lie over each other? */
    overlapping(a: DOMRect, b: DOMRect): boolean;
  }
}

/** The mods of an ark with three launch bays that can be called for anything. */
export const WELL_EQUIPPED = [
  { id: 'bays', level: 2 },
  ...['crates', 'guns', 'scramble'].map((id) => ({ id, level: 1 })),
];

export const TWEAKS_KEY = 'starMelee.tweaks';

/** The seed of what the game draws by chance. (Playwright's workers take it from the process that starts them.) */
const chance = chanceSeed();
if (chance.random) {
  process.env.CHANCE_SEED = String(chance.seed);
  console.log(`CHANCE_SEED=${chance.seed}`);
}

/**
 * What the game draws (teams, ships, the seeds of fights: src/maths/chance.ts) comes out the same in every run, and again after each load of the page,
 * so that no test fails by luck. So does the seed of an online match. Room codes and seat tokens stay random: each page needs its own.
 */
const sameChance = (page: Page | BrowserContext): Promise<unknown> =>
  page.addInitScript((seed) => {
    const numbers = () => {
      let s = (seed % 2147483646) + 1;
      return () => (s = (s * 48271) % 2147483647) / 2147483647;
    };
    Math.random = numbers();
    const matchSeed = numbers(); // (apart, as how often the other is called by then depends on the machine)
    const draw = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = <T extends ArrayBufferView | null>(into: T): T => {
      if (!(into instanceof Uint32Array) || into.length !== 1) return draw(into as never) as T;
      into[0] = Math.floor(matchSeed() * 2 ** 32); // (only a match's seed is a single number: OnlineSession.maybeStart)
      return into;
    };
  }, chance.seed);

/**
 * Open the game with these saved tweaks (path -> merge patch) and wait until it's running.
 * (at another address than the tests' own server, if `site` says so, or as if followed from a link on the page `referer`).
 * The real-time loop is stopped so tests aren't slowed by rendering; call game.tick() to advance.
 */
export async function openGame(
  page: Page,
  {
    tweaks,
    site = '/',
    query = '',
    referer,
    wait = true,
    countdown = false,
    highlights = false,
  }: {
    tweaks?: TweakFiles;
    site?: string;
    query?: string;
    referer?: string;
    wait?: boolean;
    countdown?: boolean;
    highlights?: boolean;
  } = {},
): Promise<void> {
  await sameChance(page);
  await addPageHelpers(page);
  if (tweaks) await seedTweaks(page, tweaks);
  await page.goto(`${site}${query}`, { referer });
  if (wait) await waitForGame(page, { countdown, highlights });
}

/** The helpers that tests call on `window`, and a game that doesn't run by itself. Kept for reloads, like every init script. */
const addPageHelpers = (page: Page) =>
  // Stop the real-time loop the moment the game exists, before its first frame: drawing the
  // menu demo (sky and planet textures, ship models) would cost seconds on software GL.
  page.addInitScript(() => {
    window.unpainted = (frames) => {
      const gl = WebGL2RenderingContext.prototype,
        calls = [
          'drawArrays',
          'drawElements',
          'drawArraysInstanced',
          'drawElementsInstanced',
          'drawRangeElements',
          'clear',
          'blitFramebuffer',
        ] as const,
        real = calls.map((call) => gl[call]);
      for (const call of calls) gl[call] = () => {};
      try {
        frames();
      } finally {
        calls.forEach((call, i) => Object.assign(gl, { [call]: real[i] }));
      }
    };
    window.silentLink = () => ({ send() {}, close() {}, onMessage() {}, onClose() {} }) as unknown as NetLink;
    window.overlapping = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    window.setOut = (seed) => {
      const { campaign } = window.starMelee;
      campaign.startNew(seed);
      campaign.onFleet((c) => {
        delete c.state.modOffers;
      });
      campaign.showList(null);
    };
    let game: Window['starMelee'] | undefined;
    Object.defineProperty(window, 'starMelee', {
      configurable: true,
      get: () => game,
      set: (g: Window['starMelee']) => {
        game = g;
        g.setManual(true);
        g.everyClickCounts = !window.doubleClickRule;
        window.onGame?.(g);
      },
    });
  });

/** The page starts with these tweaks saved. */
const seedTweaks = (page: Page, tweaks: TweakFiles) =>
  page.addInitScript(
    ([key, saved]) => {
      // Only seed once, so reloads see what the page itself saved.
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem(key, saved);
        sessionStorage.setItem('seeded', '1');
      }
    },
    [TWEAKS_KEY, JSON.stringify(exportTweaks(tweaks))] as const,
  );

/**
 * Before `openGame`, in a test of double clicks: the page drops the second click of one that is not for what is there now
 * (src/browser/double-clicks.ts), as it does for players. Without this every click counts, as tests click faster than anyone could.
 */
export const doubleClicks = (page: Page): Promise<unknown> =>
  page.addInitScript(() => {
    window.doubleClickRule = true;
  });

/** Hold a button that takes more than a click (HoldButton) with the mouse, for as long as it needs. Those frames aren't painted (`window.unpainted`). */
export async function hold(page: Page, button: Locator): Promise<void> {
  await button.hover();
  await page.mouse.down();
  await page.evaluate(() =>
    window.unpainted(() => {
      for (let i = 0; i < 70; i++) window.starMelee.tick(1 / 60);
    }),
  );
  await page.mouse.up();
}

/** From every page load: these tweaks are saved in the browser, in today's format unless another is given. */
export const savedBeforeLoad = (page: Page, files: object, configVersion?: number) =>
  page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
    TWEAKS_KEY,
    JSON.stringify(exportTweaks(files as Parameters<typeof exportTweaks>[0], configVersion)),
  ] as const);

/**
 * Before a page is opened that draws, in a test that never looks at a pixel: three.js
 * does all its work (shapes and shaders sent, draw calls made and counted), but the draw calls stop there.
 * The software GPU works through them later, on the time of whichever test runs next. Clearing and copying
 * the frame's buffers stop too: left in, they held the next page up for 25 seconds on CI.
 * Its canvas keeps the size it has on the GPU, whatever the window's: for a new one the whole page stands still until the GPU's process answers.
 * (Give it the context if the test opens the page that draws by a link.)
 */
export async function noPixels(page: Page | BrowserContext): Promise<void> {
  await page.addInitScript(() => {
    for (const call of [
      'drawArrays',
      'drawElements',
      'drawArraysInstanced',
      'drawElementsInstanced',
      'drawRangeElements',
      'clear',
      'blitFramebuffer',
    ] as const) {
      WebGL2RenderingContext.prototype[call] = () => {};
    }
    const getContext = HTMLCanvasElement.prototype.getContext as (kind: string, ...more: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...more: unknown[]) {
      const context = getContext.call(this, kind, ...more);
      // (As plain values they still say what size the game gave it.)
      if (kind === 'webgl2' && !Object.hasOwn(this, 'width'))
        Object.defineProperties(this, {
          width: { value: this.width, writable: true },
          height: { value: this.height, writable: true },
        });
      return context;
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
}

/**
 * Before `openGame`, in a test that looks at pixels but not at how a hull shines: the room that is mirrored in the hulls
 * is left dark. Painting it is most of a page's first frame on software GL, up to several seconds on CI.
 */
export async function noReflections(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.onGame = ({ renderer }) => {
      const prepare = renderer.prepare.bind(renderer);
      renderer.prepare = () => window.unpainted(prepare);
    };
  });
}

/** A fight begins at once here, goes on at once after a pause, and has its result at once: only with `countdown` does it count down first, and only with `highlights` are those played before the result, as for players. */
export async function waitForGame(
  page: Page,
  { countdown = false, highlights = false }: { countdown?: boolean; highlights?: boolean } = {},
): Promise<void> {
  await page.waitForFunction(() => window.starMelee);
  await page.evaluate(
    ({ countdown, highlights }) => {
      const k = window.starMelee;
      k.setManual(true);
      if (!countdown) k.config.campaign.countdown = 0;
      if (!highlights) k.showHighlights = () => false;
    },
    { countdown, highlights },
  );
}

/** Play this many frames of 1/60 s, drawn as the game does just now. */
export const frames = (page: Page, n: number): Promise<void> =>
  page.evaluate((n) => {
    for (let i = 0; i < n; i++) window.starMelee.tick(1 / 60);
  }, n);

/** Play this many frames of 1/60 s without drawing any, also later on. */
export const tick = (page: Page, n = 1): Promise<void> =>
  page.evaluate((n) => {
    const k = window.starMelee;
    k.setRendering(false);
    for (let i = 0; i < n; i++) k.tick(1 / 60);
  }, n);

/** A match begins, of what is picked on the menu, but for what `how` says. No frame of it is played yet. */
export const startMatch = (page: Page, how?: Parameters<Window['starMelee']['startMatch']>[0]): Promise<void> =>
  page.evaluate((how) => {
    window.starMelee.startMatch(how);
  }, how);

/** Pause the fight, or go on with a paused one. */
export const togglePause = (page: Page): Promise<void> => page.evaluate(() => window.starMelee.togglePause());

/** As for a player who plays by touch, or with `false` by keys and the mouse. */
export const setTouchUi = (page: Page, on: boolean): Promise<void> =>
  page.evaluate((on) => {
    const k = window.starMelee;
    k.touchUi = on;
    k.render();
  }, on);

/** Draw no frame from here on. */
export const stopDrawing = (page: Page): Promise<void> => page.evaluate(() => window.starMelee.setRendering(false));

/** Press a key, and play a frame, not drawn, in which the game takes it. */
export async function press(page: Page, key: string): Promise<void> {
  await page.keyboard.press(key);
  await tick(page);
}

export const gameState = (page: Page): Promise<Window['starMelee']['state']> =>
  page.evaluate(() => window.starMelee.state);

export const isMuted = (page: Page): Promise<boolean> => page.evaluate(() => window.starMelee.sound.muted);

/** The ship that this player has picked for a duel. */
export const pickedShip = (page: Page, player = 0): Promise<string> =>
  page.evaluate((player) => window.starMelee.picks[player].ship, player);

/**
 * A duel has begun, and `frames` of it have been played, not drawn. `ships`: the first two there are, if left out.
 * With no frames, drawing goes on as before.
 */
export async function startDuel(
  page: Page,
  {
    ships,
    humans = [true, false],
    seed = 7,
    frames = 1,
  }: { ships?: [string, string]; humans?: [boolean, boolean]; seed?: number; frames?: number } = {},
): Promise<void> {
  await page.evaluate(
    ({ ships, humans, seed }) => {
      const k = window.starMelee;
      k.startMatch({ ships: ships ?? [k.config.ships[0].id, k.config.ships[1].id], humans, seed });
    },
    { ships, humans, seed },
  );
  if (frames) await tick(page, frames);
}

/**
 * A fight of the first `count` ships there are, each for itself and only the first flown by a player, takes the place of the
 * one that is on.
 */
export const startCrowd = (page: Page, count: number, seed = 5): Promise<void> =>
  page.evaluate(
    ([count, seed]) => {
      const k = window.starMelee;
      k.newWorld(
        k.config.ships.slice(0, count).map((ship, i) => ({ ship, human: !i })),
        seed,
      );
      k.flyers = { ...k.flyers, crowd: Array.from({ length: count }, () => ({ ...k.pair[0] })) };
      k.beginPlaying();
    },
    [count, seed] as const,
  );

/** This player's ship is destroyed by a hit, and `frames` go by, in which a duel ends. */
export async function destroy(page: Page, ship: number, { frames = 200 }: { frames?: number } = {}): Promise<void> {
  await page.evaluate((ship) => {
    const w = window.starMelee.world!;
    w.damageShip(w.ships[ship], 999);
  }, ship);
  await tick(page, frames);
}

/** The game is online, with a silent link to the others. `me`: this player's place, or SPECTATOR (src/config/players.ts). */
export const goOnline = (page: Page, me = 0, code = 'TEST'): Promise<void> =>
  page.evaluate(
    ({ me, code }) => {
      window.starMelee.connectOnline(window.silentLink(), me as PlayerNumber, code);
    },
    { me, code },
  );

/** What a phone's notch or camera may cover at each edge of the glass, in pixels. */
export async function safeAreaInsets(
  page: Page,
  { left = 0, right = 0, top = 0 }: { left?: number; right?: number; top?: number },
): Promise<void> {
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Emulation.setSafeAreaInsetsOverride', {
    insets: { left, leftMax: left, right, rightMax: right, top, topMax: top },
  });
}

/** How far something is from the left and from the right side of the window. */
export const sidesOf = (of: Locator): Promise<[number, number]> =>
  of.evaluate((el) => {
    const { left, right } = el.getBoundingClientRect();
    return [left, innerWidth - right];
  });

/** The middle of this element's box. */
export const middleOf = async (of: Locator): Promise<{ x: number; y: number }> => middle((await of.boundingBox())!);

/** How far something's content goes over its own box, in pixels. */
export const spill = (of: Locator): Promise<{ across: number; down: number }> =>
  of.evaluate((el) => ({ across: el.scrollWidth - el.clientWidth, down: el.scrollHeight - el.clientHeight }));

/**
 * Play on until `done`, looking every `step` frames, for what takes both frames and time, such as a picture that is painted elsewhere.
 * (`expect.poll` would wait longer and longer between its looks, up to a second each.)
 */
export async function tickUntil(
  page: Page,
  done: () => Promise<boolean>,
  { step = 5, timeout = 30_000 }: { step?: number; timeout?: number } = {},
): Promise<void> {
  for (const end = Date.now() + timeout; ; ) {
    await frames(page, step);
    if (await done()) return;
    if (Date.now() > end) throw new Error(`still not so after ${timeout / 1000} s of playing on: ${done}`);
  }
}

/**
 * Resize the window, and wait until the page has been told and has drawn itself for the new size. Some things find their place only then, such as the
 * pause screen's ship sheets, which get their pictures back: a box read before that may be where it stood with the old size's sheets.
 */
export async function resize(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done)))); // (React draws in a task of its own)
}

/** The middle of a box on the page: where `hover` and `click` put the mouse. */
export const middle = ({
  x,
  y,
  width,
  height,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
}): { x: number; y: number } => ({ x: x + width / 2, y: y + height / 2 });

/**
 * Wait until the browser has noticed what the resting mouse is on now, after something moved, scrolled or turned up under it.
 * It does so a moment later, and says it with the same events as for a mouse that moves. What those set off has been drawn by then, too.
 */
export const mouseNoticed = async (page: Page, { x, y }: { x: number; y: number }): Promise<void> => {
  await page.waitForFunction(([x, y]) => document.elementFromPoint(x, y)?.matches(':hover'), [x, y] as const);
  await page.evaluate(() => new Promise((done) => setTimeout(() => requestAnimationFrame(() => setTimeout(done))))); // (React draws in a task of its own)
};

/** The text in the config editor. (The page holds only the lines on screen.) */
export const editorText = (page: Page): Promise<string> => page.evaluate(() => window.starMelee.editor!.text.text);
/** Put this text in the config editor, as if pasted over all there is. */
export const setEditorText = (page: Page, text: string): Promise<void> =>
  page.evaluate((insert) => {
    const { view } = window.starMelee.editor!.text;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert }, userEvent: 'input.paste' });
  }, text);

export const savedTweaks = (page: Page): Promise<TweakFiles | null> =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.files ?? null, TWEAKS_KEY);

export const test = base.extend<{ allowedErrors: RegExp | null }>({
  /** Uncaught page errors a test throws on purpose (matching this), which the page check below lets through. */
  allowedErrors: [null, { option: true }],
  // No test reports to the real GoatCounter or Sentry, even one that turns
  // reporting on with ?telemetry: their requests are answered here. A test
  // that wants to see them routes the host on its page (page routes win).
  context: async ({ context }, use) => {
    await context.route(/^https:\/\/([\w-]+\.)*(goatcounter\.com|sentry\.io)\//, (route) =>
      route.fulfill({ status: 200, body: '' }),
    );
    // Nor does one ask the shared leaderboard, or send it a run: nobody is on it, unless a test answers for itself.
    await context.route(/^https:\/\/[\w.-]+\.workers\.dev\//, (route) =>
      route.fulfill({ json: { runs: [] }, headers: { 'access-control-allow-origin': '*' } }),
    );
    await sameChance(context); // (for the pages that a test opens without openGame)
    await use(context);
  },
  page: async ({ page, allowedErrors }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => {
      if (!allowedErrors?.test(e.message)) errors.push(e.message);
    });
    await use(page);
    expect(errors, 'uncaught errors in the page').toEqual([]);
  },
});

/** From now on the browser has no room left to save tweaks in. */
export const fillStorage = (page: Page) =>
  page.evaluate((tweaksKey) => {
    const { setItem } = Storage.prototype;
    Storage.prototype.setItem = function (key, value) {
      if (key === tweaksKey) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      setItem.call(this, key, value);
    };
  }, TWEAKS_KEY);

/** From the menu to the config editor, by way of the settings. */
export async function toEditor(page: Page): Promise<void> {
  await page.click('#btn-settings');
  await page.click('#btn-tweaks');
}

/** A player's column on the menu. */
export const column = (page: Page, player: number): Locator => page.locator('#players .player').nth(player);

/** Until the browser has drawn what has just changed. */
export const drawn = (page: Page): Promise<void> =>
  page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

/** Scroll a list or a panel to so many pixels from its top. */
export const scrollTo = (of: Locator, top: number): Promise<void> =>
  of.evaluate((el, top) => {
    el.scrollTop = top;
  }, top);
