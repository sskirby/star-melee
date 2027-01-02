// The caller comes first and its steps below it, so that a file reads from the top down ("Don't bury the lede" in CLAUDE.md).
// tools/lint/lint.ts finds the steps that stand above their only callers, and its --fix moves each to below that one.
//
// A step is a function that its file keeps to itself, or a private method, and that only one other function or class there uses. What several use
// is a helper, which may stand anywhere. What a value of the file needs while the file loads, such as a table, has to stand above it, and is left
// where it is. So are functions that call each other. The constants and types right above a step that only it uses move along with it.

/** A node of the syntax tree. */
type Node = any;
interface Comment {
  value: string;
  start: number;
  end: number;
}
/** A file as it is before some of it moves. */
interface Text {
  source: string;
  program: Node;
  comments: Comment[];
}

/** A function that stands above its only caller. `start` to `end`: its name. */
export interface EarlyStep {
  name: string;
  caller: string;
  start: number;
  end: number;
}

/** A statement of the file, or a member of a class. */
interface Part {
  node: Node;
  /** The name by which the others use it, if it is a function or a class. */
  id?: Node;
  /** Whether others than those beside it may use it. */
  isOpen: boolean;
  /** Whether it has no value before the file gets to it: a `const`, unlike a `function`. */
  isConst: boolean;
  /** Which of the parts beside it it uses, and where it does first. */
  uses: Map<string, number>;
  /** Those of them that it uses as soon as the file gets to it. */
  usesAtOnce: Set<string>;
}

/** The steps of a file that stand above their only callers. */
export function earlySteps(program: Node): EarlyStep[] {
  return groupsIn(program).flatMap((parts) =>
    early(parts).map(({ part, caller }) => ({
      name: part.id.name,
      caller: caller.id?.name ?? 'the class',
      start: part.id.start,
      end: part.id.end,
    })),
  );
}

/**
 * The file with some of its early steps below their caller, in the order in which that one calls them, or undefined if none is left to move.
 * Call it again with what comes out. `mayMove`: whether the step with its name at this place may. Those that share a line with something else stay.
 */
export function withStepsMoved(text: Text, mayMove: (start: number) => boolean): string | undefined {
  for (const parts of groupsIn(text.program)) {
    const found = early(parts).filter(
      ({ part, caller }) => mayMove(part.id.start) && [part, caller].every((p) => hasItsLinesToItself(text, p.node)),
    );
    const next = found.find(({ caller }) => !found.some(({ part }) => part === caller)); // (a caller that is to move goes first)
    if (!next) continue;
    const { caller } = next,
      steps = found.filter((f) => f.caller === caller).map((f) => f.part);
    return moved(
      text,
      caller,
      inOrderOfUse(caller, steps).map((step) => [...onlyFor(text, parts, step, caller), step]),
    );
  }
}

const inOrderOfUse = ({ uses }: Part, steps: Part[]): Part[] =>
  steps.toSorted((a, b) => uses.get(a.id.name)! - uses.get(b.id.name)!);

/** What can stand in another order: the statements of the file, and the members of each of its classes. */
function groupsIn(program: Node): Part[][] {
  const statements: Node[] = program.body;
  const classes = statements.map(declared).filter((n) => n?.type === 'ClassDeclaration');
  return [partsOf(statements.map(statement)), ...classes.map((c) => partsOf(c.body.body.map(member)))];
}

/** What a statement declares, if it exports that. */
const declared = (n: Node): Node =>
  /^Export(Named|Default)Declaration$/.test(n.type) && n.declaration ? n.declaration : n;

type Named = Omit<Part, 'uses' | 'usesAtOnce'>;

function statement(node: Node): Named {
  const n = declared(node),
    isOpen = n !== node;
  if (/^(FunctionDeclaration|TSDeclareFunction)$/.test(n.type) && n.id)
    return { node, id: n.id, isOpen, isConst: false };
  if (n.type === 'ClassDeclaration' && n.id) return { node, id: n.id, isOpen: true, isConst: true };
  const [only, ...others] = n.type === 'VariableDeclaration' ? n.declarations : [];
  const isFunction = only?.init && !others.length && isFunctionNode(only.init) && only.id.type === 'Identifier';
  if (!isFunction) return { node, isOpen, isConst: false };
  const { start, name } = only.id;
  return { node, id: { start, name, end: start + name.length }, isOpen, isConst: true };
}

const isFunctionNode = (n: Node): boolean => /^(Arrow)?FunctionExpression$/.test(n.type);

function member(node: Node): Named {
  const isMethod = node.type === 'MethodDefinition' && !node.computed && node.kind !== 'constructor';
  const isOpen = node.accessibility !== 'private' && node.key?.type !== 'PrivateIdentifier';
  return { node, id: isMethod ? node.key : undefined, isOpen, isConst: false };
}

/** Each with what it uses of the others. Those that share a name, as a getter and its setter or the overloads of a function, have none here. */
function partsOf(all: Named[]): Part[] {
  const names = all.flatMap(({ id }) => id?.name ?? []),
    own = new Set(names.filter((name, i) => names.indexOf(name) === i && names.lastIndexOf(name) === i));
  return all.map((p) => ({
    ...p,
    id: own.has(p.id?.name) ? p.id : undefined,
    uses: usedBy(p.node, own),
    usesAtOnce: new Set(runAtOnce(p).flatMap((n) => [...usedBy(n, own).keys()])),
  }));
}

/** What of a part runs as soon as the file gets to it: nothing of a function, and of a class what it extends and what is static. */
function runAtOnce({ node, id }: Named): Node[] {
  const { type, superClass, body } = declared(node);
  if (type !== 'ClassDeclaration') return id ? [] : [node];
  const ofItself = body.body.filter(
    (m: Node) => m.type === 'StaticBlock' || (m.static && m.value?.type !== 'FunctionExpression'),
  );
  const keys = body.body.filter((m: Node) => m.computed).map((m: Node) => m.key);
  const own = ofItself.some((m: Node) => hasThis(m)) ? [id] : []; // (`this` is the class there)
  return [...(superClass ? [superClass] : []), ...keys, ...ofItself.map((m: Node) => m.value ?? m), ...own];
}

function hasThis(node: Node): boolean {
  let found = false;
  walk(node, undefined, (n) => {
    found ||= n.type === 'ThisExpression';
  });
  return found;
}

/** Which of these names a part uses, and where first. */
function usedBy(part: Node, names: Set<string>): Map<string, number> {
  const uses = new Map<string, number>();
  const isMember = /^(MethodDefinition|PropertyDefinition|AccessorProperty)$/.test(part.type);
  walk(part, undefined, (n, parent) => {
    const name = isMember ? memberUsed(n) : nameUsed(n, parent);
    if (name && names.has(name) && !uses.has(name)) uses.set(name, n.start);
  });
  return uses;
}

const memberUsed = (n: Node): string | undefined =>
  n.type === 'MemberExpression' && !n.computed && n.object.type === 'ThisExpression' ? n.property.name : undefined;

function nameUsed(n: Node, parent: Node): string | undefined {
  if (n.type === 'JSXIdentifier') return isComponent(n, parent) ? n.name : undefined;
  if (n.type !== 'Identifier') return undefined;
  const isKey =
    (parent?.type === 'MemberExpression' && parent.property === n && !parent.computed) ||
    (/^(Property|MethodDefinition|PropertyDefinition)$/.test(parent?.type) &&
      parent.key === n &&
      !parent.computed &&
      !parent.shorthand);
  return isKey ? undefined : n.name;
}

/** Is it the name of a component in its tag, and not that of an attribute, of an element of the page or of a part of something else? */
const isComponent = (n: Node, parent: Node): boolean =>
  /^JSX(Opening|Closing)Element$/.test(parent.type) && /^[A-Z]/.test(n.name);

/** Visits all but the types, which use no function. */
function walk(node: Node, parent: Node, visit: (node: Node, parent: Node) => void): void {
  if (node.type.startsWith('TS') && !node.expression && !/^TS(ParameterProperty|ModuleBlock)$/.test(node.type)) return;
  visit(node, parent);
  for (const value of Object.values(node))
    for (const child of Array.isArray(value) ? value : [value])
      if (typeof (child as Node)?.type === 'string') walk(child, node, visit);
}

/** The steps above their only callers, each with that one. */
function early(parts: Part[]): { part: Part; caller: Part }[] {
  const byName = new Map(parts.flatMap((p) => (p.id ? [[p.id.name, p]] : [])));
  return parts.flatMap((part, at) => {
    if (!part.id || part.isOpen) return [];
    const { name } = part.id,
      users = parts.filter((p) => p !== part && p.uses.has(name)),
      [caller] = users;
    if (users.length !== 1 || !caller.id || parts.indexOf(caller) < at || reaches(part, byName).has(caller)) return [];
    return part.isConst && isNeededWhileLoading(parts, byName, part, parts.indexOf(caller)) ? [] : [{ part, caller }];
  });
}

/** Everything that a part uses, and what that uses in turn. */
function reaches(from: Part, byName: Map<string, Part>, found = new Set<Part>()): Set<Part> {
  for (const name of from.uses.keys()) {
    const used = byName.get(name);
    if (!used || found.has(used)) continue;
    found.add(used);
    reaches(used, byName, found);
  }
  return found;
}

/** Does a statement above this place come to call the step as soon as the file loads? */
const isNeededWhileLoading = (parts: Part[], byName: Map<string, Part>, step: Part, before: number): boolean =>
  parts.slice(0, before + 1).some((p) =>
    [...p.usesAtOnce].some((name) => {
      const used = byName.get(name)!;
      return used === step || reaches(used, byName).has(step);
    }),
  );

// ---- Moving the text ----

/**
 * The constants and types right above a step that nothing but the step uses, in their order. None that a statement needs as the file loads, which would
 * come before it then.
 */
function onlyFor(text: Text, parts: Part[], step: Part, caller: Part): Part[] {
  const byName = new Map(parts.flatMap((p) => (p.id ? [[p.id.name, p]] : [])));
  if (isNeededWhileLoading(parts, byName, step, parts.indexOf(caller))) return [];
  const along: Part[] = [];
  for (let at = parts.indexOf(step) - 1; at >= 0; at--) {
    const part = parts[at],
      names = constantsAndTypesOf(part),
      others = parts.filter((p) => p !== part && p !== step && !along.includes(p));
    const isOnlyForIt =
      names.length > 0 &&
      hasItsLinesToItself(text, part.node) &&
      names.every((name) => !others.some((p) => mentions(text, p, name)));
    if (!isOnlyForIt) break;
    along.unshift(part);
  }
  return along;
}

function constantsAndTypesOf({ node, id }: Part): string[] {
  if (id) return [];
  if (/^TS(Interface|TypeAlias)Declaration$/.test(node.type)) return [node.id.name];
  if (node.type !== 'VariableDeclaration' || node.kind !== 'const') return [];
  const names: (string | undefined)[] = node.declarations.map((d: Node) => d.id.name);
  return names.every((name) => name !== undefined) ? names : [];
}

/** Does the code of a part have this word in it? */
function mentions({ source, comments }: Text, { node }: Part, word: string): boolean {
  let code = source.slice(node.start, node.end);
  for (const c of comments.filter((c) => c.start >= node.start && c.end <= node.end).toReversed())
    code = code.slice(0, c.start - node.start) + code.slice(c.end - node.start);
  return new RegExp(`(?<![\\w$])${word.replaceAll('$', '\\$')}(?![\\w$])`).test(code);
}

/** The source with these steps right below their caller, each with what moves along with it and the comments on all that. */
function moved({ source, comments }: Text, caller: Part, steps: Part[][]): string {
  const rangeOf = (p: Part) => withComments(source, comments, p.node);
  const cuts = steps
    .flat()
    .map(rangeOf)
    .sort((a, b) => a.start - b.start);
  const texts = steps.map((parts) =>
    parts
      .map((p, i) => (i ? between(source, rangeOf(parts[i - 1]), rangeOf(p)) : '') + cut(source, rangeOf(p)))
      .join(''),
  );
  const below = rangeOf(caller).end;
  let out = source.slice(0, below) + texts.map((t) => `\n\n${t}`).join('') + separated(source.slice(below));
  for (const { start, end } of cuts.toReversed()) out = without(out, start, end);
  return out;
}

interface Range {
  start: number;
  end: number;
}
const cut = (source: string, { start, end }: Range): string => source.slice(start, end);
/** The line breaks between two that follow each other: one blank line, if there was any. */
const between = (source: string, a: Range, b: Range): string =>
  source.slice(a.end, b.start).trim() === '' && b.start - a.end <= 1 ? '\n' : '\n\n';

/** A blank line comes before what follows. */
const separated = (rest: string): string => (/^\n[ \t]*(\n|\}|$)/.test(rest) ? rest : `\n${rest}`);

/** Is there nothing else on its first and last line, but for a comment that ends the last? */
const hasItsLinesToItself = ({ source }: Text, { start, end }: Node): boolean =>
  /(^|\n)[ \t]*$/.test(source.slice(0, start)) && /^[ \t]*(\/\/.*)?(\r?\n|$)/.test(source.slice(end));

/** From the first line of the comments right above it to the end of its last line. */
function withComments(source: string, comments: Comment[], node: Node): Range {
  let start = lineStart(source, node.start);
  for (const c of comments.toReversed()) {
    const isOnItsOwn = source.slice(lineStart(source, c.start), c.start).trim() === '';
    const isRightAbove = /^[ \t\r]*\n$/.test(source.slice(c.end, start));
    if (isRightAbove && isOnItsOwn && !/^ ?-{3}/.test(c.value))
      start = lineStart(source, c.start); // (a heading is for all below it)
    else if (c.end < start) break;
  }
  const end = source.indexOf('\n', node.end);
  return { start, end: end < 0 ? source.length : end };
}

const lineStart = (source: string, at: number): number => source.lastIndexOf('\n', at - 1) + 1;

/** The source without these lines, and without the blank line that they leave. */
function without(source: string, start: number, end: number): string {
  const before = source.slice(0, start),
    after = source.slice(end + 1);
  return before + (/^$|(^|\n)[ \t]*\n$|\{\n$/.test(before) ? after.replace(/^([ \t]*\n)+/, '') : after);
}
