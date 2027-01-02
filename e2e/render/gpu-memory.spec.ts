// Things that leave the arena give back what they held on the GPU: fight after
// fight, the renderer's count of geometries and textures stays where it was.
import type { Page } from '@playwright/test';
import { test, expect, openGame, noPixels } from '../support/fixtures.ts';
import { plainPictures } from '../support/fakes/painter.ts';
import { drawAFrame, picturesArrive } from './render.set-up.ts';

// Tiny: this counts what is built, not how it looks, and software GL pays per pixel.
test.use({ viewport: { width: 320, height: 200 } });
test.beforeEach(({ page }) => noPixels(page));

// Ships that launch decoys and drones and fire modelled shots, against each other.
const FIGHTS: [string, string][] = [
  ['red_marlin', 'bastion_carrier'],
  ['hive_kraken', 'shard_lattice'],
  ['ravager_hulk', 'red_marlin'],
];

/** Four rounds of the same fights. After each: what the GPU holds with only a fresh match on screen, how many ships died in the
 * round, and how many drones and shots went. */
const fightRounds = (page: Page) =>
  page.evaluate((fights) => {
    const k = window.starMelee;
    const out: { geometries: number; textures: number; deaths: number; removed: number }[] = [];
    let deaths = 0,
      removed = 0;
    /** A long stretch of fighting, drawing every fourth step. Near the end, one ship is destroyed, so it breaks up. */
    const fightOneOut = (ships: (typeof fights)[number]) => {
      k.startMatch({ ships, humans: [false, false], seed: 5 });
      let seen = new Set<number>();
      for (let i = 0; i < 240; i++) {
        if (i === 200) k.world!.damageShip(k.world!.ships[1], 999);
        k.setRendering(i % 4 === 0);
        k.tick(1 / 30);
        const now = new Set([...k.world!.drones, ...k.world!.projectiles].map((e) => e.id));
        for (const id of seen) if (!now.has(id)) removed++;
        seen = now;
      }
      deaths += k.world!.ships.filter((s) => !s.alive).length;
    };
    for (let round = 0; round < 4; round++) {
      deaths = removed = 0;
      for (const ships of fights) fightOneOut(ships);
      // Count with only a fresh match on screen, so nothing from the fights is still meant to be there.
      k.startMatch({ ships: fights[0], humans: [false, false], seed: 5 });
      k.setRendering(true);
      k.tick(1 / 30);
      const { geometries, textures } = k.renderer.gl.info.memory;
      out.push({ geometries, textures, deaths, removed });
    }
    return out;
  }, FIGHTS);

test('geometries and textures stay level over many fights', async ({ page }) => {
  test.setTimeout(120_000);
  await openGame(page);
  const rounds = await fightRounds(page);
  const counts = rounds.map(({ geometries, textures }) => ({ geometries, textures }));
  for (const r of rounds) {
    expect(r.deaths, 'a ship died and broke up in every fight').toBeGreaterThanOrEqual(3);
    expect(r.removed, 'drones and shots came and went').toBeGreaterThan(10);
  }
  // The first round builds what is kept for good (cached shots and drones,
  // the planet, shared shapes); the same fights again add nothing. Now and then the frame
  // that is counted has a passing effect in it, so one round may have a shape more: what is
  // never given back is still there in the round after.
  const later = counts.slice(2),
    least = (of: 'geometries' | 'textures') => Math.min(...later.map((c) => c[of]));
  expect({ geometries: least('geometries'), textures: least('textures') }, JSON.stringify(counts)).toEqual(counts[1]);
});

/** From the next load: `window.compiles` counts the shaders compiled. */
const countCompiles = (page: Page) =>
  page.addInitScript(() => {
    const w = window as Window & { compiles?: number };
    w.compiles = 0;
    for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) {
      const compile = C.prototype.compileShader;
      C.prototype.compileShader = function (s) {
        w.compiles!++;
        compile.call(this, s);
      };
    }
  });

/** Play the same fight twice: how many shaders the `first` compiled, and the one `again`. */
const compilesOfTwoFights = (page: Page) =>
  page.evaluate((ships) => {
    const k = window.starMelee;
    const w = window as Window & { compiles?: number };
    const play = () => {
      k.startMatch({ ships, humans: [false, false], seed: 5 });
      for (let i = 0; i < 60; i++) {
        k.setRendering(i % 4 === 0);
        k.tick(1 / 30);
      }
    };
    play();
    const first = w.compiles!;
    play();
    return { first, again: w.compiles! - first };
  }, FIGHTS[0]);

test('starting the same fight again compiles no shaders', async ({ page }) => {
  // Freeing the last material that uses a shader throws the compiled shader
  // away, so the next match would compile it again: a hitch as it starts.
  await countCompiles(page);
  await openGame(page);
  const compiles = await compilesOfTwoFights(page);
  expect(compiles.first, 'the first fight compiled its shaders').toBeGreaterThan(0);
  expect(compiles.again).toBe(0);
});

/** Seeds whose matches have a planet, a star and a black hole in the middle, each with a sky of its own. */
const lookSeeds = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    return (['planet', 'star', 'blackHole'] as const).map((kind) => {
      for (let seed = 1; seed < 500; seed++) {
        k.startMatch({ ships: ['red_marlin', 'tomb_scythe'], humans: [true, true], seed });
        if (k.world!.theme.centralBody.kind === kind) return seed;
      }
      throw new Error(`no seed under 500 has a ${kind}`);
    });
  });

/** Start a match and draw it, wait for its sky and planet to come from the workers, draw them too, and count what the GPU holds. */
async function drawnMatch(
  page: Page,
  seed: number,
  { rocks = true } = {},
): Promise<{ geometries: number; textures: number }> {
  await page.evaluate(
    ([seed, rocks]) => {
      const k = window.starMelee;
      k.startMatch({ ships: ['red_marlin', 'tomb_scythe'], humans: [true, true], seed });
      if (!rocks) k.world!.asteroids.length = 0; // (each shape of rock is kept for good from the first time it is seen, and every match shows others)
      k.setRendering(true);
      k.tick(1 / 60);
    },
    [seed, rocks] as const,
  );
  await picturesArrive(page);
  return page.evaluate(() => {
    const k = window.starMelee;
    k.tick(1 / 60);
    const { geometries, textures } = k.renderer.gl.info.memory;
    return { geometries, textures };
  });
}

test('a new sky and central body take the place of the last ones on the GPU', async ({ page }) => {
  await plainPictures(page);
  await openGame(page);
  const seeds = await lookSeeds(page);
  const rounds: Awaited<ReturnType<typeof drawnMatch>>[][] = [];
  for (let round = 0; round < 2; round++) {
    rounds.push([]);
    for (const seed of seeds) rounds[round].push(await drawnMatch(page, seed, { rocks: false }));
  }
  // (The very first match also brings what is kept for good.)
  expect(rounds[1].slice(1), JSON.stringify(rounds)).toEqual(rounds[0].slice(1));
});

/** From the next load: `window.buffers` counts the GPU's buffers. (three.js doesn't count those that hold where a batch's copies are.) */
const countBuffers = (page: Page) =>
  page.addInitScript(() => {
    const w = window as Window & { buffers?: number },
      { createBuffer, deleteBuffer } = WebGL2RenderingContext.prototype;
    w.buffers = 0;
    WebGL2RenderingContext.prototype.createBuffer = function () {
      w.buffers!++;
      return createBuffer.call(this);
    };
    WebGL2RenderingContext.prototype.deleteBuffer = function (b) {
      w.buffers!--;
      deleteBuffer.call(this, b);
    };
  });
const buffersHeld = (page: Page) => page.evaluate(() => (window as Window & { buffers?: number }).buffers);

/** Draw something with every simple shape that the renderer holds, then have the game replace it with another, as an online match
 * with the host's own settings does. */
const drawEveryShapeAndHandOn = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      old = k.renderer;
    old.flash({ x: 0, y: 0 }, 100, '#ffffff', 5); // (its simple shapes reach the GPU only once something is drawn with them)
    old.explosions.fireball({ x: 0, y: 0 }, 40, 12);
    old.explosions.wave({ x: 0, y: 0 }, 100, '#ffffff', 5);
    const addCloudsOfBothLooks = () => {
      for (const look of ['flak', 'fire'] as const)
        k.world!.zones.push({
          kind: 'zone',
          id: k.world!.nextId++,
          look,
          owner: k.world!.ships[0],
          x: 0,
          y: 0,
          vx: 0,
          vy: 0,
          radius: 50,
          dps: 0,
          damage: 0,
          shredsProjectiles: false,
          t: 9,
          duration: 9,
          acc: {},
          hit: {},
          color: '#ffffff',
          alive: true,
        });
    };
    const breakARockInView = () => {
      const [rock] = k.world!.asteroids,
        { x, y } = k.world!.ships[0];
      Object.assign(rock, { x, y });
      k.world!.damageAsteroid(rock, 99);
    };
    /** The puffs appear a moment apart, each with one of a few pictures. */
    const puffAndSmoke = () => {
      for (let i = 0; i < 10; i++) {
        old.explosions.sparkBurst({ x: 0, y: 0 }, 20, 50);
        old.explosions.smokeAt({ x: 0, y: 0 }, { vx: 0, vy: 0 });
        k.tick(1 / 60);
      }
    };
    addCloudsOfBothLooks();
    breakARockInView();
    puffAndSmoke();
    k.useRuleset({ ...k.ruleset, rules: { ...k.ruleset.rules, game: structuredClone(k.config.game) } });
    if (k.renderer === old) throw new Error('the renderer was not replaced');
  });

test('a renderer that hands its canvas on leaves nothing of its own on the GPU', async ({ page }) => {
  await plainPictures(page);
  await countBuffers(page);
  await openGame(page);
  const [seed] = await lookSeeds(page);
  const counts = [];
  for (let i = 0; i < 3; i++) {
    const held = await drawnMatch(page, seed);
    counts.push({ ...held, buffers: await buffersHeld(page) });
    await drawEveryShapeAndHandOn(page);
  }
  expect(counts[2], JSON.stringify(counts)).toEqual(counts[1]);
});

/** Begin a match and draw it, and begin the next before its pictures have come: the sky and central body of the first. */
const startTheNextBeforeThePicturesCome = (page: Page, seeds: number[]) =>
  page.evaluateHandle(([planet, star]) => {
    const k = window.starMelee;
    k.setRendering(true);
    const begin = (seed: number) => {
      k.startMatch({ ships: ['red_marlin', 'tomb_scythe'], humans: [true, true], seed });
      k.tick(1 / 60);
    };
    begin(planet);
    const { sky, centralBody } = k.renderer;
    begin(star);
    return { sky: sky!, body: centralBody! };
  }, seeds);
/** How much of a sky and central body is to be seen. */
const shownOfTheLastMatch = (late: Awaited<ReturnType<typeof startTheNextBeforeThePicturesCome>>) =>
  late.evaluate(({ sky, body }) => ({
    pictures: [sky.picture, ...sky.galaxies].filter((m) => m.visible).length,
    fading: sky.fadeIns.length,
    planet: body.planet!.obj.visible,
  }));

test('a planet whose picture arrives after the next match has begun is never shown', async ({ page }) => {
  await plainPictures(page);
  await openGame(page);
  const [planet, star] = await lookSeeds(page);
  const late = await startTheNextBeforeThePicturesCome(page, [planet, star]);
  await picturesArrive(page);
  expect(await shownOfTheLastMatch(late)).toEqual({ pictures: 0, fading: 0, planet: false });
});

type ExplosionPictures = import('@playwright/test').JSHandle<Window['starMelee']['renderer']['explosions']['pictures']>;
/** Which puffs have been given their picture: one that is not see-through all over. */
const puffsPainted = (pictures: ExplosionPictures) =>
  pictures.evaluate((p) =>
    p.puffs.map((t) => t.version > 1 && (t.image.data as Uint8ClampedArray).some((v) => v > 100)),
  );
/** Which puffs the GPU has, as they are now. */
const puffsOnGpu = (pictures: ExplosionPictures) =>
  pictures.evaluate((p) =>
    p.puffs.map(
      (t) => (window.starMelee.renderer.gl.properties.get(t) as { __version?: number }).__version === t.version,
    ),
  );
/** Count, in `n`, the pictures that are freed from now on. */
const countFreed = (pictures: ExplosionPictures) =>
  pictures.evaluateHandle((p) => {
    const freed = { n: 0 };
    for (const t of [...p.puffs, p.ring])
      t.addEventListener('dispose', () => {
        freed.n++;
      });
    return freed;
  });

test('the pictures of explosions are made once, and the next renderer goes on with them', async ({ page }) => {
  await noPixels(page);
  await plainPictures(page);
  await openGame(page);
  await drawAFrame(page);
  await picturesArrive(page);
  const first = await page.evaluateHandle(() => window.starMelee.renderer.explosions.pictures);
  const look = () => first.evaluate((p) => [...p.puffs, p.ring].map((t) => t.version));
  const made = await look();
  // Each puff has been blank and then given its picture, which is not see-through all over.
  expect(await puffsPainted(first)).toEqual([true, true, true]);
  // They are on the GPU already, not waiting for the first explosion.
  expect(await puffsOnGpu(first)).toEqual([true, true, true]);
  const freed = await countFreed(first);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.useRuleset({ ...k.ruleset, rules: { ...k.ruleset.rules, game: structuredClone(k.config.game) } });
    k.newWorld(
      k.config.ships.slice(0, 2).map((ship) => ({ ship })),
      1,
    );
  });
  await drawAFrame(page);
  expect(await first.evaluate((p) => window.starMelee.renderer.explosions.pictures === p)).toBe(true);
  expect(await look()).toEqual(made);
  expect(await freed.evaluate((f) => f.n)).toBe(0);
});
