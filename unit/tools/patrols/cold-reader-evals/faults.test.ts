// The faults that the cold reader is to find (tools/patrols/cold-reader-evals/faults.ts). That they are in the code of their commit, `plant` checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FAULTS } from '../../../../tools/patrols/cold-reader-evals/faults.ts';

const kindsIn = (copy: number) => FAULTS.filter((f) => f.copy === copy).map((f) => f.kind);

test('both copies have as many faults', () => assert.equal(kindsIn(1).length, kindsIn(2).length));

test('both copies have faults of every kind', () =>
  assert.deepEqual([...new Set(kindsIn(1))].sort(), [...new Set(kindsIn(2))].sort()));

test('every fault changes something', () =>
  assert.deepEqual(
    FAULTS.filter((f) => !f.renames && !f.edits),
    [],
  ));
