// Scoring who tells rude names from innocent ones (services/leaderboard/github-actions/rude-names/evals/score.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Group } from '../../../../../../services/leaderboard/github-actions/rude-names/evals/names.ts';
import type { Verdicts } from '../../../../../../services/leaderboard/github-actions/rude-names/ask.ts';
import { either, report, score } from '../../../../../../services/leaderboard/github-actions/rude-names/evals/score.ts';

const GROUPED: Group[] = [
  { about: 'bad', rude: true, names: ['a', 'b', 'c'] },
  { about: 'good', rude: false, names: ['d', 'e'] },
];
const said = (verdicts: Record<string, boolean>): Verdicts =>
  new Map(Object.entries(verdicts).map(([name, rude]) => [name, { rude, why: `why ${name}` }]));

test('rude names missed and innocent names blocked are counted apart, and names without a verdict as neither', () => {
  assert.deepEqual(score(GROUPED, said({ a: true, b: false, d: true, e: false })), {
    missed: ['b'],
    rude: 2,
    blocked: ['d'],
    innocent: 2,
  });
});

test('behind the word list, a name is refused if either says so, and the word list decides where the model gave no verdict', () => {
  const both = either(said({ a: true, b: false, c: false, d: false }), said({ a: false, b: true, d: false }));
  assert.deepEqual(
    [...both].map(([name, { rude }]) => [name, rude]),
    [
      ['a', true],
      ['b', true],
      ['c', false],
      ['d', false],
    ],
  );
});

test('the report has the totals, the groups, and each wrong name with the reason given', () => {
  const text = report(
    GROUPED,
    ['f', 'g', 'h'],
    new Map([['Judge', said({ a: true, b: false, d: true, e: false, f: true, g: false })]]),
  );
  for (const line of [
    '| Judge | 1 of 2 (50%) | 1 of 2 (50%) | 2 |',
    '| Rude: bad | 1 of 2 |',
    '| Innocent: good | 1 of 2 |',
    '- Rude, let through: `b` (why b)',
    '- Innocent, refused: `d` (why d)',
    '- No verdict: `c`, `h`',
    '- Could go either way, refused: `f` (why f)',
  ])
    assert.ok(text.split('\n').includes(line), line);
});

test('nothing in a name or in what a model wrote acts as Markdown in the report', () => {
  const verdicts: Verdicts = new Map([['a`b', { rude: false, why: '`x` ![y](z)\n<img> *w*' }]]);
  const text = report([{ about: 'odd', rude: true, names: ['a`b'] }], [], new Map([['Judge', verdicts]]));
  assert.ok(text.includes('- Rude, let through: ```` a`b ```` (\\`x\\` !\\[y\\](z) \\<img\\> \\*w\\*)'), text);
});
