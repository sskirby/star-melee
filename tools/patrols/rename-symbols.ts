#!/usr/bin/env node
// Renames functions, types, fields and variables everywhere they are used, in code and tests, as an editor does: by what TypeScript knows of them, not
// by search and replace. For the cold reader, and for anyone who renames many at once.
//
//   node tools/patrols/rename-symbols.ts <list>
//
// A line of the list: where the name is declared, the name, and the new one:
//   src/campaign/last-ark.ts:109 nothingLeft isWreckEmpty
// Lines are those of before. It changes nothing if one of them can't be renamed. Comments, strings and other texts stay: look for the old name in
// those yourself. Then run the type check: it finds a new name that was taken, and the few uses that TypeScript overlooks, as of a module that is
// imported while the game runs.

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseSync } from 'vite';
import { startLanguageServer, type Edit, type LanguageServer, type Place } from './language-server.ts';

/** A node of the syntax tree. */
type Node = any;
/** By file. */
type Edits = Map<string, Edit[]>;
type TextOf = (file: string) => string;

const root = path.join(import.meta.dirname, '../..');

export interface Renaming {
  file: string;
  line: number;
  name: string;
  to: string;
}

async function main(): Promise<void> {
  const [list] = process.argv.slice(2);
  if (!list) throw new Error('Usage: node tools/patrols/rename-symbols.ts <list>');
  const files = await renamed(root, renamingsIn(readFileSync(list, 'utf8')));
  for (const [file, text] of files) writeFileSync(path.join(root, file), text);
  console.log(`Changed ${files.size} files.`);
}

export const renamingsIn = (list: string): Renaming[] =>
  list
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const [, file, at, name, to] = /^(\S+):(\d+)\s+(\S+)\s+(\S+)\s*$/.exec(line) ?? [];
      if (!to) throw new Error(`Not "<file>:<line> <name> <new name>": ${line}`);
      return { file, line: Number(at), name, to };
    });

/** What the files that change would hold, by their paths in the project (the folder of a `tsconfig.json`). */
export async function renamed(project: string, renamings: Renaming[]): Promise<Map<string, string>> {
  const server = await startLanguageServer(project),
    changed = new Map<string, string>();
  const textOf = (file: string) => changed.get(file) ?? readFileSync(path.join(project, file), 'utf8');
  try {
    for (const renaming of renamings) {
      server.show(renaming.file, textOf(renaming.file));
      const edits = await server.rename(renaming.file, placeOf(renaming, textOf(renaming.file)), renaming.to);
      if (!edits.size) throw new Error(`TypeScript can't rename ${described(renaming)}`);
      for (const [file, its] of await withBothNames(server, edits, renaming, textOf)) {
        changed.set(file, withEdits(textOf(file), its));
        server.show(file, changed.get(file)!);
      }
    }
    return changed;
  } finally {
    server.stop();
  }
}

const described = ({ name, file, line }: Renaming): string => `${name} at ${file}:${line}`;

/** Where its name stands on its line. */
function placeOf(renaming: Renaming, text: string): Place {
  const line = renaming.line - 1,
    found = new RegExp(`(?<![\\w$])${renaming.name.replaceAll('$', '\\$')}(?![\\w$])`).exec(
      text.split('\n')[line] ?? '',
    );
  if (!found) throw new Error(`There is no ${described(renaming)}`);
  return { line, character: found.index };
}

/**
 * The edits, with both names where the code has one for two things and only one of them is renamed: `{ speed }` gives a field the value of a
 * variable. TypeScript leaves that to the editor.
 */
async function withBothNames(
  server: LanguageServer,
  edits: Edits,
  { name, to }: Renaming,
  textOf: TextOf,
): Promise<Edits> {
  const isRenamed = ({ file, at }: { file: string; at: Place }) =>
    !!edits.get(file)?.some(({ start }) => start.line === at.line && start.character === at.character);
  const inPairs = async (file: string, edit: Edit): Promise<Edit> => {
    if (!sharedNames(file, textOf(file)).has(offsetOf(textOf(file), edit.start))) return edit;
    const renamed = (await server.declarations(file, edit.start)).filter(isRenamed),
      [fields, values] = partition(renamed, (d) =>
        fieldNames(d.file, textOf(d.file)).has(offsetOf(textOf(d.file), d.at)),
      );
    if (fields.length && values.length) return edit;
    return { ...edit, newText: fields.length ? `${to}: ${name}` : `${name}: ${to}` };
  };
  const all = [...edits].map(
    async ([file, its]) => [file, await Promise.all(its.map((e) => inPairs(file, e)))] as const,
  );
  return new Map(await Promise.all(all));
}

const partition = <T>(all: T[], isFirst: (x: T) => boolean): [T[], T[]] => [
  all.filter(isFirst),
  all.filter((x) => !isFirst(x)),
];

/** Where an object names a field and the variable with its value in one. */
const sharedNames = (file: string, text: string): Set<number> =>
  new Set(
    nodesIn(file, text)
      .flatMap((n) => (n.type === 'ObjectExpression' ? n.properties : []))
      .filter((p) => p.shorthand)
      .map((p) => p.key.start),
  );

/** Where a type, a class or an object names a field or a method of its own. */
const fieldNames = (file: string, text: string): Set<number> =>
  new Set(
    nodesIn(file, text)
      .filter((n) => FIELD.test(n.type) && !n.shorthand)
      .map((n) => n.key.start),
  );

const FIELD = /^(Property|TS(Property|Method)Signature|(TSAbstract)?(Property|Method)Definition)$/;

function nodesIn(file: string, text: string): Node[] {
  const found: Node[] = [];
  const look = (n: Node): void => {
    found.push(n);
    for (const child of Object.values(n).flat() as Node[]) if (typeof child?.type === 'string') look(child);
  };
  look(parseSync(file, text).program);
  return found;
}

const offsetOf = (text: string, { line, character }: Place): number =>
  text
    .split('\n')
    .slice(0, line)
    .reduce((n, l) => n + l.length + 1, character);

function withEdits(text: string, edits: Edit[]): string {
  const lines = text.split('\n');
  const fromTheEnd = edits.toSorted((a, b) => b.start.line - a.start.line || b.start.character - a.start.character);
  for (const { start, end, newText } of fromTheEnd) {
    const line = lines[start.line];
    lines[start.line] = line.slice(0, start.character) + newText + line.slice(end.character);
  }
  return lines.join('\n');
}

if (import.meta.main) await main();
