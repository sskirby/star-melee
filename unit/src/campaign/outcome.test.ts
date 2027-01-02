// Two things that came of one step, as one (src/campaign/outcome.ts).
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { both, nothing } from '../../../src/campaign/outcome.ts';

test('two things that came at once are added up', () => {
  assert.deepEqual(
    both(
      { ...nothing(), metal: 1, crew: 2, blueprints: ['a'], lost: ['x'], offer: true, joined: ['j'] },
      { ...nothing(), metal: 3, crew: 4, blueprints: ['b'], joined: ['k'] },
    ),
    { metal: 4, crew: 6, blueprints: ['a', 'b'], lost: ['x'], offer: true, joined: ['j', 'k'] },
  );
});

test('what came of two things tells of the pods of both', () => {
  const [a, b] = ['A', 'B'].map((name) => ({ ...nothing(), gotOut: [name], boarded: [{ id: 'iron_swarm', name }] }));
  const all = both(a, b)!;
  assert.deepEqual(
    [all.gotOut, all.boarded!.map((s) => s.name)],
    [
      ['A', 'B'],
      ['A', 'B'],
    ],
  );
});
