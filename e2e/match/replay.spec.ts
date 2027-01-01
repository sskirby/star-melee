// Watching the last fight again from the result screen (src/replay/replay.ts).
import { test, expect, openGame, press, startMatch, tick } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';

test.use({ viewport: { width: 1400, height: 900 } });

/** Plays frames of 1/60 s, undrawn, until `done` (a function of the game, in the page) or as many as `most`. */
const playUntil = (page: Page, done: string, most: number) =>
  page.evaluate(
    ([done, most]) => {
      const k = window.starMelee;
      k.setRendering(false);
      const stop = new Function('k', `return ${done}`) as (g: typeof k) => boolean;
      for (let n = 0; n < most && !stop(k); n++) k.tick(1 / 60);
    },
    [done, most] as const,
  );
/** The replay that was asked for is what shows. */
const untilTheReplayShows = (page: Page) => playUntil(page, 'k.world === k.rewatch.replay?.world', 200);
/** From the result screen to the replay. */
const watchReplay = async (page: Page) => {
  await page.locator('#btn-replay').click();
  await untilTheReplayShows(page);
};
const time = (page: Page) => page.evaluate(() => window.starMelee.world!.time);
const winner = (page: Page) => page.evaluate(() => window.starMelee.world!.winner);
const crews = (page: Page) => page.evaluate(() => window.starMelee.world!.ships.map((s) => s.crew));
const result = (page: Page) => page.locator('#over');
const bar = (page: Page) => page.locator('#replay');
const pauseButton = (page: Page) => page.locator('#btn-replay-pause');

/** Two people fight, player 1 with keys held, until the result shows. Returns how long it took. */
async function fight(page: Page): Promise<number> {
  await startMatch(page, {
    ships: ['talon_interceptor', 'bastion_carrier'],
    humans: [true, false],
    skills: ['normal', 'hard'],
    seed: 5,
  });
  await page.keyboard.down('KeyF');
  await page.keyboard.down('KeyA');
  await tick(page, 40);
  await page.keyboard.up('KeyA');
  await playUntil(page, "k.state === 'over'", 60 * 300);
  await page.keyboard.up('KeyF');
  await expect(result(page)).toBeVisible();
  return time(page);
}

/** How long a replay shows of the fight before it was decided, and how long the fight then went on. */
const replayTiming = (page: Page) =>
  page.evaluate(() => {
    const { replaySeconds, endDelay } = window.starMelee.config.game.match as {
      replaySeconds: number;
      endDelay: number;
    };
    return { replaySeconds, endDelay };
  });

/** As the replay's fight ends, its winner and the crews its ships have left become the page's title. */
const titleTheReplaysEnding = (page: Page) =>
  page.evaluate(() => {
    const { world } = window.starMelee.rewatch.replay!;
    world.onEvent = (ev, w) => {
      if (ev.type === 'over') document.title = JSON.stringify([w.winner, w.ships.map((s) => s.crew)]);
    };
  });

test('the result screen plays the last seconds again, and comes back as it was', async ({ page }) => {
  await openGame(page);
  const length = await fight(page);
  const shown = await result(page).innerText(),
    before = await crews(page);
  const { replaySeconds, endDelay } = await replayTiming(page);
  expect(length).toBeGreaterThan(replaySeconds + endDelay + 1);

  await page.getByRole('button', { name: 'Watch replay' }).click();
  await untilTheReplayShows(page);
  await expect(bar(page)).toBeVisible();
  await expect(result(page)).toBeHidden();
  expect(Math.abs(length - (await time(page)) - replaySeconds - endDelay)).toBeLessThan(0.05);

  // Enter is no rematch here. Space stops it, and H halves its speed.
  await press(page, 'Enter');
  await press(page, 'Space');
  const at = await time(page);
  await tick(page, 30);
  expect(await time(page)).toBe(at);
  await press(page, 'KeyH');
  await expect(page.locator('#btn-replay-slow')).toHaveAttribute('aria-pressed', 'true');
  await press(page, 'Space');
  await tick(page, 60);
  expect((await time(page)) - at).toBeCloseTo(0.5, 1);

  // A clicked button leaves Space to pause.
  await page.locator('#btn-replay-slow').click();
  await press(page, 'Space');
  await expect(pauseButton(page)).toHaveText(/Play/);
  await press(page, 'Space');

  // The replay's own ending has the crew of the real one. Then the result screen is back.
  await titleTheReplaysEnding(page);
  await playUntil(page, '!k.rewatch.replay', 60 * 20);
  expect(JSON.parse(await page.title())).toEqual([await winner(page), before]);
  await expect(bar(page)).toBeHidden();
  expect(await result(page).innerText()).toBe(shown);
  expect(await crews(page)).toEqual(before);
});

/** Where on the page a share of the way along the timeline is. The thumb's middle stops half its width short of the ends. */
async function onTimeline(page: Page, share: number) {
  const box = (await page.locator('#replay-timeline').boundingBox())!;
  return [box.x + 8 + share * (box.width - 16), box.y + box.height / 2] as const;
}
/** The share of the way along the timeline at which its thumb is. */
const position = (page: Page) =>
  page.evaluate(() => {
    const t = document.querySelector<HTMLInputElement>('#replay-timeline')!;
    return Number(t.value) / Number(t.max);
  });
/** Take hold of the timeline's thumb with the mouse, wherever it is. */
const grabThumb = async (page: Page) => {
  await page.mouse.move(...(await onTimeline(page, await position(page))));
  await page.mouse.down();
};
/** The seconds that the clock beside the timeline says. */
const secondsOnTheClock = async (page: Page) => {
  const [min, sec] = (await page.locator('#replay-time').innerText()).split(':').map(Number);
  return min * 60 + sec;
};

/**
 * Seek the replay to three places in turn: is there sound, is it paused, and how often was all that was playing thrown
 * away (the sound's outputs connected anew)?
 */
const soundsThrownAwayBySeeking = (page: Page) =>
  page.evaluate(() => {
    const { sound } = window.starMelee;
    let n = 0;
    const connect = sound['connect'];
    sound['connect'] = (ctx) => {
      n++;
      connect.call(sound, ctx);
    };
    for (const at of [0.3, 0.25, 0.2]) {
      window.starMelee.rewatch.seek(at);
      do window.starMelee.tick(1 / 60);
      while (window.starMelee.rewatch.replay!.jumped);
    }
    sound['connect'] = connect;
    return [!!sound.ctx, sound['paused'], n];
  });

test('the timeline shows the moment, and dragging it goes there, back or on, as in a video', async ({ page }) => {
  await openGame(page);
  const length = await fight(page);
  await watchReplay(page);
  await tick(page, 60);
  expect(await position(page)).toBeCloseTo((await time(page)) / length, 2);
  expect(await secondsOnTheClock(page)).toBe(Math.floor(await time(page)));

  // Held, it stands still where it is dragged to; let go, anywhere, it plays on from there.
  await grabThumb(page);
  for (const share of [0.5, 0.2]) {
    await page.mouse.move(...(await onTimeline(page, share)), { steps: 5 });
    await tick(page, 30);
    expect((await time(page)) / length).toBeCloseTo(share, 1);
    expect(await position(page)).toBeCloseTo((await time(page)) / length, 2);
  }
  // The sounds from before were thrown away once, not on every move: that takes too long.
  expect(await soundsThrownAwayBySeeking(page)).toEqual([true, true, 0]);
  const at = await time(page);
  await tick(page, 30);
  expect(await time(page)).toBe(at);
  await page.mouse.move(700, 300);
  await page.mouse.up();
  const from = await time(page);
  await tick(page, 60);
  expect((await time(page)) - from).toBeGreaterThan(0.9);
  // The keys are the replay's again.
  await press(page, 'Space');
  await expect(pauseButton(page)).toHaveText(/Play/);

  // Paused, it stays paused through a click elsewhere on it.
  await page.mouse.click(...(await onTimeline(page, 0.7)));
  await tick(page, 30);
  expect((await time(page)) / length).toBeCloseTo(0.7, 1);
  await expect(pauseButton(page)).toHaveText(/Play/);

  // At the very end it waits, and can be taken back. Playing on from there leads to the result.
  await press(page, 'Space');
  await page.mouse.move(...(await onTimeline(page, 0.7)));
  await page.mouse.down();
  await page.mouse.move(...(await onTimeline(page, 1.2)));
  await tick(page, 5);
  await page.mouse.up();
  await tick(page, 30);
  expect(await position(page)).toBe(1);
  await expect(pauseButton(page)).toHaveText(/Play/);
  await press(page, 'Space');
  await tick(page, 2);
  await expect(result(page)).toBeVisible();
});

/** Does the replay go on by itself? */
const moves = async (page: Page) => {
  const from = await time(page);
  await tick(page, 30);
  return (await time(page)) !== from;
};
/** Is the replay's timeline held, and is the replay paused? */
const heldAndPaused = (page: Page) =>
  page.evaluate(() => [window.starMelee.rewatch.replay!.held, window.starMelee.rewatch.replay!.paused]);

test('Space in the middle of a drag, or the other mouse button, leaves the hold as it is', async ({ page }) => {
  await openGame(page);
  await fight(page);
  await watchReplay(page);
  const here = await onTimeline(page, 0.4);
  await page.mouse.move(...here);
  await page.mouse.down({ button: 'right' });
  expect(await moves(page), 'the right button holds nothing').toBe(true);
  await page.mouse.up({ button: 'right' });
  await page.mouse.down();
  await tick(page, 2);
  await press(page, 'Space');
  await press(page, 'Space');
  expect(await moves(page), 'still held').toBe(false);
  // Its spoken value keeps up, held or not.
  await page.mouse.up();
  await tick(page, 150);
  const spoken = await page.locator('#replay-timeline').getAttribute('aria-valuetext');
  expect(spoken?.split(' of ')[0]).toBe(await page.locator('#replay-time').innerText());
  // Another window taking over mid-drag lets go of it, and pauses.
  await page.mouse.down();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  expect(await heldAndPaused(page)).toEqual([false, true]);
  await page.mouse.up();
});

/** Two fingers touch the timeline, and lift again, the second first: is it held, after each of the four? */
const heldByTwoFingers = (page: Page) =>
  page.locator('#replay-timeline').evaluate((el) => {
    const send = (type: string, pointerId: number) => {
      el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId, pointerType: 'touch' }));
      return window.starMelee.rewatch.replay!.held;
    };
    return [send('pointerdown', 1), send('pointerdown', 2), send('pointerup', 2), send('pointerup', 1)];
  });

test('a second finger on the timeline does not let go of it for the first', async ({ page }) => {
  await openGame(page);
  await fight(page);
  await watchReplay(page);
  expect(await heldByTwoFingers(page)).toEqual([true, true, true, false]);
});

test('the timeline moves by keys, and focusing it does not stop the replay', async ({ page }) => {
  await openGame(page);
  await fight(page);
  await watchReplay(page);
  await page.locator('#replay-timeline').focus();
  const before = await time(page);
  await tick(page, 30);
  expect((await time(page)) - before, 'the focus alone does not hold it').toBeGreaterThan(0.4);
  await press(page, 'Home');
  expect(await time(page)).toBeLessThan(0.1);
  await page.keyboard.press('End');
  await playUntil(page, 'k.rewatch.replay?.ready', 200);
  await tick(page, 5);
  await expect(pauseButton(page)).toHaveText(/Play/);
  expect(await position(page)).toBe(1);
});

type Listening = Window & { heard: string[]; moved: number[]; fresh: number };

/**
 * From here on, note each event that is given to the sound, each time it is told of a new fight, and how much time each
 * drawn frame moves the picture on (nothing is drawn for real). The camera shakes hard.
 */
const listenAndWatch = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      w = window as unknown as Listening;
    w.heard = [];
    w.moved = [];
    w.fresh = 0;
    const { sound, renderer } = k,
      onEvent = sound.onEvent.bind(sound);
    sound.onEvent = (ev, world) => {
      w.heard.push(ev.type);
      onEvent(ev, world);
    };
    const newFight = sound.newFight.bind(sound);
    sound.newFight = (own) => {
      w.fresh++;
      newFight(own);
    };
    renderer.render = (_world, dt) => {
      w.moved.push(dt);
    };
    renderer.shake = 14;
  });

/** How many frames' worth of time one drawn frame moves the picture on. (After `listenAndWatch`.) */
const framesMovedByOne = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      w = window as unknown as Listening;
    w.moved = [];
    k.setRendering(true);
    k.tick(1 / 60);
    k.setRendering(false);
    return w.moved[0] * 60;
  });

test("a paused replay holds the picture still, its sounds are the fight's without the end of the match, and no shake is carried over", async ({
  page,
}) => {
  await openGame(page);
  await fight(page);
  await listenAndWatch(page);
  await watchReplay(page);
  expect(await page.evaluate(() => window.starMelee.renderer.shake)).toBe(0);
  expect(await framesMovedByOne(page)).toBeCloseTo(1);
  await press(page, 'KeyH');
  expect(await framesMovedByOne(page)).toBeCloseTo(0.5);
  await press(page, 'Space');
  expect(await framesMovedByOne(page)).toBe(0);
  await press(page, 'Space');
  await playUntil(page, '!k.rewatch.replay', 60 * 40);
  const heard = await page.evaluate(() => (window as unknown as Listening).heard);
  expect(heard).toContain('explosion');
  expect(heard).not.toContain('over');
  // The low-crew alarm compares with the last frame, which was another world's.
  expect(
    await page.evaluate(() => (window as unknown as Listening).fresh),
    "the replay's world, then the result's",
  ).toBe(2);
});
