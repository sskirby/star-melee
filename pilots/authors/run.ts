#!/usr/bin/env node
// A whole run on one machine: asks the authors, tries their pilots out, and so on for all rounds. Takes what ask.ts takes,
// and goes on with a run that stopped. See pilots/authors/README.md.
//
//   node pilots/authors/run.ts <folder> --cap 5 --models claude-haiku-5.5 --pilots 1

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fail, readArguments } from './ask.ts';
import { isDone, loadEntries, spentOn } from './entries.ts';

const { folder } = await readArguments();
const run = (file: string, given: string[], env?: NodeJS.ProcessEnv) =>
  spawnSync(process.execPath, [fileURLToPath(new URL(file, import.meta.url)), ...given], { stdio: 'inherit', env })
    .status;

let left: number;
do {
  const asked = run('ask.ts', process.argv.slice(2));
  if (asked !== 0 && asked !== 2 && asked !== 3) process.exit(1);
  // A program of its own, so that the one that flies the pilots gets no keys. (Even if nobody answered: there may be some from before.)
  if (run('practise.ts', [folder], { PATH: process.env.PATH }) !== 0) process.exit(1);
  if (asked === 3) fail('Nobody answered. To go on, start it again');
  left = (await loadEntries(folder)).filter((e) => !isDone(e)).length;
} while (left);
console.log(
  `Done, for $${spentOn(await loadEntries(folder)).toFixed(2)}. The pilots are in ${folder}/final. To rate them: node pilots/run.ts ${folder}/final/*.js --rated`,
);
