import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  faceDirection,
  PLANET_FACES,
  planetPixels,
  type PlanetPixels,
  type PlanetSpec,
} from '../../../../src/render/textures/planetgen.ts';
import { rollTheme } from '../../../../src/sim/world/theme.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { readJson } from '../../../support/helpers.ts';

const SIZE = 48;
const LOOKS = ['terran', 'water', 'ice', 'magma', 'gas'];
const COLORS = ['#2b6fb3', '#3f8f5a', '#c9b27a', '#e8e8f0'];
const whole = (spec: PlanetSpec, seed = 7): PlanetPixels[] =>
  Array.from({ length: PLANET_FACES }, (_, f) => planetPixels(spec, seed, f, SIZE));

/** Where the GPU looks in a cube map for a direction (the table in the OpenGL ES 3.0 specification, section 3.8.10). */
function lookedUp([x, y, z]: [number, number, number], size: number): { face: number; i: number; j: number } {
  const [face, s, t, m] = axisLookedUp(x, y, z);
  return { face, i: Math.floor(((s / m + 1) / 2) * size), j: Math.floor(((t / m + 1) / 2) * size) };
}

/** The row of that table for a direction: the face, where on it before it is scaled, and the length along the axis that is longest. */
function axisLookedUp(x: number, y: number, z: number): [face: number, s: number, t: number, m: number] {
  const ax = Math.abs(x),
    ay = Math.abs(y),
    az = Math.abs(z);
  if (ax >= ay && ax >= az) return x > 0 ? [0, -z, -y, ax] : [1, z, -y, ax];
  if (ay >= az) return y > 0 ? [2, x, z, ay] : [3, x, -z, ay];
  return z > 0 ? [4, x, -y, az] : [5, -x, -y, az];
}

test("each pixel of a planet's pictures is made for the direction the GPU looks it up by", () => {
  for (let face = 0; face < PLANET_FACES; face++)
    for (const [i, j] of [
      [0, 0],
      [5, 1],
      [2, 6],
      [7, 7],
    ]) {
      assert.deepEqual(lookedUp(faceDirection(face, 8, i, j, [0, 0, 0]), 8), { face, i, j });
    }
});

/**
 * How much each picture of a planet changes from one pixel to the next, added up: within a face and over its right and
 * bottom edges (the two numbers of each), and how many pixels were compared of each kind.
 */
function stepsOver(faces: PlanetPixels[]) {
  const steps = { surface: [0, 0], relief: [0, 0], clouds: [0, 0] },
    counts = [0, 0];
  for (let f = 0; f < faces.length; f++)
    for (let j = 0; j < SIZE; j++)
      for (let i = 0; i < SIZE; i++)
        for (const [ni, nj] of [
          [i + 1, j],
          [i, j + 1],
        ]) {
          const n = lookedUp(faceDirection(f, SIZE, ni, nj, [0, 0, 0]), SIZE),
            over = n.face === f ? 0 : 1;
          counts[over]++;
          for (const layer of ['surface', 'relief', 'clouds'] as const) {
            const wide = layer === 'clouds' ? 1 : 4,
              a = faces[f][layer]!,
              b = faces[n.face][layer]!;
            for (let k = 0; k < Math.min(wide, 3); k++)
              steps[layer][over] += Math.abs(a[(j * SIZE + i) * wide + k] - b[(n.j * SIZE + n.i) * wide + k]);
          }
        }
  return { steps, counts };
}

for (const look of LOOKS) {
  const spec = { look, colors: COLORS, clouds: 0.6 };
  let painted: PlanetPixels[] | undefined;
  const made = () => (painted ??= whole(spec));

  test(`a ${look} planet is the same every time, and another seed is another world`, () => {
    assert.deepEqual(planetPixels(spec, 7, 3, SIZE), made()[3]);
    assert.notDeepEqual(planetPixels(spec, 8, 3, SIZE).surface, made()[3].surface);
  });

  test(`the ground of a ${look} planet faces outwards, with slopes on it`, () => {
    let hilly = 0;
    made().forEach(({ relief }, f) => {
      for (let j = 0; j < SIZE; j++)
        for (let i = 0; i < SIZE; i++) {
          const px = (j * SIZE + i) * 4,
            d = faceDirection(f, SIZE, i, j, [0, 0, 0]);
          const out = d.reduce((sum, x, k) => sum + x * (relief[px + k] / 127.5 - 1), 0);
          assert.ok(out > 0.2, `the ground at face ${f} (${i}, ${j}) faces ${out} outwards`);
          if (out < 0.995) hilly++;
        }
    });
    assert.ok(hilly > (look === 'gas' ? 0.005 : 0.03) * 6 * SIZE * SIZE, `slopes on ${hilly} pixels`);
  });

  test(`a ${look} planet has no seams`, () => {
    const { steps, counts } = stepsOver(made());
    for (const [layer, [inside, across]] of Object.entries(steps)) {
      assert.ok(
        across / counts[1] < (inside / counts[0]) * 1.5,
        `${layer}: a step over an edge changes it by ${across / counts[1]}, one elsewhere by ${inside / counts[0]}`,
      );
    }
  });
}

/** How much of a planet is above `over` in the fourth channel of a picture: the glint of the surface, or the lights of the relief. */
function share(faces: PlanetPixels[], layer: 'surface' | 'relief', over = 128): number {
  let n = 0;
  for (const f of faces) for (let i = 3; i < f[layer].length; i += 4) if (f[layer][i] > over) n++;
  return n / (faces.length * SIZE * SIZE);
}
let painted: PlanetPixels[] | undefined;
const terranPlanet = () => (painted ??= whole({ look: 'terran', colors: COLORS }));

test('seas glint: a terran planet has open water, and an ocean world more', () => {
  const terran = share(terranPlanet(), 'surface');
  assert.ok(terran > 0.2 && share(whole({ look: 'water', colors: COLORS }), 'surface') > terran);
});

test('a planet with more land has less sea', () => {
  assert.ok(share(whole({ look: 'terran', colors: COLORS, land: 0.3 }), 'surface') < share(terranPlanet(), 'surface'));
});

test('a gas giant has nothing that glints, and nothing that lights up at night', () => {
  const gas = whole({ look: 'gas', colors: COLORS });
  assert.deepEqual([share(gas, 'surface', 0), share(gas, 'relief', 0)], [0, 0]);
});

test('lava lights up a magma planet at night', () =>
  assert.ok(share(whole({ look: 'magma', colors: COLORS }), 'relief') > 0.05));

test('no city stands in the sea', () => {
  for (const f of terranPlanet())
    for (let i = 3; i < f.surface.length; i += 4) assert.ok(f.surface[i] < 128 || f.relief[i] === 0);
});

const PLAIN = ['#808080', '#a0a0a0', '#606060', '#c0c0c0'],
  EYE = 4; // (the face towards the eye)
const SEEDS = [1, 7, 20, 31, 44];
/** A gas giant whose spot is red. */
const redSpotted = (seed: number) => whole({ look: 'gas', colors: [...PLAIN, '#ff0000', '#909090', '#707070'] }, seed);
/** How much of a face is clearly more of one channel than of another. */
function tinted({ surface }: PlanetPixels, more: number, less: number): number {
  let n = 0;
  for (let i = 0; i < surface.length; i += 4) if (surface[i + more] > surface[i + less] + 60) n++;
  return n / (SIZE * SIZE);
}
/** How many red pixels a face has north and south of its middle. */
function redNorthAndSouth({ surface }: PlanetPixels) {
  let north = 0,
    south = 0;
  surface.forEach((r, i, px) => {
    if (i % 4 === 0 && r > px[i + 2] + 60) {
      if (i < px.length / 2) north++;
      else south++;
    }
  });
  return { north, south };
}

test('a gas giant has a great spot, turned to the eye at the start', () => {
  for (const seed of SEEDS) {
    const spotted = redSpotted(seed).map((f) => tinted(f, 0, 2));
    assert.ok(
      spotted[EYE] > 0.03 && spotted[EYE] < 0.25,
      `seed ${seed}: a red spot on ${spotted[EYE]} of the near side`,
    );
    assert.ok(
      Math.max(spotted[1], spotted[2], spotted[3], spotted[5]) < 0.01,
      `seed ${seed}: and nowhere else, ${spotted}`,
    );
  }
});

// North is up: the spot stays clear of the rings, which cross the south.
test("a gas giant's great spot is in the north", () => {
  for (const seed of SEEDS) {
    const { north, south } = redNorthAndSouth(redSpotted(seed)[EYE]);
    assert.ok(north > south * 4, `seed ${seed}: ${north} pixels of the spot north of the equator, ${south} south`);
  }
});

test('a gas giant has belts of its odd colours', () => {
  for (const seed of SEEDS) {
    const belts = whole({ look: 'gas', colors: [...PLAIN, '#808080', '#ffff00', '#0000ff'] }, seed);
    const share = (more: number, less: number) =>
      belts.reduce((sum, f) => sum + tinted(f, more, less), 0) / PLANET_FACES;
    assert.ok(
      share(0, 2) > 0.05 && share(2, 0) > 0.05,
      `seed ${seed}: warm belts on ${share(0, 2)}, cool ones on ${share(2, 0)}`,
    );
  }
});

/** How much cloud there is on a whole planet with this setting. */
const cover = (clouds: number) =>
  whole({ look: 'terran', colors: COLORS, clouds })
    .map((f) => f.clouds!.reduce((a, b) => a + b, 0))
    .reduce((a, b) => a + b, 0);

test('there are no clouds at a setting of 0', () => {
  assert.equal(planetPixels({ look: 'terran', clouds: 0 }, 7, 0, 8).clouds, null);
});

test('there are more clouds the higher the setting', () => {
  const [few, some, many] = [0.2, 0.5, 0.9].map(cover);
  assert.ok(few * 1.5 < some && some * 1.3 < many, `${few}, ${some}, ${many}`);
});

test('a mod can name a look that does not exist', () => {
  assert.deepEqual(whole({ look: 'constructor' }), whole({}));
});

test('a mod can leave out all but one colour', () => {
  assert.equal(planetPixels({ look: 'ice', colors: ['#334455'] }, 7, 0, 8).surface.length, 8 * 8 * 4);
});

test('polar ice starts where iceCaps says, and at 1 there is none', () => {
  // Ice doesn't glint, so an ocean world's poles show it.
  const poles = (iceCaps: number) => {
    const { surface } = planetPixels({ look: 'water', colors: COLORS, land: -9, iceCaps }, 7, 2, SIZE);
    let n = 0;
    for (let i = 3; i < surface.length; i += 4) if (surface[i] < 250) n++;
    return n;
  };
  const bare = poles(1);
  assert.equal(bare, poles(99));
  assert.ok(poles(0.8) > bare + 50, `${poles(0.8)} against ${bare}`);
});

test('no planet shader squares with pow, which is undefined below 0 and black on some GPUs', async () => {
  const source = await readFile(new URL('../../../../src/render/fx/planet.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /pow\([^;]*, 2\.0\)/);
});

/** The matches of 200 seeds where every type of central body has rings this often. */
function rolled(rings: number | undefined) {
  const { game } = loadConfig(readJson);
  game.variety!.centralBodyTypes = game.variety!.centralBodyTypes!.map((t) => ({ ...t, rings }));
  return Array.from({ length: 200 }, (_, seed) => rollTheme(game, seed));
}
const ringed = (themes: ReturnType<typeof rolled>) => themes.filter((t) => t.centralBody.rings).length;
const withoutRings = (themes: ReturnType<typeof rolled>) =>
  themes.map((t) => ({ ...t, centralBody: { ...t.centralBody, rings: false } }));

test('rings come as often as the type says', () => {
  assert.equal(ringed(rolled(undefined)), 0);
  assert.equal(ringed(rolled(1)), 200);
  const half = ringed(rolled(0.5));
  assert.ok(half > 70 && half < 130, `${half} of 200`);
});

test('rings change nothing else about a match', () => {
  const never = rolled(undefined);
  assert.deepEqual(withoutRings(rolled(1)), withoutRings(never));
  // What is rolled after the rings is what it was before there were any.
  assert.deepEqual(
    never.slice(0, 4).map((t) => t.background.seed),
    [997565, 831436, 677418, 578636],
  );
});
