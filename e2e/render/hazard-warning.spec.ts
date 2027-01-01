// What a star's flare and a black hole's jets look like (src/render/views/hazard.ts).
// While they build: a slow pulse however long the match has run, and a marked
// area that fills outward until the hazard lets go. And the jets touch the hole.
import { test, expect, openGame, noReflections } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';
import { startMatchAround } from './render.set-up.ts';
import type { CentralBodyKind } from '../../src/config/types.ts';

// Tiny: software GL pays per pixel, and a slow spec slows the ones beside it on CI.
test.use({ viewport: { width: 320, height: 200 } });
test.beforeEach(({ page }) => noReflections(page));

/**
 * Pictures to take: this long into a match, at these moments (seconds into the warning, or into `phase`), read this many
 * pixels to the side of the hazard's middle line. `seen`: how much of the hazard's reach to show, from the body's centre (all of it if left out).
 */
interface Shoot {
  matchTime: number;
  moments: number[];
  aside: number;
  phase?: 'warning' | 'firing';
  seen?: number;
}

/**
 * Draw the outward half of a hazard on its own. For each picture of
 * each shoot: how bright it is along the hazard's middle line (or `aside` of
 * it), from the body's centre (the start of the list) to its full reach, or as much as is `seen` (the end).
 */
async function drawHazard(page: Page, kind: CentralBodyKind, shoots: Shoot[]) {
  await startMatchAround(page, kind);
  return page.evaluate((shoots) => {
    const k = window.starMelee,
      w = k.world!;
    k.setRendering(true);
    k.renderer.composer.render = () => {}; // (only the hazard is looked at, drawn on its own below)
    k.tick(1 / 60);
    const h = w.hazards[0],
      view = k.renderer.views.get(h.id)!,
      gl = k.renderer.gl;
    const mesh = view.obj!;
    mesh.removeFromParent();
    mesh.visible = true; // the shader gate may still be holding it back
    const reach = mesh.scale.x,
      { width, height } = gl.domElement;
    const cameraAbove = () => {
      const camera = k.renderer.bgCamera.clone();
      camera.aspect = width / height;
      camera.fov = (Math.atan(height / width / 2) * 2 * 180) / Math.PI;
      camera.near = 1;
      camera.far = reach * 2;
      camera.rotation.set(0, 0, 0);
      camera.updateProjectionMatrix();
      return camera;
    };
    const camera = cameraAbove();
    const copy = document.createElement('canvas');
    copy.width = width;
    copy.height = 3;
    const ctx = copy.getContext('2d', { willReadFrequently: true })!;
    /** How bright each column of the picture is, along a line `aside` pixels off the middle. */
    const brightnessAlong = (aside: number) => {
      // Three pixels deep: the jets' line is thin.
      ctx.drawImage(gl.domElement, 0, height / 2 - 1 - aside, width, 3, 0, 0, width, 3);
      const { data } = ctx.getImageData(0, 0, width, 3);
      const line = new Array<number>(width).fill(0);
      for (let i = 0; i < data.length; i += 4) line[(i / 4) % line.length] += data[i] + data[i + 1] + data[i + 2];
      return line;
    };
    h.duration = 3;
    h.angle = 0 as typeof h.angle;
    gl.setRenderTarget(null);
    gl.setClearColor('#000000');
    return shoots.map(({ matchTime, moments, aside, phase = 'warning', seen = 1 }) =>
      moments.map((t) => {
        // Straight above, seeing from the body's centre (left) to the hazard's full reach, or `seen` of it (right).
        camera.position.set((reach * seen) / 2, 0, reach * seen);
        camera.updateMatrixWorld();
        h.phase = phase;
        w.time = matchTime + t;
        h.t = h.duration - t;
        view.update(h, w, 1 / 60);
        gl.clear();
        gl.render(mesh, camera);
        return brightnessAlong(aside);
      }),
    );
  }, shoots);
}

/** Pictures a second of a warning. */
const RATE = 20;

/** When (seconds) these brightnesses, RATE a second, flash: peak and fall back by a tenth of the brightness around them. */
function flashes(values: number[]): number[] {
  // Against the average of the three quarters of a second around each: the whole warning brightens as it goes.
  const steady = values.map((v, i) => {
    const near = values.slice(Math.max(0, i - 7), i + 8);
    return v / (near.reduce((a, b) => a + b) / near.length);
  });
  const peaks: number[] = [];
  let rising = true,
    extreme = 0;
  steady.forEach((v, i) => {
    if (rising ? v > steady[extreme] : v < steady[extreme]) extreme = i;
    else if (Math.abs(v - steady[extreme]) > 0.1) {
      if (rising) peaks.push(extreme / RATE);
      rising = !rising;
      extreme = i;
    }
  });
  return peaks;
}

/** How bright one patch of a line is, a quarter of the way out. */
const quarterOut = (line: number[]) => line.slice(line.length * 0.2, line.length * 0.3).reduce((a, b) => a + b);
/**
 * How far out (a share of the line) the fill has got. Beside the middle line (where the jets have a bright axis), and clear of
 * the glow on the star, its leading edge is the brightest thing.
 */
function leadingEdge(line: number[]): number {
  const from = Math.round(line.length * 0.3);
  let best = from;
  for (let i = from; i < line.length; i++) if (line[i] > line[best]) best = i;
  return best / line.length;
}

for (const kind of ['star', 'blackHole'] as const) {
  test(`a ${kind}'s warning pulses slowly, quickening, however long the match has run, and fills outward`, async ({
    page,
  }) => {
    await openGame(page);
    const moments = Array.from({ length: 3 * RATE }, (_, i) => i / RATE);
    const [early, late, pictures] = await drawHazard(page, kind, [
      { matchTime: 5, moments, aside: 0 },
      { matchTime: 300, moments, aside: 0 },
      { matchTime: 100, moments: [0.9, 1.5, 2.25, 2.95], aside: 10 },
    ]);
    for (const [matchTime, lines] of [
      [5, early],
      [300, late],
    ] as const) {
      const seen = lines.map(quarterOut);
      expect(Math.min(...seen), 'something is drawn').toBeGreaterThan(0);
      const peaks = flashes(seen),
        count = peaks.length;
      expect(count, `${matchTime} s into a match it pulses`).toBeGreaterThanOrEqual(3);
      expect(count, `${matchTime} s into a match it never flashes fast`).toBeLessThanOrEqual(6);
      // Only the jets': a flare's fill crosses the patch as well, which looks like one more flash.
      if (kind === 'blackHole') {
        const gaps = peaks.slice(1).map((t, i) => t - peaks[i]);
        expect(gaps.at(-1), `it quickens: ${peaks}`).toBeLessThan(gaps[0] - 1.5 / RATE);
      }
    }

    // And it fills outward, reaching the far edge as it lets go.
    const edges = pictures.map(leadingEdge);
    for (let i = 1; i < edges.length; i++) expect(edges[i], `${edges}`).toBeGreaterThan(edges[i - 1] + 0.1);
    expect(edges[3], `${edges}`).toBeGreaterThan(0.9);
    // Inside the edge it is brighter than beyond it.
    const half = pictures[1],
      edge = Math.round(edges[1] * half.length);
    expect(half[edge - 20]).toBeGreaterThan(half[edge + 20] * 1.5);
  });
}

test("a black hole's jets touch its round edge all the way across", async ({ page }) => {
  // A hole of 90 units and jets 140 wide that reach 1050, whatever the match rolls.
  await openGame(page, {
    tweaks: {
      'config/game.json': {
        centralBody: { radius: 90, ionJets: { width: 140, reach: 1050 } },
        variety: { centralBodyRadiusMultiplier: [1, 1] },
      },
    },
  });
  // 210 units across the picture's 320 pixels. 60 units to the side, near the jets' edge, the hole ends
  // 67 units out (pixel 102), though on the middle line it ends 90 out (pixel 137).
  const shoot = { matchTime: 5, moments: [1.5], aside: 91, seen: 0.2 };
  const pictures = await drawHazard(page, 'blackHole', [
    { ...shoot, phase: 'warning' },
    { ...shoot, phase: 'firing' },
    { ...shoot, moments: [0.1] },
  ]);
  for (const [i, phase] of (['warning', 'firing'] as const).entries()) {
    const [line] = pictures[i];
    expect(Math.min(...line.slice(107, 137)), `${phase}: no gap beside the hole`).toBeGreaterThan(0);
    expect(Math.max(...line.slice(0, 97)), `${phase}: nothing over the hole`).toBe(0);
  }
  // The fill starts where the band's edges meet the hole, 57 units out: a tenth of a second in, its bright
  // line is 90 out (pixel 137). Had it started level with the hole's far point, it would be at pixel 186.
  const [start] = pictures[2],
    brightest = start.indexOf(Math.max(...start));
  expect(brightest, 'the fill comes out of the hole').toBeGreaterThan(127);
  expect(brightest, 'the fill comes out of the hole').toBeLessThan(147);
});
