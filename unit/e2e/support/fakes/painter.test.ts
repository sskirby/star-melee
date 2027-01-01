// The browser tests' plain pictures (e2e/support/fakes/painter.ts) have the shape and size of the real ones.
import '../../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paintPlain } from '../../../../e2e/support/fakes/painter.ts';
import { runHere, type TextureJob } from '../../../../src/render/textures/texgen.ts';
import { ROCKS } from '../../../../src/render/textures/rockgen.ts';

/** The kind and length of each list of numbers in what a job made. */
const shape = (made: ReturnType<typeof runHere>) => {
  const lists: [string, unknown][] =
    made instanceof Uint8ClampedArray ? [['', made]] : Object.entries(made).sort(([a], [b]) => a.localeCompare(b));
  return lists.map(([name, list]) => [name, list && [list.constructor.name, (list as Uint8ClampedArray).length]]);
};
const sky = {
  kind: 'veil',
  palettes: [
    ['#101020', '#404080'],
    ['#402020', '#ffaa88'],
    ['#102020', '#408080'],
  ],
  seed: 1,
} as const;
/** One of every kind there is (a new kind without one here doesn't compile). */
const JOBS: { [K in TextureJob['kind']]: Extract<TextureJob, { kind: K }>[] } = {
  planet: [
    { kind: 'planet', spec: {}, seed: 1, face: 0, size: 16 },
    { kind: 'planet', spec: { clouds: 0 }, seed: 1, face: 0, size: 16 },
  ],
  sky: [{ kind: 'sky', sky: sky as never, y0: 5, y1: 8 }],
  galaxy: [{ kind: 'galaxy', galaxy: { type: 'spiral', tint: '#ffffff', seed: 1, size: 16 } }],
  plating: [{ kind: 'plating', plating: 'armour' }],
  skin: [{ kind: 'skin', skin: 'flesh' }],
  rock: [{ kind: 'rock', rock: ROCKS[0] }],
  puff: [{ kind: 'puff', which: 0 }],
};

for (const [kind, jobs] of Object.entries(JOBS))
  test(`plain pictures: a ${kind} is as big as a real one`, () => {
    for (const job of jobs) assert.deepEqual(shape(paintPlain(job)), shape(runHere(job)));
  });
