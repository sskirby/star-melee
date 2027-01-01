// What several of the renderer's browser tests need.
import type { Page } from '@playwright/test';
import type { CentralBodyKind } from '../../src/config/types.ts';

/** What the page logs as an error from now on. (A shader that fails to compile is only a console error in three.js.) */
export function consoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  return errors;
}

/** Draw the game as it is, a frame later. Frames go on being drawn. */
export const drawAFrame = (page: Page): Promise<void> =>
  page.evaluate(() => {
    window.starMelee.setRendering(true);
    window.starMelee.tick(1 / 60);
  });

/** Wait for the pictures that the renderer has asked the workers for. */
export const picturesArrive = async (page: Page): Promise<void> => {
  await page.waitForFunction(() => window.starMelee.renderer.texturesPending === 0, null, { timeout: 40_000 });
};

/** Start a match that has this in the middle (the first seed under 500 that does). */
export const startMatchAround = (page: Page, kind: CentralBodyKind): Promise<void> =>
  page.evaluate((kind) => {
    const k = window.starMelee;
    for (let seed = 1; seed < 500; seed++) {
      k.startMatch({ ships: ['red_marlin', 'tomb_scythe'], humans: [true, true], seed });
      if (k.world!.theme.centralBody.kind === kind) break;
    }
  }, kind);
