#!/usr/bin/env node
// Chooses what the cold reader reads (.claude/skills/patrol-cold-reader), and remembers it, so that no code is read twice unless it changed.
//
//   node tools/patrols/cold-reader.ts status <read.json>               # how much of each area has been read
//   node tools/patrols/cold-reader.ts next <read.json> <new folder>    # lays out there what to read next
//   --skip src/campaign,src/online                                     # leaves these areas for another time
//   node tools/patrols/cold-reader.ts done <read.json> <that folder>   # writes down that it was read: only once the reader has finished
//
// The folder gets the reader's instructions (reader.md, from tools/patrols/cold-reader.md), functions.md (functions to guess, each alone), names.md
// (every name of the area), files.txt (what to read in full), batch.json (for `done`) and code/ (the code without our notes).
//
// read.json holds the name of each function that was read, two hashes of its code (tools/patrols/functions.ts), and the date. One that only moved or
// got another name keeps its `hash`. One that only calls what it uses by other names keeps its `shape`, or each renaming would put all its callers
// on the list again. Neither is read again.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { namesIn, type FunctionFound, type SourceFile } from './functions.ts';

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

const INSTRUCTIONS = path.join(import.meta.dirname, 'cold-reader.md');
/** Of functions to read in a night, about 30,000 tokens. */
const BATCH_SIZE = 100_000;
const MOST_TO_GUESS = 20;
/** Shapes and pictures, which are numbers more than names, and code that is kept as it was. */
const LEFT_OUT = /^src\/render\/(models|textures)\/|migrations|\.d\.ts$/;

/** What says which words we settled on, and how the reader is tested: it mustn't know. */
const OUR_WORDS = /^tools\/(patrols\/|lint\/retired-words)/;

const USAGE = `node tools/patrols/cold-reader.ts status <read.json>
node tools/patrols/cold-reader.ts next <read.json> <new folder> [--skip <area>,<area>]
node tools/patrols/cold-reader.ts done <read.json> <that folder>`;

/** Does what the command asks, for the project in this folder, and returns what to print. */
export function run(root: string, args: string[]): string {
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: { skip: { type: 'string' } } });
  const [command, readFile, folder] = positionals;
  if (command === 'status' && readFile) return status(survey(ownCode(root), readBefore(readFile)));
  if (command === 'next' && folder) return next(root, readFile, folder, values.skip?.split(',') ?? []);
  if (command === 'done' && folder) return done(readFile, folder);
  throw new Error(`Usage:\n${USAGE}`);
}

function next(root: string, readFile: string, folder: string, skip: string[]): string {
  if (existsSync(folder)) throw new Error(`${folder} is already there: remove it, or name a new folder.`);
  const areas = survey(ownCode(root), readBefore(readFile)),
    unknown = skip.filter((name) => !areas.some((a) => a.name === name));
  if (unknown.length) throw new Error(`There is no area ${unknown.join(', ')}. \`status\` lists them.`);
  const batch = chooseBatch(areas, skip);
  if (!batch.length && skip.length) return `Nothing to read outside ${skip.join(', ')}.`;
  if (!batch.length) return 'Nothing to read: all code was read, and none has changed since.';
  const guesses = toGuess(areas, batch);
  for (const [name, text] of [...papers(folder, areas, batch, guesses), ...codeWithoutNotes(root)])
    write(path.join(folder, name), text);
  return chosen(batch, guesses);
}

function chosen(batch: ToRead[], guesses: FunctionFound[]): string {
  const changed = batch.filter((f) => f.state === 'changed').length,
    calls = guesses.reduce((n, f) => n + f.calls.length, 0);
  return (
    `${areasOf(batch).join(', ')}: ${batch.length} functions (${inKB(batch)}), ${changed} of them read before and changed since. ` +
    `${guesses.length} to guess, with ${calls} calls.`
  );
}

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** What the folder holds besides the code, by name. */
const papers = (folder: string, areas: Area[], batch: ToRead[], guesses: FunctionFound[]): [string, string][] => [
  ['reader.md', readFileSync(INSTRUCTIONS, 'utf8').replaceAll('FOLDER', folder)],
  ['functions.md', guesses.map(question).join('\n')],
  ['names.md', listsOfNames(areas.filter((a) => areasOf(batch).includes(a.name)))],
  ['files.txt', listOfFiles(batch)],
  [
    'batch.json',
    JSON.stringify(batch.map(({ area, name, hash, shape }) => ({ name: `${area}:${name}`, hash, shape }))),
  ],
];

const codeWithoutNotes = (root: string): [string, string][] =>
  tracked(root, 'src', 'tools', 'services', 'config')
    .filter((file) => /\.(ts|tsx|json)$/.test(file) && !OUR_WORDS.test(file))
    .map((file) => [path.join('code', file), readFileSync(path.join(root, file), 'utf8')]);

const question = (f: FunctionFound, i: number): string =>
  `## ${i + 1}. ${f.name}\n\nGuess: ${f.calls.join(', ')}\n\n\`\`\`ts\n${f.code}\n\`\`\`\n`;

const listsOfNames = (areas: Area[]): string =>
  areas.map((a) => `# Every name of ${a.name}, by file\n${a.names.join('\n')}\n`).join('\n');

const listOfFiles = (batch: ToRead[]): string =>
  [...Map.groupBy(batch, (f) => f.file)]
    .map(([file, functions]) => `${file}: ${functions.map((f) => `${f.name} (line ${f.line})`).join(', ')}\n`)
    .join('');

const areasOf = (batch: ToRead[]): string[] => [...new Set(batch.map((f) => f.area))];

function done(readFile: string, folder: string): string {
  const batch: Omit<Read, 'date'>[] = JSON.parse(readFileSync(path.join(folder, 'batch.json'), 'utf8'));
  const date = new Date().toISOString().slice(0, 10),
    all = new Map(readBefore(readFile).map((r) => [`${r.name} ${r.hash}`, r]));
  for (const f of batch) all.set(`${f.name} ${f.hash}`, { ...f, date });
  const lines = [...all.values()].map((r) => JSON.stringify(r));
  writeFileSync(`${readFile}.new`, `[\n${lines.join(',\n')}\n]\n`);
  renameSync(`${readFile}.new`, readFile);
  return `${batch.length} functions written down, ${all.size} in all.`;
}

const readBefore = (readFile: string): Read[] =>
  existsSync(readFile) ? JSON.parse(readFileSync(readFile, 'utf8')) : [];

const ownCode = (root: string): SourceFile[] =>
  tracked(root, 'src', 'tools', 'services')
    .filter((file) => /\.tsx?$/.test(file) && !LEFT_OUT.test(file) && !OUR_WORDS.test(file))
    .map((file) => ({ file, source: readFileSync(path.join(root, file), 'utf8') }));

const tracked = (root: string, ...folders: string[]): string[] =>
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
    const inFiles = its.map(({ file, source }) => ({ file, ...namesIn({ file, source }) }));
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

if (import.meta.main) console.log(run(path.join(import.meta.dirname, '../..'), process.argv.slice(2)));
