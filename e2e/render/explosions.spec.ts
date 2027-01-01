import type { Page } from '@playwright/test';
import type * as THREE from 'three';
import { test, expect, openGame, noReflections } from '../support/fixtures.ts';

test.use({ viewport: { width: 480, height: 300 } });

/** A flash part-way through its life, drawn alone: how red each pixel is along the middle row of the screen. `line`: the flash by itself.
 * `behind`: with something dark standing above it, as a hull's tower does. */
const drawAFlash = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer;
    k.setRendering(true);
    r.reset();
    r.flash({ x: 0, y: 0 }, 300, '#ffb060', 0.25);
    const flash = r.effects[0].obj as THREE.Sprite;
    /** Something dark standing above the flash, as a hull's tower does. */
    const towerAboveIt = () => {
      const tower = new (flash.constructor as typeof THREE.Sprite)(flash.material.clone());
      Object.assign(tower.material, {
        map: null,
        blending: 1,
        opacity: 1,
        transparent: false,
        depthWrite: true,
        depthTest: true,
      });
      tower.material.color.set(0);
      tower.position.z = 100;
      tower.scale.setScalar(200);
      r.root.add(tower);
      return tower;
    };
    const tower = towerAboveIt();
    const draw = (dt: number, tall: boolean) => {
      r.bgScene.visible = false;
      for (const o of r.root.children) o.visible = o === flash || (tall && o === tower);
      Object.assign(r.view, { x: 0, y: 0, h: 1000 });
      r.render(null, dt);
      const { width, height } = r.canvas,
        copy = new OffscreenCanvas(width, height).getContext('2d')!;
      copy.drawImage(r.canvas, 0, 0);
      const px = copy.getImageData(0, Math.round(height / 2), width, 1).data;
      return Array.from({ length: width }, (_, x) => px[x * 4]);
    };
    for (let i = 0; i < 4; i++) draw(0.03, true); // part-way through its life
    return { line: draw(0, false), behind: draw(0, true) };
  });

test("a big bomb's flash fades away to nothing at its edge, and nothing cuts into it", async ({ page }) => {
  await noReflections(page);
  await openGame(page, { query: '?quality=low' });
  const { line, behind } = await drawAFlash(page);
  const middle = Math.max(...line),
    step = Math.max(...line.slice(1).map((v, i) => Math.abs(v - line[i])));
  expect(middle, line.join()).toBeGreaterThan(150);
  // (The hard-edged ball it was before went up by over 100 from one pixel to the next.)
  expect(step, line.join()).toBeLessThan(40);
  expect(behind[line.length / 2], behind.join()).toBeGreaterThan(150);
});
