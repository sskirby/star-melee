// Which of a model's versions of its pilot counts (pilots/authors/), when one can't be loaded or is disqualified.

import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { astra, BRIEFLY, opus, program, says, withFolder } from '../authors.ts';
import { askAll, enter } from '../../../pilots/authors/ask.ts';
import { practise } from '../../../pilots/authors/practise.ts';
import { ROUNDS } from '../../../pilots/authors/contestants.ts';
import { loadEntries, saveEntry } from '../../../pilots/authors/entries.ts';
import { PRACTICE_SHIPS } from '../../../pilots/bouts.ts';

const good = (n: number) => `function think() { return { thrust: true }; } // ${n}`;
/** Programs that load, but for one that fails in round 4 and one too long in the last. */
function goodAtFirst(round: number): string {
  if (round === ROUNDS) return `${good(5)}${'x'.repeat(1_000_000)}`;
  if (round === 4) return 'function start() { oh.no(); } function think() {}';
  return good(round);
}
const neverLoads = (round: number) => `broken(${round}); function think() {}`;

test("a program that can't be loaded gives way to the last one that could", () =>
  withFolder(async (folder) => {
    await enter(folder, [opus.id, astra.id], 1);
    for (let round = 1; round <= ROUNDS; round++) {
      await askAll(folder, 100, async (c) => says(program((c === astra ? neverLoads : goodAtFirst)(round))));
      await practise(folder, BRIEFLY);
    }
    const final = (id: string) => readFile(path.join(folder, 'final', `${id}-1.js`), 'utf8');
    assert.equal(await final(opus.id), good(3));
    assert.match(await final(astra.id), /broken\(5\)/);
    assert.equal(await practise(folder), 0);
  }));

/** Asks for the next round, and the answer is this program. (Null: an answer without one.) */
const sends = (folder: string, code: string | null) =>
  askAll(folder, 100, async () => says(code === null ? 'No.' : program(code)));
/** One pilot, of an author who sends these programs, round after round. (Null: an answer without one.) Gives what it was told after each. */
async function career(folder: string, programs: (string | null)[], limits = {}): Promise<string[]> {
  await enter(folder, [opus.id], 1);
  for (const code of programs) {
    await sends(folder, code);
    await practise(folder, { ...BRIEFLY, ...limits });
  }
  return (await loadEntries(folder))[0].messages
    .filter((_, n) => n % 2 === 0)
    .slice(1)
    .map((m) => (m as { content: string }).content);
}
const finalOf = (folder: string) => readFile(path.join(folder, 'final', `${opus.id}-1.js`), 'utf8');
const flies = (n: number) => `function think() { log('mine ${n}'); }`,
  tooLong = (n: number) => `${flies(n)} // ${'x'.repeat(1_000_000)}`;
const hangs = 'function think() { [].indexOf.call({ length: 2 ** 53 - 1 }, 1); }';
const throwsIn = (ship: string) =>
  `function start(info) { if (info.ship.id === '${ship}') oh.no(); } function think() {}`;

/** What an author is told when its round was lost, before the fights of the version that flew instead. */
const LOST_ROUND = 'The round is lost.\n\nThe fights below are of your version from round 1.';
/** Checks that an author is told this, and then, further on, of what the version of round 1 logged. */
function assertFlewFirst(told: string, words: string): void {
  const at = told.indexOf(words);
  assert.ok(
    at >= 0 && told.indexOf('mine 1', at + words.length) >= 0,
    `${JSON.stringify(words)} and then what version 1 logged, in ${told}`,
  );
}

test('an author is told which of its versions flew, and that a program is too long', () =>
  withFolder(async (folder) => {
    const told = await career(folder, [
      flies(1),
      'function start() { oh.no(); } function think() {}',
      null,
      tooLong(4),
    ]);
    assert.ok(told[1].includes("your code couldn't be loaded, or `start` failed"), told[1]);
    assertFlewFirst(told[2], `no program in a \`\`\`js block. ${LOST_ROUND}`);
    assert.match(told[3], /Your program has 10000\d\d characters\./);
    assertFlewFirst(told[3], `characters. One with more than 1000000 can't be loaded. ${LOST_ROUND}`);
    assert.equal(await finalOf(folder), flies(1));
  }));

test("a disqualified version doesn't count, and one that is too long never does, tried or not", () =>
  withFolder(async (folder) => {
    await career(folder, [flies(1), flies(2), flies(3), hangs], { patience: 2000 });
    assert.equal(await finalOf(folder), flies(3));
    await sends(folder, tooLong(5));
    assert.equal(await finalOf(folder), flies(3));
  }));

test('a version that loses all its fights still counts', () =>
  withFolder(async (folder) => {
    await career(folder, [flies(1)]);
    await sends(folder, flies(2));
    await practise(folder, { arenas: 1, threads: 1 }); // (to the end, as nobody has lost after a moment)
    const told = (await loadEntries(folder))[0].messages.at(-1) as { content: string };
    assert.ok(told.content.includes('| talon_interceptor | 0 | 0 | 6 |'), told.content);
    assert.equal(await finalOf(folder), flies(2));
  }));

test('the last version of all gives way if it is disqualified', () =>
  withFolder(async (folder) => {
    await career(folder, [null, null, null, flies(4), hangs], { patience: 2000 });
    assert.equal(await finalOf(folder), flies(4));
  }));

test('a run from before programs were tried out is put right, however many of the last ones fail', () =>
  withFolder(async (folder) => {
    await career(folder, [flies(1), flies(2), flies(3)]);
    const [e] = await loadEntries(folder),
      bad = { cut: null, dollars: 0, written: 0, code: 'oh.no();' };
    const old = e.rounds.map(({ flies: _, ...r }) => r);
    // (The third may not be done, or have had no program in its last answer.)
    for (const rounds of [
      [...old, bad, bad],
      [...old, bad],
      [...old, bad, { ...bad, code: null }],
    ]) {
      await saveEntry(folder, { ...e, rounds, asked: true });
      assert.equal(await practise(folder, BRIEFLY), 1);
      assert.equal(await finalOf(folder), flies(3));
    }
  }));

test('the last version may fail in one ship', () =>
  withFolder(async (folder) => {
    await career(folder, [null, null, null, flies(4)]);
    await sends(folder, throwsIn(PRACTICE_SHIPS[0]));
    await practise(folder, { seconds: 1, threads: 1 }); // (in all its ships)
    assert.equal(await finalOf(folder), throwsIn(PRACTICE_SHIPS[0]));
  }));
