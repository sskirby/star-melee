// Asking about all the names at once (services/leaderboard/github-actions/rude-names/ask.ts), of made-up judges.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askAll } from '../../../../../services/leaderboard/github-actions/rude-names/ask.ts';
import { client } from './evals/names.set-up.ts';

const MANY = Array.from({ length: 100 }, (_, i) => `n${i}`);

test('refusals and scattered failures leave the other names judged', async () => {
  const { verdicts, problems, tokens, gaveUp } = await askAll(
    client((name) => {
      if (name.endsWith('7')) throw new Error('busy');
      return name.endsWith('3') ? { stop: 'refusal' } : {};
    }).client,
    'm',
    MANY,
  );
  assert.equal(gaveUp, false);
  assert.equal(verdicts.size, 80);
  assert.deepEqual([...problems].map(([problem, which]) => [problem, which.length]).sort(), [
    ['busy', 10],
    ['stopped by refusal', 10],
  ]);
  assert.deepEqual(tokens, { input: 90 * 5, output: 90 * 2 });
});

test('a model that never answers is given up on, but not one that refuses every name', async () => {
  const down = client(() => {
    throw new Error('wrong key');
  });
  assert.equal((await askAll(down.client, 'm', MANY)).gaveUp, true);
  assert.ok(down.asked.length < 20, `${down.asked.length} requests`);
  const refusing = client(() => ({ stop: 'refusal' }));
  assert.equal((await askAll(refusing.client, 'm', MANY)).gaveUp, false);
  assert.equal(refusing.asked.length, MANY.length);
});
