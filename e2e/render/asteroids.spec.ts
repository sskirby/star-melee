// Asteroid looks in the real renderer (src/render/views/asteroid.ts).
import { test, expect, openGame, noPixels } from '../support/fixtures.ts';
import { plainPictures } from '../support/fakes/painter.ts';

test.use({ viewport: { width: 320, height: 200 } });
test.beforeEach(({ page }) => noPixels(page));

test('the pictures of every rock are on the GPU before a fight needs them, made after the sky', async ({ page }) => {
  await plainPictures(page);
  await page.addInitScript(() => {
    const w = window as Window & { jobs?: string[] },
      post = Worker.prototype.postMessage as (this: Worker, message: unknown) => void;
    w.jobs = [];
    Worker.prototype.postMessage = function (message: { job?: { kind: string } }) {
      if (message.job) w.jobs!.push(message.job.kind);
      post.call(this, message);
    };
  });
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(true);
    k.tick(1 / 60);
  });
  await page.waitForFunction(() => window.starMelee.renderer.texturesPending === 0, null, { timeout: 40_000 });
  const sent = await page.evaluate(() => {
    const { gl, rocks } = window.starMelee.renderer;
    return rocks!.flatMap((rock) =>
      [rock.map, rock.normal, rock.finish, rock.heat].map(
        (t) => (gl.properties.get(t) as { __version?: number }).__version === t.version,
      ),
    );
  });
  expect(sent.length).toBe(36);
  expect(sent.every(Boolean)).toBe(true);
  // The sky and the central body are what the menu shows first, so the workers get those before the rocks.
  const jobs = await page.evaluate(() => (window as Window & { jobs?: string[] }).jobs!);
  expect(jobs.filter((kind) => kind === 'rock').length).toBe(9);
  expect(jobs.indexOf('rock')).toBeGreaterThan(jobs.lastIndexOf('sky'));
  expect(jobs.lastIndexOf('sky')).toBeGreaterThan(-1);
});
