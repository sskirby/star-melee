#!/usr/bin/env node
// The cold reader's evals: how many planted faults does it find? How to run one: README.md.
//
//   node tools/patrols/cold-reader-evals/run.ts plant <folder>     # lays out the two copies to read, in <folder>-1 and <folder>-2
//   node tools/patrols/cold-reader-evals/run.ts sort <answers>     # of a folder with 1-a.md, 2-a.md...: writes claims.json there, to be judged
//   node tools/patrols/cold-reader-evals/run.ts score <answers>    # once it is judged: the report

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BASE, FAULTS } from './faults.ts';
import { layOut } from './plant.ts';
import { claimsIn, report, type Answer } from './score.ts';

const PROJECT = path.join(import.meta.dirname, '../../..');
const USAGE = 'Usage: node tools/patrols/cold-reader-evals/run.ts plant|sort|score <folder>';

/** Runs one of the commands above, and returns what it prints. */
export async function run([command, folder]: string[]): Promise<string> {
  if (!folder) throw new Error(USAGE);
  if (command === 'plant') return (await layOut(PROJECT, BASE, path.resolve(folder), FAULTS)).join('\n');
  const claimsFile = path.join(folder, 'claims.json');
  if (command === 'sort') return writeClaims(answersIn(folder), claimsFile);
  if (command === 'score') return report(FAULTS, answersIn(folder), JSON.parse(readFileSync(claimsFile, 'utf8')));
  throw new Error(USAGE);
}

function writeClaims(answers: Answer[], claimsFile: string): string {
  if (existsSync(claimsFile)) throw new Error(`${claimsFile} is already there, and may have been judged.`);
  const claims = claimsIn(FAULTS, answers);
  writeFileSync(claimsFile, `${JSON.stringify(claims, null, 2)}\n`);
  return `${claims.filter((c) => c.counts === null).length} claims to judge in ${claimsFile}`;
}

function answersIn(folder: string): Answer[] {
  const names = readdirSync(folder).filter((name) => name.endsWith('.md'));
  const odd = names.filter((name) => !/^[12]-[a-z]\.md$/.test(name));
  if (odd.length) throw new Error(`Is this an answer? It should be called like 1-a.md: ${odd.join(', ')}`);
  return names
    .sort()
    .map((name) => ({ reading: path.basename(name, '.md'), text: readFileSync(path.join(folder, name), 'utf8') }));
}

if (import.meta.main) console.log(await run(process.argv.slice(2)));
