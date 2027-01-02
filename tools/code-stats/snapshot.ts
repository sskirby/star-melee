// All that the code of one commit measures.

import type { Complexity } from './biome.ts';
import { copiedLines } from './copies.ts';
import type { CodeFile } from './files.ts';
import { circles, type Imports, importsAmong } from './imports.ts';
import { type Unit, unitsOf, walk } from './units.ts';

/** A function with more points is hard to follow (the limit that Biome comes with). */
export const COMPLEX = 15;

export interface Snapshot {
  files: CodeFile[];
  /** Of the implementation and the 3D models. */
  units: Unit[];
  /** Of the implementation, most complex first. */
  complexity: Complexity[];
  imports: Imports;
  circles: string[][];
  copied: number;
  escapes: Record<Escape, number>;
}

/** Ways around the type check and the linter. */
export type Escape = '`any`' | '`!` (surely there)' | '`as` (taken to be)' | 'allowed by a comment';

export function snapshotOf(files: CodeFile[], complexity: Complexity[]): Snapshot {
  const scripts = files.filter((f) => f.program && /^(implementation|3D models)$/.test(f.purpose)),
    imports = importsAmong(scripts.filter((f) => f.readFrom.startsWith('src/')));
  return {
    files,
    units: scripts.flatMap(unitsOf),
    complexity: complexity
      .filter(({ file }) => file.purpose === 'implementation')
      .toSorted((a, b) => b.points - a.points),
    imports,
    circles: circles(imports),
    copied: copiedLines(scripts),
    escapes: escapesIn(scripts),
  };
}

function escapesIn(files: CodeFile[]): Record<Escape, number> {
  const count = { '`any`': 0, '`!` (surely there)': 0, '`as` (taken to be)': 0, 'allowed by a comment': 0 };
  for (const { program, comments } of files) {
    count['allowed by a comment'] += comments.filter((c) => /lint-ok|biome-ignore|@ts-/.test(c)).length;
    walk(program, (n) => {
      if (n.type === 'TSAnyKeyword') count['`any`']++;
      if (n.type === 'TSNonNullExpression') count['`!` (surely there)']++;
      if (n.type === 'TSAsExpression' && n.typeAnnotation.typeName?.name !== 'const') count['`as` (taken to be)']++;
    });
  }
  return count;
}
