// The hull of a ship that is hit lights up for a moment (src/render/fx/hit-flash.ts).
import { test, expect, openGame, noPixels, noReflections } from './fixtures.ts';

test.use({ viewport: { width: 640, height: 400 } });

test('a hit lights up the hull of the ship that took it, and leaves a decloak or transform flash alone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 200 }); // (it reads only a few pixels of each ship)
  await noReflections(page);
  await openGame(page, { query: '?quality=low' });
  const seen = await page.evaluate(() => {
    const k = window.starMelee, r = k.renderer;
    k.startMatch({ ships: ['bastion_carrier', 'bastion_carrier'], humans: [true, true], seed: 5 });
    k.tick(1 / 60);
    const w = k.world!;
    w.ships.forEach((s, i) => { s.x = i ? 150 : -150; s.y = 700; s.vx = s.vy = 0; });
    const canvas = r.gl.domElement, W = canvas.width, H = canvas.height;
    const pad = document.createElement('canvas'); pad.width = W; pad.height = H;
    const ctx = pad.getContext('2d', { willReadFrequently: true })!;
    /** How bright the picture is over the middle of each ship. */
    const look = (dt: number) => {
      r.shake = 0;
      r.updateCamera(w, 0, true);
      r.render(w, dt);
      ctx.drawImage(canvas, 0, 0); // read in the same task as the draw, before the browser clears it
      return r.shipSpots(w).map(({ x, y }) => {
        const k = W / window.innerWidth, d = ctx.getImageData(Math.round(x * k) - 4, Math.round(y * k) - 4, 8, 8).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
        return sum / (d.length / 4) / 3;
      });
    };
    // Frames that only let time pass are not put on the screen: the software GPU takes so long over
    // them that a CI machine nearly ran out of the test's limit. three.js still does all its own work.
    const draws = ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements', 'clear', 'blitFramebuffer'] as const;
    const passTime = (frames: number) => {
      const gl = r.gl.getContext() as WebGL2RenderingContext;
      for (const d of draws) gl[d] = () => {};
      for (let i = 0; i < frames; i++) r.render(w, 1 / 60);
      for (const d of draws) delete (gl as Partial<WebGL2RenderingContext>)[d];
    };
    // Once to have the shader built (a new one shows a frame or a few late).
    const [a] = w.ships;
    w.damageShip(a, 1);
    passTime(12);
    const before = look(0);
    const [light, hard] = [1, 6].map((damage) => {
      w.damageShip(a, damage);
      w.events = w.events.filter((e) => e.type === 'hit' && ((e.x = 0), (e.y = 0), true)); // its sparks elsewhere
      const lit = look(1 / 600);
      passTime(12);
      return lit;
    });
    // A decloak flash is under way on the ship that is about to be hit.
    w.emit({ type: 'decloak', id: a.id, x: a.x, y: a.y });
    r.render(w, 1 / 60);
    const shell = r.abilityFx.auras.get(a.id)!.shell;
    w.damageShip(a, 6);
    w.events = w.events.filter((e) => e.type === 'hit' && ((e.x = 0), (e.y = 0), true));
    const hit = look(1 / 600);
    const kept = !!shell && r.abilityFx.auras.get(a.id)!.shell === shell;
    passTime(45);
    return { before, light, hard, hit, after: look(0), kept };
  });
  expect(seen.hit[0] - seen.before[0], 'the ship that was hit').toBeGreaterThan(60);
  expect(seen.light[0] - seen.before[0], 'a light hit').toBeGreaterThan(15);
  expect(seen.hard[0] - seen.light[0], 'a hard one is brighter').toBeGreaterThan(20);
  expect(Math.abs(seen.hit[1] - seen.before[1]), 'the other').toBeLessThan(10);
  expect(Math.abs(seen.after[0] - seen.before[0]), 'gone again').toBeLessThan(10);
  expect(seen.kept, 'the decloak flash goes on').toBe(true);
});

test('the flash covers the hull but not an afterburner\'s flames, and draws nothing once it is over', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.starMelee, r = k.renderer;
    k.startMatch({ ships: ['iron_swarm', 'iron_swarm'], humans: [true, true], seed: 5 });
    k.tick(1 / 60);
    const w = k.world!, [a, b] = w.ships;
    type Cover = { meshes: { visible: boolean; parent: { geometry: { type: string } } }[] };
    // The cover is HitFlash's own business, so this reaches past its types.
    const cover = (id: number) => (r.shipView(id)!.hitFlash as unknown as { cover: Cover }).cover.meshes;
    // One of them is burning when it is first hit.
    w.useAbility(a, 'secondary');
    r.render(w, 1 / 60);
    const burning = !!r.abilityFx.auras.get(a.id)!.layers.get('burn');
    for (const s of [a, b]) w.damageShip(s, 3);
    r.render(w, 1 / 60);
    const lit = [a, b].map((s) => cover(s.id).filter((m) => m.visible).map((m) => m.parent.geometry.type));
    for (let i = 0; i < 12; i++) r.render(w, 1 / 60);
    return { burning, lit, after: cover(a.id).filter((m) => m.visible).length };
  });
  expect(seen.burning).toBe(true);
  expect(seen.lit[0].length).toBeGreaterThan(0);
  expect(seen.lit[0]).toEqual(seen.lit[1]);
  expect(seen.after).toBe(0);
});
