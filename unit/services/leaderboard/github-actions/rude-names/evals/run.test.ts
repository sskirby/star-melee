// The command that runs the evals (services/leaderboard/github-actions/rude-names/evals/run.ts), with a made-up service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';
import { PROMPT } from '../../../../../../services/leaderboard/github-actions/rude-names/judge.ts';
import { allNames, HELD_BACK } from '../../../../../../services/leaderboard/github-actions/rude-names/evals/names.ts';

const names = allNames();

/** Runs services/leaderboard/github-actions/rude-names/evals/run.ts against a stand-in for the API that answers every request with `status` and `body`. */
async function run(
  args: string[],
  status = 500,
  body: unknown = {},
): Promise<{ code: number | null; output: string; requests: number; prompts: Set<string> }> {
  let requests = 0;
  const prompts = new Set<string>();
  const server = createServer(async (request, response) => {
    requests++;
    prompts.add(JSON.parse(await text(request)).system);
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const env = {
    ...process.env,
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    ANTHROPIC_API_KEY: 'x',
    GITHUB_STEP_SUMMARY: '',
  };
  const child = spawn(process.execPath, ['services/leaderboard/github-actions/rude-names/evals/run.ts', ...args], {
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let output = '';
  child.stdout.on('data', (data) => {
    output += data;
  });
  const [code] = await once(child, 'close');
  server.close();
  return { code, output, requests, prompts };
}

test('the word list is scored without asking anyone', async () => {
  const { code, output, requests } = await run(['--words']);
  assert.deepEqual([code, requests], [0, 0]);
  /** What a line of the output lists after its label. */
  const listed = (label: string) =>
    output
      .split('\n')
      .find((l) => l.includes(label))
      ?.split(label)[1] ?? '';
  assert.match(output, /\| Word list \| \d+ of \d+ \(\d+%\) \| 0 of \d+ \(0%\) \|/);
  assert.ok(listed('Rude, let through: ').includes('`Kill yourself`'), output);
});

test('an unknown option is refused, without asking anyone', async () => {
  const { code, requests } = await run(['--help']);
  assert.deepEqual([code, requests], [2, 0]);
});

const ANSWER = {
  type: 'message',
  role: 'assistant',
  content: [{ type: 'text', text: '{"why":"fine","rude":false}' }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 5, output_tokens: 2 },
};

/** The row of totals of a model that got every name right: all the rude ones refused, no innocent one, and no problem. */
const ALL_RIGHT = /\| some-model \| \d+ of \d+ \(100%\) \| 0 of \d+ \(0%\) \| 0 \|/;

/** A run with a model that answers every name rightly, made once for the tests that look at it. */
let answered: ReturnType<typeof run> | undefined;
const goodRun = () => (answered ??= run(['some-model'], 200, ANSWER));

test('a run with a model that answers succeeds', async () => assert.equal((await goodRun()).code, 0));

test('a run says what a model cost, with how it did in the table', async () => {
  const { output } = await goodRun();
  assert.ok(output.includes(`some-model: ${names.length * 5} tokens in and ${names.length * 2} out`), output);
  assert.match(output, ALL_RIGHT);
});

test("names that a model refuses to judge don't fail the run, and the word list decides on them", async () => {
  const { code, output } = await run(['some-model'], 200, { ...ANSWER, stop_reason: 'refusal' });
  assert.equal(code, 0);
  const totals = (judge: string): string => new RegExp(`^\\| ${judge} \\| (.*) \\|$`, 'm').exec(output)![1];
  assert.equal(totals('Word list, then some-model'), totals('Word list'));
});

test('a run with a wrong key fails', async () => {
  const { code, output } = await run(['some-model'], 401, {
    type: 'error',
    error: { type: 'authentication_error', message: 'invalid' },
  });
  assert.equal(code, 1);
  assert.ok(output.includes('some-model stopped answering'), output);
});

test('two models are asked with one sign-in, as the token that GitHub gives the job is good for one use', async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'evals-')),
    token = path.join(folder, 'identity');
  writeFileSync(token, 'once');
  let signIns = 0;
  const server = createServer((request, response) => {
    request.resume();
    const reply = (status: number, body: unknown): void => {
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    };
    if (!request.url!.startsWith('/v1/oauth/token')) return reply(200, ANSWER);
    if (++signIns > 1) return reply(401, { error: 'invalid_grant' });
    reply(200, { access_token: 'signed-in', token_type: 'Bearer', expires_in: 600 });
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const { ANTHROPIC_API_KEY: _, ANTHROPIC_AUTH_TOKEN: __, ANTHROPIC_PROFILE: ___, ...rest } = process.env;
  const env = {
    ...rest,
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    ANTHROPIC_IDENTITY_TOKEN_FILE: token,
    ANTHROPIC_FEDERATION_RULE_ID: 'fdrl_x',
    ANTHROPIC_ORGANIZATION_ID: 'org',
    ANTHROPIC_SERVICE_ACCOUNT_ID: 'svac_x',
    ANTHROPIC_WORKSPACE_ID: 'wrkspc_x',
    GITHUB_STEP_SUMMARY: '',
  };
  try {
    const child = spawn(
      process.execPath,
      ['services/leaderboard/github-actions/rude-names/evals/run.ts', 'one-model', 'another'],
      {
        env,
        stdio: ['ignore', 'ignore', 'inherit'],
      },
    );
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
  const folder = mkdtempSync(path.join(os.tmpdir(), 'evals-')),
    draft = path.join(folder, 'draft');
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
  assert.equal(
    (await run(['--prompt', 'services/leaderboard/github-actions/rude-names/evals/README.md', '--words'])).code,
    2,
  );
});

test('without a draft, the prompt in the code is used', async () => {
  assert.deepEqual([...(await run(['some-model'], 200, ANSWER)).prompts], [PROMPT]);
});
