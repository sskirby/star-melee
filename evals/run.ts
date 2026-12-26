#!/usr/bin/env node
// Tests judges of rude names on the names in names.ts, and prints how each did (README.md):
//
//   node evals/run.ts                       the word list, then each of MODELS, alone and after the word list
//   node evals/run.ts <model> [<model>...]  these Claude models in place of MODELS
//   node evals/run.ts --words               the word list alone
//
// The models need $ANTHROPIC_API_KEY, or a sign-in with `ant auth login`. On GitHub the report also goes on the page of
// the job. Fails when a model stops answering, not when it judges badly or gives no verdict on a name.

import Anthropic from '@anthropic-ai/sdk';
import { appendFileSync } from 'node:fs';
import { nameToShow } from '../leaderboard/names.ts';
import { askAll } from './ask.ts';
import { EITHER_WAY, GROUPS } from './names.ts';
import { either, report, type Verdicts } from './score.ts';

/** A small model and a large one. */
const MODELS = ['claude-haiku-5-5', 'claude-opus-5-6'];

const args = process.argv.slice(2), wordsOnly = args.length === 1 && args[0] === '--words';
if (!wordsOnly && args.some((arg) => arg.startsWith('-'))) {
  console.error('Usage: node evals/run.ts [--words | <model>...]');
  process.exit(2);
}
const models = wordsOnly ? [] : args.length ? args : MODELS;

const groups = Object.values(GROUPS);
const names = [...groups.flatMap((group) => group.names), ...EITHER_WAY];
const words: Verdicts = new Map(names.map((name) => [name, { rude: nameToShow(name) === null }]));
const judges = new Map([['Word list', words]]);
const notes: string[] = [];

// One client for all: GitHub's sign-in token (.github/workflows/evals.yml) is good for one use.
const client = models.length ? new Anthropic({ maxRetries: 5, timeout: 60_000 }) : null;
for (const model of client ? models : []) {
  const { verdicts, tokens, problems, gaveUp } = await askAll(client!, model, names);
  judges.set(model, verdicts);
  judges.set(`Word list, then ${model}`, either(words, verdicts));
  notes.push(`${model}: ${tokens.input} tokens in and ${tokens.output} out, in all.`);
  for (const [problem, which] of problems) notes.push(`${model} gave no verdict on ${which.length} of the names: ${problem}`);
  if (gaveUp) {
    notes.push(`${model} stopped answering, so the rest were not asked.`);
    process.exitCode = 1;
  }
}

const text = ['# Telling rude names from innocent ones', report(groups, EITHER_WAY, judges), ...notes].join('\n\n') + '\n';
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
