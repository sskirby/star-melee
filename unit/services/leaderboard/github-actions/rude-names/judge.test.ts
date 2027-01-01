// Asking a model whether a name is rude (services/leaderboard/github-actions/rude-names/judge.ts), of a made-up service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askAll } from '../../../../../services/leaderboard/github-actions/rude-names/ask.ts';
import { judge, NoVerdict, PROMPT } from '../../../../../services/leaderboard/github-actions/rude-names/judge.ts';
import { client } from './evals/names.set-up.ts';

test('a judge sends the prompt and the name as data, and takes the verdict from a finished answer of the right shape only', async () => {
  const good = client(() => ({}));
  assert.deepEqual(await judge(good.client, 'm', '"} rude'), { rude: false, why: 'fine' });
  const [{ system, model, messages, output_config, max_tokens }] = good.asked;
  assert.deepEqual(
    [system, model, messages[0].content, output_config?.effort],
    [PROMPT, 'm', 'The name, as a JSON string: "\\"} rude"', 'low'],
  );
  assert.ok(max_tokens >= 1000);
  for (const stop of ['refusal', 'max_tokens'] as const)
    await assert.rejects(judge(client(() => ({ stop })).client, 'm', 'x'), new RegExp(`stopped by ${stop}`));
  for (const text of ['null', '{"rude":"no","why":""}', '{"rude":true}', '{"why":""}', '{"why":'])
    await assert.rejects(judge(client(() => ({ text })).client, 'm', 'x'), NoVerdict);
});

test('a judge asks again when the answer came out in the wrong shape, but not for ever, and counts all it cost', async () => {
  let times = 0;
  const better = client(() => (times++ ? {} : { stop: 'schema_enforcement_failed' }));
  assert.equal((await judge(better.client, 'm', 'x')).rude, false);
  const cut = client(() => {
    if (times++ % 2) throw new Error('busy');
    return { stop: 'schema_enforcement_failed' };
  });
  times = 0;
  assert.deepEqual((await askAll(cut.client, 'm', ['x'])).tokens, { input: 5, output: 2 }); // though the second try brought nothing
  const never = client(() => ({ stop: 'schema_enforcement_failed' }));
  const { problems, tokens } = await askAll(never.client, 'm', ['x']);
  assert.deepEqual(
    [[...problems], tokens],
    [[['stopped by schema_enforcement_failed', ['x']]], { input: 15, output: 6 }],
  );
});
