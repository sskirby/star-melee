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
import { rollTheme } from '../../../../src/sim/theme.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { readJson } from '../../../support/helpers.ts';

const SIZE = 48;
const LOOKS = ['terran', 'water', 'ice', 'magma', 'gas'];
const COLORS = ['#2b6fb3', '#3f8f5a', '#c9b27a', '#e8e8f0'];
const whole = (spec: PlanetSpec, seed = 7): PlanetPixels[] =>
  Array.from({ length: PLANET_FACES }, (_, f) => planetPixels(spec, seed, f, SIZE));

/** Where the GPU looks in a cube map for a direction (the table in the OpenGL ES 3.0 specification, section 3.8.10). */
function lookedUp([x, y, z]: [number, number, number], size: number): { face: number; i: number; j: number } {
  const ax = Math.abs(x),
    ay = Math.abs(y),
    az = Math.abs(z);
  const [face, s, t, m] =
    ax >= ay && ax >= az
      ? x > 0
        ? [0, -z, -y, ax]
        : [1, z, -y, ax]
      : ay >= az
        ? y > 0
          ? [2, x, z, ay]
          : [3, x, -z, ay]
        : z > 0
          ? [4, x, -y, az]
          : [5, -x, -y, az];
  return { face, i: Math.floor(((s / m + 1) / 2) * size), j: Math.floor(((t / m + 1) / 2) * size) };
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

for (const look of LOOKS) {
  test(`a ${look} planet is the same every time, faces outwards, and has no seams`, () => {
    const spec = { look, colors: COLORS, clouds: 0.6 },
      faces = whole(spec);
    assert.deepEqual(planetPixels(spec, 7, 3, SIZE), faces[3]);
    assert.notDeepEqual(planetPixels(spec, 8, 3, SIZE).surface, faces[3].surface, 'another seed is another world');
    // How much each picture changes from one pixel to the next: within a face, and over its right and bottom edges.
    const steps = { surface: [0, 0], relief: [0, 0], clouds: [0, 0] },
      counts = [0, 0];
    let hilly = 0;
    faces.forEach(({ relief }, f) => {
      for (let j = 0; j < SIZE; j++)
        for (let i = 0; i < SIZE; i++) {
          const px = (j * SIZE + i) * 4,
            d = faceDirection(f, SIZE, i, j, [0, 0, 0]);
          const out = d.reduce((sum, x, k) => sum + x * (relief[px + k] / 127.5 - 1), 0);
          assert.ok(out > 0.2, `the ground at face ${f} (${i}, ${j}) faces ${out} outwards`);
          if (out < 0.995) hilly++;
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
        }
    });
    assert.ok(hilly > (look === 'gas' ? 0.005 : 0.03) * 6 * SIZE * SIZE, `slopes on ${hilly} pixels`);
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

test('a gas giant has a great spot, in the north and turned to the eye at the start, and belts of its odd colours', () => {
  const plain = ['#808080', '#a0a0a0', '#606060', '#c0c0c0'],
    EYE = 4; // (the face towards the eye)
  // How many pixels are clearly more of one channel than of another.
  const tinted = ({ surface }: PlanetPixels, more: number, less: number) => {
    let n = 0;
    for (let i = 0; i < surface.length; i += 4) if (surface[i + more] > surface[i + less] + 60) n++;
    return n / (SIZE * SIZE);
  };
  for (const seed of [1, 7, 20, 31, 44]) {
    const red = whole({ look: 'gas', colors: [...plain, '#ff0000', '#909090', '#707070'] }, seed),
      spotted = red.map((f) => tinted(f, 0, 2));
    assert.ok(
      spotted[EYE] > 0.03 && spotted[EYE] < 0.25,
      `seed ${seed}: a red spot on ${spotted[EYE]} of the near side`,
    );
    assert.ok(
      Math.max(spotted[1], spotted[2], spotted[3], spotted[5]) < 0.01,
      `seed ${seed}: and nowhere else, ${spotted}`,
    );
    // North is up: the spot stays clear of the rings, which cross the south.
    let north = 0,
      south = 0;
    red[EYE].surface.forEach((r, i, px) => {
      if (i % 4 === 0 && r > px[i + 2] + 60) {
        if (i < px.length / 2) north++;
        else south++;
      }
    });
    assert.ok(north > south * 4, `seed ${seed}: ${north} pixels of the spot north of the equator, ${south} south`);
    const belts = whole({ look: 'gas', colors: [...plain, '#808080', '#ffff00', '#0000ff'] }, seed);
    const share = (more: number, less: number) =>
      belts.reduce((sum, f) => sum + tinted(f, more, less), 0) / PLANET_FACES;
    assert.ok(
      share(0, 2) > 0.05 && share(2, 0) > 0.05,
      `seed ${seed}: warm belts on ${share(0, 2)}, cool ones on ${share(2, 0)}`,
    );
  }
});

test('clouds come with the setting: none at 0, more the higher it is', () => {
  const cover = (clouds: number) =>
    whole({ look: 'terran', colors: COLORS, clouds })
      .map((f) => f.clouds!.reduce((a, b) => a + b, 0))
      .reduce((a, b) => a + b, 0);
  assert.equal(planetPixels({ look: 'terran', clouds: 0 }, 7, 0, 8).clouds, null);
  const [few, some, many] = [0.2, 0.5, 0.9].map(cover);
  assert.ok(few * 1.5 < some && some * 1.3 < many, `${few}, ${some}, ${many}`);
});

test('a mod can leave everything out or name a look that does not exist', () => {
  assert.deepEqual(whole({ look: 'constructor' }), whole({}));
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

test('rings come as often as the type says, and change nothing else about a match', () => {
  const { game } = loadConfig(readJson),
    types = game.variety!.centralBodyTypes!;
  const rolled = (rings: number | undefined) => {
    game.variety!.centralBodyTypes = types.map((t) => ({ ...t, rings }));
    return Array.from({ length: 200 }, (_, seed) => rollTheme(game, seed));
  };
  const count = (themes: ReturnType<typeof rolled>) => themes.filter((t) => t.centralBody.rings).length;
  const never = rolled(undefined),
    half = rolled(0.5),
    always = rolled(1);
  assert.equal(count(never), 0);
  assert.equal(count(always), 200);
  assert.ok(count(half) > 70 && count(half) < 130, `${count(half)} of 200`);
  const plain = (themes: ReturnType<typeof rolled>) =>
    themes.map((t) => ({ ...t, centralBody: { ...t.centralBody, rings: false } }));
  assert.deepEqual(plain(always), plain(never));
  // What is rolled after the rings is what it was before there were any.
  assert.deepEqual(
    never.slice(0, 4).map((t) => t.background.seed),
    [997565, 831436, 677418, 578636],
  );
});
