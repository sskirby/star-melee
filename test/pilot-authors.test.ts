// AI models as authors of pilots (pilots/authors/): the rounds, the cap on what a run costs, and what the authors are told.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { askAll, enter } from '../pilots/authors/ask.ts';
import { practiceBouts, practise } from '../pilots/authors/practise.ts';
import { astra, helium, opus, program, says, withFolder } from './authors.ts';
import { brief, report } from '../pilots/authors/brief.ts';
import { CONTESTANTS, costOf, mostItCosts, mostParts, ROUNDS } from '../pilots/authors/contestants.ts';
import { alone, codeIn, isDone, loadEntries, saveEntry, spentOn } from '../pilots/authors/entries.ts';
import { ask as askModel, Failed, type Answer, type Ask } from '../pilots/authors/models.ts';
import { PRACTICE_SHIPS, RATED_SHIPS, type Result } from '../pilots/bouts.ts';

test('authors answer, see how their pilot fought, and answer again, and the last program counts', () => withFolder(async (folder) => {
  await enter(folder, [opus.id, astra.id], 1);
  const seen: string[][] = [];
  const ask: Ask = async (c, messages) => {
    const round = (messages.length + 1) / 2;
    if (c === opus) seen.push(messages.map((m) => JSON.stringify(m)));
    // One loses its last round, and the other has a mistake in its second.
    if (c === astra) return says(round === ROUNDS ? 'I am happy with it.' : program(`function think() { log('astra ${round}'); }`));
    return says(program(round === 2 ? 'function think() { return nothing; }' : `function think() { log('opus ${round}'); return { thrust: true }; }`));
  };
  for (let round = 1; round <= ROUNDS; round++) {
    assert.deepEqual(await askAll(folder, 100, ask), { answered: 2, problems: [] });
    assert.equal(await practise(folder, { arenas: 1 }), round < ROUNDS ? 2 : 1);
  }
  assert.deepEqual(await askAll(folder, 100, ask), { answered: 0, problems: [] });
  // What was said before never changes, or a model couldn't use its earlier thoughts.
  for (let n = 1; n < ROUNDS; n++) assert.deepEqual(seen[n].slice(0, seen[n - 1].length), seen[n - 1]);
  const told = (n: number) => (JSON.parse(seen[n].at(-1)!) as { content: string }).content;
  assert.match(told(1), /After round 1 of 5[\s\S]*computer: hard[\s\S]*Your code never went wrong[\s\S]*opus 1[\s\S]*you have 3 rounds left/);
  assert.match(told(1), /Your program has 60 characters\. It can't be loaded with more than 100000\./);
  assert.match(told(2), /went wrong \d+ times\. The first, at 0\.0 s: 'nothing' is not defined/);
  assert.doesNotMatch(seen[4].join(''), /astra/);
  assert.match(told(4), /Now send your last version, the one that counts/);
  const final = await Promise.all((await readdir(path.join(folder, 'final'))).sort().map((f) => readFile(path.join(folder, 'final', f), 'utf8')));
  assert.deepEqual(final.map((code) => /'(.*)'/.exec(code)![1]), ['opus 5', 'astra 4']);
  const entries = await loadEntries(folder);
  assert.ok(entries.every(isDone) && Math.abs(spentOn(entries) - 2 * ROUNDS * 0.01) < 1e-9);
}));

test('pilots practise against the computer pilots alone, in new arenas every round', () => {
  const [one, two] = [1, 2].map((round) => practiceBouts(2, 12, round));
  assert.equal(one.length, 2 * 3 * 12 * 2);
  assert.ok(one.every(({ seats }) => seats.filter((n) => n < 2).length === 1));
  const seeds = new Set(one.map((b) => b.seed));
  assert.equal(seeds.size, 12);
  assert.ok(!two.some((b) => seeds.has(b.seed)));
});

test('an author hears that its pilot was disqualified', () => withFolder(async (folder) => {
  await enter(folder, [opus.id], 1);
  await askAll(folder, 100, async () => says(program('function think() { [].indexOf.call({ length: 2 ** 53 - 1 }, 1); }')));
  await practise(folder, { arenas: 1, patience: 500 });
  assert.match(JSON.stringify((await loadEntries(folder))[0].messages.at(-1)), /was disqualified: its code ran for far too long/);
}));

/** An answer that comes once this many questions are out (or after a while, if they never are), and the most that were. */
function together(n: number, answer: Answer): { ask: Ask; most: () => number } {
  let out = 0, most = 0, open = () => {};
  const all = new Promise<void>((go) => { open = go; });
  const ask: Ask = async () => {
    most = Math.max(most, ++out);
    if (out >= n) setTimeout(open, 20);
    await Promise.race([all, new Promise((go) => setTimeout(go, 3000).unref())]);
    out--;
    return answer;
  };
  return { ask, most: () => most };
}

test('a run never costs more than its cap, whatever the answers cost', () => withFolder(async (folder) => {
  await enter(folder, [opus.id], 6);
  const [{ messages }] = await loadEntries(folder), most = mostItCosts(opus, messages), cap = most * 2.5;
  const two = together(2, says('', { dollars: most * 0.9 }));
  const { answered, problems } = await askAll(folder, cap, two.ask);
  assert.deepEqual([answered, two.most(), problems.length], [2, 2, 4]);
  assert.match(problems[0], /not asked, as it could cost \$2\.\d\d, and \$4\.\d\d of the \$/);
  assert.ok(spentOn(await loadEntries(folder)) <= cap);
}));

test('a question that broke off counts for all it can have cost, one that was turned away for what is known, and both are asked again', () => withFolder(async (folder) => {
  await enter(folder, [opus.id, astra.id], 1);
  const most = mostItCosts(opus, (await loadEntries(folder)).find((e) => e.contestant === opus.id)!.messages);
  // (By who is asked, not by which is asked first: each is saved before it is asked, and either save can end first.)
  const { answered, problems } = await askAll(folder, 100, async (c) => { throw c === opus ? new Failed('broke off', { charged: true }) : new Failed('no such key', { charged: false, spent: 0.5 }); });
  assert.deepEqual([answered, problems.sort()], [0, [`${opus.id}-1: broke off`, `${astra.id}-1: no such key`].sort()]);
  assert.equal(spentOn(await loadEntries(folder)), most + 0.5);
  assert.equal((await askAll(folder, 100, async () => says(''))).answered, 2);
}));

test('a question that was out when its asker died counts for all it can have cost', () => withFolder(async (folder) => {
  await enter(folder, [opus.id], 1);
  const [{ messages }] = await loadEntries(folder), most = mostItCosts(opus, messages);
  let during = 0;
  await askAll(folder, 100, async () => { during = spentOn(await loadEntries(folder)); return says(''); });
  assert.equal(during, most);
  const [e] = await loadEntries(folder);
  await saveEntry(folder, { ...e, asked: true, out: most });
  assert.equal((await askAll(folder, most * 1.5, async () => says(''))).answered, 0);
  assert.equal((await loadEntries(folder))[0].lost, most);
}));

test('two can\'t ask for the same run at once, but one that died doesn\'t hold up the next', () => withFolder(async (folder) => {
  await alone(folder, async () => { await assert.rejects(askAll(folder, 1), /somebody is asking for this run already/); });
  await writeFile(path.join(folder, 'asking'), '999999999');
  assert.deepEqual(await askAll(folder, 1), { answered: 0, problems: [] });
}));

test('what goes wrong with one question doesn\'t lose the answers to the others', () => withFolder(async (folder) => {
  await enter(folder, [opus.id, astra.id], 1);
  const [old] = await loadEntries(folder);
  await saveEntry(folder, { ...old, name: 'an old one', contestant: 'gone' });
  const { answered, problems } = await askAll(folder, 100, async (c) => {
    if (c === opus) throw new TypeError('terminated');
    await new Promise((go) => setTimeout(go, 20));
    return says(program('function think() {}'));
  });
  assert.deepEqual([answered, problems.sort()], [1, ['an old one: no such model any more: gone', `${opus.id}-1: terminated`]]);
  const entries = await loadEntries(folder);
  assert.deepEqual(entries.map((e) => [e.rounds.length, e.lost > 0, e.out]), [[0, false, 0], [0, true, 0], [1, false, 0]]);
}));

test('no more than six questions are out at once', () => withFolder(async (folder) => {
  await enter(folder, [opus.id], 9);
  const six = together(6, says(''));
  await askAll(folder, 1000, six.ask);
  assert.equal(six.most(), 6);
}));

test('to enter a run again changes nothing, and a pilot that counts is written again if it is missing, also before the last round', () => withFolder(async (folder) => {
  await enter(folder, [opus.id], 1);
  const [e] = await loadEntries(folder), done = { ...e, asked: true, rounds: Array.from({ length: ROUNDS - 1 }, () => ({ code: 'function think() {}', cut: null, dollars: 1, written: 1 })) };
  await saveEntry(folder, done);
  await enter(folder, [opus.id], 1);
  assert.deepEqual(await loadEntries(folder), [done]);
  await rm(path.join(folder, 'final'), { recursive: true });
  await practise(folder);
  assert.deepEqual(await readdir(path.join(folder, 'final')), [`${opus.id}-1.js`]);
}));

test('an answer is kept even if its program can\'t be written down', () => withFolder(async (folder) => {
  await enter(folder, [opus.id], 1);
  await writeFile(path.join(folder, 'code'), 'in the way');
  const { problems } = await askAll(folder, 100, async () => says(program('function think() {}')));
  assert.equal(problems.length, 1);
  assert.equal((await loadEntries(folder))[0].rounds.length, 1);
}));

test('the command keeps the keys from the program that flies pilots, and goes on if somebody doesn\'t answer', () => withFolder(async (folder) => {
  // Every program that gets our environment loads this, and says so. The answers have no program in them, so nothing is flown.
  const stub = path.join(folder, 'stub.mjs'), said = path.join(folder, 'said.txt'), run = path.join(folder, 'a run');
  await writeFile(stub, `import { appendFileSync } from 'node:fs';
    appendFileSync(${JSON.stringify(said)}, process.argv[1].split('/').at(-1) + '\\n');
    let asked = 0;
    globalThis.fetch = async (url, { body }) => JSON.parse(body).model.includes('gemini') && JSON.parse(body).messages.length === 1 && !asked++ && !process.env.WELL
      ? Response.json({ error: { message: 'not today' }, user_id: 'user_secret' }, { status: 400 })
      : new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: 'No.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.01 } }) + '\\n\\ndata: [DONE]\\n');`);
  const command = (...args: string[]) => spawnSync(process.execPath, [fileURLToPath(new URL('../pilots/authors/run.ts', import.meta.url)), ...args], { encoding: 'utf8', env: { ...process.env, OPENROUTER_API_KEY: 'test', NODE_OPTIONS: `--import ${new URL(`file://${stub}`).href}` } });
  // (The one that is turned away is so each time, as every start of ask.ts begins anew: the other finishes, and then nobody answers.)
  const { status, stderr } = command('--cap=9', run, '--models', 'gemini-helium,gpt-6.2-sol');
  assert.deepEqual([status, /gemini-helium-1: 400: not today/.test(stderr), /user_secret/.test(stderr), /Nobody answered/.test(stderr)], [1, true, false, true]);
  assert.deepEqual((await loadEntries(run)).map((e) => e.rounds.length), [0, ROUNDS]);
  assert.deepEqual([...new Set((await readFile(said, 'utf8')).trim().split('\n'))].sort(), ['ask.ts', 'run.ts']);
  for (const [args, why] of [[['--cap', '1', path.join(folder, 'typo')], /no run in .*typo/], [['--cap', '1', run, '--pilots', '2'], /--models/], [[run], /--cap/], [['--cap', '1', run, '--models', 'gpt'], /No such model: gpt/]] as const) {
    const wrong = command(...args);
    assert.equal(wrong.status, 1);
    assert.match(wrong.stderr, why);
  }
  assert.ok(!(await readdir(folder)).includes('typo'));
}));

test('the program of an answer is its last block that makes a think', () => {
  const whole = 'function think() { 1 }', block = (code: string, fence = '```') => `${fence}js\n${code}\n${fence}`;
  assert.equal(codeIn(`${block(whole)}\nIn short:\n${block('// in think()\nturn = 1;')}\n${block('start -> think -> orders')}`), whole);
  assert.equal(codeIn(`1. Here:\n   ${block(`${whole}\n  let a;`).replaceAll('\n', '\n   ')}`), `${whole}\n  let a;`);
  assert.equal(codeIn(block(whole, '~~~')), whole);
  assert.equal(codeIn(block(`${whole}\n\`\`\`js in a comment`)), `${whole}\n\`\`\`js in a comment`);
  assert.equal(codeIn(`\`\`\`js\n${whole}`), whole);
  assert.equal(codeIn(`${block('const think = 1')}\n\`\`\`js\n${whole}`, 'length'), null);
  assert.equal(codeIn(`${block(whole)}\nAnd now`, 'length'), whole);
  assert.equal(codeIn(block(whole), 'refused'), null);
  assert.equal(codeIn(`${program('function think() { 1 }')} or ${program('function think() { 2 }')}`), 'function think() { 2 }');
  assert.equal(codeIn('No.'), null);
});

test('the brief has the guide, the abilities and the practice ships, and doesn\'t name the ships that count', async () => {
  const text = await brief();
  for (const part of ['# Writing a pilot', '### `summon`', '"stepsPerDecision"', '"powerUps"', ...PRACTICE_SHIPS.map((id) => `"id":"${id}"`)]) assert.ok(text.includes(part), part);
  for (const id of RATED_SHIPS) assert.ok(!text.includes(id), id);
  assert.match(text, /"repeatsPerSecond":8/);
  assert.match(text, /12 arenas against each of the three.* makes 72 fights/);
  assert.match(text, /may have 128000 tokens/);
  assert.doesNotMatch(text, /config-reference\.md|preferredRange|model\.color/);
});

test('a report counts from the side of the pilot, wherever it sat, and says when a round was lost', () => {
  const lost = { crew: 0, killer: 'centralBody' as const }, lived = { crew: 5, killer: null }, no = { count: 0, first: null, grounded: false };
  const fight = (seats: [number, number], points: number): Result => ({ seats, points, ship: 'iron_swarm', seed: 1, arena: 0, seconds: 9, body: 'star', ends: points ? [lived, lost] : [lost, lived], faults: [no, no], logs: [[], []] });
  const said = report({ code: null, cut: 'length', dollars: 0, written: 64_000 }, 2, [fight([0, 1], 1), fight([1, 0], 1)], 0, () => 'easy', true, 1);
  assert.match(said, /cut off after 64000 tokens.*The round is lost\.\n\nThe fights below are of your version from round 1\./);
  assert.match(said, /\| easy \| 1 \| 0 \| 1 \|/);
  assert.match(said, /1 time it flew into the body in the middle\./);
  assert.match(said, /Your version from round 1 was disqualified/);
  const [bad, log] = [{ count: 1, first: 'at 0.0 s: oh', grounded: true }, ['mine']];
  const other = report({ code: 'x', cut: null, dollars: 0, written: 0 }, 1, [{ ...fight([1, 0], 1), faults: [no, bad], logs: [['theirs'], log] }], 0, () => 'easy', false);
  assert.match(other, /In 1 fight your code couldn't be loaded, or `start` failed[\s\S]*went wrong 1 time\. The first, at 0\.0 s: oh[\s\S]*mine/);
  assert.doesNotMatch(other, /theirs|disqualified/);
  assert.match(report({ code: null, cut: 'refused', dollars: 0, written: 0 }, 1, [], 0, () => '', false), /was refused\. The round is lost\.\n/);
  assert.match(said, /Lost after 9\.0 s\. Your ship flew into the body in the middle\. The enemy lived, with 5 crew left/);
});

test('a price counts what is read again, and a long request', () => {
  assert.ok(Math.abs(costOf(opus, { read: 1000, stored: 2000, cached: 10_000, written: 500 }) - (4000 + 16_000 + 2000 + 10_000) / 1e6) < 1e-12);
  const haiku = CONTESTANTS.find((c) => c.long)!;
  assert.ok(Math.abs(costOf(haiku, { read: 0, cached: 100_000, written: 0 }) - 0.001) < 1e-12);
  assert.ok(Math.abs(costOf(haiku, { read: 200_000, written: 1000 }) - (100_000 + 2500) / 1e6) < 1e-12);
});

/** A service that answers each request with the next of these. */
async function serve(replies: { status?: number; events: unknown[]; named?: boolean; /** Ends with this instead, and then the connection breaks. */ hangsUp?: string }[], what: (asked: { url: string; body: Record<string, unknown> }[]) => Promise<void>): Promise<void> {
  const asked: { url: string; body: Record<string, unknown> }[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (d: Buffer) => { body += d.toString(); }).on('end', () => {
      asked.push({ url: request.url!, body: JSON.parse(body) as Record<string, unknown> });
      const { status = 200, events, named, hangsUp } = replies.shift()!;
      if (hangsUp === '') { request.socket.destroy(); return; }
      response.writeHead(status, { 'content-type': status === 200 ? 'text/event-stream' : 'application/json' });
      // In pieces that end anywhere, as they come over a network.
      const all = status === 200 ? events.map((e) => `${named ? `event: ${(e as { type: string }).type}\n` : ': busy\n'}data: ${JSON.stringify(e)}\n\n`).join('') : JSON.stringify(events[0]);
      for (let n = 0; n < all.length; n += 50) response.write(all.slice(n, n + 50));
      if (hangsUp) response.write(hangsUp, () => setTimeout(() => request.socket.destroy(), 20)); else response.end();
    });
  });
  await new Promise<void>((go) => { server.listen(0, '127.0.0.1', go); });
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, real = globalThis.fetch;
  globalThis.fetch = (url, init) => real(String(url instanceof Request ? url.url : url).replace(/^https:\/\/[^/]+/, at), init);
  const keys = { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY };
  Object.assign(process.env, { ANTHROPIC_API_KEY: 'test', OPENROUTER_API_KEY: 'test' });
  try { await what(asked); } finally {
    globalThis.fetch = real;
    for (const [name, was] of Object.entries(keys)) if (was === undefined) delete process.env[name]; else process.env[name] = was;
    server.close();
  }
}

const hello = [{ role: 'user', content: 'Hello' }];

test('OpenRouter is asked with a limit on the price, and its answer is put together, thoughts and all', () => serve([
  { events: [
    { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'Hm' }] } }] },
    { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'm.', signature: 'abc' }] } }] },
    { choices: [{ delta: { content: 'Hi ' } }] }, { choices: [{ delta: { content: 'you' }, finish_reason: 'stop' }] },
    { choices: [], usage: { prompt_tokens: 10, completion_tokens: 20, cost: 0.5 } },
  ] },
  { events: [{ choices: [{ delta: { content: 'Hi' }, finish_reason: 'length' }] }, { usage: { prompt_tokens: 1000, completion_tokens: 1000 } }] },
  { events: [{ choices: [{ delta: { content: 'Hi' } }] }] },
  { status: 402, events: [{ error: { message: 'no credit' } }] },
], async (asked) => {
  assert.deepEqual(await askModel(astra, hello), { text: 'Hi you', cut: null, written: 20, dollars: 0.5, message: { role: 'assistant', content: 'Hi you', reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'Hmm.', signature: 'abc' }] } });
  const { model, provider, messages, reasoning, max_tokens } = asked[0].body;
  assert.deepEqual([model, messages, reasoning, max_tokens], [astra.model, hello, { effort: 'high' }, 128_000]);
  assert.ok((provider as { max_price: { completion: number } }).max_price.completion <= astra.price.written * 1.1);
  const { cut, dollars } = await askModel(astra, hello);
  assert.deepEqual([cut, dollars], ['length', (astra.price.read + astra.price.written) / 1000]);
  await assert.rejects(askModel(astra, hello), (e: Failed) => e.charged && /broke off/.test(e.message));
  await assert.rejects(askModel(astra, hello), (e: Failed) => !e.charged && /402: no credit/.test(e.message));
}));

const claudeSays = (stop_reason: string, text: string) => ({ named: true, events: [
  { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: opus.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 10_000, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'abc' } }, { type: 'content_block_stop', index: 0 },
  { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text } }, { type: 'content_block_stop', index: 1 },
  { type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 500 } }, { type: 'message_stop' },
] });

test('Claude\'s answer goes back with its thoughts, and one that it refused doesn\'t', () => serve([
  claudeSays('end_turn', 'Hi'), claudeSays('refusal', ''), { status: 400, events: [{ type: 'error', error: { type: 'invalid_request_error', message: 'no such model' } }] },
], async (asked) => {
  const { text, cut, message, dollars } = await askModel(opus, hello);
  assert.deepEqual([text, cut], ['Hi', null]);
  assert.deepEqual((message as { content: { type: string; signature?: string }[] }).content.map((b) => [b.type, b.signature]), [['thinking', 'abc'], ['text', undefined]]);
  assert.ok(Math.abs(dollars - (4000 + 2000 + 10_000) / 1e6) < 1e-12);
  const { model, output_config, fallbacks, max_tokens, thinking, cache_control } = asked[0].body;
  assert.deepEqual([model, output_config, fallbacks, max_tokens, thinking, cache_control], [opus.model, { effort: 'high' }, undefined, 128_000, { type: 'adaptive' }, { type: 'ephemeral', ttl: '1h' }]);
  const refused = await askModel(opus, hello);
  assert.deepEqual([refused.cut, refused.message], ['refused', null]);
  await assert.rejects(askModel(opus, hello), (e: Failed) => !e.charged && /no such model/.test(e.message));
}));

test('the most that a question can cost has room for all it reads, and for the dearest that OpenRouter may pick', () => {
  assert.ok(mostItCosts(opus, 'x'.repeat(2e6)) >= costOf(opus, { read: 0, stored: 1e6, written: 128_000 }));
  assert.ok(mostItCosts(astra, []) >= costOf(astra, { read: 0, written: 128_000 }) * 1.1 - 1e-9);
  // Google's models read it all again to go on.
  for (const c of CONTESTANTS) assert.equal(mostParts(c), c.model.startsWith('google/') ? 2 : 1);
  assert.ok(mostItCosts(helium, 'x'.repeat(2e5)) >= (costOf(helium, { read: 100_000, written: 65_536 }) + costOf(helium, { read: 165_536, written: 128_000 - 65_536 })) * 1.1);
});

const quick = [1, 1], usage = { usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.01 } }, busy = { status: 503, events: [{ error: { message: 'busy' } }] };

test('a busy service is asked again, and a broken answer is not', () => serve([
  busy, busy, { events: [{ choices: [{ delta: { content: 'Hi' }, finish_reason: 'stop' }] }, usage] },
  busy, busy, busy,
  { events: [{ choices: [{ delta: { content: 'Hi' } }] }, { error: { message: 'fell over' }, choices: [{ delta: {}, finish_reason: 'error' }] }] },
  { status: 529, events: [{ type: 'error', error: { type: 'overloaded_error', message: 'busy' } }] }, claudeSays('end_turn', 'Hi'),
  { events: [] },
  { events: [], hangsUp: '' }, { events: [], hangsUp: '' },
  { events: [{ choices: [{ delta: { content: 'Hi' }, finish_reason: 'stop' }] }, usage], hangsUp: 'data: [DONE]\n\n' },
], async (asked) => {
  assert.equal((await askModel(astra, hello, quick)).text, 'Hi');
  await assert.rejects(askModel(astra, hello, quick), (e: Failed) => !e.charged && /503: busy/.test(e.message));
  await assert.rejects(askModel(astra, hello, quick), (e: Failed) => e.charged && /fell over/.test(e.message));
  assert.equal((await askModel(opus, hello, quick)).text, 'Hi');
  // (It took the question, and then said nothing.)
  await assert.rejects(askModel(opus, hello, quick), (e: Failed) => e.charged);
  // (Lost on its way there or back: it is counted, and not sent again.)
  for (const c of [opus, astra]) await assert.rejects(askModel(c, hello, quick), (e: Failed) => e.charged && !e.busy);
  assert.equal((await askModel(astra, hello, quick)).text, 'Hi');
  assert.equal(asked.length, 13);
}));

test('a refusal through OpenRouter is one, encrypted thoughts stay apart, and an empty text isn\'t sent back', () => serve([
  { events: [{ choices: [{ delta: { content: 'Hi', refusal: 'No.' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }, usage] },
  { events: [{ choices: [{ delta: { content: 'Hi' }, finish_reason: 'content_filter' }] }, usage] },
  { events: [
    { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.encrypted', id: 'a', data: 'AA' }, { type: 'reasoning.encrypted', id: 'b', data: 'B' }] } }] },
    { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.encrypted', id: 'b', data: 'B' }, { type: 'reasoning.summary', index: 1, summary: 'I ' }] } }] },
    { choices: [{ delta: { content: 'Hi', reasoning_details: [{ type: 'reasoning.summary', index: 1, summary: 'see' }] }, finish_reason: 'stop' }] }, usage] },
  { events: [{ choices: [{ delta: {}, finish_reason: 'length' }] }, usage] },
  claudeSays('max_tokens', ''),
], async () => {
  for (let n = 0; n < 2; n++) { const { cut, message } = await askModel(astra, hello); assert.deepEqual([cut, message], ['refused', null]); }
  const { message } = await askModel(astra, hello);
  assert.deepEqual((message as { reasoning_details: unknown }).reasoning_details, [{ type: 'reasoning.encrypted', id: 'a', data: 'AA' }, { type: 'reasoning.encrypted', id: 'b', data: 'BB' }, { type: 'reasoning.summary', index: 1, summary: 'I see' }]);
  assert.equal((await askModel(astra, hello)).message, null);
  const { cut, message: thoughts } = await askModel(opus, hello);
  assert.deepEqual([cut, thoughts], ['length', null]);
}));

test('a Google model goes on where it stopped, as one answer, until it has written all that it may', () => {
  const token = (data: string) => ({ type: 'reasoning.encrypted', id: 'gemini-continuation', index: 0, data }), spent = (cost: number) => ({ usage: { prompt_tokens: 1, completion_tokens: 60_000, cost } });
  const thought = (text: string) => ({ choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', index: 0, text }] } }] });
  const stops = (data: string, content = '', native_finish_reason = 'CONTINUATION') => ({ choices: [{ delta: { content, reasoning_details: [token(data)] }, finish_reason: 'length', native_finish_reason }] });
  const ends = { choices: [{ delta: { content: ' you' }, finish_reason: 'stop' }] };
  return serve([
    { events: [thought('Hm.'), { choices: [{ delta: { reasoning_details: [token('early')] } }] }, stops('late', 'Hi'), spent(1)] },
    busy, { events: [thought('So.'), ends, spent(2)] },
    { events: [stops('a'), spent(1)] }, { events: [stops('b', 'Hi'), spent(2)] },
    { events: [stops('a', 'Hi', 'MAX_TOKENS'), spent(1)] },
    { events: [stops('a'), spent(1)] }, { status: 402, events: [{ error: { message: 'no credit' } }] },
    { events: [stops('a'), spent(1)] }, { events: [ends] },
    { events: [{ choices: [{ delta: { reasoning_details: [token('early')] } }] }, ends, spent(1)] },
  ], async (asked) => {
    assert.deepEqual(await askModel(helium, hello, quick), {
      text: 'Hi you', cut: null, written: 120_000, dollars: 3,
      message: { role: 'assistant', content: 'Hi you', reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'Hm.' }, { type: 'reasoning.text', index: 1, text: 'So.' }] },
    });
    assert.deepEqual(asked[2].body, { ...asked[0].body, messages: [...hello, { role: 'assistant', content: 'Hi', reasoning_details: [token('late')] }] });
    // Two parts are all it gets, and one if that was as long as an answer may be.
    for (const [dollars, requests] of [[3, 5], [1, 6]]) {
      const { cut, ...answer } = await askModel(helium, hello, quick);
      assert.deepEqual([cut, answer.dollars, asked.length], ['length', dollars, requests]);
    }
    await assert.rejects(askModel(helium, hello, quick), (e: Failed) => !e.charged && e.spent === 1 && /no credit/.test(e.message));
    await assert.rejects(askModel(helium, hello, quick), (e: Failed) => e.charged && /broke off/.test(e.message));
    // It says how to go on along the way, too, but this answer is done.
    assert.deepEqual((await askModel(helium, hello, quick)).message, { role: 'assistant', content: ' you' });
    assert.equal(asked.length, 11);
  });
});

test('a question that never left costs nothing, and one that broke off on its way may have', async () => {
  const real = globalThis.fetch, was = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'test';
  try {
    for (const [code, charged] of [['UND_ERR_CONNECT_TIMEOUT', false], ['ECONNRESET', true]] as const) {
      globalThis.fetch = () => Promise.reject(new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) }));
      await assert.rejects(askModel(astra, hello), (e: Failed) => e.charged === charged && e.message.includes(code));
    }
  } finally {
    globalThis.fetch = real;
    if (was === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = was;
  }
});
