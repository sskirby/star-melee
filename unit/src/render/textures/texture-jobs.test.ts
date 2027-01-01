import '../../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWhileWanted, workersRun } from '../../../../src/render/textures/texture-jobs.ts';
import { clamp } from '../../../../src/maths/util.ts';

// (Node has no Web Workers, so the jobs run here, one at a time in each line.)
const job = (face: number) => ({ kind: 'planet', spec: { look: 'gas', clouds: 0 }, seed: 1, face, size: 4 }) as const;

test('jobs done while wanted come back in order', async () => {
  assert.equal(workersRun(), false);
  const all = await runWhileWanted(6, job, () => true),
    last = await runWhileWanted(
      1,
      () => job(5),
      () => true,
    );
  assert.equal(all!.length, 6);
  assert.deepEqual(all![5], last![0]);
});

test('once the jobs are no longer wanted, no more are asked for', async () => {
  let asked = 0;
  const lines = clamp((navigator.hardwareConcurrency ?? 4) - 1, 1, 8);
  assert.equal(
    await runWhileWanted(
      100,
      (i) => {
        asked++;
        return job(i % 6);
      },
      () => asked < lines,
    ),
    null,
  );
  assert.equal(asked, lines);
});
