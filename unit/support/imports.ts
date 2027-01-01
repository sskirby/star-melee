// What the files of the project import, for a test that looks whether all tests have what they need (not a test file itself).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Those of these files whose text has this. */
export const filesWith = (files: string[], text: RegExp) =>
  files.filter((f) => text.test(readFileSync(join(ROOT, f), 'utf8')));

/** A file with all that it imports, and what those import, and so on. */
export function reached(file: string, seen = new Set<string>()): Set<string> {
  if (!seen.has(file)) {
    seen.add(file);
    for (const f of importsOf(file)) reached(f, seen);
  }
  return seen;
}

const imports = new Map<string, string[]>();
/** The files that a file imports itself, each read only once. */
function importsOf(file: string): string[] {
  const known = imports.get(file);
  if (known) return known;
  const found = [...readFileSync(join(ROOT, file), 'utf8').matchAll(/(?:from|import)\s*\(?["'](\.[^"']+\.tsx?)["']/g)]
    .map((m) => join(dirname(file), m[1]))
    .filter((f) => existsSync(join(ROOT, f)));
  imports.set(file, found);
  return found;
}
