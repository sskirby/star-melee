// The blades of the knife missiles in the real renderer: how brightly they catch the light.
import type { Page } from '@playwright/test';
import { test, expect, openGame } from '../support/fixtures.ts';
import { plainPictures } from '../support/fakes/painter.ts';
import type { Mesh, MeshStandardMaterial } from 'three';

// (Small, as software GL pays per pixel, and wide, as the light meets a blade at another angle in each part of the screen.)
test.use({ viewport: { width: 440, height: 200 } });

/** Fill the screen with the blades of a knife missile, each turned another way, and say how bright they are, as the bloom sees
 * them: how many pixels are `lit`, the `middling` and the `brightest` of those, and the bloom's `threshold`. */
const lightOfAScreenOfBlades = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer,
      { scene, camera, gl, view } = r;
    /** A blade that a ship has just thrown, drawn once. */
    const thrownBlade = () => {
      k.startMatch({ ships: ['polite_disagreement', 'bastion_carrier'], humans: [true, true], seed: 5 });
      const w = k.world!,
        [ship] = w.ships;
      w.useAbility(ship, 'primary');
      k.setRendering(true);
      r.prepare(); // (what is mirrored in the blades is painted here)
      window.unpainted(() => k.tick(1 / 60));
      const parts: Mesh[] = [];
      r.views.get(w.projectiles[0].id)!.obj.traverse((o) => {
        if ('material' in o) parts.push(o as Mesh);
      });
      return parts.find((m) => (m.material as MeshStandardMaterial).isMeshStandardMaterial)!;
    };
    /** Nothing but copies of it, all over the screen and each turned another way. */
    const fillTheScreenWith = (blade: Mesh) => {
      for (const o of scene.children) if (!('isLight' in o)) o.visible = false;
      const across = 29,
        down = 19,
        width = view.h * camera.aspect;
      for (let i = 0; i < across * down; i++) {
        const copy = blade.clone();
        copy.position.set(
          view.x + (((i % across) + 0.5) / across - 0.5) * width,
          view.y + ((Math.floor(i / across) + 0.5) / down - 0.5) * view.h,
          0,
        );
        copy.scale.setScalar(view.h / down / 3);
        copy.rotation.z = i * 2.4;
        scene.add(copy);
      }
      scene.updateMatrixWorld(true);
    };
    /** How bright each lit pixel is, dimmest first, as the bloom sees them: before the picture is toned down for the screen. */
    const lightsAsTheBloomSees = () => {
      gl.toneMapping = 0;
      gl.setRenderTarget(null);
      gl.setClearColor(0, 1);
      gl.clear();
      gl.render(scene, camera);
      const c = gl.getContext(),
        px = new Uint8Array(c.drawingBufferWidth * c.drawingBufferHeight * 4);
      c.readPixels(0, 0, c.drawingBufferWidth, c.drawingBufferHeight, c.RGBA, c.UNSIGNED_BYTE, px);
      const linear = (byte: number) => ((byte / 255 + 0.055) / 1.055) ** 2.4;
      const lights: number[] = [];
      for (let i = 0; i < px.length; i += 4) {
        const light = 0.2126 * linear(px[i]) + 0.7152 * linear(px[i + 1]) + 0.0722 * linear(px[i + 2]);
        if (light > 0.02) lights.push(light);
      }
      return lights.sort((a, b) => a - b);
    };
    fillTheScreenWith(thrownBlade());
    const lights = lightsAsTheBloomSees();
    return {
      lit: lights.length,
      middling: lights[lights.length >> 1],
      brightest: lights.at(-1)!,
      threshold: k.config.game.render.bloom.threshold,
    };
  });

test('a knife missile is of grey steel that never shines so brightly that it glows, wherever it is and whichever way it points', async ({
  page,
}) => {
  await plainPictures(page);
  await openGame(page, { query: '?quality=low' });
  const { lit, middling, brightest, threshold } = await lightOfAScreenOfBlades(page);
  expect(lit, 'the blades are there').toBeGreaterThan(5000);
  expect(middling, 'grey where it does not catch the sun').toBeLessThan(0.25);
  expect(brightest, 'still catches the light').toBeGreaterThan(0.4);
  expect(brightest).toBeLessThan(threshold);
});
