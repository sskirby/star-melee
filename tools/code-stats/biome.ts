// What Biome does for these counts: lay out the code, and say how hard each function is to follow. That is its count of "cognitive complexity":
// a point for each branch and loop, and more for one inside another.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CodeFile } from './files.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const BIOME = join(ROOT, 'node_modules/@biomejs/biome/bin/biome');

export interface Complexity {
  file: CodeFile;
  line: number;
  points: number;
}

/** Every function with more than one point, in the files of this folder. */
export function complexFunctions(folder: string, files: CodeFile[]): Complexity[] {
  const byPath = new Map(files.map((f) => [f.readFrom, f]));
  return biomeFindings(folder).flatMap(({ message, location }) => {
    const file = byPath.get(location.path);
    return file ? [{ file, line: location.start.line, points: pointsIn(message) }] : [];
  });
}

interface Finding {
  message: string;
  location: { path: string; start: { line: number } };
}

/**
 * Lays out the code in this folder as the repository does today, so that lines count for as much in a commit from before it had a formatter.
 */
export function layOut(folder: string): void {
  biome(folder, 'format', '--write');
}

function biomeFindings(folder: string): Finding[] {
  const { stdout, stderr } = biome(folder, 'lint', '--reporter=json', '--max-diagnostics=none');
  if (!stdout.startsWith('{')) throw new Error(`Biome's linter didn't run:\n${stderr}`);
  return JSON.parse(stdout).diagnostics.filter((d: { category: string }) => d.category.endsWith('Complexity'));
}

/** With settings of its own, as those of the repository have exceptions, and differ from one commit to another. */
function biome(folder: string, ...args: string[]): { stdout: string; stderr: string } {
  const settings = mkdtempSync(join(tmpdir(), 'code-stats-biome-'));
  try {
    writeFileSync(join(settings, 'biome.json'), JSON.stringify(settingsNow()));
    rmSync(join(folder, 'biome.json'), { force: true });
    const ran = spawnSync(process.execPath, [BIOME, ...args, `--config-path=${settings}`], {
      cwd: folder,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    });
    if (ran.error) throw ran.error;
    return ran;
  } finally {
    rmSync(settings, { recursive: true, force: true });
  }
}

function settingsNow(): object {
  const { formatter, javascript } = JSON.parse(readFileSync(join(ROOT, 'biome.json'), 'utf8'));
  const counted = { level: 'error', options: { maxAllowedComplexity: 1 } };
  return {
    root: true,
    files: { includes: ['**/*.ts', '**/*.tsx'] },
    formatter,
    javascript,
    linter: { rules: { preset: 'none', complexity: { noExcessiveCognitiveComplexity: counted } } },
  };
}

function pointsIn(message: string): number {
  const points = /complexity of (\d+)/.exec(message);
  if (!points) throw new Error(`Biome words its findings in another way now: ${message}`);
  return Number(points[1]);
}
