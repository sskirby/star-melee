// What really reaches GoatCounter and Sentry (src/telemetry/telemetry.ts): off in tests unless ?telemetry turns it on.
// What the game reports, and when, is in integration/telemetry/reports.test.ts.
import { test, expect, goOnline, noPixels, openGame, toEditor } from '../support/fixtures.ts';
import { errorsSent, expectSent, goatCounterHits, logsSent, sendNow, sentryBodies } from '../support/sentry-reports.ts';
import { noWebGl } from '../support/fakes/no-webgl.ts';
import { readFile } from 'node:fs/promises';
import { CONFIG_VERSION } from '../../src/config/migrations.ts';
import type { Page } from '@playwright/test';

/** Start the match that the menu has set up, without drawing it. */
const startAMatchUndrawn = (page: Page) =>
  page.evaluate(() => {
    window.starMelee.setRendering(false);
    window.starMelee.startMatch();
  });
/** The match has been played long enough to be measured, and ends like this. */
const endMeasuredMatch = (page: Page, how: 'finished' | 'quit') =>
  page.evaluate((how) => {
    const k = window.starMelee;
    for (let i = 0; i < 40; i++) k.matchStats!.frame(16);
    k.endTracking(how);
  }, how);
/** Throw an error that nobody catches. */
const throwUncaught = (page: Page, message: string) =>
  page.evaluate((message) => {
    setTimeout(() => {
      throw new Error(message);
    });
  }, message);
/** Tweaks with a ship of the player's own, `my_secret_ship`, a copy of the Talon. */
async function tweaksWithAShipOfOnesOwn() {
  const talon = JSON.parse(await readFile('config/ships/talon_interceptor.json', 'utf8')),
    list = JSON.parse(await readFile('config/ships/index.json', 'utf8'));
  return {
    'config/ships/my_secret_ship.json': { ...talon, id: 'my_secret_ship' },
    'config/ships/index.json': { ships: [...list.ships, 'my_secret_ship'] },
  };
}

test('counts the page view and each match started, only when reporting is on', async ({ page }) => {
  const hits = await goatCounterHits(page);

  await openGame(page);
  await startAMatchUndrawn(page);
  expect(hits, 'a browser test is not a visitor').toEqual([]);

  await openGame(page, { query: '?telemetry' });
  await expect.poll(() => hits.length).toBe(1);
  expect(hits[0].searchParams.get('p')).toBe('/');
  expect(hits[0].searchParams.get('e')).toBeNull();
  expect(hits[0].searchParams.get('b'), 'a test browser says so, and GoatCounter leaves it out').toBe('153');

  await startAMatchUndrawn(page);
  await expect.poll(() => hits.length).toBe(2);
  expect(hits[1].searchParams.get('p')).toBe('match/duel/vs-ai');
  expect(hits[1].searchParams.get('e')).toBe('true');
});

/** What the measurement of a match says of its being tweaked, and of its ships. */
function tweakedAndShips(bodies: string[]) {
  const spans = bodies
    .flatMap((x) => x.split('\n'))
    .filter((l) => l.includes('"items"'))
    .flatMap((l) => JSON.parse(l).items);
  const about = spans.find((s) => s.attributes?.['sentry.op']?.value === 'game.match')?.attributes;
  return [about?.tweaked.value, about?.ships.value];
}

test.describe('a player with a ship of their own', () => {
  test.use({ allowedErrors: /test error of/ });

  test("says when a match was tweaked, and does not send the names of the player's own ships", async ({ page }) => {
    const bodies = await sentryBodies(page);
    await openGame(page, { query: '?telemetry', tweaks: await tweaksWithAShipOfOnesOwn() });
    await page.waitForFunction(() => '__SENTRY__' in window);
    await page.evaluate(() => {
      const k = window.starMelee;
      k.setRendering(false);
      k.startMatch({ ships: ['my_secret_ship', 'talon_interceptor'], humans: [true, true], seed: 1 });
    });
    await endMeasuredMatch(page, 'finished');
    await sendNow(page);
    await expect
      .poll(() => tweakedAndShips(bodies), { timeout: 15000 })
      .toEqual(['yes', 'custom vs talon_interceptor']);
    // Nor does an error send them along with what led up to it: clicks and requests in the config editor.
    await page.evaluate(() => window.starMelee.showMenu());
    await toEditor(page);
    await page.locator('#tweaks .files button[title^="config/ships/my_secret_ship.json"]').click();
    await page.locator('#tweaks .cm-content').click();
    await page.keyboard.type(' ');
    await throwUncaught(page, 'test error of config/ships/my_secret_ship.json');
    await expect.poll(() => errorsSent(bodies), { timeout: 15000 }).toContain('test error of config/ships/custom.json');
    expect(bodies.join('\n')).toContain('aria-label');
    expect(bodies.join('\n')).not.toContain('my_secret_ship');
  });
});

test("on the live site, a test browser's reports are filed apart from the players'", async ({ page, baseURL }) => {
  const bodies = await sentryBodies(page);
  // This build, at the live site's address.
  await page.route('https://sskirby.github.io/**', async (route) =>
    route.fulfill({
      response: await route.fetch({ url: route.request().url().replace('https://sskirby.github.io/', baseURL!) }),
    }),
  );
  await openGame(page, { site: 'https://sskirby.github.io/', query: '?telemetry' });
  await page.waitForFunction(() => '__SENTRY__' in window);
  await sendNow(page);
  await expect.poll(() => bodies.join('\n'), { timeout: 15000 }).toContain('live-check');
  expect(bodies.join('\n')).not.toContain('"production"');
});

test('a file of the game that does not download is logged by the page itself, by name', async ({ page }) => {
  const bodies = await sentryBodies(page);
  await page.route(/\/assets\/three-[\w-]+\.js$/, (route) => route.fulfill({ status: 404, body: '' }));
  await openGame(page, { query: '?telemetry', wait: false });
  await expect
    .poll(() => logsSent(bodies).map((l) => l.body), { timeout: 15000 })
    .toEqual(['A file of the game did not download']);
  expect(logsSent(bodies)[0].attributes.files.value).toMatch(/three-[\w-]+\.js/);
  expect(errorsSent(bodies)).toEqual([]);
});

test.describe('parts that break', () => {
  test.use({ allowedErrors: /test (error|rejection)|Could not|shader does not compile|WebGL|CONTEXT_LOST/ });

  for (const file of [
    '',
    'arena.html',
    'tools/model-gallery.html?only=talon_interceptor',
    'tools/sound-board.html',
    'tools/usage.html',
  ]) {
    test(`an error and a rejection that nobody catches are sent once each (${file || 'the game'})`, async ({
      page,
    }) => {
      const bodies = await sentryBodies(page);
      await noPixels(page); // (all but the sound board run on their own clock, and would draw all through the test)
      await page.goto(`/${file}${file.includes('?') ? '&' : '?'}telemetry`);
      await page.waitForFunction(() => window.gameReports);
      await page.evaluate(() => {
        void Promise.reject(new Error('test rejection'));
      });
      await expect.poll(() => errorsSent(bodies)).toEqual(['test rejection']);
      await throwUncaught(page, 'test error');
      await expect.poll(() => errorsSent(bodies)).toEqual(['test rejection', 'test error']);
      // No second copy follows: it would be there by the time another error is.
      await throwUncaught(page, 'last test error');
      await expect.poll(() => errorsSent(bodies)).toEqual(['test rejection', 'test error', 'last test error']);
    });
  }

  /** Whatever a worker is asked to paint, it says that it can't. */
  const breakThePictureWorkers = (page: Page) =>
    page.route(/texture-worker/, (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: 'onmessage = (e) => postMessage({ id: e.data.id, error: "no paint" });',
      }),
    );

  test("every kind of picture that can't be made is reported, by name", async ({ page }) => {
    await noPixels(page);
    const bodies = await sentryBodies(page);
    await breakThePictureWorkers(page);
    const unheardOf = (...kinds: string[]) =>
      kinds.filter(
        (kind) => !errorsSent(bodies).some((e) => e.startsWith('Could not') && e.endsWith(`${kind}: no paint`)),
      );
    await openGame(page, { query: '?telemetry' });
    await page.evaluate(() => {
      const k = window.starMelee;
      k.startMatch({ seed: 1 });
      k.tick(1 / 60);
    });
    await expect
      .poll(() =>
        unheardOf(
          'a sky texture',
          'the planet textures',
          ' rock',
          ' plating texture',
          ' texture',
          'an explosion picture',
        ),
      )
      .toEqual([]);
    await page.evaluate(() => {
      const k = window.starMelee;
      k.showMenu();
      k.setMode('campaign');
      k.campaign.startNew(7);
    });
    await expect.poll(() => unheardOf("the campaign's sky")).toEqual([]);
  });

  /** From the next load: no fragment shader compiles. */
  const breakTheShaders = (page: Page) =>
    page.addInitScript(() => {
      const { shaderSource } = WebGL2RenderingContext.prototype;
      WebGL2RenderingContext.prototype.shaderSource = function (shader, code) {
        shaderSource.call(
          this,
          shader,
          code.includes('gl_FragColor') || code.includes('pc_fragColor') ? `${code}\nnonsense` : code,
        );
      };
    });
  const loseTheGraphicsCard = (page: Page) =>
    page.evaluate(() =>
      (document.querySelector('#view') as HTMLCanvasElement)
        .getContext('webgl2')!
        .getExtension('WEBGL_lose_context')!
        .loseContext(),
    );

  test('a broken shader is reported, and a graphics card that drops the page', async ({ page }) => {
    await noPixels(page);
    const bodies = await sentryBodies(page);
    await breakTheShaders(page);
    await openGame(page, { query: '?telemetry' });
    await page.evaluate(() => {
      window.starMelee.tick(1 / 60);
    });
    await expect.poll(() => errorsSent(bodies).join(), { timeout: 15000 }).toContain('A shader does not compile');
    await loseTheGraphicsCard(page);
    await expectSent(page, () => logsSent(bodies).map((l) => l.body)).toContain('The graphics card dropped the page');
  });
});

/** From the next load: a name is saved under the game's old name, and the browser refuses to keep it under the new one. */
const refuseToKeepTheName = (page: Page) =>
  page.addInitScript(() => {
    localStorage.setItem('kirbyMelee.name', 'Ann');
    const { setItem } = Storage.prototype;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'starMelee.name') throw new DOMException('Over the quota.', 'QuotaExceededError');
      setItem.call(this, key, value);
    };
  });

test('what the browser refuses to keep before reporting has started is reported once it has', async ({ page }) => {
  const bodies = await sentryBodies(page);
  await refuseToKeepTheName(page);
  await openGame(page, { query: '?telemetry' });
  await sendNow(page);
  await expect.poll(() => errorsSent(bodies)).toContain('The browser refused to save something');
});

test('the model gallery in a browser without WebGL says so, which is logged and no error', async ({ page }) => {
  const bodies = await sentryBodies(page);
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.goto('/tools/model-gallery.html?telemetry&only=my_secret_ship');
  await expect(page.locator('#trouble')).toContainText("can't show 3D graphics");
  await expectSent(page, () => logsSent(bodies).length).toBe(1);
  await expectSent(page, () => bodies.join()).toContain('"pageload"'); // (which has the address)
  expect(errorsSent(bodies)).toEqual([]);
  expect(bodies.join('\n')).not.toContain('my_secret_ship'); // (which is in the address)
});

/** The level of each line logged whose words match, what it was about, and whether the game was tweaked. */
const logged = (bodies: string[], words: RegExp) =>
  logsSent(bodies)
    .filter((l) => words.test(l.body))
    .map((l) => [l.level, l.attributes.where.value, l.attributes.tweaked.value]);

test('a browser without WebGL, which the player can mend, is logged and is no error', async ({ page }) => {
  const bodies = await sentryBodies(page);
  await noWebGl(page);
  await openGame(page, { query: '?telemetry', tweaks: await tweaksWithAShipOfOnesOwn(), wait: false });
  await expectSent(page, () => logged(bodies, /WebGL 2/)).toEqual([['warn', 'webgl', 'yes']]);
  const { attributes } = logsSent(bodies).find((l) => l.body.includes('WebGL 2'))!;
  expect(attributes.user_agent.value).toBe(await page.evaluate(() => navigator.userAgent));
  expect([attributes.quality.value, attributes.touch.value]).toEqual(['high', 'no']);
  expect(attributes.cause.value).toMatch(/^Error: .*WebGL/);
  expect(errorsSent(bodies)).toEqual([]);
  expect(bodies.join('\n')).not.toContain('my_secret_ship');
});

test.describe('an error while the game starts, after the config has loaded', () => {
  test.use({ allowedErrors: /startup test error$/ });

  test('is sent, though the menu never comes up', async ({ page }) => {
    const bodies = await sentryBodies(page);
    // boot() waits for a frame before starting the game: make that throw.
    await page.addInitScript(() => {
      window.requestAnimationFrame = () => {
        throw new Error('startup test error');
      };
    });
    await openGame(page, { query: '?telemetry', wait: false });
    await expect.poll(() => bodies.some((b) => b.includes('startup test error')), { timeout: 15000 }).toBe(true);
    await expect(page.locator('#fatal pre')).toHaveText('startup test error');
    await expect(page.locator('#fatal button')).toHaveText(['Reload']); // no tweaks to blame
  });
});

/** All of what the page sends to either service from now on: addresses, headers and bodies as `sent`, and the `bodies` alone. */
async function everythingSent(page: Page) {
  const sent: string[] = [],
    bodies: string[] = [];
  await page.route(/^https:\/\/([\w-]+\.)*(goatcounter\.com|sentry\.io)\//, async (route) => {
    const request = route.request();
    bodies.push(request.postData() ?? '');
    sent.push(request.url(), JSON.stringify(await request.allHeaders()), request.postData() ?? '');
    return route.fulfill({ status: 200, body: '{}' });
  });
  return { sent, bodies };
}

test('opening an invite link sends its room code to neither GoatCounter nor Sentry', async ({ page, baseURL }) => {
  const { sent, bodies } = await everythingSent(page);
  await page.route(/peerjs\.com/, (route) => route.abort()); // no matchmaking server: joining fails, which is reported too
  // Reached from another page with the code in its address, as after a reload without it.
  await openGame(page, { query: '?telemetry&join=QWRXYZ', referer: `${baseURL}?join=QWRXYZ` });
  expect(await page.evaluate(() => document.referrer)).toContain('QWRXYZ');
  await page.waitForFunction(() => '__SENTRY__' in window);
  // Sentry has sent the page load and what a match measured.
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.enter(k.duel);
    k.trackMatch();
  });
  await endMeasuredMatch(page, 'quit');
  await expect
    .poll(
      async () => {
        await sendNow(page);
        return ['pageload', 'game.match'].filter((op) => !bodies.some((b) => b.includes(`"${op}"`)));
      },
      { timeout: 45_000 },
    )
    .toEqual([]);
  expect(sent.some((s) => s.includes('goatcounter.com'))).toBe(true);
  expect(sent.flatMap((s) => s.match(/.{0,80}QWRXYZ/g) ?? [])).toEqual([]);
});

test.describe('what was typed into a config stays out of the reports', () => {
  test.use({ allowedErrors: /test error after it/ });

  test('when it stops the game', async ({ page }) => {
    const bodies = await sentryBodies(page),
      reported = () => bodies.join('\n');
    await openGame(page, {
      query: '?telemetry',
      tweaks: { 'config/ships/talon_interceptor.json': { crew: 'zq typed words' } },
      wait: false,
    });
    await expect(page.getByText('zq typed words')).toBeVisible(); // the player is told
    await expect.poll(reported, { timeout: 15000 }).toContain('crew must be a number, not (typed text)');
    expect(reported()).toContain('"where":"config"');
    expect(reported()).not.toContain('zq typed words');
  });

  test('when the game can be played with it, as only the console says', async ({ page }) => {
    const bodies = await sentryBodies(page),
      reported = () => bodies.join('\n');
    await openGame(page, { query: '?telemetry', tweaks: { 'config/teams.json': { zqTypedName: 1 } } });
    await page.evaluate(() => {
      reportError(new Error('test error after it'));
    }); // (which has what the console said on its trail)
    await expect.poll(reported, { timeout: 15000 }).toContain('mistakes the game can be played with');
    expect(reported()).not.toContain('zqTypedName');
  });

  // Neither the report nor the trail of console messages before it says what was typed.
  test("when a guest refuses the host's", async ({ page }) => {
    const bodies = await sentryBodies(page),
      reported = () => bodies.join('\n');
    await openGame(page, { query: '?telemetry&notweaks' });
    await page.waitForFunction(() => '__SENTRY__' in window);
    bodies.length = 0;
    await page.evaluate(() => window.starMelee.setRendering(false));
    await goOnline(page, 1, 'ABCDEF');
    await page.evaluate((configVersion) => {
      window.starMelee.online!.receive({
        type: 'tweaks',
        files: { 'config/ships/talon_interceptor.json': { crew: 'zq host words' } },
        configVersion,
        config: 'x',
      });
    }, CONFIG_VERSION);
    await expect.poll(reported, { timeout: 15000 }).toContain('(typed text)');
    expect(reported()).not.toContain('zq host words');
  });
});
