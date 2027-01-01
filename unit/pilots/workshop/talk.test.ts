// The talk with an author of a pilot (pilots/workshop/talk.ts), whose answers are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CONTESTANTS, costOf } from '../../../pilots/authors/contestants.ts';
import { Failed, type Answer, type Call } from '../../../pilots/authors/models.ts';
import type { Remote } from '../../../pilots/workshop/bench.ts';
import { MOST_ANSWERS } from '../../../pilots/workshop/terms.ts';
import { build, loadTalk, spentBy, type Ask, type Talk } from '../../../pilots/workshop/talk.ts';
import '../../support/chance.ts';
import { withFolder } from '../authors.ts';

// ---------------------------------------------------------------- the talk

const haiku = CONTESTANTS.find((c) => c.id === 'claude-haiku-5.5')!,
  opus = CONTESTANTS.find((c) => c.id === 'claude-opus-5.6')!;

/** An answer that uses these tools, or none. */
const wants = (tools: string[], more: Partial<Answer> = {}): Answer => {
  const calls = tools.map((tool, n): Call => ({ id: `${tool}-${n}`, tool, input: {} }));
  return {
    text: 'ok',
    cut: null,
    message: {
      role: 'assistant',
      content: calls.map(({ id, tool, input }) => ({ type: 'tool_use', id, name: tool, input })),
    },
    dollars: 0.01,
    written: 100,
    calls,
    length: 1000,
    ...more,
  };
};
interface Turn {
  role: string;
  content: { type: string; text?: string; content?: string }[];
}
/** What the author was told last, as one text. */
const heard = (messages: readonly unknown[]) =>
  (messages.at(-1) as Turn).content.map((c) => c.content ?? c.text).join('\n');

/** A bench that only notes what it is asked to do. */
function noted(fights = 7): Remote & { done: string[] } {
  const done: string[] = [];
  return {
    done,
    answer: async (calls) => {
      done.push(...calls.map((c) => c.tool));
      return { texts: calls.map((c) => `did ${c.tool}`), fightsLeft: fights };
    },
    choose: async () => null,
    close: () => {},
  };
}

/** Gives these answers in turn, failing with the errors among them, and after them one that uses no tool. */
function inTurn(answers: (Answer | Error)[]): Ask {
  const left = [...answers];
  return async () => {
    const next = left.shift() ?? wants([]);
    if (next instanceof Error) throw next;
    return next;
  };
}

/** Talks with an author who gives these answers, and then has nothing more to say. */
async function talkWith(
  answers: (Answer | Error)[],
  { c = haiku, budget = 1, fights = 7 } = {},
): Promise<{ t: Talk; seen: string[]; done: string[]; most: number[] }> {
  const seen: string[] = [],
    most: number[] = [],
    bench = noted(fights),
    answer = inTurn(answers);
  const ask: Ask = async (who, messages, manner) => {
    seen.push(heard(messages));
    most.push(manner.most!);
    return answer(who, messages, manner);
  };
  let t!: Talk;
  await withFolder(async (folder) => {
    t = await build(folder, 'one', c, budget, bench, { ask, wait: 0 });
  });
  return { t, seen, done: bench.done, most };
}

test('an author hears what its tools did, and what it has left', async () => {
  const { seen } = await talkWith([wants(['fly', 'save_version'])]);
  assert.equal(seen[1], 'did fly\ndid save_version\nYou have $0.99 of $1, 7 fights and 299 answers left.');
});

test('an author that stops with plenty left is sent back to work, until it has said three times running that it is done', async () => {
  const { t, seen } = await talkWith([wants([]), wants([]), wants(['fly']), wants([]), wants([]), wants([])]);
  assert.ok(seen[1].includes('You have used 1% of your money'), seen[1]);
  assert.deepEqual([seen.length, t.ended], [6, 'done']);
});

test('an author that stops again and again is sent back to work six times in all', async () => {
  const { t, seen } = await talkWith(Array.from({ length: 20 }, (_, n) => wants(n % 2 ? ['fly'] : [])));
  assert.equal(seen.filter((s) => s.includes('of your money')).length, 6);
  assert.equal(t.ended, 'done');
});

test("an author with no fights left isn't sent back to work", async () => {
  const { t, seen } = await talkWith([wants(['fly']), wants([])], { fights: 0 });
  assert.deepEqual([seen.length, t.ended], [2, 'done']);
});

test('an author that stops with little left is done', async () => {
  const { t, seen } = await talkWith([wants([], { dollars: 0.7 })]);
  assert.deepEqual([seen.length, t.ended], [1, 'done']);
});

test("tools of an answer that was cut off aren't used", async () => {
  const { seen, done } = await talkWith([wants(['write_program'], { cut: 'length' })]);
  assert.deepEqual(done, []);
  assert.ok(seen[1].startsWith('Your answer was cut off'), seen[1]);
});

test('an author with nearly nothing left is told to save', async () => {
  const { seen } = await talkWith([wants(['fly'], { dollars: 0.9 })]);
  assert.ok(seen[1].includes('save your best version now'), seen[1]);
});

test("the talk ends when the money can't pay for another answer", async () => {
  const { t } = await talkWith(
    Array.from({ length: 9 }, () => wants(['fly'], { dollars: 0.32 })),
    { c: opus, budget: 1 },
  );
  assert.equal(t.ended, 'money');
});

/** Talks with an author that writes as much as it may, up to so many tokens, for what the service would charge: the new part of the talk is stored, the rest was. */
const charged = async (budget: number, tokens: number): Promise<Talk> => {
  let stored = 0,
    talk = 20_000,
    t!: Talk;
  await withFolder(async (folder) => {
    t = await build(folder, 'one', opus, budget, noted(), {
      ask: async (_c, _messages, { most }) => {
        const written = Math.min(tokens, most!),
          dollars = costOf(opus, { read: 0, stored: talk - stored, cached: stored, written });
        stored = talk;
        // (What the tools say comes to some 50 tokens.)
        talk += written + 50;
        return wants(['fly'], { written, length: stored + written, dollars });
      },
    });
  });
  return t;
};
for (const [budget, tokens] of [
  [2, 30_000],
  [5, 30_000],
  [5, 64_000],
])
  test(`an author that writes ${tokens} tokens at a time doesn't spend more than its $${budget}`, async () => {
    const t = await charged(budget, tokens);
    assert.equal(t.ended, 'money');
    assert.ok(spentBy(t) <= budget, String(spentBy(t)));
  });

test('an author that has had nearly all its answers is told so, and gets no more than there are', async () => {
  const { t, seen } = await talkWith(Array.from({ length: MOST_ANSWERS + 5 }, () => wants(['fly'], { dollars: 0 })));
  assert.deepEqual([t.ended, seen.length], ['long', MOST_ANSWERS]);
  assert.ok(seen.at(-1)!.includes('1 answers left. The end is near'), seen.at(-1));
});

test('a refusal ends the talk', async () =>
  assert.equal(
    (await talkWith([wants(['save_version']), wants([], { cut: 'refused', message: null })])).t.ended,
    'refused',
  ));

test('a question that broke off is asked again, and counts for all it can have cost', async () => {
  const { t, seen } = await talkWith([new Failed('gone', { charged: true })]);
  assert.equal(seen[1], seen[0]);
  assert.ok(t.lost > 0.01, String(t.lost));
});

test('after a second question running that broke off the talk stops, to go on later', async () => {
  const gone = () => new Failed('gone', { charged: true });
  await assert.rejects(talkWith([gone(), gone()]), /gone/);
});

test('a question is noted down before it is asked, with all that it can cost', () =>
  withFolder(async (folder) => {
    let before: Talk | null = null;
    await build(folder, 'one', haiku, 1, noted(), {
      ask: async () => {
        before ??= await loadTalk(folder, 'one');
        return wants([]);
      },
    });
    assert.ok(before!.out > 0.01, String(before!.out));
  }));

test('a talk that ran out of money goes on when it is given more', () =>
  withFolder(async (folder) => {
    const seen: string[] = [],
      ask: Ask = async (_c, messages) => {
        seen.push(heard(messages));
        return wants([], { dollars: 1 });
      };
    assert.equal((await build(folder, 'one', haiku, 0.001, noted(), { ask })).ended, 'money');
    await build(folder, 'one', haiku, 2, noted(), { ask });
    assert.ok(seen[0].startsWith('You now have $2 in all'), seen[0]);
  }));

test('a talk that stopped goes on where it was', () =>
  withFolder(async (folder) => {
    const bench = noted(),
      first = inTurn([wants(['fly']), new Failed('no credit', { charged: false })]);
    await assert.rejects(build(folder, 'one', haiku, 1, bench, { ask: first }), /no credit/);
    const before = (await loadTalk(folder, 'one'))!;
    const t = await build(folder, 'one', haiku, 1, bench, { ask: async () => wants([]) });
    assert.deepEqual(t.messages.slice(0, before.messages.length), before.messages);
    assert.deepEqual(bench.done, ['fly']);
  }));

test('an author is asked to think as hard as was said, and otherwise medium', () =>
  withFolder(async (folder) => {
    const asked: unknown[] = [],
      ask: Ask = async (_c, _messages, { effort }) => {
        asked.push(effort);
        return wants([], { dollars: 0.9 });
      };
    await build(folder, 'one', haiku, 1, noted(), { ask });
    await build(folder, 'two', haiku, 1, noted(), { ask, effort: 'high' });
    assert.deepEqual(asked, ['medium', 'high']);
  }));

test("a talk that was begun with one effort doesn't go on with another", () =>
  withFolder(async (folder) => {
    const ask: Ask = async () => wants([]);
    await build(folder, 'one', haiku, 1, noted(), { ask, effort: 'high' });
    await assert.rejects(build(folder, 'one', haiku, 1, noted(), { ask }), /begun with high thinking, not medium/);
  }));

/** Leaves the talk as an asker does that dies while a question of this cost is out. */
async function diedWhileAsking(folder: string, out: number): Promise<void> {
  const ask = inTurn([new Failed('x', { charged: false })]);
  await build(folder, 'one', haiku, 1, noted(), { ask }).catch(() => {});
  const file = path.join(folder, 'one.talk.json'),
    t = JSON.parse(await readFile(file, 'utf8')) as Talk;
  await writeFile(file, JSON.stringify({ ...t, out }));
}

test('a question that was out when its asker died counts for all it can have cost', () =>
  withFolder(async (folder) => {
    await diedWhileAsking(folder, 0.2);
    assert.equal((await build(folder, 'one', haiku, 1, noted(), { ask: async () => wants([]) })).lost, 0.2);
  }));
