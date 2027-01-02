// The commands of the cold reader's evals (tools/patrols/cold-reader-evals/run.ts).
import '../../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { run } from '../../../../tools/patrols/cold-reader-evals/run.ts';
import { projectWith } from '../project.ts';

const ANSWER = 'WRONG GUESSES\n- `isInReach` pushes\nWORDS: none\nNAMES AND COMMENTS: none';

test('sort writes down what is to be judged', async () => {
  const folder = projectWith({ '1-a.md': ANSWER, '2-a.md': ANSWER });
  await run(['sort', folder]);
  const claims: { findings: string[] }[] = JSON.parse(readFileSync(path.join(folder, 'claims.json'), 'utf8'));
  assert.deepEqual(
    claims.flatMap((c) => c.findings),
    ['- `isInReach` pushes'],
  );
});

test('sort leaves claims that may have been judged', async () => {
  const folder = projectWith({ '1-a.md': ANSWER, 'claims.json': 'judged' });
  await assert.rejects(run(['sort', folder]), /may have been judged/);
  assert.equal(readFileSync(path.join(folder, 'claims.json'), 'utf8'), 'judged');
});

test('an answer with a name that says no copy is refused', () =>
  assert.rejects(run(['sort', projectWith({ '1a.md': ANSWER })]), /called like 1-a\.md: 1a\.md/));
