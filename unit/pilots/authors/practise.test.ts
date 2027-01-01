// Pilots by AI models practise after each round (pilots/authors/practise.ts).
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askAll, enter } from '../../../pilots/authors/ask.ts';
import { practiceBouts, practise } from '../../../pilots/authors/practise.ts';
import { BRIEFLY, opus, program, says, withFolder } from '../authors.ts';
import { loadEntries } from '../../../pilots/authors/entries.ts';

test('pilots practise against the computer pilots alone, in new arenas every round', () => {
  const [one, two] = [1, 2].map((round) => practiceBouts(2, 12, round));
  assert.equal(one.length, 2 * 3 * 12 * 2);
  assert.ok(one.every(({ seats }) => seats.filter((n) => n < 2).length === 1));
  const seeds = new Set(one.map((b) => b.seed));
  assert.equal(seeds.size, 12);
  assert.ok(!two.some((b) => seeds.has(b.seed)));
});

test('an author hears that its pilot was disqualified', () =>
  withFolder(async (folder) => {
    await enter(folder, [opus.id], 1);
    await askAll(folder, 100, async () =>
      says(program('function think() { [].indexOf.call({ length: 2 ** 53 - 1 }, 1); }')),
    );
    await practise(folder, { ...BRIEFLY, patience: 500 });
    const told = JSON.stringify((await loadEntries(folder))[0].messages.at(-1));
    assert.ok(told.includes('was disqualified: its code ran for far too long'), told);
  }));
