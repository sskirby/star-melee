// Checks the site players get, after each deploy: that it is the new version, that a match can be
// played on it, and that its error reports and visitor counts are accepted by the real services.
// What the game does in detail is e2e/'s job, on a local build with stand-ins for those services.
//
// What this sends is kept apart from players' (src/telemetry/telemetry.ts): Sentry gets it under the
// environment "live-check", and GoatCounter counts it as a bot.
import { test, expect } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { playAsAPlayer } from './as-a-player.ts';
import { REPOSITORY } from './repository.ts';

/** Open the game with its clock stopped (as openGame does in e2e/support/fixtures.ts, but at any address). */
async function open(page: Page, query: string): Promise<void> {
  await page.addInitScript(() => {
    let game: Window['starMelee'] | undefined;
    Object.defineProperty(window, 'starMelee', {
      configurable: true,
      get: () => game,
      set: (g: Window['starMelee']) => {
        game = g;
        g.setManual(true);
      },
    });
  });
  await page.goto(`${query}&fresh=${Date.now()}`); // (an address no server has an old copy of)
  await page.waitForFunction(() => window.starMelee);
}

/** Whether the commit `served` holds `release`: it is that one, or a later one on main. */
async function holds(request: APIRequestContext, served: string, release: string): Promise<boolean> {
  if (served === release) return true;
  const token = process.env.GH_TOKEN; // (without one, GitHub answers only 60 questions an hour)
  const r = await request.get(`https://api.github.com/repos/${REPOSITORY}/compare/${release}...${served}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return r.ok() && ((await r.json()) as { status: string }).status === 'ahead';
}

test('the site serves the version just deployed, or a later one', async ({ request, baseURL }) => {
  const release = process.env.LIVE_RELEASE;
  test.skip(!release, 'LIVE_RELEASE does not say which commit to expect');
  // The commit is in one of the game's scripts, for error reports. Old copies can linger on GitHub's servers for a while.
  await expect
    .poll(
      async () => {
        const html = await (await request.get(`?fresh=${Date.now()}`)).text();
        const scripts = [...html.matchAll(/<(?:script[^>]* src|link rel="modulepreload"[^>]* href)="([^"]+)"/g)].map(
          ([, src]) => src,
        );
        if (!scripts.length) return 'a page with no script';
        const texts = await Promise.all(
          scripts.map(async (src) => (await request.get(new URL(src, baseURL).href)).text()),
        );
        const commits = texts.flatMap((text) => text.match(/\b[0-9a-f]{40}\b/g) ?? []);
        for (const c of new Set(commits)) if (await holds(request, c, release!)) return 'up to date';
        return `built from ${commits.join() || 'no commit'}, which does not hold ${release}`;
      },
      { timeout: 80_000, intervals: [2000, 5000] },
    )
    .toBe('up to date');
});

/** What goes wrong on the page from now on: errors, and files of the site that don't arrive. */
function noteProblems(page: Page, baseURL: string): string[] {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  }); // three.js reports a broken shader here
  page.on('response', (r) => {
    if (r.url().startsWith(baseURL) && r.status() >= 400) problems.push(`${r.status()} ${r.url()}`);
  });
  page.on('requestfailed', (r) => {
    if (r.url().startsWith(baseURL)) problems.push(`${r.failure()?.errorText} ${r.url()}`);
  });
  return problems;
}

/** Two seconds of the match, and then what is in the picture. */
const playAndLookAtThePicture = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.tick(1 / 60); // starts the match, and draws it
    k.setRendering(false);
    k.startsIn = 0; // (past the countdown)
    for (let i = 0; i < 120; i++) k.tick(1 / 60);
    k.setRendering(true);
    k.tick(1 / 60);
    // How much of the picture is ships and planet: the same moment with them hidden, compared.
    const picture = () => {
      k.tick(0); // draws, and no time passes
      const g = Object.assign(document.createElement('canvas'), { width: 160, height: 100 }).getContext('2d')!;
      g.drawImage(k.renderer.gl.domElement, 0, 0, 160, 100); // read at once: the browser clears the picture later
      return new Uint32Array(g.getImageData(0, 0, 160, 100).data.buffer);
    };
    const all = picture();
    k.renderer.scene.visible = false;
    const sky = picture();
    k.renderer.scene.visible = true;
    const colours = new Set(all).size,
      inScene = all.filter((c, i) => c !== sky[i]).length;
    return { state: k.state, ships: k.world!.ships.length, time: k.world!.time, colours, inScene };
  });

test('a match can be started and played', async ({ page, baseURL }) => {
  const problems = noteProblems(page, baseURL!);

  await open(page, '?notelemetry');
  await expect(page.locator('#menu')).toBeVisible();
  await page.keyboard.press('Enter');
  const played = await playAndLookAtThePicture(page);
  expect(played.state).toBe('playing');
  expect(played.ships).toBe(2);
  expect(played.time).toBeGreaterThan(1.9);
  expect(played.colours, 'the sky is drawn').toBeGreaterThan(50);
  expect(played.inScene, 'pixels of ships and planet').toBeGreaterThan(50);
  await expect(page.locator('#hud')).toBeVisible();
  // Then with the game's own clock, as for a player (undrawn, which is slow here).
  await page.evaluate(() => {
    window.starMelee.setRendering(false);
    window.starMelee.setManual(false);
  });
  await expect
    .poll(() => page.evaluate(() => window.starMelee.world!.time), 'the game runs by itself')
    .toBeGreaterThan(played.time + 0.5);
  expect(problems).toEqual([]);
});

test('the game starts by itself, with sound, and a fight can be flown', async ({ page }) => {
  await playAsAPlayer(page, `?quality=low&fresh=${Date.now()}`);
});

test('GoatCounter takes the page view', async ({ page }) => {
  const counted: number[] = [];
  page.on('response', (r) => {
    if (new URL(r.url()).hostname.endsWith('.goatcounter.com')) counted.push(r.status());
  });
  await open(page, '?telemetry');
  await expect.poll(() => counted).toEqual([200]);
});

test('the usage service takes what the game tells of a visit', async ({ page }) => {
  const answers: number[] = [];
  page.on('response', (r) => {
    if (r.url().includes('//star-melee-usage.')) answers.push(r.status());
  });
  test.skip(!process.env.LIVE_RELEASE, 'the site may not send anything yet'); // (a PR's check)
  await open(page, '?telemetry'); // (a trial, as a test drives the browser: checked, but not kept)
  await expect.poll(() => answers).toEqual([202]);
});

test('Sentry takes error and speed reports', async ({ page }) => {
  /** Sentry's answers to what holds an error, and to what holds the page load's timings. */
  const errors: number[] = [],
    speeds: number[] = [];
  page.on('response', (r) => {
    if (!new URL(r.url()).hostname.endsWith('.sentry.io')) return;
    const sent = r.request().postData() ?? '';
    if (sent.includes('"type":"event"')) errors.push(r.status());
    if (/"type":"(span|transaction)"/.test(sent)) speeds.push(r.status());
  });
  await open(page, '?telemetry');
  await page.waitForFunction(() => '__SENTRY__' in window); // error reporting has loaded
  // Always the same words, so that Sentry keeps them all as one issue.
  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error('Live-site check: thrown on purpose after each deploy');
    });
  });
  await expect.poll(() => errors, 'an error').toEqual([200]);
  await expect.poll(() => speeds, 'the page load').toContain(200);
});

test('the pilot arena has its fights, and plays one', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  const there = await page.goto(`arena.html?notelemetry&fresh=${Date.now()}`);
  test.skip(there!.status() === 404 && !process.env.LIVE_RELEASE, 'the site has no such page yet'); // (a PR's check)
  await page.waitForFunction(() => window.arenaPlayer?.replay);
  await expect.poll(() => page.evaluate(() => window.arenaPlayer!.replay!.at), { timeout: 30_000 }).toBeGreaterThan(0);
  expect(problems).toEqual([]);
});
