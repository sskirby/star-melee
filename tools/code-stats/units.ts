// The functions, classes and interfaces of a file, and how many lines of code each has.

import type { CodeFile, Node } from './files.ts';

export type UnitKind = 'function' | 'class' | 'interface';

export interface Unit {
  kind: UnitKind;
  name: string;
  file: CodeFile;
  /** Its first line. */
  line: number;
  lastLine: number;
  /** The line where its body begins. */
  bodyLine: number;
  lines: number;
  /** How many arguments it takes, if it is a function. What a screen is given in braces is one. */
  args: number;
}

/** All that have a name. A function inside another counts too, and its lines are also lines of that one. */
export function unitsOf(file: CodeFile): Unit[] {
  if (!file.program) return [];
  const units: Unit[] = [],
    lineAt = lineFinder(file.source);
  walk(file.program, (node) => {
    const named = namedUnit(node);
    if (!named) return;
    const first = lineAt(node.start),
      last = lineAt(node.end);
    const lines = file.lines.filter(({ number }) => number >= first && number <= last).length;
    units.push({ ...named, file, line: first, lastLine: last, bodyLine: lineAt(bodyOf(node).start), lines });
  });
  return units;
}

function namedUnit(node: Node): Pick<Unit, 'kind' | 'name' | 'args'> | undefined {
  switch (node.type) {
    case 'ClassDeclaration':
      return node.id && { kind: 'class', name: node.id.name, args: 0 };
    case 'TSInterfaceDeclaration':
      return { kind: 'interface', name: node.id.name, args: 0 };
    case 'FunctionDeclaration':
      return node.id && functionUnit(node.id, node);
    case 'MethodDefinition':
      return node.value.body && functionUnit(node.key, node.value);
    case 'VariableDeclarator':
      return isFunction(node.init) ? functionUnit(node.id, node.init) : undefined;
    case 'PropertyDefinition':
    case 'Property':
      return isFunction(node.value) ? functionUnit(node.key, node.value) : undefined;
  }
}

const bodyOf = (node: Node): Node => node.body ?? (node.value ?? node.init).body ?? node;
export const isFunctionWithBody = (node: Node): boolean =>
  isFunction(node) || (node.type === 'FunctionDeclaration' && !!node.body);
const isFunction = (node: Node): boolean => /^(Arrow)?FunctionExpression$/.test(node?.type);

const functionUnit = (key: Node, { params }: Node): Pick<Unit, 'kind' | 'name' | 'args'> => ({
  kind: 'function',
  name: String(key.name ?? key.value ?? 'computed'),
  args: params.length,
});

export function walk(node: Node, visit: (node: Node) => void): void {
  visit(node);
  for (const value of Object.values(node))
    for (const child of Array.isArray(value) ? value : [value])
      if (typeof (child as Node)?.type === 'string') walk(child, visit);
}

/** Tells on which line a character of the source is. */
function lineFinder(source: string): (at: number) => number {
  const starts = [0];
  for (let at = source.indexOf('\n'); at >= 0; at = source.indexOf('\n', at + 1)) starts.push(at + 1);
  return (at) => {
    let low = 0,
      high = starts.length;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (starts[middle] <= at) low = middle;
      else high = middle;
    }
    return low + 1;
  };
}
