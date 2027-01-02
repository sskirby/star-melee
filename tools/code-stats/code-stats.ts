#!/usr/bin/env node
// How large the code is, and how easy to read and to change: lines by language, sizes of functions, complexity, what depends on what, and
// which files change most. Each number of the trend stands beside the one of a week ago. The code-stats skill says what they mean.
//
//   node tools/code-stats/code-stats.ts               # the last commit, and the week before it
//   node tools/code-stats/code-stats.ts --days 3      # against three days before it
//   node tools/code-stats/code-stats.ts --at <commit> # as it was then
//
// It reads commits, not what isn't committed yet, and needs the history of those days: `git fetch --unshallow` in a shallow copy.

import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { compared } from './compared.ts';
import { report } from './report.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

try {
  const { values } = parseArgs({
    options: { at: { type: 'string', default: 'HEAD' }, days: { type: 'string', default: '7' } },
  });
  console.log(report(compared(ROOT, values.at, Number(values.days))));
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
