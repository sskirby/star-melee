#!/usr/bin/env node
// Renames functions, types, fields and variables everywhere they are used, in code and tests, as an editor does: by what TypeScript knows of them, not
// by search and replace. For the cold reader, and for anyone who renames many at once.
//
//   node tools/patrols/rename-symbols.ts <list>
//
// A line of the list: where the name is declared, the name, and the new one:
//   src/campaign/last-ark.ts:93 leftInLastArk savableFromLastArk
// Lines are those of before, and private names have their #. It changes nothing if one of them can't be done: also if a variable would get the name of
// another. Comments, strings and other texts stay: look for the old name in those yourself. Then run the type check, for the few uses that TypeScript
// overlooks: in a module that is imported while the game runs, and of a field that is taken out of something and passed on
// (`const { speed } = ship; return { speed };`).
//
// The type check doesn't find these: a method or field that gets the name of one in a class above or below its own, which it then replaces, and a
// field that gets the name of one that is spread into the same object. Look for the new name before you give it to a method or a field.

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseSync } from 'vite';
import { startLanguageServer, type Edit, type LanguageServer, type Place } from './language-server.ts';
import { nodesIn, type Node } from './syntax.ts';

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
      const [, file, at, name, to] = /^(\S+):(\d+)\s+(#?[\w$]+)\s+(#?[a-z_$][\w$]*)\s*$/i.exec(line) ?? [];
      if (!to || name.startsWith('#') !== to.startsWith('#'))
        throw new Error(`Not "<file>:<line> <name> <new name>": ${line}`);
      return { file: path.normalize(file), line: Number(at), name, to };
    });

/** What the files that change would hold, by their paths in the project (the folder of a `tsconfig.json`). */
export async function renamed(project: string, renamings: Renaming[]): Promise<Map<string, string>> {
  const server = await startLanguageServer(project),
    changed = new Map<string, string>();
  const textOf = (file: string) => changed.get(file) ?? readFileSync(path.join(project, file), 'utf8');
  try {
    for (const renaming of renamings) {
      server.show(renaming.file, textOf(renaming.file));
      const edits = await server.rename(renaming.file, await declarationOf(server, renaming, textOf), renaming.to);
      refuseIfTaken(edits, renaming, textOf);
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

/**
 * Where its name is declared on its line. Not `const { speed } = ship`, which names a variable and the field it comes from: TypeScript would rename
 * both, and the field may be one that has to stay.
 */
async function declarationOf(server: LanguageServer, { file, line, name }: Renaming, textOf: TextOf): Promise<Place> {
  const text = textOf(file),
    takenOut = offsetsOf(file, text, (n) => (n.type === 'ObjectPattern' ? n.properties.filter(isShared) : []));
  for (const at of placesOf(name, line - 1, text)) {
    const isDeclared = (await server.declarations(file, at)).some((d) => d.file === file && isSame(d.at, at));
    if (isDeclared && !takenOut.has(offsetOf(text, at))) return at;
  }
  throw new Error(`${file}:${line} doesn't declare ${name}, or not ${name} alone`);
}

/** Every place on a line where this name stands. */
const placesOf = (name: string, line: number, text: string): Place[] =>
  [
    ...(text.split('\n')[line] ?? '').matchAll(new RegExp(`(?<![\\w$#])${name.replaceAll('$', '\\$')}(?![\\w$])`, 'g')),
  ].map(({ index }) => ({ line, character: index }));

const isSame = (a: Place, b: Place): boolean => a.line === b.line && a.character === b.character;

/** A variable that gets a name that another has would stand for that one in some places, and the type check might find nothing wrong. */
function refuseIfTaken(edits: Edits, { name, to }: Renaming, textOf: TextOf): void {
  for (const [file, its] of edits) {
    const text = textOf(file),
      nodes = nodesIn(parseSync(file, text).program),
      fields = fieldNames(file, text),
      variables = nodes.filter((n) => /^(JSX)?Identifier$/.test(n.type) && !fields.has(n.start)),
      edited = its.map((e) => offsetOf(text, e.start)).filter((at) => variables.some((n) => n.start === at));
    if (!edited.length) continue;
    const isInReach = functionAround(nodes, edited);
    if (variables.some((n) => n.name === to && isInReach(n.start)))
      throw new Error(`${name} can't become ${to}: ${file} has a ${to} already`);
  }
}

/** Whether a place is in the smallest function that has all these in it, or in the file if none has. */
function functionAround(nodes: Node[], places: number[]): (at: number) => boolean {
  const spans = nodes
    .filter((n) => /^(Arrow)?Function(Expression|Declaration)$/.test(n.type))
    .map((n) => ({ start: n.id?.end ?? n.start, end: n.end })) // (its name is for those outside)
    .filter(({ start, end }) => places.every((at) => at >= start && at < end))
    .sort((a, b) => a.end - a.start - (b.end - b.start));
  const [smallest] = spans;
  return (at) => !smallest || (at >= smallest.start && at < smallest.end);
}

/**
 * The edits, with both names where the code has one for two things and only one of them is renamed: `{ speed }` gives a field the value of a
 * variable. TypeScript leaves that to the editor.
 */
async function withBothNames(server: LanguageServer, edits: Edits, renaming: Renaming, textOf: TextOf): Promise<Edits> {
  const result: Edits = new Map();
  for (const [file, its] of edits) {
    const text = textOf(file),
      shared = offsetsOf(file, text, (n) => (n.type === 'ObjectExpression' ? n.properties.filter(isShared) : []));
    const mended = its.map(async (edit) => {
      if (!shared.has(offsetOf(text, edit.start))) return edit;
      const declared = await server.declarations(file, edit.start);
      return {
        ...edit,
        newText: sharedName(
          declared.filter((d) => isEdited(edits, d)),
          renaming,
          textOf,
        ),
      };
    });
    result.set(file, await Promise.all(mended));
  }
  return result;
}

type Declared = { file: string; at: Place };

const isEdited = (edits: Edits, { file, at }: Declared): boolean => !!edits.get(file)?.some((e) => isSame(e.start, at));

/** What `{ speed }` becomes, by what of it is renamed: the field, the variable or both. */
function sharedName(renamed: Declared[], { name, to }: Renaming, textOf: TextOf): string {
  const isField = ({ file, at }: Declared) => fieldNames(file, textOf(file)).has(offsetOf(textOf(file), at)),
    fields = renamed.filter(isField).length;
  if (fields && fields < renamed.length) return to;
  return fields ? `${to}: ${name}` : `${name}: ${to}`;
}

const isShared = (n: Node): boolean => n.type === 'Property' && n.shorthand;

/** Where a field or a method is named, and not a variable: in a type, a class, an object or a tag, or after a dot. */
const fieldNames = (file: string, text: string): Set<number> =>
  offsetsOf(file, text, (n) => {
    if (n.type === 'MemberExpression' && !n.computed) return [{ key: n.property }];
    if (n.type === 'JSXAttribute') return [{ key: n.name }];
    if (/^JSX(Opening|Closing)Element$/.test(n.type) && /^[a-z]/.test(n.name.name ?? '')) return [{ key: n.name }];
    return FIELD.test(n.type) && !n.shorthand && !n.computed ? [n] : [];
  });

const FIELD = /^(Property|TS(Property|Method)Signature|(TSAbstract)?(Property|Method)Definition)$/;

/** Where the names of these properties start, without the quotes that some have. */
const offsetsOf = (file: string, text: string, propertiesIn: (n: Node) => Node[]): Set<number> =>
  new Set(
    nodesIn(parseSync(file, text).program)
      .flatMap(propertiesIn)
      .map(({ key }) => key.start + (key.type === 'Literal' ? 1 : 0)),
  );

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
