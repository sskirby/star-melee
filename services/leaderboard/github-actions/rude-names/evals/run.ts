#!/usr/bin/env node
// Tests judges of rude names on the names in names.ts, and prints how each did (README.md):
//
//   node services/leaderboard/github-actions/rude-names/evals/run.ts                       the word list, then each of MODELS, alone and after the word list
//   node services/leaderboard/github-actions/rude-names/evals/run.ts <model> [<model>...]  these Claude models in place of MODELS
//   node services/leaderboard/github-actions/rude-names/evals/run.ts --words               the word list alone
//   node services/leaderboard/github-actions/rude-names/evals/run.ts --prompt <file> ...   with the prompt in this file in place of the one in ../judge.ts
//
// The models need $ANTHROPIC_API_KEY, or a sign-in with `ant auth login`. On GitHub the report also goes on the page of
// the job. Fails when a model stops answering, not when it judges badly or gives no verdict on a name.

import Anthropic from '@anthropic-ai/sdk';
import { appendFileSync, readFileSync } from 'node:fs';
import { nameToShow } from '../../../../../src/leaderboard/rude-names.ts';
import { askAll, type Verdicts } from '../ask.ts';
import { allNames, EITHER_WAY, HELD_BACK, TUNING } from './names.ts';
import { either, report, totals } from './score.ts';

/** A small model, a middle one and a large one. */
const MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6'];

const args = process.argv.slice(2);
const draft = args[0] === '--prompt' && args[1] ? readFileSync(args.splice(0, 2)[1], 'utf8') : undefined;
const wordsOnly = args.length === 1 && args[0] === '--words';
if (wordsOnly ? draft : args.some((arg) => arg.startsWith('-'))) {
  console.error(
    'Usage: node services/leaderboard/github-actions/rude-names/evals/run.ts [--words | [--prompt <file>] <model>...]',
  );
  process.exit(2);
}
const chosen = args.length ? args : MODELS,
  models = wordsOnly ? [] : chosen;

const names = allNames();
const words: Verdicts = new Map(names.map((name) => [name, { rude: nameToShow(name) === null }]));
const judges = new Map([['Word list', words]]);
const notes: string[] = [];

// One client for all: GitHub's sign-in token (.github/workflows/leaderboard-rude-names-evals.yml) is good for one use.
const client = models.length ? new Anthropic({ maxRetries: 5, timeout: 60_000 }) : null;
for (const model of client ? models : []) {
  const { verdicts, tokens, problems, gaveUp } = await askAll(client!, model, names, draft);
  judges.set(model, verdicts);
  judges.set(`Word list, then ${model}`, either(words, verdicts));
  notes.push(`${model}: ${tokens.input} tokens in and ${tokens.output} out, in all.`);
  for (const [problem, which] of problems)
    notes.push(`${model} gave no verdict on ${which.length} of the names: ${problem}`);
  if (gaveUp) {
    notes.push(`${model} stopped answering, so the rest were not asked.`);
    process.exitCode = 1;
  }
}

const text =
  [
    `# Telling rude names from innocent ones${draft ? ', with a draft of the prompt' : ''}`,
    report(TUNING, EITHER_WAY, judges),
    '## Names held back from tuning the prompt',
    totals(HELD_BACK, judges),
    ...notes,
  ].join('\n\n') + '\n';
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
