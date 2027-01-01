// Watching the last fight again from the result screen (src/replay/replay.ts).
import { test, expect, openGame } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';

test.use({ viewport: { width: 1400, height: 900 } });

/** Plays frames of 1/60 s, undrawn, until `done` (a function of the game, in the page) or as many as `most`. Returns how many. */
const play = (page: Page, most: number, done = 'false') =>
  page.evaluate(
    ([most, done]) => {
      const k = window.starMelee;
      k.setRendering(false);
      const stop = new Function('k', `return ${done}`) as (g: typeof k) => boolean;
      let n = 0;
      while (n < most && !stop(k)) {
        k.tick(1 / 60);
        n++;
      }
      return n;
    },
    [most, done] as const,
  );
const press = async (page: Page, key: string) => {
  await page.keyboard.press(key);
  await play(page, 1);
};
const time = (page: Page) => page.evaluate(() => window.starMelee.world!.time);
const crews = (page: Page) => page.evaluate(() => window.starMelee.world!.ships.map((s) => s.crew));
const result = (page: Page) => page.locator('#over');
const bar = (page: Page) => page.locator('#replay');

/** Two people fight, player 1 with keys held, until the result shows. Returns how long it took. */
async function fight(page: Page): Promise<number> {
  await page.evaluate(() =>
    window.starMelee.startMatch({
      ships: ['talon_interceptor', 'bastion_carrier'],
      humans: [true, false],
      skills: ['normal', 'hard'],
      seed: 5,
    }),
  );
  await page.keyboard.down('KeyF');
  await page.keyboard.down('KeyA');
  await play(page, 40);
  await page.keyboard.up('KeyA');
  await play(page, 60 * 300, "k.state === 'over'");
  await page.keyboard.up('KeyF');
  await expect(result(page)).toBeVisible();
  return time(page);
}

test('the result screen plays the last seconds again, and comes back as it was', async ({ page }) => {
  await openGame(page);
  const length = await fight(page);
  const shown = await result(page).innerText(),
    before = await crews(page);
  const { replaySeconds, endDelay } = (await page.evaluate(() => window.starMelee.config.game.match)) as {
    replaySeconds: number;
    endDelay: number;
  };
  expect(length).toBeGreaterThan(replaySeconds + endDelay + 1);

  await page.getByRole('button', { name: 'Watch replay' }).click();
  await play(page, 200, 'k.world === k.rewatch.replay?.world');
  await expect(bar(page)).toBeVisible();
  await expect(result(page)).toBeHidden();
  expect(Math.abs(length - (await time(page)) - replaySeconds - endDelay)).toBeLessThan(0.05);

  // Enter is no rematch here. Space stops it, and H halves its speed.
  await press(page, 'Enter');
  await press(page, 'Space');
  const at = await time(page);
  await play(page, 30);
  expect(await time(page)).toBe(at);
  await press(page, 'KeyH');
  await expect(page.locator('#btn-replay-slow')).toHaveAttribute('aria-pressed', 'true');
  await press(page, 'Space');
  await play(page, 60);
  expect((await time(page)) - at).toBeCloseTo(0.5, 1);

  // A clicked button leaves Space to pause.
  await page.locator('#btn-replay-slow').click();
  await press(page, 'Space');
  await expect(page.locator('#btn-replay-pause')).toHaveText(/Play/);
  await press(page, 'Space');

  // The replay's own ending has the crew of the real one. Then the result screen is back.
  await page.evaluate(() => {
    const k = window.starMelee,
      { world } = k.rewatch.replay!;
    world.onEvent = (ev, w) => {
      if (ev.type === 'over') document.title = JSON.stringify([w.winner, w.ships.map((s) => s.crew)]);
    };
  });
  await play(page, 60 * 20, '!k.rewatch.replay');
  expect(JSON.parse(await page.title())).toEqual([await page.evaluate(() => window.starMelee.world!.winner), before]);
  await expect(bar(page)).toBeHidden();
  expect(await result(page).innerText()).toBe(shown);
  expect(await crews(page)).toEqual(before);
});

/** Where on the page a share of the way along the timeline is. The thumb's middle stops half its width short of the ends. */
async function onTimeline(page: Page, share: number) {
  const box = (await page.locator('#replay-timeline').boundingBox())!;
  return [box.x + 8 + share * (box.width - 16), box.y + box.height / 2] as const;
}
const position = (page: Page) =>
  page.evaluate(() => {
    const t = document.querySelector<HTMLInputElement>('#replay-timeline')!;
    return Number(t.value) / Number(t.max);
  });

test('the timeline shows the moment, and dragging it goes there, back or on, as in a video', async ({ page }) => {
  await openGame(page);
  const length = await fight(page);
  await page.locator('#btn-replay').click();
  await play(page, 200, 'k.world === k.rewatch.replay?.world');
  await play(page, 60);
  expect(await position(page)).toBeCloseTo((await time(page)) / length, 2);
  const shown = await page.locator('#replay-time').innerText();
  const [min, sec] = shown.split(':').map(Number);
  expect(min * 60 + sec).toBe(Math.floor(await time(page)));

  // Held, it stands still where it is dragged to; let go, anywhere, it plays on from there.
  await page.mouse.move(...(await onTimeline(page, await position(page))));
  await page.mouse.down();
  for (const share of [0.5, 0.2]) {
    await page.mouse.move(...(await onTimeline(page, share)), { steps: 5 });
    await play(page, 30);
    expect((await time(page)) / length).toBeCloseTo(share, 1);
    expect(await position(page)).toBeCloseTo((await time(page)) / length, 2);
  }
  // The sounds from before were thrown away once, not on every move: that takes too long.
  const made = await page.evaluate(() => {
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
  expect(made).toEqual([true, true, 0]);
  const at = await time(page);
  await play(page, 30);
  expect(await time(page)).toBe(at);
  await page.mouse.move(700, 300);
  await page.mouse.up();
  const from = await time(page);
  await play(page, 60);
  expect((await time(page)) - from).toBeGreaterThan(0.9);
  // The keys are the replay's again.
  await press(page, 'Space');
  await expect(page.locator('#btn-replay-pause')).toHaveText(/Play/);

  // Paused, it stays paused through a click elsewhere on it.
  await page.mouse.click(...(await onTimeline(page, 0.7)));
  await play(page, 30);
  expect((await time(page)) / length).toBeCloseTo(0.7, 1);
  await expect(page.locator('#btn-replay-pause')).toHaveText(/Play/);

  // At the very end it waits, and can be taken back. Playing on from there leads to the result.
  await press(page, 'Space');
  await page.mouse.move(...(await onTimeline(page, 0.7)));
  await page.mouse.down();
  await page.mouse.move(...(await onTimeline(page, 1.2)));
  await play(page, 5);
  await page.mouse.up();
  await play(page, 30);
  expect(await position(page)).toBe(1);
  await expect(page.locator('#btn-replay-pause')).toHaveText(/Play/);
  await press(page, 'Space');
  await play(page, 2);
  await expect(result(page)).toBeVisible();
});

test('Space in the middle of a drag, or the other mouse button, leaves the hold as it is', async ({ page }) => {
  await openGame(page);
  await fight(page);
  await page.locator('#btn-replay').click();
  await play(page, 200, 'k.world === k.rewatch.replay?.world');
  const moves = async () => {
    const from = await time(page);
    await play(page, 30);
    return (await time(page)) !== from;
  };
  const here = await onTimeline(page, 0.4);
  await page.mouse.move(...here);
  await page.mouse.down({ button: 'right' });
  expect(await moves(), 'the right button holds nothing').toBe(true);
  await page.mouse.up({ button: 'right' });
  await page.mouse.down();
  await play(page, 2);
  await press(page, 'Space');
  await press(page, 'Space');
  expect(await moves(), 'still held').toBe(false);
  // Its spoken value keeps up, held or not.
  await page.mouse.up();
  await play(page, 150);
  const spoken = await page.locator('#replay-timeline').getAttribute('aria-valuetext');
  expect(spoken?.split(' of ')[0]).toBe(await page.locator('#replay-time').innerText());
  // Another window taking over mid-drag lets go of it, and pauses.
  await page.mouse.down();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  expect(
    await page.evaluate(() => [window.starMelee.rewatch.replay!.held, window.starMelee.rewatch.replay!.paused]),
  ).toEqual([false, true]);
  await page.mouse.up();
});

test('a second finger on the timeline does not let go of it for the first', async ({ page }) => {
  await openGame(page);
  await fight(page);
  await page.locator('#btn-replay').click();
  await play(page, 200, 'k.world === k.rewatch.replay?.world');
  const held = await page.locator('#replay-timeline').evaluate((el) => {
    const send = (type: string, pointerId: number) => {
      el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId, pointerType: 'touch' }));
      return window.starMelee.rewatch.replay!.held;
    };
    return [send('pointerdown', 1), send('pointerdown', 2), send('pointerup', 2), send('pointerup', 1)];
  });
  expect(held).toEqual([true, true, true, false]);
});

test('the timeline moves by keys, and focusing it does not stop the replay', async ({ page }) => {
  await openGame(page);
  await fight(page);
  await page.locator('#btn-replay').click();
  await play(page, 200, 'k.world === k.rewatch.replay?.world');
  await page.locator('#replay-timeline').focus();
  const before = await time(page);
  await play(page, 30);
  expect((await time(page)) - before, 'the focus alone does not hold it').toBeGreaterThan(0.4);
  await page.keyboard.press('Home');
  await play(page, 1);
  expect(await time(page)).toBeLessThan(0.1);
  await page.keyboard.press('End');
  await play(page, 200, 'k.rewatch.replay?.ready');
  await play(page, 5);
  await expect(page.locator('#btn-replay-pause')).toHaveText(/Play/);
  expect(await position(page)).toBe(1);
});

test("a paused replay holds the picture still, its sounds are the fight's without the end of the match, and no shake is carried over", async ({
  page,
}) => {
  await openGame(page);
  await fight(page);
  await page.evaluate(() => {
    const k = window.starMelee,
      w = window as unknown as { heard: string[]; moved: number[]; fresh: number };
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
  await page.locator('#btn-replay').click();
  await play(page, 200, 'k.world === k.rewatch.replay?.world');
  expect(await page.evaluate(() => window.starMelee.renderer.shake)).toBe(0);
  const moved = () =>
    page.evaluate(() => {
      const k = window.starMelee,
        w = window as unknown as { moved: number[] };
      w.moved = [];
      k.setRendering(true);
      k.tick(1 / 60);
      k.setRendering(false);
      return w.moved[0] * 60;
    });
  expect(await moved()).toBeCloseTo(1);
  await press(page, 'KeyH');
  expect(await moved()).toBeCloseTo(0.5);
  await press(page, 'Space');
  expect(await moved()).toBe(0);
  await press(page, 'Space');
  await play(page, 60 * 40, '!k.rewatch.replay');
  const heard = await page.evaluate(() => (window as unknown as { heard: string[] }).heard);
  expect(heard).toContain('explosion');
  expect(heard).not.toContain('over');
  // The low-crew alarm compares with the last frame, which was another world's.
  expect(
    await page.evaluate(() => (window as unknown as { fresh: number }).fresh),
    "the replay's world, then the result's",
  ).toBe(2);
});
