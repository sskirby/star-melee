// A bare `true`, `false` or `null` among the other arguments of a function of ours, as in `destroyAsteroid(world, a, false)`, which tools/lint/lint.ts
// finds: whoever reads the call has to open the function to learn what it means. Not in tests, nor as the only argument.
//
// What is ours is told by the name alone. A function, or a class, that a library gives is left out, and so is a method of something else
// than `this` whose name is in THEIRS.

/** Methods of the browser, Node and three.js that take a bare flag. */
const THEIRS = new Set([
  'addEventListener',
  'apply',
  'arc',
  'bind',
  'call',
  'defineProperty',
  'ellipse',
  'insertBefore',
  'intersectObjects',
  'pushState',
  'reduce',
  'removeEventListener',
  'replaceState',
  'set',
  'setFromObject',
  'stringify',
  'toggle',
  'updateWorldMatrix',
  'waitForFunction',
]);

interface BareFlag {
  start: number;
  end: number;
  message: string;
}

/** Those in a file, given all the `nodes` of its syntax tree. */
export function bareFlagsIn(nodes: readonly Node[]): BareFlag[] {
  const theirs = importedFromLibraries(nodes);
  return nodes.flatMap((n) => {
    const name = calledName(n);
    if (!name || n.arguments.length < 2 || theirs.has(name) || (isMethodOfAnother(n.callee) && THEIRS.has(name)))
      return [];
    return n.arguments.filter(isBareFlag).map(({ start, end, raw }: Node) => ({
      start,
      end,
      message: `say what this ${raw} means to ${name}: give it an option with a name, { like: ${raw} }, or write two functions`,
    }));
  });
}

/** A node of the tree. What it holds depends on its type. */
type Node = any;

/** What the file imports from packages, and not from files of ours. */
const importedFromLibraries = (nodes: readonly Node[]): Set<string> =>
  new Set(
    nodes
      .filter((n) => n.type === 'ImportDeclaration' && !n.source.value.startsWith('.'))
      .flatMap((n) => n.specifiers.map((s: Node) => s.local.name)),
  );

/** The function, method or class that is called. Undefined for other nodes, and for what has no name or is a class of the browser or of a library (`new THREE.TubeGeometry`). */
function calledName({ type, callee }: Node): string | undefined {
  if (type === 'NewExpression')
    return callee.type === 'Identifier' && !(callee.name in globalThis) ? callee.name : undefined;
  if (type !== 'CallExpression') return undefined;
  if (callee.type === 'Super') return 'super';
  return callee.name ?? (callee.computed ? undefined : callee.property?.name);
}

const isMethodOfAnother = (callee: Node): boolean =>
  callee.type === 'MemberExpression' && callee.object.type !== 'ThisExpression';

const isBareFlag = (n: Node): boolean => n.type === 'Literal' && ['true', 'false', 'null'].includes(n.raw);
