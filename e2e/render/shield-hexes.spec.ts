// The hexes on a shield's bubble, as pixels: a big one far from the middle of the screen is seen partly from its side.
import type { Page } from '@playwright/test';
import { test, expect, openGame, noReflections } from '../support/fixtures.ts';
import type { Mesh, ShaderMaterial } from 'three';

test.use({ viewport: { width: 320, height: 200 } });

/** A shield's bubble alone, from above and from each side: how much its picture changes from one pixel to the next, `across` and
 * `up`, which is alike where the hexes are regular. */
const hexShapes = (page: Page) =>
  page.evaluate(async () => {
    const k = window.starMelee,
      r = k.renderer,
      { gl } = r;
    /** The bubble of a ship's shield, once its shader has drawn it. */
    const drawnBubble = async () => {
      k.startMatch({ ships: ['tomb_scythe', 'tomb_scythe'], humans: [true, true], seed: 1 });
      k.world!.ships[0].shield = 5;
      k.setRendering(true);
      window.unpainted(() => k.tick(1 / 60));
      const bubble = r.abilityFx.auras.get(k.world!.ships[0].id)!.layers.get('shield')!;
      let drawn = false;
      bubble.obj.onAfterRender = () => {
        drawn = true;
      };
      while (!drawn) {
        window.unpainted(() => k.tick(1 / 240));
        await new Promise((f) => setTimeout(f, 20));
      } // (its shader may still be building)
      return bubble;
    };
    const size = 160;
    /** The bubble alone, 1.4 in radius, at full strength and still, with a camera for close by. */
    const alone = ({ obj, mats }: Awaited<ReturnType<typeof drawnBubble>>) => {
      const ball = (obj as Mesh).clone() as Mesh,
        scene = r.scene.clone(false),
        camera = r.camera.clone();
      scene.background = scene.environment = null;
      scene.matrixWorldAutoUpdate = true; // (the game places its own itself)
      ball.position.set(0, 0, 0);
      ball.rotation.set(0, 0, 0);
      ball.scale.setScalar(1);
      scene.add(ball);
      const { uAlpha, uHit, uTime } = (mats[0] as ShaderMaterial).uniforms;
      uAlpha.value = 1;
      uHit.value = uTime.value = 0;
      Object.assign(camera, { fov: 20, aspect: 1, near: 0.1, far: 20 });
      camera.updateProjectionMatrix();
      return { scene, camera };
    };
    const { scene, camera } = alone(await drawnBubble()),
      context = gl.getContext(),
      px = new Uint8Array(size * size * 4);
    gl.setPixelRatio(1);
    gl.setSize(size, size, false);
    const from = (x: number, y: number, z: number) => {
      camera.position.set(x * 5, y * 5, z * 5);
      camera.up.set(0, z ? 1 : 0, z ? 0 : 1);
      camera.lookAt(0, 0, 0);
      gl.setRenderTarget(null);
      gl.clear();
      gl.render(scene, camera);
      context.readPixels(0, 0, size, size, context.RGBA, context.UNSIGNED_BYTE, px);
      // How much the picture changes from one pixel to the next, sideways and upwards: alike where hexes are regular.
      let across = 0,
        up = 0;
      const at = (col: number, row: number) => px[(row * size + col) * 4 + 1];
      for (let row = 40; row < 120; row++)
        for (let col = 40; col < 120; col++) {
          across += Math.abs(at(col + 1, row) - at(col, row));
          up += Math.abs(at(col, row + 1) - at(col, row));
        }
      return { across, up };
    };
    return {
      above: from(0, 0, 1),
      left: from(-1, 0, 0),
      right: from(1, 0, 0),
      front: from(0, -1, 0),
      back: from(0, 1, 0),
    };
  });

test('the hexes on a shield are as wide as they are high from every side, not only from above', async ({ page }) => {
  await noReflections(page);
  await openGame(page);
  const shapes = await hexShapes(page);
  for (const [side, { across, up }] of Object.entries(shapes)) {
    expect(across, `there are hexes from the ${side}`).toBeGreaterThan(5000);
    expect(up / across, `the hexes from the ${side}: ${JSON.stringify(shapes)}`).toBeGreaterThan(0.6);
    expect(up / across, `the hexes from the ${side}: ${JSON.stringify(shapes)}`).toBeLessThan(1.6);
  }
});
