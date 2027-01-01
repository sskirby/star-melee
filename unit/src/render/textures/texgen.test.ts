import '../../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Color, SRGBColorSpace } from 'three';
import {
  EMPTY_SPACE,
  facing,
  galaxyPixels,
  GALAXY_TYPES,
  NEBULA_KINDS,
  plan,
  skyPixels,
  texture,
  TEXTURE_WARP,
  towards,
} from '../../../../src/render/textures/skygen.ts';
import { makeRng } from '../../../../src/maths/util.ts';
import { near } from '../../../support/helpers.ts';
import { skyPalettes } from '../../../../src/render/views/sky.ts';

/** The share of a sky's pixels that are gas, dust, bare sky, and glare. */
function shares(sky: ArrayLike<number>) {
  let gas = 0,
    dust = 0,
    bare = 0,
    glaring = 0;
  for (let i = 0; i < sky.length; i += 4) {
    const light = (sky[i] + sky[i + 1] + sky[i + 2]) / 3;
    if (sky[i + 3] > 200 && light < 60) dust++;
    else if (light > 60) gas++;
    else if (light < 25) bare++;
    if (light > 200) glaring++;
  }
  const share = (n: number) => n / (sky.length / 4);
  return { gas: share(gas), dust: share(dust), bare: share(bare), glaring: share(glaring) };
}

for (const kind of NEBULA_KINDS) {
  const H = 135,
    spec = {
      kind,
      palettes: [
        ['#1a0b3a', '#c04f9e', '#ff9a8b'],
        ['#06213a', '#b8f3e0'],
      ],
      seed: 5,
    };
  let painted: ReturnType<typeof skyPixels> | undefined;
  const whole = () => (painted ??= skyPixels(spec, 0, H, H));

  test(`a sky of ${kind} made in bands matches one made whole`, () => {
    const cuts = [0, 40, 41, H];
    const joined = Buffer.concat(cuts.slice(1).map((y1, i) => Buffer.from(skyPixels(spec, cuts[i], y1, H))));
    assert.ok(joined.equals(Buffer.from(whole())));
  });

  test(`another seed makes another sky of ${kind}`, () => {
    assert.ok(!Buffer.from(skyPixels({ ...spec, seed: 6 }, 0, H, H)).equals(Buffer.from(whole())));
  });

  test(`a sky of ${kind} has gas, dust and bare sky in it, and no glare to hide the ships`, () => {
    const { gas, dust, bare, glaring } = shares(whole());
    assert.ok(gas > 0.03, `gas ${gas}`);
    assert.ok(dust > 0.02, `dust ${dust}`);
    assert.ok(bare > 0.1, `bare sky ${bare}`);
    assert.ok(glaring < 0.01, `ships stand out against it: ${glaring} glares`);
  });
}

/** Of the pixels of a sky: how many are of coloured gas, how many of those hide what is behind, and how many are bare. */
function behind(px: ArrayLike<number>) {
  let gas = 0,
    hidden = 0,
    bare = 0;
  for (let i = 0; i < px.length; i += 4) {
    const brightest = Math.max(px[i], px[i + 1], px[i + 2]);
    if (brightest > 60) {
      gas++;
      if (px[i + 3] > 128) hidden++;
    }
    if (brightest < 10 && px[i + 3] < 25) bare++;
  }
  return { gas, hidden, bare };
}

/** How much blue empty space has, as light. */
const SPACE_BLUE = new Color(EMPTY_SPACE).b;
/** How much blue is seen at this pixel of a sky of red gas, which adds none of its own: that of the empty space behind. */
const blueSeen = (px: ArrayLike<number>, o: number) =>
  new Color().setRGB(px[o + 2] / 255, 0, 0, SRGBColorSpace).r + SPACE_BLUE * (1 - px[o + 3] / 255);
const median = (values: number[]) => values.toSorted((a, b) => a - b)[values.length >> 1];

test('the coloured gas of a sky hides the galaxies behind it, and empty space shows them', () => {
  for (const kind of NEBULA_KINDS) {
    const px = skyPixels({ kind, palettes: [['#1a0b3a', '#c04f9e', '#ff9a8b']], seed: 5 }, 0, 135, 135);
    const { gas, hidden, bare } = behind(px);
    assert.ok(gas > 500, `${kind}: ${gas} pixels of gas`);
    // (The haze at the dust's lit edges is bright too, and see-through.)
    assert.ok(hidden / gas > 0.9, `${kind}: only ${hidden} of ${gas} hide what is behind`);
    assert.ok(bare > 500, `${kind}: ${bare} pixels of empty space`);
  }
});

test('gas keeps its colour over empty space, however much it hides', () => {
  const px = skyPixels({ kind: 'bubble', palettes: [['#ff0000']], seed: 5 }, 0, 135, 135);
  const blues: number[] = [];
  for (let i = 0; i < px.length; i += 4) if (px[i] > 130) blues.push(blueSeen(px, i));
  const usual = median(blues);
  assert.ok(blues.length > 500, `${blues.length} pixels of gas`);
  near(usual / SPACE_BLUE, 1, 0.1, `${usual} of ${SPACE_BLUE}`);
});

/** How blue the pixels are that are inside the dust close to the stars, where the gas behind is bright. */
function bluesInLitDust(spec: Parameters<typeof plan>[0]): number[] {
  const H = 270,
    W = 480;
  const px = skyPixels(spec, 0, H, H),
    { broad, light, aspect } = plan(spec);
  const blues: number[] = [];
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const x = (i / W - 0.5) * aspect,
        y = j / H - 0.5,
        { dust, thin, gas } = broad(x, y),
        o = (j * W + i) * 4;
      if (dust > 0.05 && thin < 0.05 && gas > 0.4 && Math.hypot(light.x - x, light.y - y) < 0.5)
        blues.push(blueSeen(px, o));
    }
  return blues;
}

test('dust in front of glowing gas stays as dark as it is painted', () => {
  // None of empty space's blue should show through it.
  const blues = bluesInLitDust({ kind: 'pillars', palettes: [['#ff0000']], seed: 5 });
  assert.ok(blues.length > 100, `${blues.length} pixels of dust`);
  assert.ok(median(blues) < SPACE_BLUE * 0.4, `${median(blues)} of ${SPACE_BLUE}`);
});

test('the far cloud hides what is behind it too', () => {
  const px = skyPixels({ kind: 'pillars', palettes: [['#000000'], ['#000000'], ['#ff0000']], seed: 5 }, 0, 135, 135);
  let cloud = 0,
    hidden = 0;
  for (let i = 0; i < px.length; i += 4)
    if (px[i] > 80) {
      cloud++;
      if (px[i + 3] > 170) hidden++;
    }
  assert.ok(cloud > 500, `${cloud} pixels of cloud`);
  assert.ok(hidden / cloud > 0.9, `only ${hidden} of ${cloud} hide what is behind`);
});

test('a slope is lit when it faces the stars', () => {
  // A hill at (0, 0) with the light up and to its right: the ground falls away to the right on its right side.
  const to = towards({ x: 3, y: 4 }, 0, 0);
  assert.deepEqual(to, { dx: 0.6, dy: 0.8, dist: 5 });
  assert.ok(facing(to, -1, 0) > 0, 'its right side');
  assert.ok(facing(to, 0, -1) > 0, 'its top side');
  assert.ok(facing(to, 1, 0) < 0, 'its left side');
});

/** How closely the two of each pair go together, from -1 to 1 (Pearson). */
function correlation(pairs: [number, number][]): number {
  let a = 0,
    b = 0,
    aa = 0,
    bb = 0,
    ab = 0;
  for (const [x, y] of pairs) {
    a += x;
    b += y;
    aa += x * x;
    bb += y * y;
    ab += x * y;
  }
  const n = pairs.length;
  return (n * ab - a * b) / Math.sqrt((n * aa - a * a) * (n * bb - b * b));
}

/**
 * Does brightness go with facing the stars, among the dust of this sky that light reaches? `together`: 1 always, -1 the other
 * way round. `n`: how many pixels there were to go by.
 */
function brightnessAgainstFacing(spec: Parameters<typeof plan>[0]) {
  const H = 270,
    W = 480;
  const px = skyPixels(spec, 0, H, H),
    { broad, light, aspect } = plan(spec),
    { lumps } = texture(spec.seed);
  const at = (i: number, j: number) => {
    const x = (i / W - 0.5) * aspect,
      y = j / H - 0.5,
      { warpX, warpY } = broad(x, y);
    return lumps(x + warpX * TEXTURE_WARP, y + warpY * TEXTURE_WARP);
  };
  const seen: [bright: number, faces: number][] = [];
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const o = (j * W + i) * 4,
        bright = px[o] + px[o + 1] + px[o + 2];
      if (px[o + 3] < 235 || bright < 60) continue;
      const here = at(i, j),
        faces = facing(towards(light, (i / W - 0.5) * aspect, j / H - 0.5), at(i + 1, j) - here, at(i, j + 1) - here);
      // Only where there is solid dust: thick gas hides as much, and is lit in its own way.
      const { dust, thin } = broad((i / W - 0.5) * aspect, j / H - 0.5);
      if (dust + here * 0.03 < 0.015 || thin > 0.05) continue;
      seen.push([bright, faces]);
    }
  return { n: seen.length, together: correlation(seen) };
}

for (const kind of ['pillars', 'horsehead'] as const) {
  test(`the lumps in the dust of a sky of ${kind} are painted brighter on the side that faces the stars`, () => {
    const { n, together } = brightnessAgainstFacing({ kind, palettes: [['#1a0b3a', '#c04f9e', '#ff9a8b']], seed: 5 });
    assert.ok(n > 500, `${n} pixels to go by`);
    assert.ok(together > 0.15, `brightness goes with facing the stars: ${together}`);
  });
}

const FIVE_SETS = ['#100000', '#200000', '#300000', '#400000', '#500000'].map((c) => [c]);

test('with no colour sets picked for a match, all of them get their turn in every part of the sky', () => {
  const rng = makeRng(1),
    seen = [0, 1, 2].map(() => new Set<string>());
  for (let i = 0; i < 100; i++)
    skyPalettes(FIVE_SETS, null, rng)
      .slice(0, 3)
      .forEach((p, part) => seen[part].add(p[0]));
  assert.deepEqual(
    seen.map((s) => s.size),
    [5, 5, 5],
  );
});

test('the colour sets picked for a match are the ones painted with', () => {
  assert.deepEqual(skyPalettes(FIVE_SETS, [3, 0], makeRng(1)), [FIVE_SETS[3], FIVE_SETS[0]]);
});

test('a sky with no colour sets to choose from gets none', () => {
  assert.deepEqual(skyPalettes([], null, makeRng(1)), []);
});

test('a sky can be painted from a single colour', () => {
  const px = skyPixels({ kind: 'lanes', palettes: [['#ff0000']], seed: 1 }, 0, 27, 27);
  assert.ok(px.some((v, i) => i % 4 === 0 && v > 60));
});

/** The pixels along the four sides of a square picture. */
const rim = (size: number) =>
  Array.from({ length: size }, (_, i) => [
    [i, 0],
    [i, size - 1],
    [0, i],
    [size - 1, i],
  ]).flat();

for (const type of GALAXY_TYPES) {
  test(`a galaxy (${type}) is bright in the middle and black at its picture's edge`, () => {
    const size = 64,
      light = (px: Uint8ClampedArray, x: number, y: number) => {
        const i = (y * size + x) * 4;
        return px[i] + px[i + 1] + px[i + 2];
      };
    for (const seed of [1, 2, 3]) {
      const px = galaxyPixels({ type, tint: '#bcd4ff', seed, size });
      for (const [x, y] of rim(size)) assert.ok(light(px, x, y) <= 6, `edge ${x},${y}: ${light(px, x, y)}`);
      let middle = 0;
      for (let y = 24; y < 40; y++) for (let x = 24; x < 40; x++) middle = Math.max(middle, light(px, x, y));
      assert.ok(middle > 200, `middle ${middle}`);
    }
  });
}

test('surface textures are full, opaque and the same every time', async () => {
  const { skinPixels, SKIN_SIZE, SKIN_KINDS } = await import('../../../../src/render/textures/surfacegen.ts');
  const { platingPixels, PLATING_SIZE, PLATING_KINDS } = await import('../../../../src/render/textures/plating.ts');
  const check = (name: string, size: number, make: () => object) => {
    const again = make() as Record<string, Uint8ClampedArray>;
    for (const [layer, px] of Object.entries(make()) as [string, Uint8ClampedArray][]) {
      assert.equal(px.length, size * size * 4);
      assert.ok(
        px.every((v, i) => i % 4 !== 3 || v === 255),
        `${name} ${layer} has holes`,
      );
      assert.ok(Buffer.from(px).equals(Buffer.from(again[layer])), `${name} ${layer} changes between runs`);
    }
  };
  for (const kind of PLATING_KINDS) check(kind, PLATING_SIZE, () => platingPixels(kind));
  for (const kind of SKIN_KINDS) check(kind, SKIN_SIZE, () => skinPixels(kind));
});

test('a puff of smoke is thick in the middle and gone before its picture’s edge', async () => {
  const { puffPixels, PUFF_SIZE: N, PUFFS } = await import('../../../../src/render/textures/puffgen.ts');
  for (let which = 0; which < PUFFS; which++) {
    const px = puffPixels(which),
      alpha = (x: number, y: number) => px[(y * N + x) * 4 + 3];
    assert.equal(px.length, N * N * 4);
    for (const [x, y] of rim(N)) assert.ok(alpha(x, y) < 8, `edge ${x},${y}: ${alpha(x, y)}`);
    assert.ok(alpha(N / 2, N / 2) > 100, `middle ${alpha(N / 2, N / 2)}`);
  }
});
