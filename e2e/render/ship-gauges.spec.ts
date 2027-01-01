// Crew and energy gauges, thin arcs just outside each ship's player ring (src/render/views/ship.ts), as drawn. What they are told to show: integration/render/scene.test.ts.
import { test, expect, openGame, noPixels, noReflections } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';

// Small: these tests read a few pixels and draw calls, and software GL pays per pixel.
test.use({ viewport: { width: 640, height: 400 } });

/** Two ships sitting still near the middle of the arena, the camera on them, all ready to be drawn. */
async function startStill(page: Page): Promise<void> {
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 5 });
    k.setRendering(true);
    window.unpainted(() => k.tick(1 / 60));
    k.world!.ships.forEach((s, i) => {
      s.x = i ? 250 : -250;
      s.y = 200;
      s.vx = s.vy = 0;
      s.angle = (i ? 2 : -1) as typeof s.angle;
    });
    k.renderer.shake = 0;
    k.renderer.updateCamera(k.world, 'at once');
    window.unpainted(() => k.renderer.render(k.world, 0));
  });
}

/** The colour of each ship's gauge circle at six places round it (lower left, left, upper left, upper right, right, lower right):
 * with both gauges empty (`none`), full of `crew`, full of `energy`, with a little crew, and empty just after an ability was
 * `refused`. */
const gaugeColours = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer,
      w = k.world!;
    // Close enough that the thin gauges are more than a pixel wide.
    w.ships.forEach((s, i) => {
      s.x = i ? 110 : -110;
      s.y = 700;
    });
    w.time = 9; // the rings that close in on the ships at the start are gone
    Object.assign(r.view, { x: 0, y: 700, h: r.view.h / 2 });
    const canvas = r.gl.domElement,
      W = canvas.width,
      H = canvas.height,
      halfH = r.view.h / 2;
    const pad = document.createElement('canvas');
    pad.width = W;
    pad.height = H;
    const ctx = pad.getContext('2d', { willReadFrequently: true })!;
    // What colour the gauge circle of each ship has at these angles (degrees round from the bottom, clockwise on screen, so 90 is the left).
    const sample = (crew: number, energy: number, at: number[]) => {
      for (const s of w.ships) {
        s.crew = crew * s.cfg.crew;
        s.energy = energy * s.cfg.energy.max;
      }
      r.render(w, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(canvas, 0, 0); // read in the same task as the draw, before the browser clears it
      return w.ships.map((s) => {
        const spot = gaugeSpot(s);
        return at.map((deg) => brightestAt(spot, deg));
      });
    };
    /** Where a ship's gauge circle is on the screen. */
    const gaugeSpot = (s: (typeof w.ships)[number]) => {
      const mesh = r.shipView(s.id)!.model.gauges!.mesh;
      const { innerRadius, outerRadius } = mesh.geometry.parameters;
      // The gauge's height above the arena brings it nearer the camera, so it looks bigger and further out.
      const e = mesh.matrixWorld.elements,
        near = r.camera.position.z / (r.camera.position.z - e[14]);
      const cx = (((near * w.arena.dx(r.view, s)) / (halfH * r.aspect) + 1) / 2) * W,
        cy = ((1 - (near * w.arena.dy(r.view, s)) / halfH) / 2) * H;
      // The middle of the gauge's band, from its shape and the ship model's scale.
      const radius = (((near * ((innerRadius + outerRadius) / 2) * Math.hypot(e[0], e[1], e[2])) / halfH) * H) / 2;
      return { cx, cy, radius };
    };
    /** The brightest of the 3x3 pixels there on the circle: the band is only a pixel or so wide. */
    const brightestAt = ({ cx, cy, radius }: ReturnType<typeof gaugeSpot>, deg: number) => {
      const a = (deg * Math.PI) / 180;
      const d = ctx.getImageData(
        Math.round(cx - Math.sin(a) * radius) - 1,
        Math.round(cy + Math.cos(a) * radius) - 1,
        3,
        3,
      ).data;
      let red = 0,
        g = 0,
        b = 0;
      for (let i = 0; i < d.length; i += 4) {
        red = Math.max(red, d[i]);
        g = Math.max(g, d[i + 1]);
        b = Math.max(b, d[i + 2]);
      }
      return { red, g, b };
    };
    const at = [45, 90, 135, 225, 270, 315]; // lower left, left, upper left, upper right, right, lower right
    const lit = {
      none: sample(0, 0, at),
      crew: sample(1, 0, at),
      energy: sample(0, 1, at),
      someCrew: sample(0.3, 0, at),
    };
    for (const s of w.ships) w.emit({ type: 'refused', id: s.id, slot: 'primary' });
    return { ...lit, refused: sample(0, 0, at) };
  });

test('crew lights the left of the ring and energy the right, from the bottom up, whichever way the ship faces', async ({
  page,
}) => {
  await noReflections(page);
  await openGame(page, { query: '?quality=low' });
  await startStill(page);
  const lit = await gaugeColours(page);
  for (let ship = 0; ship < 2; ship++) {
    const none = lit.none[ship],
      more = (k: 'crew' | 'energy' | 'someCrew', i: number) => ({
        g: lit[k][ship][i].g - none[i].g,
        b: lit[k][ship][i].b - none[i].b,
      });
    // Full crew lights the whole left half green and nothing on the right.
    for (const i of [0, 1, 2])
      expect(more('crew', i).g, `ship ${ship}: crew lights the left (${i})`).toBeGreaterThan(40);
    for (const i of [3, 4, 5])
      expect(more('crew', i).g, `ship ${ship}: crew leaves the right dark (${i})`).toBeLessThan(10);
    // Full energy lights the right half blue and nothing on the left.
    for (const i of [3, 4, 5])
      expect(more('energy', i).b, `ship ${ship}: energy lights the right (${i})`).toBeGreaterThan(40);
    for (const i of [0, 1, 2])
      expect(more('energy', i).b, `ship ${ship}: energy leaves the left dark (${i})`).toBeLessThan(10);
    // An ability refused for want of energy turns the whole energy side red.
    const redder = (i: number) => lit.refused[ship][i].red - none[i].red;
    for (const i of [3, 4, 5])
      expect(redder(i), `ship ${ship}: refused turns the right red (${i})`).toBeGreaterThan(20);
    for (const i of [0, 1, 2]) expect(redder(i), `ship ${ship}: but not the left (${i})`).toBeLessThan(10);
    // A little crew lights only the bottom of the left side.
    expect(more('someCrew', 0).g, `ship ${ship}: a little crew lights the lower left`).toBeGreaterThan(40);
    expect(more('someCrew', 2).g, `ship ${ship}: but not the upper left`).toBeLessThan(10);
  }
});

/** How many draw calls each ship's gauges take in a frame. */
const gaugeDraws = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer,
      gl = r.gl as unknown as { renderBufferDirect: (...a: unknown[]) => void };
    const gauges = k.world!.ships.map((s) => r.shipView(s.id)!.model.gauges!.mesh);
    const counts = gauges.map(() => 0);
    const draw = gl.renderBufferDirect.bind(gl);
    // Every draw call three.js makes goes through here, with the object it draws.
    gl.renderBufferDirect = (...a: unknown[]) => {
      const i = gauges.indexOf(a[4] as never);
      if (i >= 0) counts[i]++;
      draw(...a);
    };
    for (let i = 0; i < 5; i++) r.render(k.world, 0); // a few frames, so no shader is still being built
    counts.fill(0);
    r.render(k.world, 0);
    gl.renderBufferDirect = draw;
    return counts;
  });

test("each ship's gauges are one draw call a frame", async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await startStill(page);
  const draws = await gaugeDraws(page);
  expect(draws).toEqual([1, 1]);
});
