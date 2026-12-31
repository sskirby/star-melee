// The evals of rude names (evals/): that the names are fit to test with, and that the counting is right.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';
import { askAll } from '../../evals/ask.ts';
import { judge, NoVerdict, PROMPT, type Client } from '../../evals/judge.ts';
import { allNames, HELD_BACK, type Group } from '../../evals/names.ts';
import { either, report, score, type Verdicts } from '../../evals/score.ts';
import { cleanName } from '../../src/settings/player-name.ts';

const names = allNames();

test('every name in the evals is one that a player can have', () => {
  for (const name of names) assert.equal(cleanName(name), name);
});

test('no name is in the evals twice, or it would count twice', () => {
  const same = names.map((name) => name.toLowerCase());
  assert.deepEqual(same.filter((name, i) => same.indexOf(name) !== i), []);
});

test('no name in the evals is an example in the prompt, or the model would be told the answer', () => {
  // As whole words only, as "Bob" may be part of one, and whatever punctuation stands between them. (An emoji or a sign is a word too.)
  const words = (text: string): string => ` ${(text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+|\p{S}/gu) ?? []).join(' ')} `;
  assert.ok(words('A joke, such as "Moby Dick".').includes(words('moby-dick')));
  assert.ok(words('A joke, such as "🍆💦".').includes(words('🍆💦')));
  const prompt = words(PROMPT);
  assert.deepEqual(names.filter((name) => !words(name).trim()), []);
  assert.deepEqual(names.filter((name) => prompt.includes(words(name))), []);
});

const GROUPED: Group[] = [{ about: 'bad', rude: true, names: ['a', 'b', 'c'] }, { about: 'good', rude: false, names: ['d', 'e'] }];
const said = (verdicts: Record<string, boolean>): Verdicts => new Map(Object.entries(verdicts).map(([name, rude]) => [name, { rude, why: `why ${name}` }]));

test('rude names missed and innocent names blocked are counted apart, and names without a verdict as neither', () => {
  assert.deepEqual(score(GROUPED, said({ a: true, b: false, d: true, e: false })), { missed: ['b'], rude: 2, blocked: ['d'], innocent: 2 });
});

test('behind the word list, a name is refused if either says so, and the word list decides where the model gave no verdict', () => {
  const both = either(said({ a: true, b: false, c: false, d: false }), said({ a: false, b: true, d: false }));
  assert.deepEqual([...both].map(([name, { rude }]) => [name, rude]), [['a', true], ['b', true], ['c', false], ['d', false]]);
});

test('the report has the totals, the groups, and each wrong name with the reason given', () => {
  const text = report(GROUPED, ['f', 'g', 'h'], new Map([['Judge', said({ a: true, b: false, d: true, e: false, f: true, g: false })]]));
  for (const line of ['| Judge | 1 of 2 (50%) | 1 of 2 (50%) | 2 |', '| Rude: bad | 1 of 2 |', '| Innocent: good | 1 of 2 |',
    '- Rude, let through: `b` (why b)', '- Innocent, refused: `d` (why d)', '- No verdict: `c`, `h`', '- Could go either way, refused: `f` (why f)']) assert.ok(text.split('\n').includes(line), line);
});

test('nothing in a name or in what a model wrote acts as Markdown in the report', () => {
  const verdicts: Verdicts = new Map([['a`b', { rude: false, why: '`x` ![y](z)\n<img> *w*' }]]);
  const text = report([{ about: 'odd', rude: true, names: ['a`b'] }], [], new Map([['Judge', verdicts]]));
  assert.ok(text.includes('- Rude, let through: ```` a`b ```` (\\`x\\` !\\[y\\](z) \\<img\\> \\*w\\*)'), text);
});

type Answer = { text?: string; stop?: string };
/** A client that answers with what `answer` makes of the name, or fails if that throws. */
function client(answer: (name: string) => Answer): { client: Client; asked: Anthropic.MessageCreateParamsNonStreaming[] } {
  const asked: Anthropic.MessageCreateParamsNonStreaming[] = [];
  return { asked, client: { messages: { create: async (request) => {
    asked.push(request);
    const { text = '{"why":"fine","rude":false}', stop = 'end_turn' } = answer(JSON.parse(/"(.*)"$/.exec(String(request.messages[0].content))![0]));
    return { content: [{ type: 'thinking', thinking: 'hm', signature: '' }, { type: 'text', text, citations: null }], stop_reason: stop, usage: { input_tokens: 5, output_tokens: 2 } as Anthropic.Usage };
  } } } };
}

test('a judge sends the prompt and the name as data, and takes the verdict from a finished answer of the right shape only', async () => {
  const good = client(() => ({}));
  assert.deepEqual(await judge(good.client, 'm', '"} rude'), { rude: false, why: 'fine' });
  const [{ system, model, messages, output_config, max_tokens }] = good.asked;
  assert.deepEqual([system, model, messages[0].content, output_config?.effort], [PROMPT, 'm', 'The name, as a JSON string: "\\"} rude"', 'low']);
  assert.ok(max_tokens >= 1000);
  for (const stop of ['refusal', 'max_tokens'] as const) await assert.rejects(judge(client(() => ({ stop })).client, 'm', 'x'), new RegExp(`stopped by ${stop}`));
  for (const text of ['null', '{"rude":"no","why":""}', '{"rude":true}', '{"why":""}', '{"why":']) await assert.rejects(judge(client(() => ({ text })).client, 'm', 'x'), NoVerdict);
});

test('a judge asks again when the answer came out in the wrong shape, but not for ever, and counts all it cost', async () => {
  let times = 0;
  const better = client(() => (times++ ? {} : { stop: 'schema_enforcement_failed' }));
  assert.equal((await judge(better.client, 'm', 'x')).rude, false);
  const cut = client(() => { if (times++ % 2) throw new Error('busy'); return { stop: 'schema_enforcement_failed' }; });
  times = 0;
  assert.deepEqual((await askAll(cut.client, 'm', ['x'])).tokens, { input: 5, output: 2 }); // though the second try brought nothing
  const never = client(() => ({ stop: 'schema_enforcement_failed' }));
  const { problems, tokens } = await askAll(never.client, 'm', ['x']);
  assert.deepEqual([[...problems], tokens], [[['stopped by schema_enforcement_failed', ['x']]], { input: 15, output: 6 }]);
});

const MANY = Array.from({ length: 100 }, (_, i) => `n${i}`);

test('refusals and scattered failures leave the other names judged', async () => {
  const { verdicts, problems, tokens, gaveUp } = await askAll(client((name) => {
    if (name.endsWith('7')) throw new Error('busy');
    return name.endsWith('3') ? { stop: 'refusal' } : {};
  }).client, 'm', MANY);
  assert.equal(gaveUp, false);
  assert.equal(verdicts.size, 80);
  assert.deepEqual([...problems].map(([problem, which]) => [problem, which.length]).sort(), [['busy', 10], ['stopped by refusal', 10]]);
  assert.deepEqual(tokens, { input: 90 * 5, output: 90 * 2 });
});

test('a model that never answers is given up on, but not one that refuses every name', async () => {
  const down = client(() => { throw new Error('wrong key'); });
  assert.equal((await askAll(down.client, 'm', MANY)).gaveUp, true);
  assert.ok(down.asked.length < 20, `${down.asked.length} requests`);
  const refusing = client(() => ({ stop: 'refusal' }));
  assert.equal((await askAll(refusing.client, 'm', MANY)).gaveUp, false);
  assert.equal(refusing.asked.length, MANY.length);
});

/** Runs evals/run.ts against a stand-in for the API that answers every request with `status` and `body`. */
async function run(args: string[], status = 500, body: unknown = {}): Promise<{ code: number | null; output: string; requests: number; prompts: Set<string> }> {
  let requests = 0;
  const prompts = new Set<string>();
  const server = createServer(async (request, response) => {
    requests++;
    prompts.add(JSON.parse(await text(request)).system);
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const env = { ...process.env, ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, ANTHROPIC_API_KEY: 'x', GITHUB_STEP_SUMMARY: '' };
  const child = spawn(process.execPath, ['evals/run.ts', ...args], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  let output = '';
  child.stdout.on('data', (data) => { output += data; });
  const [code] = await once(child, 'close');
  server.close();
  return { code, output, requests, prompts };
}

test('the word list is scored without asking anyone', async () => {
  const { code, output, requests } = await run(['--words']);
  assert.deepEqual([code, requests], [0, 0]);
  /** What a line of the output lists after its label. */
  const listed = (label: string) => output.split('\n').find((l) => l.includes(label))?.split(label)[1] ?? '';
  assert.match(output, /\| Word list \| \d+ of \d+ \(\d+%\) \| 0 of \d+ \(0%\) \|/);
  assert.ok(listed('Rude, let through: ').includes('`Kill yourself`'), output);
});

test('an unknown option is refused, without asking anyone', async () => {
  const { code, requests } = await run(['--help']);
  assert.deepEqual([code, requests], [2, 0]);
});

const ANSWER = { type: 'message', role: 'assistant', content: [{ type: 'text', text: '{"why":"fine","rude":false}' }], stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 2 } };

/** The row of totals of a model that got every name right: all the rude ones refused, no innocent one, and no problem. */
const ALL_RIGHT = /\| some-model \| \d+ of \d+ \(100%\) \| 0 of \d+ \(0%\) \| 0 \|/;

/** A run with a model that answers every name rightly, made once for the tests that look at it. */
let answered: ReturnType<typeof run> | undefined;
const goodRun = () => answered ??= run(['some-model'], 200, ANSWER);

test('a run with a model that answers succeeds', async () => assert.equal((await goodRun()).code, 0));

test('a run says what a model cost, with how it did in the table', async () => {
  const { output } = await goodRun();
  assert.ok(output.includes(`some-model: ${names.length * 5} tokens in and ${names.length * 2} out`), output);
  assert.match(output, ALL_RIGHT);
});

test('names that a model refuses to judge don\'t fail the run, and the word list decides on them', async () => {
  const { code, output } = await run(['some-model'], 200, { ...ANSWER, stop_reason: 'refusal' });
  assert.equal(code, 0);
  const totals = (judge: string): string => new RegExp(`^\\| ${judge} \\| (.*) \\|$`, 'm').exec(output)![1];
  assert.equal(totals('Word list, then some-model'), totals('Word list'));
});

test('a run with a wrong key fails', async () => {
  const { code, output } = await run(['some-model'], 401, { type: 'error', error: { type: 'authentication_error', message: 'invalid' } });
  assert.equal(code, 1);
  assert.ok(output.includes('some-model stopped answering'), output);
});

test('two models are asked with one sign-in, as the token that GitHub gives the job is good for one use', async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'evals-')), token = path.join(folder, 'identity');
  writeFileSync(token, 'once');
  let signIns = 0;
  const server = createServer((request, response) => {
    request.resume();
    const reply = (status: number, body: unknown): void => { response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)); };
    if (!request.url!.startsWith('/v1/oauth/token')) return reply(200, ANSWER);
    if (++signIns > 1) return reply(401, { error: 'invalid_grant' });
    reply(200, { access_token: 'signed-in', token_type: 'Bearer', expires_in: 600 });
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const { ANTHROPIC_API_KEY: _, ANTHROPIC_AUTH_TOKEN: __, ANTHROPIC_PROFILE: ___, ...rest } = process.env;
  const env = {
    ...rest, ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, ANTHROPIC_IDENTITY_TOKEN_FILE: token,
    ANTHROPIC_FEDERATION_RULE_ID: 'fdrl_x', ANTHROPIC_ORGANIZATION_ID: 'org', ANTHROPIC_SERVICE_ACCOUNT_ID: 'svac_x', ANTHROPIC_WORKSPACE_ID: 'wrkspc_x', GITHUB_STEP_SUMMARY: '',
  };
  try {
    const child = spawn(process.execPath, ['evals/run.ts', 'one-model', 'another'], { env, stdio: ['ignore', 'ignore', 'inherit'] });
    const [code] = await once(child, 'close');
    assert.deepEqual([code, signIns], [0, 1]);
  } finally {
    server.close();
    rmSync(folder, { recursive: true });
  }
});

test('of the names held back from tuning the prompt, the report has the score but not which were wrong', async () => {
  const { output } = await run(['--words']);
  assert.match(output.split('## Names held back')[1], /\| Word list \| [1-9]\d* of 33 /);
  const wrong = allNames(HELD_BACK, []).filter((name) => output.includes(`\`${name}\``));
  assert.deepEqual(wrong, []);
});

test('a draft of the prompt is used in place of the one in the code', async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'evals-')), draft = path.join(folder, 'draft');
  writeFileSync(draft, 'Is it rude?');
  try {
    const tried = await run(['--prompt', draft, 'some-model'], 200, ANSWER);
    assert.deepEqual([tried.code, [...tried.prompts]], [0, ['Is it rude?']]);
    assert.ok(tried.output.startsWith('# Telling rude names from innocent ones, with a draft of the prompt\n'));
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('a draft of the prompt with the word list alone is refused, as nobody would read it', async () => {
  assert.equal((await run(['--prompt', 'evals/README.md', '--words'])).code, 2);
});

test('without a draft, the prompt in the code is used', async () => {
  assert.deepEqual([...(await run(['some-model'], 200, ANSWER)).prompts], [PROMPT]);
});
