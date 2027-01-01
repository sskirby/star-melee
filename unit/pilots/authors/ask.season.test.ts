// A whole run of two authors of pilots, round by round (pilots/authors/ask.ts, pilots/authors/practise.ts).
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { askAll, enter } from '../../../pilots/authors/ask.ts';
import { practise } from '../../../pilots/authors/practise.ts';
import { astra, BRIEFLY, opus, program, says, withFolder } from '../authors.ts';
import { once } from '../../support/once.ts';
import { ROUNDS } from '../../../pilots/authors/contestants.ts';
import { isDone, loadEntries, spentOn } from '../../../pilots/authors/entries.ts';
import type { Ask } from '../../../pilots/authors/models.ts';
import { assertSays } from '../../support/says.ts';

/**
 * A run of two authors through all its rounds (trying out their programs takes seconds): `rounds` has what asking and practising gave
 * in each, `seen` what opus had been sent each time it was asked, and `told(n)` what it was told after round n.
 */
const season = once(async () => {
  const seen: string[][] = [],
    rounds: unknown[] = [];
  const ask: Ask = async (c, messages) => {
    const round = (messages.length + 1) / 2;
    if (c === opus) seen.push(messages.map((m) => JSON.stringify(m)));
    // One loses its last round, and the other has a mistake in its second.
    if (c === astra)
      return says(round === ROUNDS ? 'I am happy with it.' : program(`function think() { log('astra ${round}'); }`));
    return says(
      program(
        round === 2
          ? 'function think() { return nothing; }'
          : `function think() { log('opus ${round}'); return { thrust: true }; }`,
      ),
    );
  };
  let after: unknown,
    final: string[] = [],
    entries: Awaited<ReturnType<typeof loadEntries>> = [];
  await withFolder(async (folder) => {
    await enter(folder, [opus.id, astra.id], 1);
    for (let round = 1; round <= ROUNDS; round++)
      rounds.push([await askAll(folder, 100, ask), await practise(folder, BRIEFLY)]);
    after = await askAll(folder, 100, ask);
    final = await Promise.all(
      (await readdir(path.join(folder, 'final'))).sort().map((f) => readFile(path.join(folder, 'final', f), 'utf8')),
    );
    entries = await loadEntries(folder);
  });
  const told = (n: number) => (JSON.parse(seen[n].at(-1)!) as { content: string }).content;
  return { seen, told, rounds, after, final, entries };
});

test('every author is asked once a round, and their pilots practise after each round but the last', async () => {
  const each = Array.from({ length: ROUNDS }, (_, i) => [{ answered: 2, problems: [] }, i + 1 < ROUNDS ? 2 : 1]);
  assert.deepEqual((await season()).rounds, each);
});

test('once all the rounds are over nobody is asked again', async () =>
  assert.deepEqual((await season()).after, { answered: 0, problems: [] }));

// (Or a model couldn't use its earlier thoughts.)
test('what was said to an author before never changes', async () => {
  const { seen } = await season();
  assert.equal(seen.length, ROUNDS);
  for (let n = 1; n < ROUNDS; n++) assert.deepEqual(seen[n].slice(0, seen[n - 1].length), seen[n - 1]);
});

test('after a round an author hears how its pilot fought, and how many rounds it has left', async () => {
  assertSays(
    (await season()).told(1),
    'After round 1 of 5',
    'computer: hard',
    'Your code never went wrong',
    'opus 1',
    'you have 3 rounds left',
  );
});

test('practice fights can be given less time', async () => {
  const told = (await season()).told(1);
  assert.ok(told.includes('Drawn after 1.0 s'), told);
});

test('an author is told how long its program is, and how long it may be', async () => {
  const told = (await season()).told(1);
  assert.ok(told.includes("Your program has 60 characters. It can't be loaded with more than 1000000."), told);
});

test('an author is told how often its code went wrong, and what was wrong first', async () => {
  assert.match((await season()).told(2), /went wrong \d+ times\. The first, at 0\.0 s: 'nothing' is not defined/);
});

test("an author hears nothing of another author's pilot", async () =>
  assert.ok(!(await season()).seen[4].join('').includes('astra')));

test('before the last round an author is told that this version counts', async () => {
  const told = (await season()).told(4);
  assert.ok(told.includes('Now send your last version, the one that counts'), told);
});

test('the last program of each author counts', async () => {
  assert.deepEqual(
    (await season()).final.map((code) => /'(.*)'/.exec(code)![1]),
    ['opus 5', 'astra 4'],
  );
});

test('at the end the run is done, and what it cost is counted', async () => {
  const { entries } = await season();
  assert.ok(entries.every(isDone));
  assert.ok(Math.abs(spentOn(entries) - 2 * ROUNDS * 0.01) < 1e-9);
});
