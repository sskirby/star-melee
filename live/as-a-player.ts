// Plays the game as a player does: the page is opened and left alone, on its own clock and drawing, with sound.
// Every other browser test stops that clock before the first frame (openGame in e2e/support/fixtures.ts), so what goes wrong
// only as the game starts by itself shows here alone. CI does this on each PR (e2e/pages/as-a-player.spec.ts),
// the check of the live site after each deploy (live/site.spec.ts), and /verify on each change (tools/pictures/verify-kit.ts).
import type { Page } from '@playwright/test';

/** Seconds of the fight to play. (Drawing is slow without a GPU.) */
const FIGHT_SECONDS = 0.5;
/** How long the menu may take, and each part of the game after that, in milliseconds: together less than a test may, so that it says what it waited for. */
const MENU_WAIT = 30_000,
  WAIT = 20_000;

/** A browser says when a frame began, which can be before the game last looked at the clock. On the first frame that is down to luck, so here it always is. */
const beginTheFirstFrameEarly = (page: Page) =>
  page.addInitScript(() => {
    const { requestAnimationFrame } = window;
    window.requestAnimationFrame = (run) =>
      requestAnimationFrame((at) => {
        const k = window.starMelee as Window['starMelee'] | undefined;
        run(k && !k.played ? Math.min(at, k.last - 20) : at);
      });
  });

/** Where the player's ship is now, and by when it should have flown from there. */
const noteWhereTheFlightBegins = (page: Page) =>
  page.evaluate((seconds) => {
    const { world, renderer } = window.starMelee,
      { x, y } = world!.ships[0];
    window.flown = { until: world!.time + seconds, x, y, drawn: renderer.time };
  }, FIGHT_SECONDS);

/** Open the game at this address in a new page, click, and fly in a fight. Throws, saying what went wrong, if anything did. */
export async function playAsAPlayer(page: Page, address: string): Promise<void> {
  const problems: string[] = [];
  const stop = () => {
    throw new Error(`Played as a player does, the game went wrong:\n${[...new Set(problems)].join('\n')}`);
  };
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  }); // three.js reports a broken shader here
  /** Waits for the game to get this far. A game that stopped, or whose frames fail, won't. */
  const until = async (what: string, there: () => boolean, timeout = WAIT) => {
    await page
      .waitForFunction(
        `!!document.getElementById('fatal') || window.starMelee?.failedFrames > 0 || (${there})()`,
        null,
        { timeout, polling: 100 },
      )
      .catch(() => {
        problems.push(`waited in vain for ${what}`);
      });
    const { fatal, failed, view } = await page.evaluate(() => {
      const k = window.starMelee as Window['starMelee'] | undefined,
        v = k?.renderer.view;
      return {
        fatal: document.getElementById('fatal')?.innerText,
        failed: !!k?.failedFrames,
        view: v && [v.x, v.y, v.h].map(String),
      };
    });
    if (fatal !== undefined) problems.push(`the game stopped before ${what}: ${fatal}`);
    else if (failed) problems.push(`a frame failed before ${what}`);
    // (Without the camera the player sees nothing, but the game itself doesn't notice.)
    if (view?.some((n) => !Number.isFinite(Number(n))))
      problems.push(`the camera is lost at ${view.join(', ')}, before ${what}`);
    if (problems.length) stop();
  };

  await beginTheFirstFrameEarly(page);
  const answer = await page.goto(address);
  if (answer && !answer.ok()) {
    problems.push(`${address} answered ${answer.status()}`);
    stop();
  }
  await until('the menu', () => window.starMelee?.played > 2, MENU_WAIT);
  await page.mouse.click(5, 200); // beside everything: it only lets the browser play sound
  await until('the sound', () => window.starMelee.sound.ready);
  await page.keyboard.press('Enter');
  await until('the fight', () => window.starMelee.state === 'playing');
  const thrust = await page.evaluate(() => window.starMelee.config.controls.players[0].thrust);
  await page.keyboard.down(thrust);
  await until("the player's engine and its sound", () => {
    const k = window.starMelee,
      [own] = k.world!.ships;
    return own.thrusting && k.sound.loops.has(`thrust:${own.id}`);
  });
  await noteWhereTheFlightBegins(page);
  await until("the player's ship to fly, and be drawn", () => {
    const { world, renderer } = window.starMelee,
      { flown } = window,
      [own] = world!.ships;
    return world!.time > flown!.until && renderer.time > flown!.drawn && world!.arena.distance(own, flown!) > 1;
  });
  await page.keyboard.up(thrust);
}

declare global {
  interface Window {
    /** Where the player's ship was, and how far the drawing had got, when the wait for it to fly began, and how long to fly. */
    flown?: { until: number; x: number; y: number; drawn: number };
  }
}
