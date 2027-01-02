// The functions of a file as the cold reader gets to see them (tools/patrols/cold-reader.ts), and how to know one again after a change.

import { createHash } from 'node:crypto';
import { parseSync } from 'vite';
import { childrenOf, nodesIn, type Node } from './syntax.ts';

/** A function or method as it is in the code now. */
export interface FunctionFound {
  /** With its class before it: `World.step`. */
  name: string;
  file: string;
  line: number;
  /** Of its code, without its name, comments and layout. */
  hash: string;
  /** The same, whatever the names in it are. */
  shape: string;
  /** Its code without comments. */
  code: string;
  /** What it calls, by name. */
  calls: string[];
}
export interface SourceFile {
  file: string;
  source: string;
}
interface Parsed extends SourceFile {
  comments: Span[];
}
/** A part of the source. */
interface Span {
  start: number;
  end: number;
}

/**
 * The functions of a file, but for those inside another, which are read with the one around them, and those without a name. `others`: its types, and
 * its constants that are no function.
 */
export function namesIn({ file, source }: SourceFile): { functions: FunctionFound[]; others: string[] } {
  const { program, comments } = parseSync(file, source);
  const functions: FunctionFound[] = [],
    others: string[] = [];
  const visit = (n: Node, { within, isAtTop }: { within: string; isAtTop: boolean }): void => {
    const found = functionIn(n);
    if (found) functions.push(functionFound({ file, source, comments }, found, within));
    if (found || isFunction(n)) return;
    if (/^(Class|TSInterface|TSTypeAlias)Declaration$/.test(n.type)) others.push(`type ${n.id?.name}`);
    if (isAtTop && n.type === 'VariableDeclarator' && n.id.type === 'Identifier') others.push(`const ${n.id.name}`);
    const inside = n.type === 'ClassDeclaration' ? (n.id?.name ?? '') : within,
      staysAtTop = isAtTop && /^(Program|Export\w*Declaration|VariableDeclaration)$/.test(n.type);
    for (const child of childrenOf(n)) visit(child, { within: inside, isAtTop: staysAtTop });
  };
  visit(program, { within: '', isAtTop: true });
  return { functions, others };
}

/** A function with a name of its own. `whole`: with that name, as it stands in the code. */
interface Named {
  name: string;
  fn: Node;
  whole: Node;
}

function functionIn(n: Node): Named | undefined {
  if (n.type === 'FunctionDeclaration' && n.id && n.body) return { name: n.id.name, fn: n, whole: n };
  if (n.type === 'VariableDeclarator' && isFunction(n.init)) return { name: n.id.name, fn: n.init, whole: n };
  const name = /^(MethodDefinition|PropertyDefinition|Property)$/.test(n.type) && (n.key.name ?? n.key.value);
  return name && isFunction(n.value) && n.value.body ? { name, fn: n.value, whole: n } : undefined;
}

const isFunction = (n: Node): boolean => /^(Arrow)?Function(Expression|Declaration)$/.test(n?.type);

function functionFound({ file, source, comments }: Parsed, { name, fn, whole }: Named, within: string): FunctionFound {
  const nodes = nodesIn(fn),
    sort = [fn.async, fn.generator, whole.static, whole.kind].join(),
    afterItsName = { start: fn.id?.end ?? fn.start, end: fn.end },
    kept = [...comments, ...nodes.flatMap((n) => textIn(source, n))];
  const hashWith = (spans: Replaced[]) => hashOf(`${sort} ${replaced(source, afterItsName, [...kept, ...spans])}`);
  return {
    name: within ? `${within}.${name}` : name,
    file,
    line: source.slice(0, whole.start).split('\n').length,
    hash: hashWith([]),
    shape: hashWith(nodes.flatMap(withoutName)),
    code: replaced(source, whole, comments).replace(/^\s*\n/gm, ''),
    calls: callsIn(nodes),
  };
}

const callsIn = (nodes: Node[]): string[] => [
  ...new Set(
    nodes.filter((n) => n.type === 'CallExpression').flatMap((n) => n.callee.property?.name ?? n.callee.name ?? []),
  ),
];

interface Replaced extends Span {
  by?: string;
}

/** A text in the code, with its spaces and commas in a form that isn't taken for layout. */
function textIn(source: string, { type, start, end, value, regex }: Node): Replaced[] {
  const isText =
    type === 'TemplateElement' || type === 'JSXText' || (type === 'Literal' && (regex || typeof value === 'string'));
  if (!isText) return [];
  const text = source.slice(start, end),
    shown = type === 'JSXText' ? text.replace(/^\s*\n\s*|\s*\n\s*$/g, '').replace(/\s*\n\s*/g, ' ') : text;
  return [{ start, end, by: shown.replace(/[\s,]/g, (c) => `\\${c.charCodeAt(0)}`) }];
}

/** The same mark for every name. `{ a }` gets the two of `{ a: b }`, which it becomes when one of its names changes. */
function withoutName({ type, start, name, shorthand, key }: Node): Replaced[] {
  if (type === 'Property' && shorthand) return [{ start, end: start + key.name.length, by: '_:_' }];
  if (type === 'PrivateIdentifier') return [{ start, end: start + name.length + 1, by: '_' }];
  return /^(JSX)?Identifier$/.test(type) ? [{ start, end: start + name.length, by: '_' }] : []; // (its end is that of its type)
}

/** A part of the source without these spans, or with something else for them. */
function replaced(source: string, { start, end }: Span, spans: Replaced[]): string {
  const inside = spans.filter((s) => s.start >= start && s.end <= end).sort((a, b) => a.start - b.start);
  let text = '',
    at = start;
  for (const s of inside) {
    if (s.start < at) continue; // (the value of `{ a }`, which stands where its key does)
    text += source.slice(at, s.start) + (s.by ?? '');
    at = s.end;
  }
  return text + source.slice(at, end);
}

const hashOf = (code: string): string => createHash('sha256').update(withoutLayout(code)).digest('hex').slice(0, 16);

const withoutLayout = (code: string): string => code.replace(/\s+/g, '').replace(/,(?=[)\]}])/g, '');
