// The sun's glow on a graphics card that is strict about the maths. GLSL leaves a power of
// a negative number undefined: software GL gives a harmless number, but a card may give none at all (NaN), and the bloom
// spreads one such pixel over the whole picture, which goes black for that frame. Software GL doesn't go black for a NaN, so
// here such a power comes out glaring instead.
import type { Page } from '@playwright/test';
import { test, expect, openGame, noReflections } from '../support/fixtures.ts';
import { startMatchAround } from './render.set-up.ts';
import type { Camera, Mesh, ShaderMaterial } from 'three';

test.use({ viewport: { width: 320, height: 200 } });

/**
 * From the next load: the corona's shader gives a glaring number where it raises a negative one to a power, and the page's
 * `data-strict-corona` says that it was drawn like that.
 */
const glareAtAPowerOfANegative = (page: Page) =>
  page.addInitScript(() => {
    const send = WebGL2RenderingContext.prototype.shaderSource;
    WebGL2RenderingContext.prototype.shaderSource = function (shader, source) {
      const own = 'void shaded()',
        [head, main] = source.split(own),
        falls = 'pow(1.0 - out_,'; // (its own code: src/render/fx/reveal.ts)
      if (!main?.includes(falls)) {
        send.call(this, shader, source);
        return;
      }
      document.documentElement.dataset.strictCorona = 'yes';
      send.call(
        this,
        shader,
        `${head}
        float strictPow(float x, float y) { return x < 0.0 ? 1000.0 : pow(x, y); }
        ${own}${main.replace(falls, falls.replace('pow', 'strictPow'))}`,
      );
    };
  });

/** How bright the picture of a sun with a ship on each side is: as it is (`before`), `without` its corona, and `after` the
 * corona's whole rim is put a hair past where it fades to nothing. `strict`: whether it was drawn with the strict power. */
const brightnessOfASun = (page: Page) =>
  page.evaluate(async () => {
    const k = window.starMelee,
      r = k.renderer,
      gl = r.gl.getContext();
    k.world!.ships.forEach((s, i) => {
      s.x = i ? 330 : -330;
      s.y = 60;
      s.vx = s.vy = 0;
    }); // the sun is between them
    k.setRendering(true);
    window.unpainted(() => k.tick(1 / 60));
    const corona = r.centralBody!.look!.obj.children[0] as Mesh<never, ShaderMaterial>;
    let drawn = false;
    corona.onAfterRender = () => {
      drawn = true;
    };
    while (!drawn) {
      window.unpainted(() => k.tick(1 / 240));
      await new Promise((f) => setTimeout(f, 20));
    } // (its shader may still be building)
    const { drawingBufferWidth: w, drawingBufferHeight: h } = gl,
      px = new Uint8Array(w * h * 4);
    const mean = () => {
      k.tick(1 / 240);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return px.reduce((sum, v, i) => (i % 4 === 3 ? sum : sum + v), 0) / (w * h * 3);
    };
    const before = mean();
    corona.visible = false;
    const without = mean();
    corona.visible = true;
    // Rounding would put a pixel at the rim a hair past it, too rarely to wait for. This puts the whole rim past it.
    corona.material.uniforms.inner.value = 1.01;
    return { before, without, after: mean(), strict: document.documentElement.dataset.strictCorona };
  });

test("a sun's glow cannot black out the screen where it fades to nothing", async ({ page }) => {
  await glareAtAPowerOfANegative(page);
  await noReflections(page);
  await openGame(page);
  await startMatchAround(page, 'star');
  const brightness = await brightnessOfASun(page);
  expect(brightness.strict, 'the corona was drawn with the strict power').toBe('yes');
  expect(brightness.before, 'and it shows').toBeGreaterThan(brightness.without + 0.5);
  expect(brightness.after, 'no power of a negative number').toBeLessThan(brightness.without + 1);
});

/** For a sun's glow, a black hole's disc and a gravity well, each alone over the whole screen: how much the rows either side of
 * the `middle` differ on the left, and how much the ones just `above` them do. */
const stepsAtTheMiddle = (page: Page) =>
  page.evaluate(async () => {
    const k = window.starMelee,
      r = k.renderer,
      gl = r.gl.getContext();
    const { drawingBufferWidth: w, drawingBufferHeight: h } = gl,
      px = new Uint8Array(w * h * 4);
    /** How much the rows either side of the middle differ on the left, and how much the ones just above them do. */
    const seam = async (part: Mesh<never, ShaderMaterial>) => {
      const Flat = Object.getPrototypeOf(r.camera.constructor) as new () => Camera; // (one that changes nothing: the picture fills the screen)
      const alone = new (part.constructor as new (...of: unknown[]) => Mesh)(part.geometry, part.material),
        ahead = new Flat();
      let drawn = false;
      alone.onAfterRender = () => {
        drawn = true;
      };
      const draw = () => {
        r.gl.setRenderTarget(null);
        r.gl.clear();
        r.gl.render(alone as never, ahead);
      };
      for (draw(); !drawn; draw()) await new Promise((f) => setTimeout(f, 20)); // (its shader may still be building)
      const step = (y: number) => {
        let sum = 0;
        for (let x = 0; x < w * 0.3; x++)
          for (let c = 0; c < 3; c++) sum += Math.abs(px[(y * w + x) * 4 + c] - px[((y + 1) * w + x) * 4 + c]);
        return sum;
      };
      let middle = 0,
        above = 0;
      for (const time of [0, 5, 10, 15]) {
        part.material.uniforms.time.value = time;
        draw();
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        middle += step(h / 2 - 1);
        above += step(h / 2 + 1);
      }
      return { middle, above };
    };
    const start = (kind: string) => {
      for (let seed = 1; seed < 500; seed++) {
        k.startMatch({ ships: ['red_marlin', 'tomb_scythe'], humans: [true, true], seed });
        if (k.world!.theme.centralBody.kind === kind) break;
      }
      k.setRendering(true);
      window.unpainted(() => k.tick(1 / 60));
      k.setRendering(false);
      return r.centralBody!.look!.obj.children[0];
    };
    /** A gravity well appears and is drawn for half a second. */
    const openAWell = () => {
      const world = k.world!,
        [owner] = world.ships;
      world.add(world.wells, {
        id: world.nextId++,
        kind: 'well',
        owner,
        r: 0,
        x: 0,
        y: 900,
        vx: 0,
        vy: 0,
        GM: 0,
        radius: 300,
        softening: 40,
        t: 5,
        duration: 5,
        color: '#b080ff',
        alive: true,
      });
      k.setRendering(true);
      window.unpainted(() => {
        for (let i = 0; i < 30; i++) k.tick(1 / 60);
      });
      k.setRendering(false);
    };
    /** The part of the scene that draws the well. */
    const wellShader = () => {
      let well: unknown;
      r.scene.traverse((o) => {
        const u = (o as Mesh<never, ShaderMaterial>).material?.uniforms;
        if (u?.horizon && u.fade && u.color) well = o;
      });
      return well;
    };
    const sun = await seam(start('star') as never),
      hole = await seam(start('blackHole').children[1] as never);
    openAWell();
    return { sun, hole, well: await seam(wellShader() as never) };
  });

test("no sun's glow, black hole's disc or gravity well has a seam to its left, where the angle round it starts again", async ({
  page,
}) => {
  await noReflections(page);
  await openGame(page);
  const seams = await stepsAtTheMiddle(page);
  for (const [what, { middle, above }] of Object.entries(seams)) {
    expect(above, `${what} is drawn`).toBeGreaterThan(0);
    expect(middle, what).toBeLessThan(above * 1.5);
  }
});
