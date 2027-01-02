// Planting faults in code for the cold reader to find (tools/patrols/cold-reader-evals/plant.ts).
import '../../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Fault } from '../../../../tools/patrols/cold-reader-evals/faults.ts';
import { plant } from '../../../../tools/patrols/cold-reader-evals/plant.ts';
import { projectWith } from '../project.ts';

const fault = (changes: Pick<Fault, 'renames' | 'edits'>): Fault => ({
  copy: 1,
  kind: 'untrue or vague',
  says: '',
  planted: [],
  right: [],
  ...changes,
});

/** A project whose `src/sim/a.ts` holds this code, and what that is with a fault planted. */
function planting(code: string) {
  const root = projectWith({ 'src/sim/a.ts': code });
  return async (changes: Pick<Fault, 'renames' | 'edits'>) => {
    await plant(root, [fault(changes)]);
    return readFileSync(path.join(root, 'src/sim/a.ts'), 'utf8');
  };
}

test('a comment that mentions a function gets its new name too', async () =>
  assert.equal(
    await planting('/** See flyHome. */\nfunction flyHome() {}\n')({ renames: ['a.ts flyHome goAway'] }),
    '/** See goAway. */\nfunction goAway() {}\n',
  ));

test('a name that may be a word stays in the comments', async () =>
  assert.equal(
    await planting('/** They dock. */\nfunction dock() {}\n')({ renames: ['a.ts dock land'] }),
    '/** They dock. */\nfunction land() {}\n',
  ));

test('a comment gets another text', async () =>
  assert.equal(
    await planting('// The nearest first.\n')({ edits: [{ file: 'a.ts', from: 'nearest', to: 'farthest' }] }),
    '// The farthest first.\n',
  ));

test('a function that the code does not have is refused', () =>
  assert.rejects(planting('function dock() {}\n')({ renames: ['a.ts fly land'] }), /a\.ts declares no fly/));

test('a text that is there twice is refused', () =>
  assert.rejects(
    planting('// near, near\n')({ edits: [{ file: 'a.ts', from: 'near', to: 'far' }] }),
    /a\.ts should have this once: near/,
  ));
