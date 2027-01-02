// Which files of src/ import which, and where they go round in a circle.

import { posix } from 'node:path';
import type { CodeFile, Node } from './files.ts';

/** What each file imports of the others, by their paths. */
export type Imports = Map<string, string[]>;

/** Without what is imported only as a type, which is gone when the game runs. */
export function importsAmong(files: CodeFile[]): Imports {
  const all = new Set(files.map((f) => f.readFrom));
  return new Map(files.map((f) => [f.readFrom, [...importedBy(f)].filter((path) => all.has(path))]));
}

function importedBy({ readFrom, program }: CodeFile): Set<string> {
  const from = (program?.body ?? []).filter((n: Node) => n.source && !isOnlyTypes(n)).map((n: Node) => n.source.value);
  return new Set(
    from
      .filter((name: string) => name.startsWith('.'))
      .map((name: string) => posix.join(posix.dirname(readFrom), name)),
  );
}

const isOnlyTypes = (n: Node): boolean =>
  (n.importKind ?? n.exportKind) === 'type' ||
  (n.specifiers?.length > 0 && n.specifiers.every((s: Node) => (s.importKind ?? s.exportKind) === 'type'));

/** The groups of files that all reach each other, largest first. */
export function circles(imports: Imports): string[][] {
  const reach = new Map([...imports.keys()].map((path) => [path, reachable(imports, path)]));
  const seen = new Set<string>(),
    groups: string[][] = [];
  for (const [path, reached] of reach) {
    if (seen.has(path) || !reached.has(path)) continue;
    const group = [...reached].filter((other) => reach.get(other)!.has(path));
    for (const other of group) seen.add(other);
    groups.push(group);
  }
  return groups.toSorted((a, b) => b.length - a.length);
}

/** All that a file comes to through its imports: itself too, if it is in a circle. */
function reachable(imports: Imports, from: string): Set<string> {
  const found = new Set<string>(),
    left = [...imports.get(from)!];
  while (left.length) {
    const path = left.pop()!;
    if (found.has(path)) continue;
    found.add(path);
    left.push(...imports.get(path)!);
  }
  return found;
}
