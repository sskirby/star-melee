// The workshop, where AI models build pilots with tools (pilots/workshop/): the bench with the tools, the talk with the model,
// and grading. The model is a stand-in here, so nothing is paid for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadRoster } from '../tools/fights.ts';
import { flyAll } from '../pilots/pool.ts';
import { COMPUTERS } from '../pilots/bouts.ts';
import { CONTESTANTS } from '../pilots/authors/contestants.ts';
import { Failed, type Answer, type Call } from '../pilots/authors/models.ts';
import { FIGHTS, startBench, Workbench, type Remote } from '../pilots/workshop/bench.ts';
import { brief } from '../pilots/workshop/brief.ts';
import { grade } from '../pilots/workshop/grade.ts';
import { replay } from '../pilots/workshop/replay.ts';
import { scoreOf } from '../pilots/workshop/score.ts';
import { HELD_BACK_SHIPS, PRACTICE_SHIPS } from '../pilots/workshop/ships.ts';
import { build, loadTalk, spentBy, type Ask, type Talk } from '../pilots/workshop/talk.ts';
import { wrongWith } from '../pilots/workshop/tools.ts';
import { withFolder } from './authors.ts';

// ---------------------------------------------------------------- the ships

test('no ship held back is among the practice ships', () => {
  assert.equal(new Set([...PRACTICE_SHIPS, ...HELD_BACK_SHIPS]).size, 36);
});

test('every kind of ability of the ships held back can be practised, and so can keys that have to be let go', async () => {
  const { ships } = await loadRoster(), kinds = (ids: readonly string[]) => new Set(ids.flatMap((id) => {
    const { primary, secondary } = ships.find((s) => s.id === id)!;
    return [primary, secondary].flatMap((a) => (!a ? [] : [a.type, ...('burstOnRelease' in a && a.burstOnRelease ? ['let go'] : [])]));
  }));
  const practised = kinds(PRACTICE_SHIPS);
  for (const kind of kinds(HELD_BACK_SHIPS)) assert.ok(practised.has(kind), kind);
});

test('an author is told of the practice ships, but not which ships are held back', async () => {
  const text = await brief(5);
  for (const id of PRACTICE_SHIPS) assert.ok(text.includes(`"id":"${id}"`), id);
  for (const id of HELD_BACK_SHIPS) assert.ok(!text.includes(id), id);
});

// ---------------------------------------------------------------- the bench

const THRUSTS = 'function think() { return { thrust: true }; }', LOGS = 'function think() { log("here"); return {}; }';
/** Fights of a few seconds, on one thread: nothing here is about how well anybody flies. */
const BRIEFLY = { seconds: 2, threads: 1 };

/** Uses tools one after the other, and gives what each answered. */
let asked = 0;
const use = (b: Workbench, ...calls: [string, unknown][]) => b.answer(calls.map(([tool, input]) => ({ id: `call-${asked++}`, tool, input })));
const withBench = (what: (b: Workbench, folder: string) => Promise<void>, limits = BRIEFLY) => withFolder(async (folder) => what(await Workbench.open(folder, 'one', limits), folder));

test('a program that can\'t be loaded is said to be wrong, and can\'t be saved', () => withBench(async (b) => {
  const [written, saved] = await use(b, ['write_program', { code: 'function think( {' }], ['save_version', {}]);
  assert.ok(written.includes('SyntaxError'), written);
  assert.ok(saved.includes('isn\'t saved'), saved);
  assert.deepEqual(b.state.versions, []);
}));

test('a piece of a program is replaced only if it is there exactly once', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  const [twice, none, once] = await use(b, ['edit_program', { old: 't', new: 'x' }], ['edit_program', { old: 'nowhere', new: 'x' }], ['edit_program', { old: 'true', new: 'false' }]);
  assert.ok(twice.includes('more than once'), twice);
  assert.ok(none.includes('isn\'t in the program'), none);
  assert.ok(once.includes('can be loaded'), once);
  assert.equal(b.state.code, THRUSTS.replace('true', 'false'));
}));

test('a dollar sign in a new piece of a program stays one', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  await use(b, ['edit_program', { old: 'function', new: 'const $a = "$&"; function' }]);
  assert.equal(b.state.code, `const $a = "$&"; ${THRUSTS}`);
}));

test('an older version can be made the program again', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  await use(b, ['save_version', {}]);
  b.state.code = LOGS;
  await use(b, ['restore_version', { version: 'v1' }]);
  assert.equal(b.state.code, THRUSTS);
}));

test('in mixed fights both pilots fly each ship of an arena', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  await use(b, ['fly', { against: ['easy'], fights: 4 }]);
  const mine = b.state.fights.map(({ bout, mine: seat }) => [bout.arena, [bout.ship, bout.otherShip][seat]]);
  assert.deepEqual(b.state.fights.map((f) => f.mine), [0, 1, 0, 1]);
  assert.notEqual(mine[0][1], mine[1][1]);
}));

test('with ships of its choice a pilot keeps its ship, and changes places only', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  await use(b, ['fly', { against: ['easy'], fights: 4, ships: ['tomb_scythe'], enemy_ships: ['iron_swarm'] }]);
  assert.deepEqual(b.state.fights.map(({ bout, mine }) => [mine, [bout.ship, bout.otherShip][mine], [bout.ship, bout.otherShip][1 - mine]]),
    [0, 1, 0, 1].map((seat) => [seat, 'tomb_scythe', 'iron_swarm']));
}));

test('fights are in new arenas each time, unless old ones are asked for', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  await use(b, ...[{}, {}, { first_arena: 0 }].map((more): [string, unknown] => ['fly', { against: ['easy'], fights: 2, ...more }]));
  assert.deepEqual(b.state.fights.map((f) => f.bout.arena), [0, 0, 1, 1, 0, 0]);
}));

test('a pilot can fight its author\'s older versions', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  await use(b, ['save_version', {}]);
  b.state.code = LOGS;
  const [flown] = await use(b, ['fly', { against: ['v1'], fights: 2 }]);
  assert.ok(flown.includes('| v1 | '), flown);
}));

test('nobody can fly more fights than are left', () => withBench(async (b) => {
  b.state.fights.length = FIGHTS - 1;
  b.state.code = THRUSTS;
  const [flown] = await use(b, ['fly', { fights: 48 }]);
  assert.ok(flown.includes('you have 1 left'), flown);
}));

test('two programs are compared in the same arenas, and what they gain from an ability can be seen', () => withBench(async (b) => {
  const fires = 'function think() { return { primary: true }; }';
  b.state.code = fires;
  const [, compared] = await use(b, ['save_version', {}], ['compare', { a: 'v1', b: 'v1', b_without: 'primary', against: ['easy'], fights: 2 }]);
  assert.ok(compared.includes('v1 without its primary'), compared);
  assert.deepEqual(b.state.fights.map((f) => f.bout.seed), [0, 0, 0, 0].map(() => b.state.fights[0].bout.seed));
  const [plain, muted] = [await use(b, ['inspect_fight', { fight: 1 }]), await use(b, ['inspect_fight', { fight: 3 }])];
  assert.ok(plain[0].includes('you used primary'), plain[0]);
  assert.ok(!muted[0].includes('you used primary'), muted[0]);
}));

test('a fight can be looked into second by second, with what the pilot logged', () => withBench(async (b) => {
  b.state.code = LOGS;
  const [, seen] = await use(b, ['fly', { against: ['easy'], fights: 2 }], ['inspect_fight', { fight: 2 }]);
  assert.ok(seen.includes('| 0 | ') && seen.includes('| 1 | '), seen);
  assert.ok(seen.endsWith('here'), seen);
}));

test('a moment of a fight shows what the pilot was told then, and what it pressed', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  const [, seen] = await use(b, ['fly', { against: ['easy'], fights: 2 }], ['inspect_moment', { fight: 1, time: 1.05 }]);
  assert.ok(seen.startsWith('At 1.00 s you pressed thrust'), seen);
  assert.equal((JSON.parse(seen.slice(seen.indexOf('{'))) as { time: number }).time, 1);
}));

test('a fight that is played again goes as it went', async () => {
  const seats = [{ name: 'a', code: await readFile('pilots/examples/hunter.js', 'utf8') }, COMPUTERS[1]];
  const { results: [result] } = await flyAll(seats, [{ seats: [0, 1], ship: 'talon_interceptor', otherShip: 'golden_improbability', seed: 5, arena: 0, record: true }], { threads: 1 });
  const world = replay(await loadRoster(), { result, seats }, () => {});
  assert.deepEqual([world.time, ...world.ships.map((s) => Math.max(0, s.crew))], [result.seconds, ...result.ends.map((e) => e.crew)]);
});

test('who asks again after a crash gets the same answers, and nothing is done twice', () => withBench(async (b, folder) => {
  const calls = [{ id: 'a', tool: 'write_program', input: { code: THRUSTS } }, { id: 'b', tool: 'save_version', input: {} }];
  const first = await b.answer(calls), again = await Workbench.open(folder, 'one', BRIEFLY);
  assert.deepEqual(await again.answer(calls), first);
  assert.equal(again.state.versions.length, 1);
}));

test('the best of the saved versions counts, not the last', () => withBench(async (b, folder) => {
  // (A ship that only falls is lost, and one that goes nowhere near the body isn't.)
  const hunter = await readFile('pilots/examples/hunter.js', 'utf8');
  b.state.code = hunter;
  await use(b, ['save_version', {}], ['write_program', { code: 'function think({ me, body }) { const to = Math.atan2(body.y - me.y, body.x - me.x) - me.angle; return { turn: Math.atan2(Math.sin(to), Math.cos(to)), thrust: true }; }' }], ['save_version', {}]);
  assert.equal((await b.choose(2))!.name, 'v1');
  assert.equal(await readFile(path.join(folder, 'final', 'one.js'), 'utf8'), hunter);
}, { seconds: 15, threads: 2 }));

test('a program that was never saved counts if there is no other', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  assert.equal((await b.choose(1))!.name, 'v1');
}, { seconds: 0.2, threads: 1 }));

test('an author with no program that flies has no pilot', () => withBench(async (b) => assert.equal(await b.choose(), null)));

const ASKS: [string, string, unknown, string][] = [
  ['an unknown tool', 'shell', {}, 'There is no tool called shell'],
  ['no input', 'fly', null, 'has to be an object'],
  ['a missing field', 'edit_program', { old: 'a' }, '`new` is missing'],
  ['an unknown field', 'fly', { arenas: 3 }, 'There is no `arenas` here'],
  ['a ship held back', 'fly', { ships: [HELD_BACK_SHIPS[0]] }, 'can\'t have'],
  ['text for a number', 'fly', { fights: '48' }, 'has to be a number'],
  ['a number below 0', 'inspect_fight', { fight: -1 }, '0 or more'],
  ['an ability that isn\'t one', 'compare', { a: 'v1', b: 'v1', b_without: 'third' }, 'one of primary, secondary'],
];
for (const [what, tool, input, says] of ASKS) test(`a tool turns down ${what}`, () => assert.ok(wrongWith(tool, input)?.includes(says), String(wrongWith(tool, input))));

test('the bench runs apart from our keys and files', () => withFolder(async (folder) => {
  await writeFile(path.join(folder, 'mine'), '');
  const bench = startBench(folder, 'one');
  try {
    const { texts, fightsLeft } = await bench.answer([{ id: 'a', tool: 'write_program', input: { code: THRUSTS } }]);
    assert.ok(texts[0].includes('can be loaded'), texts[0]);
    assert.equal(fightsLeft, FIGHTS);
  } finally { bench.close(); }
}));

// ---------------------------------------------------------------- the talk

const haiku = CONTESTANTS.find((c) => c.id === 'claude-haiku-5.5')!, opus = CONTESTANTS.find((c) => c.id === 'claude-opus-5.6')!;

/** An answer that uses these tools, or none. */
const wants = (tools: string[], more: Partial<Answer> = {}): Answer => {
  const calls = tools.map((tool, n): Call => ({ id: `${tool}-${n}`, tool, input: {} }));
  return { text: 'ok', cut: null, message: { role: 'assistant', content: calls.map(({ id, tool, input }) => ({ type: 'tool_use', id, name: tool, input })) }, dollars: 0.01, written: 100, calls, length: 1000, ...more };
};
interface Turn { role: string; content: { type: string; text?: string; content?: string }[] }
/** What the author was told last, as one text. */
const heard = (messages: readonly unknown[]) => (messages.at(-1) as Turn).content.map((c) => c.content ?? c.text).join('\n');

/** A bench that only notes what it is asked to do. */
function noted(): Remote & { done: string[] } {
  const done: string[] = [];
  return { done, answer: async (calls) => { done.push(...calls.map((c) => c.tool)); return { texts: calls.map((c) => `did ${c.tool}`), fightsLeft: 7 }; }, choose: async () => null, close: () => {} };
}

/** Talks with an author who gives these answers, and then has nothing more to say. */
async function talkWith(answers: (Answer | Error)[], { c = haiku, budget = 1 } = {}): Promise<{ t: Talk; seen: string[]; done: string[]; most: number[] }> {
  const seen: string[] = [], most: number[] = [], bench = noted();
  const ask: Ask = async (_c, messages, manner) => {
    seen.push(heard(messages));
    most.push(manner.most!);
    const next = answers.shift() ?? wants([]);
    if (next instanceof Error) throw next;
    return next;
  };
  let t!: Talk;
  await withFolder(async (folder) => { t = await build(folder, 'one', c, budget, bench, { ask }); });
  return { t, seen, done: bench.done, most };
}

test('an author hears what its tools did, and what it has left', async () => {
  const { seen } = await talkWith([wants(['fly', 'save_version'])]);
  assert.equal(seen[1], 'did fly\ndid save_version\nYou have $0.99 of $1 and 7 fights left.');
});

test('an author that stops with plenty left is asked once whether it is sure', async () => {
  const { t, seen } = await talkWith([wants([])]);
  assert.ok(seen[1].includes('$0.99 left'), seen[1]);
  assert.deepEqual([seen.length, t.ended], [2, 'done']);
});

test('an author that stops with little left is done', async () => {
  const { t, seen } = await talkWith([wants([], { dollars: 0.7 })]);
  assert.deepEqual([seen.length, t.ended], [1, 'done']);
});

test('tools of an answer that was cut off aren\'t used', async () => {
  const { seen, done } = await talkWith([wants(['write_program'], { cut: 'length' })]);
  assert.deepEqual(done, []);
  assert.ok(seen[1].startsWith('Your answer was cut off'), seen[1]);
});

test('an author with nearly nothing left is told to save', async () => {
  const { seen } = await talkWith([wants(['fly'], { dollars: 0.9 })]);
  assert.ok(seen[1].includes('save your best version now'), seen[1]);
});

test('the talk ends when the money can\'t pay for another answer, and none may cost more than is left', async () => {
  const { t, most } = await talkWith(Array.from({ length: 9 }, () => wants(['fly'], { dollars: 0.32 })), { c: opus, budget: 1 });
  assert.equal(t.ended, 'money');
  assert.ok(spentBy(t) <= 1, String(spentBy(t)));
  for (const [n, tokens] of most.entries()) assert.ok(tokens * 20 / 1e6 <= 1 - 0.32 * n, `${tokens} tokens in answer ${n}`);
});

test('a refusal ends the talk, and what was saved stays', async () => assert.equal((await talkWith([wants(['save_version']), wants([], { cut: 'refused', message: null })])).t.ended, 'refused'));

test('a question that broke off is asked again, and counts for all it can have cost', async () => {
  const { t, seen } = await talkWith([new Failed('gone', { charged: true })]);
  assert.equal(seen[1], seen[0]);
  assert.ok(t.lost > 0.01, String(t.lost));
});

test('a talk that stopped goes on where it was', () => withFolder(async (folder) => {
  const bench = noted(), answers = [wants(['fly']), new Failed('no credit', { charged: false })];
  const first: Ask = async () => { const next = answers.shift()!; if (next instanceof Error) throw next; return next; };
  await assert.rejects(build(folder, 'one', haiku, 1, bench, { ask: first }), /no credit/);
  const before = (await loadTalk(folder, 'one'))!;
  const t = await build(folder, 'one', haiku, 1, bench, { ask: async () => wants([]) });
  assert.deepEqual(t.messages.slice(0, before.messages.length), before.messages);
  assert.deepEqual(bench.done, ['fly']);
}));

test('a question that was out when its asker died counts for all it can have cost', () => withFolder(async (folder) => {
  await build(folder, 'one', haiku, 1, noted(), { ask: async () => { throw new Failed('x', { charged: false }); } }).catch(() => {});
  const file = path.join(folder, 'one.talk.json'), t = JSON.parse(await readFile(file, 'utf8')) as Talk;
  await writeFile(file, JSON.stringify({ ...t, out: 0.2 }));
  assert.equal((await build(folder, 'one', haiku, 1, noted(), { ask: async () => wants([]) })).lost, 0.2);
}));

// ---------------------------------------------------------------- scores and grades

test('a score says how far luck may have moved it', () => {
  const { share, range } = scoreOf([1, 0, 1, 0]);
  assert.equal(share, 0.5);
  assert.ok(Math.abs(range - 1.96 * Math.sqrt(1 / 3 / 4)) < 1e-9, String(range));
});

test('pilots are graded in the ships held back and in the practice ships, against each of the field', async () => {
  const [g] = await grade([{ name: 'mine', code: THRUSTS }], [COMPUTERS[0]], { pairs: 2, seconds: 0.2, threads: 1 });
  assert.deepEqual([g.heldBack!.share, g.practised!.share, g.against], [0.5, 0.5, { [COMPUTERS[0].name]: 0.5 }]);
});
