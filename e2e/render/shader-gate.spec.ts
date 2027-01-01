// A new material's shaders are built before the frame that would draw it, and
// it stays out of sight until they are ready, so building them never stops the
// game. The test browser builds shaders at once (its software GL has no
// KHR_parallel_shader_compile), so the page here pretends it builds them in the
// background (e2e/support/fakes/slow-shaders.ts).
import { test, expect, openGame, noPixels } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';
import { finishShaders, shaderWaits, shadersBuilding, slowShaders } from '../support/fakes/slow-shaders.ts';

test.use({ viewport: { width: 320, height: 200 } });
test.beforeEach(({ page }) => noPixels(page));

/** Draw calls in the last frame's arena passes. */
async function drawFrame(page: Page): Promise<number> {
  return page.evaluate(() => {
    const k = window.starMelee,
      gl = k.renderer.gl;
    gl.info.autoReset = false;
    let calls = 0;
    const render = gl.render.bind(gl);
    gl.render = (scene, camera) => {
      gl.info.reset();
      render(scene, camera);
      if (scene === k.renderer.scene) calls += gl.info.render.calls;
    };
    try {
      k.tick(1 / 60);
    } finally {
      gl.render = render;
      gl.info.autoReset = true;
    }
    return calls;
  });
}

/** Draw the menu's first frame, which builds what every frame draws with (the environment map, bloom, the final pass), once a
 * page, before any match. Then start a match, with no waits counted yet. */
const startAMatchAfterTheMenu = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(true);
    k.tick(1 / 60);
    window.__shaders.finish();
    k.tick(1 / 60);
    window.__shaders.waits = 0;
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [false, false], seed: 5 });
  });

/** The first ship explodes: something with materials never drawn before shows up. */
const blowUpTheFirstShip = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      s = k.world!.ships[0];
    k.world!.emit({ type: 'explosion', x: s.x, y: s.y, size: s.r * 4, color: '#ffaa55', id: s.id, what: 'ship' });
  });

test('a frame never waits for a shader still being built: what is new shows once it is ready', async ({ page }) => {
  await slowShaders(page);
  await openGame(page);
  await startAMatchAfterTheMenu(page);

  // The first frame of a match: these ships and this sky may bring shaders the menu's didn't.
  await drawFrame(page);
  expect(await shaderWaits(page), 'nothing is drawn with a shader still building').toBe(0);
  await finishShaders(page);
  await drawFrame(page);

  // Mid-fight: a ship blowing up.
  await blowUpTheFirstShip(page);
  const building = await drawFrame(page);
  expect(await shadersBuilding(page), 'the explosion brought new shaders').toBeGreaterThan(0);
  expect(await shaderWaits(page), 'and the frame did not wait for them').toBe(0);
  await finishShaders(page);
  const built = await drawFrame(page);
  expect(await shaderWaits(page)).toBe(0);
  expect(built, 'once built, the explosion is drawn').toBeGreaterThan(building);
});

/** A match drawn with every shader built, ready for something new to turn up. */
async function matchDrawn(page: Page): Promise<void> {
  await slowShaders(page);
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [false, false], seed: 5 });
    k.setRendering(true);
    k.tick(1 / 60);
    window.__shaders.finish();
    k.tick(1 / 60);
    window.__shaders.waits = 0;
  });
}

/** A three.js class, found through an instance of it in the arena (the page doesn't expose three.js itself). */
type Ctor = new (...args: unknown[]) => Record<string, unknown>;

/**
 * Put something in the arena, named "thing", drawn with a MeshBasicMaterial of these settings: vertex
 * colours make it one that nothing in the arena has been drawn with.
 */
async function addThing(page: Page, settings: Record<string, unknown>, singlePass = true): Promise<void> {
  await page.evaluate(
    ([settings, singlePass]) => {
      const r = window.starMelee.renderer;
      let basic: Record<string, unknown> | undefined, mesh: Record<string, unknown> | undefined;
      r.scene.traverse((o) => {
        const m = (o as unknown as { material?: { type: string } }).material;
        if (!basic && m?.type === 'MeshBasicMaterial' && o.type === 'Mesh') {
          basic = m as unknown as Record<string, unknown>;
          mesh = o as unknown as Record<string, unknown>;
        }
      });
      const Material = basic!.constructor as Ctor,
        Mesh = mesh!.constructor as Ctor;
      const mat = new Material(settings);
      mat.forceSinglePass = singlePass;
      const thing = new Mesh(mesh!.geometry, mat);
      thing.name = 'thing';
      r.root.add(thing as never);
    },
    [settings, singlePass] as const,
  );
}

/** Let the front-face program of the thing's material finish, while the back-face one is still building: how many programs it
 * has, and how many of them are `stillBuilding`. */
const finishOnlyTheFrontFaces = (page: Page) =>
  page.evaluate(() => {
    const r = window.starMelee.renderer,
      thing = r.root.getObjectByName('thing')! as unknown as { material: unknown };
    const props = r.gl.properties.get(thing.material) as {
      programs: Map<string, { program: WebGLProgram }>;
      currentProgram: { program: WebGLProgram };
    };
    // The front-face program finishes first; the back-face one is still building.
    window.__shaders.building.delete(props.currentProgram.program);
    const all = [...props.programs.values()];
    return { count: all.length, stillBuilding: all.filter((x) => window.__shaders.building.has(x.program)).length };
  });

test('a see-through two-sided thing waits for both of its shaders, not just the first to finish', async ({ page }) => {
  await matchDrawn(page);
  // Drawn in two passes (back faces, then front), each with a program of its own.
  await addThing(page, { transparent: true, side: 2, vertexColors: true, color: 0xff00ff }, false);
  await drawFrame(page);
  const programs = await finishOnlyTheFrontFaces(page);
  expect(programs).toEqual({ count: 2, stillBuilding: 1 });
  await drawFrame(page);
  expect(await shaderWaits(page), 'not drawn while its back-face shader builds').toBe(0);
});

const freeTheThingsMaterial = (page: Page) =>
  page.evaluate(() => {
    const thing = window.starMelee.renderer.root.getObjectByName('thing')! as unknown as {
      material: { dispose(): void };
    };
    thing.material.dispose();
  });

test('a material freed and drawn again is built again ahead of the frame', async ({ page }) => {
  await matchDrawn(page);
  await addThing(page, { vertexColors: true, color: 0x00ffff });
  await drawFrame(page);
  await finishShaders(page);
  await drawFrame(page);
  // Freeing it lets go of its shaders (nothing else uses them), as losing the GPU context loses every one.
  await freeTheThingsMaterial(page);
  await drawFrame(page);
  expect(await shadersBuilding(page), 'its shaders are built again').toBeGreaterThan(0);
  expect(await shaderWaits(page), 'and the frame did not wait for them').toBe(0);
});

/** The first ship explodes, which brings several new things: the first is hidden while it builds, and building the next fails.
 * How many builds were asked for (`compiles`), and how many things are still `hidden`. */
const blowUpWithTheSecondBuildFailing = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer,
      gl = r.gl,
      s = k.world!.ships[0];
    k.world!.emit({ type: 'explosion', x: s.x, y: s.y, size: s.r * 4, color: '#ffaa55', id: s.id, what: 'ship' });
    const compile = gl.compile.bind(gl);
    let n = 0;
    gl.compile = ((...args: Parameters<typeof compile>) => {
      if (++n === 2) throw new Error('no');
      return compile(...args);
    }) as typeof gl.compile;
    try {
      k.tick(1 / 60);
    } catch {
      /* that error */
    } finally {
      gl.compile = compile;
    }
    return { compiles: n, hidden: (r.shaders as unknown as { hidden: unknown[] }).hidden.length };
  });

test('an error while building leaves nothing hidden', async ({ page }) => {
  await matchDrawn(page);
  const left = await blowUpWithTheSecondBuildFailing(page);
  expect(left.compiles).toBeGreaterThanOrEqual(2);
  expect(left.hidden, 'what was hidden is shown again').toBe(0);
});
