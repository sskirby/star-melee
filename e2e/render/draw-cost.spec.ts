// What a frame costs to draw, counted rather than timed (the test machines
// have no GPU): how often the arena and the sky are sent to it, and how much
// of the particle batches. Slow phones and laptops pay for each of these.
import { test, expect, openGame, noPixels, noReflections } from '../support/fixtures.ts';
import { plainPictures } from '../support/fakes/painter.ts';
import type { Page } from '@playwright/test';

// Tiny: this counts what is drawn, not how it looks, and software GL pays per pixel.
test.use({ viewport: { width: 320, height: 200 } });

/** Change the window's size, and wait until the game has seen it (the resize event comes a moment later). */
async function resizeTo(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.waitForFunction((aspect) => Math.abs(window.starMelee.renderer.aspect - aspect) < 1e-6, width / height);
}

/**
 * Start a duel between two computer pilots and draw its first frame. If that isn't `seen`, all is made ready for
 * it but the picture, which saves most of its time. Nor do hulls mirror anything later then, unless it has `reflections`.
 */
async function startFight(
  page: Page,
  { seen = true, reflections = seen, query }: { seen?: boolean; reflections?: boolean; query?: string } = {},
): Promise<void> {
  if (!reflections) await noReflections(page);
  await openGame(page, { query });
  await page.evaluate((seen) => {
    const k = window.starMelee,
      { composer } = k.renderer,
      compose = composer.render;
    if (!seen) composer.render = () => {};
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [false, false], seed: 5 });
    k.setRendering(true);
    k.tick(1 / 60);
    composer.render = compose;
  }, seen);
}

/**
 * Give the fight light walls, a beam, a held beam and a claw's chain, from where the ships are, and draw until
 * their shaders are built. What each was drawn from is then told by `__drawn`, a list for each, by where the camera was.
 */
async function lightUp(page: Page, walls: { x: number; y: number; dx: number; dy: number }[]): Promise<void> {
  await addWallsBeamsAndAChain(page, walls);
  await noteWhereEachIsDrawn(page);
}

/** These walls are up, and the first ship has a channelled beam, a chain on the second ship, and an arc by it. Drawn once. */
const addWallsBeamsAndAChain = (page: Page, walls: { x: number; y: number; dx: number; dy: number }[]) =>
  page.evaluate((walls) => {
    const k = window.starMelee,
      r = k.renderer,
      world = k.world!,
      [ship, other] = world.ships;
    walls.forEach((w, i) =>
      world.walls.push({
        ...w,
        id: 9000 + i,
        kind: 'wall',
        owner: ship,
        t: 9,
        duration: 9,
        damage: 0,
        color: '#0ff',
        alive: true,
      }),
    );
    ship.channel = { type: 'channel', color: '#f80', damagePerSecond: 10, range: 300 } as NonNullable<
      typeof ship.channel
    >;
    ship.channelLength = 80;
    ship.tether = { target: other, t: 9, reel: 0, minLength: 0, length: 300 };
    world.events.push({
      type: 'beam',
      x: other.x,
      y: other.y,
      angle: 0,
      length: 150,
      color: '#f0f',
      width: 4,
      duration: 9,
      arc: true,
    } as (typeof world.events)[number]);
    r.render(world, 1 / 60);
  }, walls);

/** Draw a frame, noting for `drawnFrom` which copies of the arena draw each of the walls, the beams and the chain: all of them are. */
const noteWhereEachIsDrawn = (page: Page) =>
  page.waitForFunction(() => {
    const k = window.starMelee,
      r = k.renderer,
      world = k.world!;
    type Seen = { position: { x: number; y: number } };
    type Watched = { onBeforeRender: (gl: unknown, scene: unknown, camera: Seen) => void };
    const view = (id: number) => r.views.get(id) as unknown as { wall: { mesh: Watched } };
    const ship = r.views.get(world.ships[0].id) as import('../../src/render/views/ship.ts').ShipView;
    const meshes = [
      ...world.walls.map((w) => view(w.id).wall.mesh),
      r.effects.at(-1)!.obj.children.find((c) => c.type === 'Mesh') as unknown as Watched, // (its ribbon, not a flare)
      ship.held.group.children[0] as unknown as Watched,
      ship.chain.mesh as unknown as Watched,
    ];
    const drawn = meshes.map(() => [] as string[]);
    meshes.forEach((m, i) => {
      m.onBeforeRender = (_gl, _scene, camera) => drawn[i].push(`${camera.position.x},${camera.position.y}`);
    });
    r.render(world, 0);
    (window as unknown as { __drawn: string[][] }).__drawn = drawn;
    return drawn.every((d) => d.length > 0);
  });

const drawnFrom = (page: Page) => page.evaluate(() => (window as unknown as { __drawn: string[][] }).__drawn);

/** Both ships near the middle, so the camera is there and zoomed in: only the middle copy of the arena is in view. */
const bringTheShipsToTheMiddle = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.setManual(true);
    k.world!.ships.forEach((s, i) => {
      s.x = i ? 150 : -150;
      s.y = 200;
      s.vx = s.vy = 0;
    });
    k.renderer.updateCamera(k.world, 'at once');
  });

/** With particles of every kind where the ships are, draw a frame: for each copy of the arena, whether it is the `middle` one
 * and how many draw calls it took (`out`); how many particles are `live`; and where the world has `moved` to. */
const drawCallsByCopy = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer,
      gl = r.gl;
    // Every kind of particle, where the ships are.
    r.spawnParticles({ x: 0, y: 200 }, 50, '#ffffff', 10, 5);
    r.explosions.sparkBurst({ x: 0, y: 200 }, 50, 10);
    r.explosions.smokeAt({ x: 0, y: 200 }, { vx: 0, vy: 0 });
    r.render(k.world, 1 / 60);
    gl.info.autoReset = false;
    const out: { middle: boolean; calls: number }[] = [];
    const render = gl.render.bind(gl);
    gl.render = (scene, camera) => {
      gl.info.reset();
      render(scene, camera);
      if (scene === r.scene)
        out.push({
          middle:
            Math.abs(camera.position.x - r.view.x) < r.arena.width / 2 &&
            Math.abs(camera.position.y - r.view.y) < r.arena.height / 2,
          calls: gl.info.render.calls,
        });
    };
    for (const d of (window as unknown as { __drawn: string[][] }).__drawn) d.length = 0;
    r.render(k.world, 1 / 60);
    gl.render = render;
    return {
      out,
      live: [r.pool.live, r.explosions.sparks.live, r.explosions.smoke.live],
      moved: r.root.position.toArray(),
    };
  });

test('copies of the arena that are out of view cost no draw calls, even with sparks, walls and beams about', async ({
  page,
}) => {
  await noPixels(page);
  await startFight(page);
  await bringTheShipsToTheMiddle(page);
  await lightUp(page, [{ x: -40, y: 200, dx: 80, dy: 0 }]);
  const passes = await drawCallsByCopy(page);
  for (const n of passes.live) expect(n, 'particles, sparks and smoke are alive').toBeGreaterThan(0);
  const middle = passes.out.filter((p) => p.middle),
    others = passes.out.filter((p) => !p.middle);
  expect(middle.length).toBe(1);
  expect(middle[0].calls, 'the copy in view is drawn').toBeGreaterThan(20);
  expect(others.length, 'copies near the view are still looked at, for what reaches in from them').toBeGreaterThan(0);
  expect(
    others.map((p) => p.calls),
    'and nothing in them is sent to the GPU',
  ).toEqual(others.map(() => 0));
  expect(passes.moved, 'the world stays where it is while its copies are drawn').toEqual([0, 0, 0]);
  expect(
    (await drawnFrom(page)).map((d) => d.length),
    'a wall, a beam, a held beam and a chain are each drawn once',
  ).toEqual([1, 1, 1, 1]);
});

/** Put the ships either side of the left and right edge, a short way apart across it, where the camera frames them, and draw:
 * the draw calls of each copy of the arena that had something in view. */
const drawShipsEitherSideOfTheEdge = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer,
      gl = r.gl;
    // The ships either side of the left and right edge, a short way apart across it; the camera frames them there.
    const w = r.arena.width / 2;
    k.world!.ships.forEach((s, i) => {
      s.x = i ? w - 80 : -w + 80;
      s.y = 0;
      s.vx = s.vy = 0;
      s.thrusting = false;
    });
    r.pool.clear(); // (one batch draws the exhaust of both ships, so it is in view from every copy between them)
    r.updateCamera(k.world, 'at once');
    r.render(k.world, 1 / 60);
    gl.info.autoReset = false;
    const out: number[] = [];
    const render = gl.render.bind(gl);
    gl.render = (scene, camera) => {
      gl.info.reset();
      render(scene, camera);
      if (scene === r.scene) out.push(gl.info.render.calls);
    };
    r.render(k.world, 1 / 60);
    gl.render = render;
    return out.filter((n) => n > 0);
  });

/** Turn the first ship, by the left edge, so that its held beam points out over it. Returns half the arena's width. */
const aimOutOverTheEdge = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.setManual(true);
    // The first ship is by the left edge: its held beam points out over it.
    k.world!.ships[0].angle = Math.PI as import('../../src/maths/angles.ts').Radians;
    return k.renderer.arena.width / 2;
  });

// (One test: they share a fight at the edge, which takes a browser a while to set up.)
test('a ship, walls, beams and a chain at the edge of the arena still show across it', async ({ page }) => {
  await noPixels(page);
  await startFight(page);
  const calls = await drawShipsEitherSideOfTheEdge(page);
  expect(calls.length, 'two copies of the arena have something in view').toBe(2);

  // A wall on each side of the edge, and beams and a chain that reach across it: none of them vanishes.
  const w = await aimOutOverTheEdge(page);
  await lightUp(page, [
    { x: w - 60, y: 40, dx: 20, dy: 0 },
    { x: -w + 40, y: 40, dx: 20, dy: 0 },
  ]);
  const drawn = await drawnFrom(page);
  expect(
    drawn.map((d) => d.length),
    'each is drawn once',
  ).toEqual([1, 1, 1, 1, 1]);
  expect(drawn[0][0], 'the walls by different copies').not.toBe(drawn[1][0]);
});

/** Spawn 30 particles and a burst of 20 sparks, and say what of each batch is drawn and how much is sent to the GPU over a frame. */
const particlesSent = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer;
    k.setManual(true);
    r.reset();
    r.render(null, 1 / 60);
    const idle = {
      visible: r.particles.visible,
      sparks: r.explosions.sparkLines.visible,
      smoke: r.explosions.smokePoints.visible,
    };
    r.spawnParticles({ x: 100, y: 100 }, 30, '#ffffff', 10, 5);
    r.explosions.sparkBurst({ x: 100, y: 100 }, 20, 10);
    r.render(null, 1 / 60); // (the first drawn frame makes the GPU's buffers, whole)
    // How many numbers each upload to the GPU carries, over one more frame.
    const numbersUploaded = (during: () => void) => {
      const ctx = r.gl.getContext() as WebGL2RenderingContext;
      const sent: number[] = [];
      const upload = ctx.bufferSubData;
      ctx.bufferSubData = function (this: WebGL2RenderingContext, ...args: unknown[]) {
        sent.push((args[4] as number | undefined) ?? (args[2] as Float32Array).length);
        (upload as (...a: unknown[]) => void).apply(this, args);
      } as typeof ctx.bufferSubData;
      during();
      ctx.bufferSubData = upload;
      return sent;
    };
    const sent = numbersUploaded(() => r.render(null, 1 / 60));
    return {
      idle,
      particles: r.particles.geometry.drawRange.count,
      sparks: r.explosions.sparkLines.geometry.drawRange.count,
      sent,
      places: r.pool.items.length,
    };
  });

test('only the live particles are drawn and sent to the GPU', async ({ page }) => {
  await noPixels(page);
  await startFight(page);
  const seen = await particlesSent(page);
  expect(seen.idle, 'with nothing alive the batches are not drawn at all').toEqual({
    visible: false,
    sparks: false,
    smoke: false,
  });
  expect(seen.places, 'out of thousands of places').toBeGreaterThan(1000);
  expect(seen.particles).toBe(30);
  expect(seen.sparks, 'a spark is a line: two points').toBe(40);
  // 30 particles: 3 numbers each for where and 3 for colour. 20 sparks: two points each.
  expect(seen.sent.sort((a, b) => a - b)).toEqual([90, 90, 120, 120]);
});

/** Wait until the sky's pictures have come from the workers and faded in. */
const skyReady = (page: Page) =>
  page.evaluate(async () => {
    const k = window.starMelee,
      { composer } = k.renderer,
      compose = composer.render;
    composer.render = () => {}; // these frames are not looked at, and drawing them takes long
    const ready = () => {
      const { sky, texturesPending } = k.renderer;
      return texturesPending === 0 && sky!.picture.visible && !sky!.fadeIns.length;
    };
    const giveUp = Date.now() + 40_000; // (every other test running is also keeping the workers busy)
    while (!ready()) {
      if (Date.now() > giveUp)
        throw new Error(
          `the sky is still not there: ${k.renderer.texturesPending} pictures to come, ${k.renderer.sky!.fadeIns.length} fading in, painting ${k.renderer.sky!.picture.visible ? 'shown' : 'hidden'}`,
        );
      k.tick(1 / 10);
      await new Promise((next) => setTimeout(next));
    }
    composer.render = compose;
  });

/** With the camera at each corner of the arena: where the edges of the nebulas' sheet are on the screen, which runs from -1 to 1
 * (`corners`), and how many other meshes are `big` enough to be a second sheet to fill the screen with. */
const lookFromEveryCorner = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer,
      sky = r.sky!,
      corners: number[][] = [];
    for (const sx of [-1, 1])
      for (const sy of [-1, 1]) {
        k.world!.ships.forEach((s) => {
          s.x = sx * (r.arena.width / 2 - 1);
          s.y = sy * (r.arena.height / 2 - 1);
        });
        r.updateCamera(k.world, 'at once');
        r.render(k.world, 0);
        r.bgCamera.updateMatrixWorld();
        sky.picture.updateWorldMatrix(true, false);
        // Where the sheet's edges are on the screen, which runs from -1 to 1.
        const at = (x: number, y: number) =>
          sky.picture.position.clone().set(x, y, 0).applyMatrix4(sky.picture.matrixWorld).project(r.bgCamera);
        const { width: w } = sky.picture.geometry.parameters,
          low = at(-w / 2, -0.5),
          high = at(w / 2, 0.5);
        corners.push([low.x, low.y, high.x, high.y]);
      }
    // Anything else as big as the view would be a second sheet to fill the screen with.
    const big = sky.obj.children.filter(
      (m) => m !== sky.picture && m.type === 'Mesh' && m.scale.y > sky.picture.scale.y / 3,
    ).length;
    return { corners, big };
  });

/** Fit the sky to a window of this shape: how wide its picture was before, and is after. */
const fitTheSkyTo = (page: Page, aspect: number) =>
  page.evaluate((aspect) => {
    const { sky, bgCamera } = window.starMelee.renderer,
      before = sky!.picture.scale.x;
    bgCamera.aspect = aspect;
    sky!.fit(bgCamera);
    return [before, sky!.picture.scale.x];
  }, aspect);

/** Draw frames as for windows that have no shape, and then one as before: how high the view is. */
const heightAfterWindowsWithoutAShape = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer,
      { aspect } = r;
    for (const none of [Infinity, NaN, 0]) {
      r.aspect = none;
      r.updateCamera(k.world, 1 / 60);
    }
    r.aspect = aspect;
    r.updateCamera(k.world, 'at once');
    return r.view.h;
  });

test('the nebulas are one sheet, which fills the view in a window of any shape wherever the camera drifts', async ({
  page,
}) => {
  await plainPictures(page);
  await noPixels(page);
  await startFight(page);
  await skyReady(page);
  for (const [width, height] of [
    [320, 200],
    [500, 200],
    [200, 320],
  ]) {
    await resizeTo(page, width, height);
    const seen = await lookFromEveryCorner(page);
    for (const [left, bottom, right, top] of seen.corners) {
      expect(Math.max(left, bottom), `${width}x${height}`).toBeLessThanOrEqual(-1);
      expect(Math.min(right, top), `${width}x${height}`).toBeGreaterThanOrEqual(1);
    }
    expect(seen.big).toBe(0);
  }
  // A window with no height or no size at all has no shape to fit.
  for (const aspect of [Infinity, NaN, 0]) {
    const [before, after] = await fitTheSkyTo(page, aspect);
    expect(after, `aspect ${aspect}`).toBe(before);
  }
  // Nor does a frame drawn in one lose the camera once there is a window again.
  const height = await heightAfterWindowsWithoutAShape(page);
  expect(height).toBeGreaterThan(0);
});

/** How many stars each tenth of the window's width has, from three places (`columns`), and where the sky's camera is either side
 * of each edge of the arena (`edges`). */
const starsAndEdges = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer,
      sky = r.sky!,
      { width, height } = r.arena;
    const look = (x: number, y: number) => {
      k.world!.ships.forEach((s) => {
        s.x = x;
        s.y = y;
      });
      r.updateCamera(k.world, 'at once');
      r.render(k.world, 0);
      r.bgCamera.updateMatrixWorld();
      return r.bgCamera.position.toArray();
    };
    /** How many stars each tenth of the window's width has, behind the nebulas and in front. */
    const starsByTenth = () =>
      sky.stars.map((stars) => {
        const at = stars.geometry.getAttribute('position'),
          count = new Array<number>(10).fill(0),
          p = stars.position.clone();
        stars.updateWorldMatrix(true, false);
        for (let i = 0; i < at.count; i++) {
          p.fromBufferAttribute(at, i).applyMatrix4(stars.matrixWorld).project(r.bgCamera);
          if (Math.abs(p.x) < 1 && Math.abs(p.y) < 1) count[Math.floor((p.x + 1) * 5)]++;
        }
        return count;
      });
    const columns = [
      [0, 0],
      [width / 2 - 1, 0],
      [-width / 4, height / 4],
    ].map(([x, y]) => {
      look(x, y);
      return starsByTenth();
    });
    return {
      columns,
      edges: [
        [look(width / 2 - 1, 0), look(1 - width / 2, 0)],
        [look(0, height / 2 - 1), look(0, 1 - height / 2)],
      ],
    };
  });

test('stars reach every part of the widest window, and the sky stays put when the camera wraps around the arena', async ({
  page,
}) => {
  await noPixels(page);
  await startFight(page);
  await resizeTo(page, 640, 180);
  const seen = await starsAndEdges(page);
  for (const count of seen.columns.flat()) expect(Math.min(...count), JSON.stringify(count)).toBeGreaterThan(5);
  for (const [one, other] of seen.edges)
    expect(Math.hypot(one[0] - other[0], one[1] - other[1]), 'one step across the edge').toBeLessThan(1);
});

/** The matches, of twelve, in which two of the big galaxies are drawn over each other. */
const seedsWithOverlappingGalaxies = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer,
      out: string[] = [];
    r.composer.render = () => {};
    k.setRendering(true);
    for (let seed = 1; seed <= 12; seed++) {
      k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed });
      k.tick(1 / 60);
      // Where each is on the screen and how big, both in shares of its distance.
      const big = r.sky!.galaxies.slice(0, k.config.game.render.galaxyCount).map((m) => {
        const d = r.bgCamera.position.z - m.position.z;
        return { x: m.position.x / d, y: m.position.y / d, r: m.scale.x / d / 2 };
      });
      big.forEach((a, i) =>
        big.slice(i + 1).forEach((b) => {
          if (Math.hypot(a.x - b.x, a.y - b.y) < 0.8 * (a.r + b.r)) out.push(`seed ${seed}`);
        }),
      );
    }
    return out;
  });

test('the big galaxies stay clear of each other in a window taller than wide', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await resizeTo(page, 200, 320);
  const overlaps = await seedsWithOverlappingGalaxies(page);
  expect(overlaps).toEqual([]);
});

/** Start matches until one has a planet: where in the workers' jobs the last face of the `planet` and the first of the `sky` are,
 * and how many `faces` there are. */
const picturesAskedFor = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      kinds: string[] = [],
      post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      kinds.push((args[0] as { job: { kind: string } }).job.kind);
      (post as (...a: unknown[]) => void).apply(this, args);
    } as typeof post;
    k.setRendering(true);
    // (Seeds until one has a planet: stars and black holes need no pictures.)
    for (let seed = 1; seed < 50 && !kinds.includes('planet'); seed++) {
      kinds.length = 0;
      k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed });
      k.tick(1 / 60);
    }
    Worker.prototype.postMessage = post;
    return {
      planet: kinds.lastIndexOf('planet'),
      faces: kinds.filter((k) => k === 'planet').length,
      sky: kinds.indexOf('sky'),
    };
  });

test("the central body's pictures are asked for before the sky's", async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  const asked = await picturesAskedFor(page);
  expect(asked.faces, 'all of it: with few workers, what is asked for later waits for the sky').toBe(6);
  expect(asked.sky).toBeGreaterThan(asked.planet);
});

/** With the nebulas' painting filled with one colour and alpha: how many pixels of the stars and galaxies behind it show through
 * a `clear` sky and thick `dust`, and of the stars in `front` through dust; and how much red an empty sky has (`dark`), and
 * with `gas`. */
const brightPixelsThroughDust = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer,
      { picture } = r.sky!;
    r.root.visible = false;
    r.shake = 0;
    const map = picture.material.map as import('three').DataTexture;
    const { data } = map.image as { data: Uint8Array };
    /** Fill the painting with one colour and alpha; return how many pixels are brighter than that leaves an empty sky. */
    const count = (rgba: number[], show: (m: import('three').Object3D) => boolean) => {
      for (let i = 0; i < data.length; i++) data[i] = rgba[i % 4];
      map.needsUpdate = true;
      const draw = (on: (m: import('three').Object3D) => boolean) => {
        for (const m of r.sky!.obj.children) if (m !== picture) m.visible = on(m);
        for (const m of picture.children) m.visible = false;
        r.render(k.world, 0);
        const copy = new OffscreenCanvas(r.canvas.width, r.canvas.height).getContext('2d')!;
        copy.drawImage(r.canvas, 0, 0);
        return copy.getImageData(0, 0, r.canvas.width, r.canvas.height).data;
      };
      const empty = draw(() => false),
        full = draw(show);
      let more = 0;
      for (let i = 0; i < full.length; i += 4)
        if (full[i] + full[i + 1] + full[i + 2] > empty[i] + empty[i + 1] + empty[i + 2] + 12) more++;
      return { more, level: empty[0] };
    };
    const behind = (m: import('three').Object3D) => m.renderOrder < picture.renderOrder,
      inFront = (m: import('three').Object3D) => m.renderOrder > picture.renderOrder;
    return {
      clear: count([0, 0, 0, 0], behind).more,
      dust: count([0, 0, 0, 255], behind).more,
      front: count([0, 0, 0, 255], inFront).more,
      dark: count([0, 0, 0, 0], behind).level,
      gas: count([128, 0, 0, 0], behind).level,
    };
  });

test('dust hides the galaxies and stars behind it, not the stars in front, and its gas adds light', async ({
  page,
}) => {
  await plainPictures(page);
  await startFight(page, { seen: false });
  await skyReady(page);
  const lit = await brightPixelsThroughDust(page);
  expect(lit.clear, 'seen through clear sky').toBeGreaterThan(50);
  expect(lit.dust, 'hidden by thick dust').toBe(0);
  expect(lit.front).toBeGreaterThan(50);
  expect(lit.gas).toBeGreaterThan(lit.dark + 30);
});

test('the canvas has no antialiasing of its own, and the slingshot ring is one shape', async ({ page }) => {
  await noPixels(page);
  await startFight(page);
  const seen = await page.evaluate(() => {
    const r = window.starMelee.renderer;
    return {
      antialias: r.gl.getContext().getContextAttributes()!.antialias,
      ring: r.centralBody!.slingRing?.type,
      parts: r.centralBody!.slingRing?.children.length,
    };
  });
  expect(seen).toEqual({ antialias: false, ring: 'Mesh', parts: 0 });
});

/** Lose the GPU's context and get it back, and draw an empty frame: how blue it is. */
const blueOfTheFirstFrameAfterAReset = (page: Page) =>
  page.evaluate(async () => {
    const k = window.starMelee,
      r = k.renderer,
      { canvas, gl } = r;
    const event = (name: string) => new Promise((done) => canvas.addEventListener(name, done, { once: true }));
    const ext = gl.getContext().getExtension('WEBGL_lose_context')!;
    const lost = event('webglcontextlost');
    ext.loseContext();
    await lost;
    await new Promise((done) => setTimeout(done)); // (it can't be asked back until the event has been dealt with)
    const back = event('webglcontextrestored');
    ext.restoreContext();
    await back;
    r.scene.visible = r.bgScene.visible = false;
    r.render(k.world, 0);
    const copy = new OffscreenCanvas(1, 1).getContext('2d')!;
    copy.drawImage(canvas, 0, 0);
    r.scene.visible = r.bgScene.visible = true;
    return copy.getImageData(0, 0, 1, 1).data[2];
  });

/** How bright the middle of a ship is, and the picture with nothing in it but what it is cleared to. */
const brightnessOfAShipAndOfSpace = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer,
      s = k.world!.ships[1];
    k.world!.ships.forEach((s, i) => {
      s.x = i ? 0 : 160;
      s.y = 700;
      s.vx = s.vy = 0;
      s.angle = 0 as typeof s.angle;
    });
    r.updateCamera(k.world, 'at once');
    r.shake = 0;
    const draw = () => {
      r.render(k.world, 0);
      const copy = new OffscreenCanvas(r.canvas.width, r.canvas.height).getContext('2d')!;
      copy.drawImage(r.canvas, 0, 0);
      return copy;
    };
    const mean = (d: Uint8ClampedArray) => {
      const sum = [0, 0, 0];
      d.forEach((v, i) => {
        if (i % 4 < 3) sum[i % 4] += v;
      });
      return sum.map((v) => v / (d.length / 4));
    };
    const picture = draw(),
      spot = r.shipSpots(k.world!)[1],
      scale = r.canvas.width / innerWidth,
      half = Math.max(4, Math.round((spot.r * scale) / 3));
    const ship = mean(
      picture.getImageData(Math.round(spot.x * scale) - half, Math.round(spot.y * scale) - half, 2 * half, 2 * half)
        .data,
    );
    r.scene.visible = r.bgScene.visible = false;
    const empty = mean(draw().getImageData(0, 0, r.canvas.width, r.canvas.height).data);
    r.scene.visible = r.bgScene.visible = true;
    return { ship: ship[0] + ship[1] + ship[2], empty, id: s.id };
  });

/** How many shaders each of a few matches in a row builds. */
const shadersBuilt = (page: Page, matches: number) =>
  page.evaluate(async (matches) => {
    const k = window.starMelee,
      gl = k.renderer.gl.getContext() as WebGL2RenderingContext;
    let n = 0;
    const link = gl.linkProgram;
    gl.linkProgram = (p) => {
      n++;
      link.call(gl, p);
    };
    const counts: number[] = [];
    for (let match = 0; match < matches; match++) {
      k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [false, false], seed: 5 });
      // (Shaders may be asked for once a picture that is painted elsewhere is there.)
      for (let i = 0; i < 3 || k.renderer.arriving; i++) {
        window.unpainted(() => k.tick(1 / 60));
        await new Promise(requestAnimationFrame);
      }
      counts.push(n);
      n = 0;
    }
    gl.linkProgram = link;
    return counts;
  }, matches);

test('after a real reset of the GPU the sky and the ships are as bright as before', async ({ page }) => {
  // All is built twice over, before and after the reset: 11 to 23 s on CI, and five times that on the slowest machine it has given us.
  test.setTimeout(150_000);
  await plainPictures(page);
  await startFight(page, { seen: false, reflections: true });
  await skyReady(page);
  expect((await shadersBuilt(page, 2))[1], 'shaders built for a match just like the last').toBe(0);
  const before = await brightnessOfAShipAndOfSpace(page);
  expect(before.ship, 'the ship is lit').toBeGreaterThan(20);
  // The deep blue of EMPTY_SPACE (src/render/textures/skygen.ts), which the nebulas are painted to go with, as it comes out on the screen.
  [4, 9, 31].forEach((v, i) => expect(Math.abs(before.empty[i] - v), `empty space is ${before.empty}`).toBeLessThan(2));
  const firstFrame = await blueOfTheFirstFrameAfterAReset(page);
  expect(firstFrame, 'deep blue from the first frame on').toBeGreaterThan(20);
  // (New shaders are built in the background, and what needs them waits out of sight.)
  let after = before;
  await expect
    .poll(
      async () => {
        after = await brightnessOfAShipAndOfSpace(page);
        return Math.abs(after.ship / before.ship - 1);
      },
      { timeout: 40_000 },
    )
    .toBeLessThan(0.05);
  after.empty.forEach((v, i) => expect(v).toBeCloseTo(before.empty[i], 0));

  // A match freed from here on leaves its shaders for the next, as before the reset.
  expect((await shadersBuilt(page, 3)).slice(1), 'after the reset').toEqual([0, 0]);
});

/** Pixels a CSS pixel that each part of the picture is drawn with. */
const sharpnessDrawn = (page: Page) =>
  page.evaluate(() => {
    const r = window.starMelee.renderer;
    return {
      canvas: r.canvas.width / innerWidth,
      composer: r.composer.renderTarget1.width / innerWidth,
      stars: r.sky!.starMaterial.uniforms.pixelRatio.value as number,
      cluster: r.sky!.clusterMaterial.uniforms.pixelRatio.value as number,
    };
  });

const stopListeningForTheDensity = (page: Page) =>
  page.evaluate(() => {
    const r = window.starMelee.renderer;
    r.densityChange?.removeEventListener('change', r.onResize);
  });

const stopListeningForResizes = (page: Page) =>
  page.evaluate(() => window.removeEventListener('resize', window.starMelee.renderer.onResize));

const nextMatchHasANewSky = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      last = k.renderer.sky;
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 77 });
    k.tick(1 / 60);
    return k.renderer.sky !== last;
  });

test("the arena is drawn at the screen's own sharpness when that changes, with or without a resize", async ({
  page,
}) => {
  await noPixels(page);
  await startFight(page);
  const cdp = await page.context().newCDPSession(page);
  const size = () => sharpnessDrawn(page);
  expect(await size()).toEqual({ canvas: 1, composer: 1, stars: 1, cluster: 1 });
  const change = async (density: number, width: number, how: string) => {
    // (The window narrows a little each time, or this emulated screen tells the page nothing at all.)
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height: 200,
      deviceScaleFactor: density,
      mobile: false,
    });
    await expect
      .poll(size, { message: `${density} pixels a CSS pixel, ${how}` })
      .toEqual({ canvas: density, composer: density, stars: density, cluster: density });
  };
  // Zooming the browser resizes the page.
  await stopListeningForTheDensity(page);
  await change(2, 318, 'told by the resize alone');
  // Another screen may not: then only the change of density tells it, each time.
  await stopListeningForResizes(page);
  for (const [i, density] of [1.5, 1, 2].entries()) await change(density, 316 - 2 * i, 'told by the density alone');
  // The next match's sky starts out right.
  expect(await nextMatchHasANewSky(page), 'a new sky').toBe(true);
  expect(await size()).toEqual({ canvas: 2, composer: 2, stars: 2, cluster: 2 });
});

/** The size of the canvas, and what of it is drawn on. */
const canvasAndViewport = (page: Page) =>
  page.evaluate(() => {
    const { gl, canvas } = window.starMelee.renderer,
      context = gl.getContext();
    return {
      canvas: [0, 0, canvas.width, canvas.height],
      drawnOn: [...(context.getParameter(context.VIEWPORT) as Int32Array)],
    };
  });

test.describe('at 1.25 pixels a CSS pixel', () => {
  test.use({ viewport: { width: 318, height: 203 }, deviceScaleFactor: 1.25 }); // (which leaves half a pixel or more over, both ways)

  test('the picture fills the canvas pixel for pixel, not stretched', async ({ page }) => {
    await noPixels(page);
    await startFight(page);
    const { canvas, drawnOn } = await canvasAndViewport(page);
    expect(canvas).toEqual([0, 0, 397, 253]);
    expect(drawnOn).toEqual(canvas);
  });
});

/** How far across the brightest star is drawn, in pixels. */
const widthOfTheBrightestStar = (page: Page) =>
  page.evaluate(() => {
    const { gl, sky, bgCamera } = window.starMelee.renderer,
      stars = sky!.stars[1];
    const Points = stars.constructor as new (
      ...parts: ConstructorParameters<typeof import('three').Points>
    ) => typeof stars;
    const one = new Points(stars.geometry.clone(), sky!.starMaterial),
      { position, size, color } = one.geometry.attributes;
    position.setXYZ(0, 0, 0, bgCamera.position.z - 1000);
    size.setX(0, 40);
    color.setXYZ(0, 1, 1, 1);
    one.geometry.setDrawRange(0, 1);
    one.frustumCulled = false;
    const camera = bgCamera.clone();
    camera.position.x = camera.position.y = 0;
    gl.setRenderTarget(null);
    gl.setClearColor(0, 1);
    gl.clear();
    gl.render(one, camera);
    const { drawingBufferWidth: w, drawingBufferHeight: h } = gl.getContext(),
      px = new Uint8Array(w * h * 4);
    gl.getContext().readPixels(0, 0, w, h, gl.getContext().RGBA, gl.getContext().UNSIGNED_BYTE, px);
    let left = w,
      right = -1;
    for (let i = 0; i < w * h; i++)
      if (px[i * 4 + 2] > 8) {
        left = Math.min(left, i % w);
        right = Math.max(right, i % w);
      }
    return right - left + 1;
  });

/** Start another match, and say how much its stars are shrunk. */
async function shrinkOfTheNextMatchsStars(page: Page): Promise<number[]> {
  await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 77 });
    window.unpainted(() => k.tick(1 / 60));
  });
  return page.evaluate(() => {
    const s = window.starMelee.renderer.sky!;
    return [s.starMaterial, s.clusterMaterial].map((m) => m.uniforms.shrink.value as number);
  });
}

test("the stars are smaller in a low window, such as a phone's, so they don't crowd it", async ({ page }) => {
  await page.setViewportSize({ width: 200, height: 720 });
  await startFight(page, { seen: false });
  const across = () => widthOfTheBrightestStar(page);
  const full = await across();
  expect(full, 'the star is drawn').toBeGreaterThan(10);
  await page.setViewportSize({ width: 200, height: 360 });
  await expect.poll(async () => (await across()) / full, { message: 'half as high' }).toBeLessThan(0.65);
  expect((await across()) / full).toBeGreaterThan(0.35);
  // The next match's sky starts out right.
  const next = await shrinkOfTheNextMatchsStars(page);
  expect(next).toEqual([0.5, 0.5]);
});

/** Have the game replace its renderer, as an online match with the host's own settings does, and count in `window.oldResizes`
 * how often the old one is resized from now on. */
const replaceTheRendererAndCountItsResizes = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      old = k.renderer;
    // (What an online match with the host's own settings does.)
    k.useRuleset({ ...k.ruleset, rules: { ...k.ruleset.rules, game: structuredClone(k.config.game) } });
    if (k.renderer === old) throw new Error('the renderer was not replaced');
    const w = window as unknown as { oldResizes: number };
    w.oldResizes = 0;
    const resize = old.resize.bind(old);
    old.resize = () => {
      w.oldResizes++;
      resize();
    };
  });

test("a renderer that has handed its canvas to the next one no longer follows the screen's sharpness", async ({
  page,
}) => {
  await noPixels(page);
  await startFight(page);
  const cdp = await page.context().newCDPSession(page);
  await replaceTheRendererAndCountItsResizes(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 318,
    height: 200,
    deviceScaleFactor: 2,
    mobile: false,
  });
  await expect.poll(() => page.evaluate(() => window.starMelee.renderer.canvas.width / innerWidth)).toBe(2);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))));
  expect(await page.evaluate(() => (window as unknown as { oldResizes: number }).oldResizes)).toBe(0);
});

/** Draw a fight and ask for an enormous number of particles and a big explosion: how much was made of each. */
const makeTheMostOfEverything = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer;
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [false, false], seed: 5 });
    k.setRendering(true);
    k.tick(1 / 60);
    r.spawnParticles({ x: 0, y: 0 }, 1e9, '#ffffff', 10, 5);
    r.explosions.ship({ x: 0, y: 0 }, 50, '#ffffff', null);
    return { particles: r.pool.live, puffs: r.explosions.sprites.length, blasts: r.explosions.pending.length };
  });

test('a config that asks for the most stars and explosions it may still draws, within limits', async ({ page }) => {
  await noPixels(page);
  await openGame(page, {
    tweaks: {
      'config/game.json': {
        render: {
          starCount: 100_000,
          galaxyCount: 500,
          distantGalaxyCount: 500,
          explosion: { fireballPuffs: 500, secondaryBlasts: 500, sparks: 10_000, extraShards: 500 },
        },
      },
    },
  });
  const made = await makeTheMostOfEverything(page);
  expect(made.particles).toBe(4000);
  expect(made.puffs).toBeLessThan(500);
  expect(made.blasts).toBeLessThanOrEqual(50);
});

/** Draw a frame: what each resolve of the smoothed buffer copies, how often the arena is drawn, and the bit for colours. */
const resolvesOfAFrame = (page: Page) =>
  page.evaluate(() => {
    const { renderer: r } = window.starMelee,
      ctx = r.gl.getContext() as WebGL2RenderingContext,
      resolves: number[] = [];
    let scenes = 0;
    const render = r.gl.render.bind(r.gl);
    ctx.blitFramebuffer = (...args) => {
      resolves.push(args[8]);
    };
    r.gl.render = (scene, camera) => {
      if (scene === r.scene) scenes++;
      render(scene, camera);
    };
    r.composer.render(0);
    return { resolves, scenes, colours: ctx.COLOR_BUFFER_BIT };
  });

test('the smoothed picture is copied out once a frame, without its depths, however many copies of the arena are drawn', async ({
  page,
}) => {
  await noPixels(page);
  await startFight(page);
  const { resolves, scenes, colours } = await resolvesOfAFrame(page);
  expect(scenes, 'copies of the arena drawn').toBeGreaterThan(1);
  expect(resolves, 'what each resolve copies').toEqual([colours]);
});

/** Have the smoothed buffer made again and draw three frames: the samples of each buffer made. */
const samplesOfANewBuffer = (page: Page) =>
  page.evaluate(() => {
    const { renderer: r } = window.starMelee,
      ctx = r.gl.getContext() as WebGL2RenderingContext,
      made: number[] = [];
    const store = ctx.renderbufferStorageMultisample.bind(ctx);
    ctx.renderbufferStorageMultisample = (...args) => {
      made.push(args[1]);
      store(...args);
    };
    r.composer.setSize(300, 180); // (which has it made again)
    for (let i = 0; i < 3; i++) r.composer.render(0);
    return made;
  });

test('every frame is drawn into the same smoothed buffer', async ({ page }) => {
  await noPixels(page);
  await startFight(page);
  const made = await samplesOfANewBuffer(page);
  expect(made, 'samples of its colours and of its depths').toEqual([4, 4]);
});

/** How many times a frame draws something other than the arena and the sky. */
const passesBesideTheScenes = (page: Page) =>
  page.evaluate(() => {
    const { renderer: r } = window.starMelee,
      render = r.gl.render.bind(r.gl);
    let passes = 0;
    r.gl.render = (scene, camera) => {
      if (scene !== r.scene && scene !== r.bgScene) passes++;
      render(scene, camera);
    };
    r.composer.render(0);
    return passes;
  });

test('low detail draws no glow', async ({ page }) => {
  await noPixels(page);
  await startFight(page, { query: '?quality=low' });
  const passes = await passesBesideTheScenes(page);
  expect(passes, 'only the one that puts the picture on the screen').toBe(1);
});

/** Light a flash in the middle of the view, whose shader is built. */
async function startFlash(page: Page): Promise<void> {
  await startFight(page, { seen: false });
  await page.evaluate(() => {
    const { renderer: r } = window.starMelee;
    r.flash(r.view, 200, '#ffffff', 9);
    window.unpainted(() => r.composer.render(0));
  });
}

/** All the light in the picture, with the glow at no strength and at 3. */
const lightWithoutAndWithGlow = (page: Page) =>
  page.evaluate(() => {
    const { renderer: r } = window.starMelee,
      ctx = r.gl.getContext();
    /** All the light in the picture. */
    const light = (strength: number) => {
      r.glowPass.strength = strength;
      r.composer.render(0);
      const { drawingBufferWidth: w, drawingBufferHeight: h } = ctx,
        pixels = new Uint8Array(4 * w * h);
      ctx.readPixels(0, 0, w, h, ctx.RGBA, ctx.UNSIGNED_BYTE, pixels);
      return pixels.reduce((sum, v, i) => (i % 4 < 3 ? sum + v : sum), 0);
    };
    return [light(0), light(3)];
  });

test('what is bright glows', async ({ page }) => {
  await startFlash(page);
  const [without, glowing] = await lightWithoutAndWithGlow(page);
  expect(glowing).toBeGreaterThan(without * 1.1);
});

/** Draw a frame with a strong glow: how many values of the picture were `lit` before the glow pass, and how many it `changed`. */
const whatTheGlowPassChanges = (page: Page) =>
  page.evaluate(() => {
    const { renderer: r } = window.starMelee,
      { glowPass, composer } = r,
      frame = () => {
        const buffer = composer.readBuffer,
          pixels = new Uint16Array(4 * buffer.width * buffer.height);
        r.gl.readRenderTargetPixels(buffer, 0, 0, buffer.width, buffer.height, pixels);
        return pixels;
      };
    let changed = -1,
      lit = 0;
    const render = glowPass.render.bind(glowPass);
    glowPass.strength = 3;
    glowPass.render = (...args) => {
      const before = frame();
      render(...args);
      changed = frame().filter((v, i) => v !== before[i]).length;
      lit = before.filter((v) => v > 0).length;
    };
    composer.render(0);
    return { lit, changed };
  });

test('the glow is worked out without adding it to the frame, as the last pass does that', async ({ page }) => {
  await startFlash(page);
  const { lit, changed } = await whatTheGlowPassChanges(page);
  expect(lit, 'there is a picture in it').toBeGreaterThan(1000);
  expect(changed).toBe(0);
});
