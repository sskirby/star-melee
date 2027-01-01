// The game on its own clock, as players have it (live/as-a-player.ts). The other browser tests step it by hand.
import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixtures.ts';
import { playAsAPlayer } from '../../live/as-a-player.ts';

// (Small, as software GL pays per pixel. With motion, as most players have it.)
test.use({ viewport: { width: 640, height: 400 }, contextOptions: { reducedMotion: 'no-preference' } });

test('the game starts by itself, with sound, and a fight can be flown', async ({ page }) => {
  await playAsAPlayer(page, '/?quality=low');
});

/**
 * The fault that #445 mended, back again: only a frame that began before the game last looked at the clock loses the camera.
 */
const loseTheCameraInAnEarlyFrame = (page: Page) =>
  page.addInitScript(() => {
    // Without the check's own doing, no frame here begins before the game looked at the clock.
    const { requestAnimationFrame } = window;
    window.requestAnimationFrame = (run) => requestAnimationFrame(() => run(performance.now()));
    let game: Window['starMelee'];
    Object.defineProperty(window, 'starMelee', {
      configurable: true,
      get: () => game,
      set: (g: Window['starMelee']) => {
        game = g;
        const { frame } = g;
        g.frame = (at) => {
          if (at < g.last)
            g.renderer.updateCamera = () => {
              g.renderer.view.x = NaN;
            };
          frame.call(g, at);
        };
      },
    });
  });

test('a game whose first frame loses the camera fails that check, every time', async ({ page }) => {
  await loseTheCameraInAnEarlyFrame(page);
  await expect(playAsAPlayer(page, '/?quality=low')).rejects.toThrow(/the camera is lost at NaN, .* before the menu/);
});
