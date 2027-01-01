// What Tailwind reads for a style sheet of src/: it makes only the classes that it finds in the files named there.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, matchesGlob, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
/** Every file of src/, by its path from there. */
export const FILES: readonly string[] = readdirSync(SRC, { recursive: true, encoding: 'utf8' });

/** The files that a style sheet names, or patterns of them, from src/. */
export function namedIn(sheet: string): string[] {
  const folder = dirname(resolve(SRC, sheet));
  return [...readFileSync(resolve(SRC, sheet), 'utf8').matchAll(/^@source "(.+)";/gm)].map(([, path]) =>
    relative(SRC, resolve(folder, path)),
  );
}

/** Those of these files that none of the patterns fits. */
export const unread = (files: readonly string[], named: readonly string[]) =>
  files.filter((f) => !named.some((glob) => matchesGlob(f, glob)));
