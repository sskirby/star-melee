// Planets in the real renderer: their pictures arrive from the workers, their shaders
// compile, and rings go round the planet but never over a ship.
import type { Page } from '@playwright/test';
import { test, expect, openGame, noReflections } from '../support/fixtures.ts';
import { consoleErrors, picturesArrive } from './render.set-up.ts';

// (Small: software GL pays per pixel.)
test.use({ viewport: { width: 320, height: 200 } });

/** Begin a match by a gas planet with rings, and note in `window.sizes` the size of every picture that the planet is given.
 * Returns whether the planet is shown yet. */
const beginByARingedPlanet = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      variety = k.config.game.variety!;
    variety.centralBodyTypes = variety
      .centralBodyTypes!.filter((t) => t.type === 'gas')
      .map((t) => ({ ...t, rings: 1 }));
    k.startMatch({ ships: ['bastion_carrier', 'tomb_scythe'], humans: [true, true], seed: 3 });
    k.world!.asteroids.length = 0;
    k.setRendering(true);
    window.unpainted(() => k.tick(1 / 60));
    // Note the size of every picture the planet is given.
    const planet = k.renderer.centralBody!.planet!,
      { surface } = planet.spin.material.uniforms,
      w = window as Window & { sizes?: number[] };
    const sizes: number[] = (w.sizes = []);
    let now = surface.value;
    Object.defineProperty(surface, 'value', {
      get: () => now,
      set: (t) => {
        now = t;
        if (t) sizes.push(t.image[0].image.width);
      },
    });
    return planet.obj.visible;
  });

/** The sizes of the pictures that the planet has been given, and whether it is shown. */
const planetPictures = (page: Page) =>
  page.evaluate(() => ({
    sizes: (window as Window & { sizes?: number[] }).sizes,
    shown: window.starMelee.renderer.centralBody!.planet!.obj.visible,
  }));

/** How much taking the rings away changes the middle of the screen: where they cross the planet (`across`), `beside` it, and
 * there with a `ship` on the spot. And the `order` in which rings and sparks are drawn. */
const whatTheRingsChange = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer,
      { x, y, r: radius } = k.world!.centralBody,
      [ship, other] = k.world!.ships;
    const spin = r.centralBody!.planet!.spin,
      tilt = spin.parent!,
      ring = tilt.children.find((o) => o !== spin)!;
    // Where a spot on the rings, 1.76 planet radii out (clear of the gaps), stands: 0 degrees is the near side, 90 to the planet's left.
    const spot = (degrees: number) => {
      const a = (degrees * Math.PI) / 180,
        { x, y } = tilt.localToWorld(
          spin.position
            .clone()
            .set(-Math.sin(a), 0, Math.cos(a))
            .multiplyScalar(1.76 * radius),
        );
      return { x, y };
    };
    r.updateCamera = () => {};
    Object.assign(other, { x: x + 1500, y });
    const middle = (at: { x: number; y: number }, ringed: boolean) => {
      Object.assign(r.view, { ...at, h: 200 });
      ring.visible = ringed;
      spin.material.uniforms.ringed.value = ringed ? 1 : 0;
      k.tick(0);
      const gl = r.gl.getContext(),
        px = new Uint8Array(4);
      gl.readPixels(gl.drawingBufferWidth / 2, gl.drawingBufferHeight / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return [...px];
    };
    const apart = (at: { x: number; y: number }, shipAt: { x: number; y: number }) => {
      Object.assign(ship, { ...shipAt, vx: 0, vy: 0 });
      const a = middle(at, true),
        b = middle(at, false);
      return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
    };
    const away = { x: x - 1500, y },
      across = spot(0),
      beside = spot(75);
    const seen = { across: apart(across, away), beside: apart(beside, away), ship: apart(beside, beside) };
    // Smoke, sparks and glows keep no depth to hide the rings with, so they have to be drawn after them.
    const firstDrawnAt = (place: { x: number; y: number }) => {
      const order: string[] = [];
      r.spawnParticles(place.x, place.y, 5, '#ffffff', 0, 9);
      ring.onBeforeRender = () => {
        order.push('rings');
      };
      r.particles.onBeforeRender = () => {
        order.push('sparks');
      };
      middle(place, true);
      return order.slice(0, 2);
    };
    return { ...seen, order: firstDrawnAt(beside) };
  });

test('a ringed planet is sketched, then painted in full, and its rings pass under the ships', async ({ page }) => {
  const errors = consoleErrors(page);
  await noReflections(page);
  await openGame(page, { query: '?quality=low' });
  const before = await beginByARingedPlanet(page);
  expect(before, 'nothing to show yet').toBe(false);
  await picturesArrive(page);
  expect(await planetPictures(page)).toEqual({ sizes: [64, 256], shown: true });

  const changed = await whatTheRingsChange(page);
  expect(changed.across, 'the rings cross in front of the planet').toBeGreaterThan(20);
  expect(changed.beside, 'and go on beside it').toBeGreaterThan(20);
  expect(changed.ship, 'a ship there covers them').toBeLessThanOrEqual(3);
  expect(changed.order).toEqual(['rings', 'sparks']);
  expect(errors).toEqual([]);
});
