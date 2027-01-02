#!/usr/bin/env node
// Chooses what the cold reader reads (.claude/skills/patrol-cold-reader), and remembers it, so that no code is read twice unless it changed.
//
//   node tools/patrols/cold-reader.ts status <read.json>               # how much of each area has been read
//   node tools/patrols/cold-reader.ts next <read.json> <new folder>    # lays out there what to read next
//   --skip src/campaign,src/online                                     # but for these areas
//   node tools/patrols/cold-reader.ts done <read.json> <that folder>   # writes down that it was read: only once the reader has finished
//
// The folder gets the reader's instructions (reader.md, from tools/patrols/cold-reader.md), functions.md (functions to guess, each alone), names.md
// (every name of the area), files.txt (what to read in full), batch.json (for `done`) and code/ (the code without our notes).
//
// read.json holds the name of each function that was read, two hashes of its code, and the date. One that only moved or got another name keeps its
// `hash`. One that only calls what it uses by other names keeps its `shape`, or each renaming would put all its callers on the list again. Neither
// is read again. Comments and layout count for neither.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { parseSync } from 'vite';

/** A node of the syntax tree. */
type Node = any;

/** A function or method as it is in the code now. */
export interface FunctionFound {
  /** With its class before it: `World.step`. */
  name: string;
  file: string;
  line: number;
  hash: string;
  shape: string;
  /** Its code without comments. */
  code: string;
  /** What it calls, by name. */
  calls: string[];
}
/** What read.json remembers of a function. `name` starts with its area: `src/sim:World.step`. */
export interface Read {
  name: string;
  hash: string;
  shape: string;
  date: string;
}
interface ToRead extends FunctionFound {
  area: string;
  state: 'read' | 'changed' | 'new';
}
export interface Area {
  name: string;
  functions: ToRead[];
  /** Every name in it, by file. */
  names: string[];
}
export interface SourceFile {
  file: string;
  source: string;
}

const root = path.join(import.meta.dirname, '../..');
/** Of functions to read in a night, about 30,000 tokens. */
const BATCH_SIZE = 100_000;
const MOST_TO_GUESS = 20;
/** Shapes and pictures, which are numbers more than names, and code that is kept as it was. */
const LEFT_OUT = /^src\/render\/(models|textures)\/|migrations|\.d\.ts$/;

const USAGE = `node tools/patrols/cold-reader.ts status <read.json>
node tools/patrols/cold-reader.ts next <read.json> <new folder> [--skip <area>,<area>]
node tools/patrols/cold-reader.ts done <read.json> <that folder>`;

function main(): void {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { skip: { type: 'string' } } });
  const [command, readFile, folder] = positionals;
  if (command === 'status' && readFile) console.log(status(survey(ownCode(), readBefore(readFile))));
  else if (command === 'next' && folder) next(readFile, folder, values.skip?.split(',') ?? []);
  else if (command === 'done' && folder) done(readFile, folder);
  else throw new Error(`Usage:\n${USAGE}`);
}

function next(readFile: string, folder: string, skip: string[]): void {
  if (existsSync(folder)) throw new Error(`${folder} is already there: name a new folder.`);
  const areas = survey(ownCode(), readBefore(readFile)),
    batch = chooseBatch(areas, skip);
  if (!batch.length) return console.log('Nothing to read: all code was read, and none has changed since.');
  const guesses = toGuess(areas, batch);
  layOut(folder, areas, batch, guesses);
  const changed = batch.filter((f) => f.state === 'changed').length,
    calls = guesses.reduce((n, f) => n + f.calls.length, 0);
  console.log(
    `${areasOf(batch).join(', ')}: ${batch.length} functions (${inKB(batch)}), ${changed} of them read before and changed since. ` +
      `${guesses.length} to guess, with ${calls} calls.`,
  );
}

function layOut(folder: string, areas: Area[], batch: ToRead[], guesses: FunctionFound[]): void {
  const write = (name: string, text: string) => {
    mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    writeFileSync(path.join(folder, name), text);
  };
  write(
    'reader.md',
    readFileSync(path.join(import.meta.dirname, 'cold-reader.md'), 'utf8').replaceAll('FOLDER', folder),
  );
  write('functions.md', guesses.map(question).join('\n'));
  write(
    'names.md',
    areas
      .filter((a) => areasOf(batch).includes(a.name))
      .map(listOfNames)
      .join('\n'),
  );
  write('files.txt', listOfFiles(batch));
  write(
    'batch.json',
    JSON.stringify(batch.map(({ area, name, hash, shape }) => ({ name: `${area}:${name}`, hash, shape }))),
  );
  for (const file of tracked('src', 'tools', 'services', 'config'))
    if (/\.(ts|tsx|json)$/.test(file)) write(path.join('code', file), readFileSync(path.join(root, file), 'utf8'));
}

const question = (f: FunctionFound, i: number): string =>
  `## ${i + 1}. ${f.name}\n\nGuess: ${f.calls.join(', ')}\n\n\`\`\`ts\n${f.code}\n\`\`\`\n`;

const listOfNames = (a: Area): string => `# Every name of ${a.name}, by file\n${a.names.join('\n')}\n`;

const listOfFiles = (batch: ToRead[]): string =>
  [...Map.groupBy(batch, (f) => f.file)]
    .map(([file, functions]) => `${file}: ${functions.map((f) => `${f.name} (line ${f.line})`).join(', ')}\n`)
    .join('');

const areasOf = (batch: ToRead[]): string[] => [...new Set(batch.map((f) => f.area))];

function done(readFile: string, folder: string): void {
  const batch: Omit<Read, 'date'>[] = JSON.parse(readFileSync(path.join(folder, 'batch.json'), 'utf8'));
  const date = new Date().toISOString().slice(0, 10),
    all = new Map(readBefore(readFile).map((r) => [`${r.name} ${r.hash}`, r]));
  for (const f of batch) all.set(`${f.name} ${f.hash}`, { ...f, date });
  const lines = [...all.values()].map((r) => JSON.stringify(r));
  writeFileSync(`${readFile}.new`, `[\n${lines.join(',\n')}\n]\n`);
  renameSync(`${readFile}.new`, readFile);
  console.log(`${batch.length} functions written down, ${all.size} in all.`);
}

const readBefore = (readFile: string): Read[] =>
  existsSync(readFile) ? JSON.parse(readFileSync(readFile, 'utf8')) : [];

const ownCode = (): SourceFile[] =>
  tracked('src', 'tools', 'services')
    .filter((file) => /\.tsx?$/.test(file) && !LEFT_OUT.test(file))
    .map((file) => ({ file, source: readFileSync(path.join(root, file), 'utf8') }));

const tracked = (...folders: string[]): string[] =>
  execFileSync('git', ['ls-files', ...folders], { cwd: root, encoding: 'utf8' })
    .trim()
    .split('\n');

/** All code by area, and what of it was read before. */
export function survey(files: SourceFile[], read: Read[]): Area[] {
  const hashes = new Set(read.map((r) => r.hash)),
    shapes = new Set(read.map((r) => `${r.name} ${r.shape}`)),
    names = new Set(read.map((r) => r.name));
  const stateOf = (f: FunctionFound, name: string) => {
    if (hashes.has(f.hash) || shapes.has(`${name} ${f.shape}`)) return 'read';
    return names.has(name) ? 'changed' : 'new';
  };
  return [...Map.groupBy(files, ({ file }) => areaOf(file))].map(([area, its]) => {
    const inFiles = its.map(({ file, source }) => ({ file, ...namesIn(file, source) }));
    return {
      name: area,
      functions: inFiles.flatMap(({ functions }) =>
        functions.map((f) => ({ ...f, area, state: stateOf(f, `${area}:${f.name}`) }) satisfies ToRead),
      ),
      names: inFiles.flatMap(({ file, others, functions }) => [
        `\n${file}`,
        ...others,
        ...functions.map((f) => f.name),
      ]),
    };
  });
}

/** A directory of `src/`, `tools/` or `services/`, with all below it. */
const areaOf = (file: string): string => path.dirname(file).split('/').slice(0, 2).join('/');

/** The functions of a file, but for those inside another, which are read with the one around them. `others`: its types, and its constants that are no function. */
export function namesIn(file: string, source: string): { functions: FunctionFound[]; others: string[] } {
  const { program, comments } = parseSync(file, source);
  const functions: FunctionFound[] = [],
    others: string[] = [];
  const visit = (n: Node, { within, isAtTop }: { within: string; isAtTop: boolean }): void => {
    const found = functionIn(n);
    if (found) functions.push(describe({ file, source, comments }, found, within));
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
  const isMember =
    /^(MethodDefinition|PropertyDefinition)$/.test(n.type) ||
    (n.type === 'Property' && (n.method || n.kind !== 'init'));
  if (isMember && n.kind !== 'constructor' && isFunction(n.value) && n.value.body && n.key.name)
    return { name: n.key.name, fn: n.value, whole: n };
  return undefined;
}

const isFunction = (n: Node): boolean => /^(Arrow)?Function(Expression|Declaration)$/.test(n?.type);

interface Place {
  start: number;
  end: number;
}
interface Text extends SourceFile {
  comments: Place[];
}

function describe({ file, source, comments }: Text, { name, fn, whole }: Named, within: string): FunctionFound {
  const calls = new Set<string>(),
    names: Place[] = [];
  walk(fn, (n) => {
    if (n.type === 'CallExpression') calls.add(n.callee.property?.name ?? n.callee.name);
    if (/^(JSX)?Identifier$/.test(n.type)) names.push({ start: n.start, end: n.start + n.name.length });
  });
  calls.delete(undefined!);
  // From its parameters on, so that its own name counts for neither hash.
  const start = Math.min(fn.body.start, ...fn.params.map((p: Node) => p.start)),
    own = { start, end: fn.end };
  return {
    name: within ? `${within}.${name}` : name,
    file,
    line: source.slice(0, whole.start).split('\n').length,
    hash: hashOf(replaced(source, own, comments)),
    shape: hashOf(replaced(source, own, [...comments, ...names.map((n) => ({ ...n, by: '_' }))])),
    code: replaced(source, whole, comments).replace(/^\s*\n/gm, ''),
    calls: [...calls],
  };
}

/** A part of the source without these places in it, or with something else for them. */
function replaced(source: string, { start, end }: Place, places: (Place & { by?: string })[]): string {
  const inside = places.filter((p) => p.start >= start && p.end <= end).sort((a, b) => a.start - b.start);
  let text = '',
    at = start;
  for (const p of inside) {
    if (p.start < at) continue; // (`{ a }` names the key and the value in one)
    text += source.slice(at, p.start) + (p.by ?? '');
    at = p.end;
  }
  return text + source.slice(at, end);
}

/** Of code whatever its layout. */
const hashOf = (code: string): string =>
  createHash('sha256')
    .update(code.replace(/\s+/g, '').replace(/,(?=[)\]}])/g, ''))
    .digest('hex')
    .slice(0, 16);

function walk(n: Node, look: (n: Node) => void): void {
  look(n);
  for (const child of childrenOf(n)) walk(child, look);
}

const childrenOf = (n: Node): Node[] =>
  Object.values(n)
    .flat()
    .filter((v: Node) => typeof v?.type === 'string');

/** One area, and while there is room, others that fit in whole. */
export function chooseBatch(areas: Area[], skip: string[], room = BATCH_SIZE): ToRead[] {
  const batch: ToRead[] = [],
    taken = [...skip];
  for (let area = chooseArea(areas, taken); area; area = chooseArea(areas, taken)) {
    taken.push(area.name);
    const left = room - sizeOf(batch),
      unread = area.functions.filter((f) => f.state !== 'read');
    if (!batch.length) batch.push(...asManyAsFit(unread, left));
    else if (sizeOf(unread) <= left) batch.push(...unread);
  }
  return batch;
}

/** Code that was never read comes before changed code, `src/` before the tools and services, and then the area with the most to read. */
function chooseArea(areas: Area[], skip: string[]): Area | undefined {
  const open = areas.filter((a) => !skip.includes(a.name));
  for (const state of ['new', 'changed'] as const)
    for (const first of ['src/', '']) {
      const toRead = (a: Area) => sizeOf(a.functions.filter((f) => f.state === state));
      const [most] = open.filter((a) => a.name.startsWith(first) && toRead(a)).sort((a, b) => toRead(b) - toRead(a));
      if (most) return most;
    }
  return undefined;
}

/** In the order of their paths, so that what belongs together is read together. An area that is too big goes on the next night. */
function asManyAsFit(functions: ToRead[], room: number): ToRead[] {
  let size = 0;
  const end = functions.findIndex((f, i) => {
    size += f.code.length;
    return i > 0 && size > room;
  });
  return end < 0 ? functions : functions.slice(0, end);
}

/** The functions that call most others of our own, with only those calls. */
function toGuess(areas: Area[], batch: ToRead[]): FunctionFound[] {
  const ours = new Set(areas.flatMap((a) => a.functions.map((f) => f.name.split('.').at(-1)!)));
  return batch
    .map((f) => ({ ...f, calls: f.calls.filter((c) => ours.has(c) && !BUILT_IN.has(c)) }))
    .filter((f) => f.calls.length >= 2)
    .sort((a, b) => b.calls.length - a.calls.length)
    .slice(0, MOST_TO_GUESS);
}

const BUILT_IN = new Set(
  [Array, String, Map, Set, Promise, Number, Function, RegExp, Date, Object]
    .flatMap((c) => [...Object.getOwnPropertyNames(c.prototype), ...Object.getOwnPropertyNames(c)])
    .concat(Object.getOwnPropertyNames(Math)),
);

function status(areas: Area[]): string {
  const all = areas.flatMap((a) => a.functions),
    nights = Math.ceil(sizeOf(all.filter((f) => f.state !== 'read')) / BATCH_SIZE);
  return [
    ...areas.map((a) => progress(a.name, a.functions)),
    progress('All', all),
    `About ${nights} nights to go, or more, as an area's last night is a short one`,
  ].join('\n');
}

function progress(name: string, functions: ToRead[]): string {
  const of = (state: ToRead['state']) => functions.filter((f) => f.state === state),
    percent = Math.floor((100 * sizeOf(of('read'))) / (sizeOf(functions) || 1));
  return `${name.padEnd(28)} ${functions.length} functions, ${inKB(functions)}: ${percent}% read, ${inKB(of('changed'))} changed since`;
}

const sizeOf = (functions: FunctionFound[]): number => functions.reduce((n, f) => n + f.code.length, 0);
const inKB = (functions: FunctionFound[]): string => `${Math.round(sizeOf(functions) / 1000)} KB`;

if (import.meta.main) main();
