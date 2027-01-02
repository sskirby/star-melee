// Code that stands in more than one place.

import type { CodeFile } from './files.ts';

/** So many lines in a row that are the same are a copy. */
export const COPY_LINES = 10;

/** How many lines are part of a copy, in all the places where it is. */
export function copiedLines(files: CodeFile[]): number {
  const runs = new Map<string, string[][]>();
  for (const file of files)
    for (const { text, places } of runsOf(file)) runs.set(text, [...(runs.get(text) ?? []), places]);
  const copied = [...runs.values()].filter((found) => found.length > 1);
  return new Set(copied.flat(2)).size;
}

/** Each run of lines of a file, but for its imports, with the places of its lines. */
function runsOf(file: CodeFile): { text: string; places: string[] }[] {
  const lines = withoutImports(file);
  return lines.slice(0, Math.max(0, lines.length - COPY_LINES + 1)).map((_, i) => {
    const run = lines.slice(i, i + COPY_LINES);
    return { text: run.map((l) => l.text).join('\n'), places: run.map((l) => `${file.path}:${l.number}`) };
  });
}

function withoutImports({ source, lines, program }: CodeFile): CodeFile['lines'] {
  const last = program?.body.findLast((n: { type: string }) => n.type === 'ImportDeclaration');
  const end = last ? source.slice(0, last.end).split('\n').length : 0;
  return lines.filter((l) => l.number > end);
}
