// The sound board in a browser: that its buttons, its search and its bar of music do what they say. Which sounds a search finds, and when each plays, is tested in unit/src/pages/tools/.
import { test, expect, openGame, savedBeforeLoad } from '../support/fixtures.ts';
import type { Locator, Page } from '@playwright/test';

test('the sound board compares with the default only a sound of the game that a tweak changes', async ({ page }) => {
  await savedBeforeLoad(page, {
    'config/sound.json': {
      sounds: { blaster: { volume: 0.2 }, mine_own: { layers: [{ wave: 'sine', freq: 440, duration: 0.1 }] } },
    },
  });
  await page.goto('tools/sound-board.html');
  const compare = (name: string) =>
    page.locator(`.card[data-name="${name}"] button`, { hasText: 'Compare with default' });
  await expect(compare('blaster')).toHaveCount(1);
  await expect(page.locator('.card[data-name="mine_own"]')).toHaveCount(1);
  await expect(compare('mine_own')).toHaveCount(0);
  await expect(compare('railgun')).toHaveCount(0);
});

test('the sound board says when each sound plays', async ({ page }) => {
  await page.goto('tools/sound-board.html');
  await expect(page.locator('.card[data-name="shellThump"] .when')).toHaveText(
    "Fired: the Chrome Raider's Blast Shells.",
  );
});

test('a sound of the sound board plays on by itself when its button is pressed during Play all', async ({ page }) => {
  await page.goto('tools/sound-board.html');
  const playing = page.locator('.card.playing');
  await page.getByRole('button', { name: 'Play all' }).click();
  await expect(playing).toHaveCount(1);
  const card = page.locator('.card[data-name="shellThump"]');
  await card.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(playing).toHaveAttribute('data-name', 'shellThump');
  await expect(playing).toHaveCount(0);
  await page.waitForTimeout(400); // lint-ok sleep: the next sound of Play all
  await expect(playing).toHaveCount(0);
});

test('a player goes from the settings to the sound board, plays its music under a sound, and goes back', async ({
  page,
}) => {
  await openGame(page);
  await page.click('#btn-settings');
  await page.click('#sound-board-link');
  const music = page.locator('#music .card[data-name="voyage"]'),
    sound = page.locator('.card[data-name="shellThump"]'),
    playing = page.locator('.card.playing');
  await music.getByRole('button', { name: 'Play' }).click();
  await expect(music.locator('.stats')).toHaveText(/^0:(?!00)\d\d \/ 0:51$/);
  await sound.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(playing).toHaveCount(2);
  await music.getByRole('button', { name: 'Stop' }).click();
  await expect(playing).toHaveCount(0);
  await page.getByRole('link', { name: 'Back to the game' }).click();
  await expect(page).toHaveURL('/');
});

test('the music of the sound board stays in view, and smaller, as the page is scrolled', async ({ page }) => {
  await page.goto('tools/sound-board.html');
  const bar = page.locator('#bar'),
    stop = page.locator('#music .card[data-name="stations"]').getByRole('button'),
    large = (await bar.boundingBox())!.height;
  await page.locator('#board .card').last().scrollIntoViewIfNeeded();
  await expect.poll(async () => (await bar.boundingBox())!.height).toBeLessThan(large / 1.8);
  await expect(page.locator('#music canvas').last()).toBeInViewport();
  await stop.click();
  await expect(stop).toHaveText('Stop');
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(async () => (await bar.boundingBox())!.height).toBe(large);
});

test('the search box of the sound board leaves the sounds it finds, in view', async ({ page }) => {
  await page.goto('tools/sound-board.html');
  const shown = page.locator('#board .card:visible');
  await page.locator('#board .card').last().scrollIntoViewIfNeeded();
  await page.fill('#search', 'ability.projectile');
  await expect(shown.first()).toHaveAttribute('data-name', 'blaster');
  await expect(shown.first().getByRole('button').first()).toBeInViewport();
  await page.fill('#search', 'campaign quest');
  await expect(shown).toHaveCount(1);
  await expect(shown).toHaveAttribute('data-name', 'questDone');
  await expect(page.locator('#status')).toContainText('1 of ');
  await page.fill('#search', '');
  await expect(page.locator('.card[data-name="blaster"]')).toBeVisible();
});

/** The sound board with this on top of the game's sounds. */
async function soundBoard(page: Page, tweak: object) {
  await savedBeforeLoad(page, { 'config/sound.json': tweak });
  await page.goto('tools/sound-board.html');
}

/** Presses a button of a sound's card, and gives what the card then says of how long and how loud it is. (How loud changes a little each time, by chance.) */
async function played(page: Page, name: string, button: string) {
  const card = page.locator(`.card[data-name="${name}"]`);
  await card.getByRole('button', { name: button, exact: true }).click();
  await expect(page.locator('.card.playing')).toHaveAttribute('data-name', name);
  const [, seconds, peak] = /^([\d.]+) s, peak ([\d.]+)$/.exec(await card.locator('.stats').innerText())!;
  return { seconds: Number(seconds), peak: Number(peak) };
}

const tone = (duration: number | 'time') => ({ layers: [{ wave: 'sine', freq: 440, duration }] });

test("the sound board's Compare button plays the game's own sound, and says so", async ({ page }) => {
  await soundBoard(page, { sounds: { blaster: tone(1.5) } });
  const mine = await played(page, 'blaster', 'Play');
  await expect(page.locator('.card.playing')).toHaveCount(0);
  const theirs = await played(page, 'blaster', 'Compare with default');
  expect(theirs.seconds).toBeLessThan(mine.seconds);
  await expect(page.locator('#status')).toHaveText('blaster: default');
});

test('the sound board charges for a second what lasts as long as the charge', async ({ page }) => {
  await soundBoard(page, { sounds: { charged: tone('time'), second: tone(1) } });
  const charged = await played(page, 'charged', 'Play');
  const second = await played(page, 'second', 'Play');
  expect(charged.seconds).toBe(second.seconds);
});

test("the sound board's sounds are heard at the master volume", async ({ page }) => {
  // What goes to the speakers passes a meter on its way.
  await page.addInitScript(() => {
    const speakers = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'destination')!;
    let meter: AnalyserNode | undefined;
    Object.defineProperty(AudioContext.prototype, 'destination', {
      get(this: AudioContext) {
        if (!meter) {
          meter = new AnalyserNode(this, { fftSize: 32768 });
          meter.connect(speakers.get!.call(this) as AudioNode);
        }
        return meter;
      },
    });
    Object.assign(window, {
      loudest: () => {
        const wave = new Float32Array(32768);
        meter!.getFloatTimeDomainData(wave);
        return Math.max(...wave);
      },
    });
  });
  // (As loud for seven seconds, however late the meter is read.)
  const long = { layers: [{ wave: 'sine', freq: 440, duration: 8, hold: 7 }] };
  await soundBoard(page, { masterVolume: 0.25, sounds: { long } });
  const { peak } = await played(page, 'long', 'Play');
  const heard = () => page.evaluate(() => (window as unknown as { loudest(): number }).loudest());
  await expect.poll(async () => (await heard()) / peak).toBeCloseTo(0.25, 1);
});

/** How far the first line under the bar is clear of it, in pixels. */
const clearOfBar = (page: Page) =>
  page.evaluate(
    () =>
      document.querySelector('#sounds h2')!.getBoundingClientRect().top -
      document.querySelector('#bar')!.getBoundingClientRect().bottom,
  );

/** What part of a canvas a wave covers. */
const waveOn = (canvas: Locator) =>
  canvas.evaluate((el: HTMLCanvasElement) => {
    if (!el.width) return 0;
    const { data } = el.getContext('2d')!.getImageData(0, 0, el.width, el.height);
    return data.filter((v, i) => i % 4 === 3 && v > 0).length / (el.width * el.height);
  });

test('the music of the sound board shows its waves before it is played', async ({ page }) => {
  await page.goto('tools/sound-board.html');
  for (const canvas of await page.locator('#music canvas').all())
    await expect.poll(() => waveOn(canvas)).toBeGreaterThan(0.1);
});

test('a sound that a search hides while it plays has its wave when it is shown again', async ({ page }) => {
  await page.goto('tools/sound-board.html');
  const card = page.locator('.card[data-name="shellThump"]');
  await page.fill('#search', 'shellThump');
  await page.getByRole('button', { name: 'Play all' }).click();
  await page.fill('#search', 'nothing like it');
  await expect(card.locator('.stats')).toContainText('peak');
  await page.fill('#search', '');
  await expect.poll(() => waveOn(card.locator('canvas'))).toBeGreaterThan(0);
});

test('Play all on the sound board plays only what the search found', async ({ page }) => {
  await page.goto('tools/sound-board.html');
  await page.fill('#search', 'shellThump');
  await page.getByRole('button', { name: 'Play all' }).click();
  await expect(page.locator('.card.playing')).toHaveAttribute('data-name', 'shellThump');
});

test('the sounds of the sound board make way when its status takes more lines', async ({ page }) => {
  await page.goto('tools/sound-board.html');
  await page.evaluate(() => (document.querySelector('#status')!.textContent = 'much to say '.repeat(50)));
  await expect.poll(() => clearOfBar(page)).toBeGreaterThanOrEqual(0);
});

test("with a piece of the player's own, every piece still has its wave in the small bar", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 650 });
  await soundBoard(page, { music: { menu: 'http://localhost/own.mp3' } });
  await page.evaluate(() => window.scrollTo(0, 500));
  await expect(page.locator('#bar')).toHaveAttribute('data-shrunk');
  const waves = page.locator('#music canvas');
  await expect(waves).toHaveCount(4);
  for (const wave of await waves.all()) expect((await wave.boundingBox())!.width).toBeGreaterThan(40);
});

test('a piece of music that comes at the second try has its wave, and no longer says that it failed', async ({
  page,
}) => {
  await page.route(/voyage.*\.mp3/, (route) => route.fulfill({ status: 404 }));
  await page.goto('tools/sound-board.html');
  const voyage = page.locator('#music .card[data-name="voyage"]');
  await expect(voyage).toContainText("It can't be played");
  await page.unroute(/voyage.*\.mp3/);
  await voyage.getByRole('button').click();
  await expect.poll(() => waveOn(voyage.locator('canvas'))).toBeGreaterThan(0.1);
  await voyage.getByRole('button').click();
  await expect(voyage.locator('.stats')).toHaveText('0:51');
});

test('what the sound board says of broken tweaks is there again after a search', async ({ page }) => {
  await soundBoard(page, { masterVolume: 'loud' });
  const status = page.locator('#status');
  await expect(status).toContainText('Your saved tweaks are left out');
  await page.fill('#search', 'ark');
  await expect(status).toContainText(' of ');
  await page.fill('#search', '');
  await expect(status).toContainText('Your saved tweaks are left out');
});

test('a search of the sound board still counts after going away and back', async ({ page }) => {
  await page.goto('tools/sound-board.html');
  await page.fill('#search', 'questDone');
  await page.getByRole('link', { name: 'Back to the game' }).click();
  await expect(page).toHaveURL('/');
  await page.goBack();
  await expect(page.locator('#search')).toHaveValue('questDone');
  await expect(page.locator('#board .card:visible')).toHaveCount(1);
});

test('a piece of music that did not come goes on saying so', async ({ page }) => {
  await page.route(/voyage.*\.mp3/, (route) => route.fulfill({ status: 404 }));
  await page.goto('tools/sound-board.html');
  const voyage = page.locator('#music .card[data-name="voyage"]');
  await expect(voyage).toContainText("It can't be played");
  await page.locator('#music .card[data-name="anthem"]').getByRole('button').click();
  await expect(page.locator('#music .card.playing')).toHaveCount(1);
  await expect(voyage).toContainText("It can't be played");
});

test.describe('with motion', () => {
  test.use({ contextOptions: { reducedMotion: 'no-preference' } });

  /** The sound board, scrolled down, in the middle of its bar's change (which then stands still). */
  async function midMorph(page: Page) {
    await page.goto('tools/sound-board.html');
    // (Once all of the music has come, the bar is measured again, which ends a morph.)
    for (const canvas of await page.locator('#music canvas').all())
      await expect.poll(() => waveOn(canvas)).toBeGreaterThan(0.1);
    await page.evaluate(async () => {
      window.scrollTo(0, 200);
      const bar = document.querySelector('#bar')!;
      while (!bar.getAnimations().length) await new Promise(requestAnimationFrame);
      for (const moving of bar.getAnimations({ subtree: true })) {
        moving.pause();
        moving.currentTime = 100;
      }
    });
  }

  const heightOf = async (page: Page) => (await page.locator('#bar').boundingBox())!.height;

  test('the bar of the sound board glides to its small size', async ({ page }) => {
    await page.goto('tools/sound-board.html');
    const large = await heightOf(page);
    await midMorph(page);
    const between = await heightOf(page);
    await page.evaluate(() => document.getAnimations().forEach((moving) => moving.finish()));
    const small = await heightOf(page);
    expect(between).toBeLessThan(large);
    expect(between).toBeGreaterThan(small);
  });

  test('a window that changes its size while the bar shrinks leaves the sounds clear of it', async ({ page }) => {
    await midMorph(page);
    await page.setViewportSize({ width: 1100, height: 700 });
    await expect.poll(() => page.evaluate(() => document.querySelector('#bar')!.getAnimations().length)).toBe(0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.locator('#bar h2')).toBeVisible();
    await page.evaluate(() => document.getAnimations().forEach((moving) => moving.finish()));
    expect(await clearOfBar(page)).toBeGreaterThanOrEqual(0);
  });
});
