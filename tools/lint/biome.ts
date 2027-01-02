// What Biome's linter finds, for tools/lint/lint.ts to report with its own. The rules, and the files that they leave alone, are in biome.json.

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const BIOME = fileURLToPath(new URL('../../node_modules/@biomejs/biome/bin/biome', import.meta.url));

/** What to do about each rule that is on. One without a line here is reported in Biome's words. */
const ADVICE: Record<string, string> = {
  noExcessiveLinesPerFunction: 'more than 60 lines: give a step of it a function with a name that says what it does',
  noParameterAssign: 'give the new value a name of its own: a parameter keeps what the caller gave',
  noNestedTernary: 'write an early return in a function with a name, or name the inner choice first',
  noNegationElse: 'put the positive case first',
  noUnusedFunctionParameters:
    'take out the parameter, or start its name with _ if what calls the function needs it there',
  noUnusedImports: 'take out the import, which nothing uses',
  noUnusedVariables: 'take it out, as nothing uses it',
  useMaxParams: 'more than six parameters: give those that belong together a type of their own',
};

export interface BiomeFault {
  /** As Biome was given it, or from the root of the repository. */
  file: string;
  line: number;
  column: number;
  rule: string;
  message: string;
}

interface Diagnostic {
  category: string;
  message: string;
  location: { path: string; start: { line: number; column: number } };
}

/** The faults in these files and folders, or in the whole repository if none are named. */
export function biomeFaults(named: string[]): BiomeFault[] {
  return diagnosticsIn(named)
    .filter((d) => !(d.category === 'parse' && /\.tsx?$/.test(d.location.path))) // (tools/lint/lint.ts reads those itself, and says so)
    .map(({ category, message, location }) => {
      const rule = category.slice(category.lastIndexOf('/') + 1);
      return { file: location.path, ...location.start, rule, message: ADVICE[rule] ?? message };
    });
}

function diagnosticsIn(named: string[]): Diagnostic[] {
  const { stdout, stderr, error } = spawnSync(
    process.execPath,
    [
      BIOME,
      'lint',
      '--reporter=json',
      '--max-diagnostics=none',
      '--no-errors-on-unmatched',
      `--config-path=${ROOT}`,
      ...named,
    ],
    { cwd: named.length ? process.cwd() : ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  if (error) throw error;
  if (!stdout.startsWith('{')) throw new Error(`Biome's linter didn't run:\n${stderr}`);
  return JSON.parse(stdout).diagnostics;
}
