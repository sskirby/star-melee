// The command that asks AI models for pilots (pilots/authors/run.ts).
import '../../support/chance.ts';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROUNDS } from '../../../pilots/authors/contestants.ts';
import {} from '../authors.ts';
import { once } from '../../support/once.ts';
import { loadEntries } from '../../../pilots/authors/entries.ts';

let commandFolder: string | undefined;
after(async () => {
  if (commandFolder) await rm(commandFolder, { recursive: true });
});

/**
 * A script for the command's programs to load, in place of the API. The first time that Gemini is asked for a pilot, it
 * is turned down (unless WELL is set), and every other question is answered with no program, so that nothing is flown.
 * Every program that loads this notes its name in `said`: those that get our environment do.
 */
const standInApi = (said: string) =>
  `import { appendFileSync } from 'node:fs';
    appendFileSync(${JSON.stringify(said)}, process.argv[1].split('/').at(-1) + '\\n');
    let asked = 0;
    globalThis.fetch = async (url, { body }) => JSON.parse(body).model.includes('gemini') && JSON.parse(body).messages.length === 1 && !asked++ && !process.env.WELL
      ? Response.json({ error: { message: 'not today' }, user_id: 'user_secret' }, { status: 400 })
      : new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: 'No.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.01 } }) + '\\n\\ndata: [DONE]\\n');`;

/** A folder with a stand-in for the API, in which the command has made a run. `got`: who got our environment. */
const commandRun = once(async () => {
  const folder = (commandFolder = await mkdtemp(path.join(tmpdir(), 'authors-')));
  const stub = path.join(folder, 'stub.mjs'),
    said = path.join(folder, 'said.txt'),
    run = path.join(folder, 'a run');
  await writeFile(stub, standInApi(said));
  const command = (...args: string[]) =>
    spawnSync(process.execPath, [fileURLToPath(new URL('../../../pilots/authors/run.ts', import.meta.url)), ...args], {
      encoding: 'utf8',
      env: { ...process.env, OPENROUTER_API_KEY: 'test', NODE_OPTIONS: `--import ${new URL(`file://${stub}`).href}` },
    });
  // (The one that is turned away is so each time, as every start of ask.ts begins anew: the other finishes, and then nobody answers.)
  const first = command('--cap=9', run, '--models', 'gemini-helium,gpt-6.2-sol');
  const got = [...new Set((await readFile(said, 'utf8')).trim().split('\n'))].sort();
  return { folder, run, command, first, got };
});

test("the command goes on if somebody doesn't answer, until nobody does", async () => {
  const { run, first } = await commandRun();
  assert.deepEqual([first.status, first.stderr.includes('Nobody answered')], [1, true]);
  assert.deepEqual(
    (await loadEntries(run)).map((e) => e.rounds.length),
    [0, ROUNDS],
  );
});

test('the command says what a service that turned a question down said, but not the id of our account', async () => {
  const { stderr } = (await commandRun()).first;
  assert.ok(stderr.includes('gemini-helium-1: 400: not today'), stderr);
  assert.ok(!stderr.includes('user_secret'), stderr);
});

test('the command keeps the keys from the program that flies pilots', async () =>
  assert.deepEqual((await commandRun()).got, ['ask.ts', 'run.ts']));

for (const [what, args, why] of [
  ['a folder with no run in it', (folder: string) => ['--cap', '1', path.join(folder, 'typo')], /no run in .*typo/],
  ['pilots without models', (_: string, run: string) => ['--cap', '1', run, '--pilots', '2'], /--models/],
  ['no cap', (_: string, run: string) => [run], /--cap/],
  [
    'a model there is none of',
    (_: string, run: string) => ['--cap', '1', run, '--models', 'gpt'],
    /No such model: gpt/,
  ],
] as const)
  test(`the command turns down ${what}, saying why, and makes no folder`, async () => {
    const { folder, run, command } = await commandRun(),
      wrong = command(...args(folder, run));
    assert.equal(wrong.status, 1);
    assert.match(wrong.stderr, why);
    assert.ok(!(await readdir(folder)).includes('typo'));
  });
