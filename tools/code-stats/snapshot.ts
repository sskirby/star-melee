// All that the code of one commit measures.

import type { Complexity } from './biome.ts';
import { copiedLines } from './copies.ts';
import type { CodeFile } from './files.ts';
import { circles, type Imports, importsAmong } from './imports.ts';
import { isFunctionWithBody, type Unit, unitsOf, walk } from './units.ts';

/** A function with more points is hard to follow (the limit that Biome comes with). */
export const COMPLEX = 15;

export interface Snapshot {
  files: CodeFile[];
  /** Of the implementation and the 3D models. */
  units: Unit[];
  /** Of the implementation, most complex first. */
  complexity: Complexity[];
  /** How many functions the implementation has, also without a name. */
  functions: number;
  imports: Imports;
  circles: string[][];
  /** Lines of the implementation that are in copies. */
  copied: number;
  /** In the implementation. */
  escapes: Record<Escape, number>;
}

/** Ways around the type check and the linter. */
type Escape = '`any`' | '`!` (surely there)' | '`as` (taken to be)' | 'allowed by a comment';

export function snapshotOf(files: CodeFile[], complexity: Complexity[]): Snapshot {
  const scripts = files.filter((f) => f.program),
    implementation = scripts.filter((f) => f.purpose === 'implementation'),
    game = [...implementation, ...scripts.filter((f) => f.purpose === '3D models')],
    imports = importsAmong(game.filter((f) => f.path.startsWith('src/')));
  return {
    files,
    units: game.flatMap(unitsOf),
    complexity: complexity
      .filter(({ file }) => file.purpose === 'implementation')
      .toSorted((a, b) => b.points - a.points),
    functions: implementation.reduce((count, f) => count + functionsIn(f), 0),
    imports,
    circles: circles(imports),
    copied: copiedLines(implementation),
    escapes: escapesIn(implementation),
  };
}

function functionsIn({ program }: CodeFile): number {
  let count = 0;
  walk(program, (n) => {
    if (isFunctionWithBody(n)) count++;
  });
  return count;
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
