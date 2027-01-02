#!/usr/bin/env node
// Lists where one fact may be kept as several loose flags, for the architecture patrol: functions of src/ with many parameters that are true or
// false or that may be missing, and types with many such fields. Most are fine, as flags that are independent of each other are no fault.
//
//   node tools/patrols/loose-flags.ts
//
// Each line says how many are true or false, how many more may be missing, where it is, its name, and which they are (those that are true or false with a `!`).

import path from 'node:path';
import {
  isClassDeclaration,
  isFunctionLike,
  isInterfaceDeclaration,
  isPropertyDeclaration,
  isPropertySignatureDeclaration,
  isTypeLiteralNode,
  SyntaxKind,
  type Node,
} from 'typescript/ast';
import { API, TypeFlags, type Checker, type Type } from 'typescript/sync';

/** A parameter or a field, by name. */
interface Flag {
  name: string;
  kind: 'bool' | 'maybe';
}
/** A function or a type with many flags. */
export interface Flagged {
  kind: 'function' | 'type';
  where: string;
  name: string;
  flags: Flag[];
}

const root = path.join(import.meta.dirname, '../..');

function main(): void {
  const found = flagged(root, 'src/');
  for (const kind of ['function', 'type'] as const) {
    const those = found.filter((f) => f.kind === kind).sort((a, b) => weight(b) - weight(a));
    console.log(`${those.length} ${kind}s`);
    for (const f of those) console.log(line(f));
  }
}

const weight = ({ flags }: Flagged): number => 100 * countOf(flags, 'bool') + flags.length;

const line = ({ where, name, flags }: Flagged): string =>
  `${countOf(flags, 'bool')} + ${countOf(flags, 'maybe')} ${where} ${name}: ${flags.map((f) => f.name + (f.kind === 'bool' ? '!' : '')).join(' ')}`;

/** What has many flags in the files of a project (the folder of a `tsconfig.json`) that are in this folder of it. */
export function flagged(project: string, folder: string): Flagged[] {
  const api = new API({ cwd: project });
  try {
    const config = path.join(project, 'tsconfig.json'),
      { program, checker } = api.createSnapshot({ openProjects: [config] }).getConfiguredProject(config)!;
    const files = program.getSourceFileNames().filter((file) => file.startsWith(path.join(project, folder)));
    return files.flatMap((file) => {
      const source = program.getSourceFile(file)!;
      const where = (n: Node) =>
        `${path.relative(project, file)}:${source.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
      return nodesIn(source).flatMap((n) => flaggedAt(n, checker, where(n)) ?? []);
    });
  } finally {
    api.close();
  }
}

function nodesIn(n: Node): Node[] {
  const found = [n];
  n.forEachChild((child) => void found.push(...nodesIn(child)));
  return found;
}

function flaggedAt(n: Node, checker: Checker, where: string): Flagged | undefined {
  const name = nameOf(n) ?? (n.parent && nameOf(n.parent)) ?? '?';
  if (isFunctionLike(n) && 'body' in n && n.body) {
    const flags = flagsOf(n.parameters.map((p) => ({ name: p.name.getText(), type: checker.getTypeAtLocation(p) })));
    const isMany = countOf(flags, 'bool') >= 2 || flags.length >= 3;
    return isMany ? { kind: 'function', where, name, flags } : undefined;
  }
  if (!isInterfaceDeclaration(n) && !isTypeLiteralNode(n) && !isClassDeclaration(n)) return undefined;
  const fields = [...n.members].filter((m) => isPropertySignatureDeclaration(m) || isPropertyDeclaration(m));
  const flags = flagsOf(
    fields.flatMap((m) =>
      m.type
        ? [
            {
              name: m.name.getText(),
              type: checker.getTypeFromTypeNode(m.type),
              mayBeMissing: m.postfixToken?.kind === SyntaxKind.QuestionToken,
            },
          ]
        : [],
    ),
  );
  return countOf(flags, 'bool') >= 3 || flags.length >= 5 ? { kind: 'type', where, name, flags } : undefined;
}

const nameOf = (n: Node): string | undefined => (n as Node & { name?: Node }).name?.getText();

const flagsOf = (all: { name: string; type: Type; mayBeMissing?: boolean }[]): Flag[] =>
  all.flatMap(({ name, type, mayBeMissing }) => {
    const kind = kindOf(type) ?? (mayBeMissing ? 'maybe' : undefined);
    return kind ? [{ name, kind }] : [];
  });

function kindOf(type: Type): Flag['kind'] | undefined {
  const parts = type.isUnionType() ? type.getTypes() : [type];
  const isMissing = (t: Type) => !!(t.flags & (TypeFlags.Undefined | TypeFlags.Null));
  if (parts.every((t) => isMissing(t) || t.flags & TypeFlags.BooleanLike)) return 'bool';
  return parts.some(isMissing) ? 'maybe' : undefined;
}

const countOf = (flags: Flag[], kind: Flag['kind']): number => flags.filter((f) => f.kind === kind).length;

if (import.meta.main) main();
