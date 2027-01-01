// Asking AI models for pilots (pilots/authors/ask.ts): what a run may cost, and what goes wrong. The models are made up.
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { askAll, enter } from '../../../pilots/authors/ask.ts';
import { practise } from '../../../pilots/authors/practise.ts';
import { astra, BRIEFLY, opus, program, says, withFolder } from '../authors.ts';
import { mostItCosts, ROUNDS } from '../../../pilots/authors/contestants.ts';
import { alone, loadEntries, saveEntry, spentOn } from '../../../pilots/authors/entries.ts';
import { Failed, type Answer, type Ask } from '../../../pilots/authors/models.ts';

/** An answer that comes once this many questions are out (or after a while, if they never are), and the most that were. */
function together(n: number, answer: Answer): { ask: Ask; most: () => number } {
  let out = 0,
    most = 0,
    open = () => {};
  const all = new Promise<void>((go) => {
    open = go;
  });
  const ask: Ask = async () => {
    most = Math.max(most, ++out);
    if (out >= n) setTimeout(open, 20);
    await Promise.race([all, new Promise((go) => setTimeout(go, 3000).unref())]); // lint-ok sleep: only as long as this if they never are
    out--;
    return answer;
  };
  return { ask, most: () => most };
}

test('a run never costs more than its cap, whatever the answers cost', () =>
  withFolder(async (folder) => {
    await enter(folder, [opus.id], 6);
    const [{ messages }] = await loadEntries(folder),
      most = mostItCosts(opus, messages),
      cap = most * 2.5;
    const two = together(2, says('', { dollars: most * 0.9 }));
    const { answered, problems } = await askAll(folder, cap, two.ask);
    assert.deepEqual([answered, two.most(), problems.length], [2, 2, 4]);
    assert.ok(
      problems[0].endsWith(
        `not asked, as it could cost $${most.toFixed(2)}, and $${(most * 1.8).toFixed(2)} of the $${cap} are spent`,
      ),
      problems[0],
    );
    assert.ok(spentOn(await loadEntries(folder)) <= cap);
  }));

test('a question that broke off counts for all it can have cost, one that was turned away for what is known, and both are asked again', () =>
  withFolder(async (folder) => {
    await enter(folder, [opus.id, astra.id], 1);
    const most = mostItCosts(opus, (await loadEntries(folder)).find((e) => e.contestant === opus.id)!.messages);
    // (By who is asked, not by which is asked first: each is saved before it is asked, and either save can end first.)
    const { answered, problems } = await askAll(folder, 100, async (c) => {
      throw c === opus
        ? new Failed('broke off', { charged: true })
        : new Failed('no such key', { charged: false, spent: 0.5 });
    });
    assert.deepEqual(
      [answered, problems.sort()],
      [0, [`${opus.id}-1: broke off`, `${astra.id}-1: no such key`].sort()],
    );
    assert.equal(spentOn(await loadEntries(folder)), most + 0.5);
    assert.equal((await askAll(folder, 100, async () => says(''))).answered, 2);
  }));

test('a question that was out when its asker died counts for all it can have cost', () =>
  withFolder(async (folder) => {
    await enter(folder, [opus.id], 1);
    const [{ messages }] = await loadEntries(folder),
      most = mostItCosts(opus, messages);
    let during = 0;
    await askAll(folder, 100, async () => {
      during = spentOn(await loadEntries(folder));
      return says('');
    });
    assert.equal(during, most);
    const [e] = await loadEntries(folder);
    await saveEntry(folder, { ...e, asked: true, out: most });
    assert.equal((await askAll(folder, most * 1.5, async () => says(''))).answered, 0);
    assert.equal((await loadEntries(folder))[0].lost, most);
  }));

test("two can't ask for the same run at once, but one that died doesn't hold up the next", () =>
  withFolder(async (folder) => {
    await alone(folder, async () => {
      await assert.rejects(askAll(folder, 1), (e: Error) =>
        e.message.includes('somebody is asking for this run already'),
      );
    });
    await writeFile(path.join(folder, 'asking'), '999999999');
    assert.deepEqual(await askAll(folder, 1), { answered: 0, problems: [] });
  }));

test("what goes wrong with one question doesn't lose the answers to the others", () =>
  withFolder(async (folder) => {
    await enter(folder, [opus.id, astra.id], 1);
    const [old] = await loadEntries(folder);
    await saveEntry(folder, { ...old, name: 'an old one', contestant: 'gone' });
    let failed = () => {};
    const hasFailed = new Promise<void>((done) => {
      failed = done;
    });
    const { answered, problems } = await askAll(folder, 100, async (c) => {
      if (c === opus) {
        setImmediate(failed);
        throw new TypeError('terminated');
      }
      await hasFailed;
      return says(program('function think() {}'));
    });
    assert.deepEqual(
      [answered, problems.sort()],
      [1, ['an old one: no such model any more: gone', `${opus.id}-1: terminated`]],
    );
    const entries = await loadEntries(folder);
    assert.deepEqual(
      entries.map((e) => [e.rounds.length, e.lost > 0, e.out]),
      [
        [0, false, 0],
        [0, true, 0],
        [1, false, 0],
      ],
    );
  }));

test('no more than six questions are out at once', () =>
  withFolder(async (folder) => {
    await enter(folder, [opus.id], 9);
    const six = together(6, says(''));
    await askAll(folder, 1000, six.ask);
    assert.equal(six.most(), 6);
  }));

test('to enter a run again changes nothing, and a pilot that counts is written again if it is missing, also before the last round', () =>
  withFolder(async (folder) => {
    await enter(folder, [opus.id], 1);
    const [e] = await loadEntries(folder),
      done = {
        ...e,
        asked: true,
        rounds: Array.from({ length: ROUNDS - 1 }, () => ({
          code: 'function think() {}',
          cut: null,
          dollars: 1,
          written: 1,
        })),
      };
    await saveEntry(folder, done);
    await enter(folder, [opus.id], 1);
    assert.deepEqual(await loadEntries(folder), [done]);
    await rm(path.join(folder, 'final'), { recursive: true });
    await practise(folder, BRIEFLY);
    assert.deepEqual(await readdir(path.join(folder, 'final')), [`${opus.id}-1.js`]);
  }));

test("an answer is kept even if its program can't be written down", () =>
  withFolder(async (folder) => {
    await enter(folder, [opus.id], 1);
    await writeFile(path.join(folder, 'code'), 'in the way');
    const { problems } = await askAll(folder, 100, async () => says(program('function think() {}')));
    assert.equal(problems.length, 1);
    assert.equal((await loadEntries(folder))[0].rounds.length, 1);
  }));
