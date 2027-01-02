#!/usr/bin/env node
// Finds maths and colours written out by hand where the game has a name for them, which a type check can't see: a full turn, degrees
// converted, a speed, a ramp, a colour in a class name. And tests that wait for time to pass, which fail or prove nothing on a busy machine,
// files of src/ that import from a higher layer (LAYERS), tests that import what they may not ("Where tests go" in CLAUDE.md), and unit tests that
// aren't named after a file. And files that are too long, words that have given way to another (tools/lint/retired-words.ts),
// functions above their only caller (tools/lint/callers-first.ts), a bare true or false among arguments (tools/lint/bare-flags.ts),
// a side or a player compared with a bare number (tools/lint/bare-numbers.ts), and what Biome's linter finds (tools/lint/biome.ts).
// CI runs it. RULES below is the list.
//
//   node tools/lint/lint.ts                  # everything
//   node tools/lint/lint.ts --fix            # and rewrite what can be rewritten, imports included
//   node tools/lint/lint.ts src/ai/ai.ts        # only these files or folders
//
// Where the plain sum says it better, allow it with the reason, at the end of a line it is on or above the first (`<!-- lint-ok ... -->` in a page):
//
//   const pace = Math.min(1, cap / speed); // lint-ok ramp: a limit on the speed, nothing that rises
//
// A comment that allows what isn't there is a fault too, so that none is left behind.
//
// --fix leaves to you what has a comment inside, what is in a file that uses the helper's name for something else, and files without any import.
// Afterwards, type-check, and run the tests if it touched the simulation. Turns, labels and ramps come out the same to the last bit, but
// degrees and speeds may round differently, which changes fights, and clamps may give -0 for 0.
//
// To add a rule: a line in RULES, a check in `findings`, and its cases in unit/tools/lint/lint.test.ts. Only add one that is nearly always right.
// What a program can't tell is for the weekly architecture patrol.

import { existsSync, globSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, parse, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseSync } from 'vite';
import { bareFlagsIn } from './bare-flags.ts';
import { bareNumbersIn } from './bare-numbers.ts';
import { biomeFaults } from './biome.ts';
import { earlySteps, withStepsMoved } from './callers-first.ts';
import { retiredWordsIn } from './retired-words.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** The files it reads. */
const FILES = '{*.ts,src/**/*.html,{src,unit,integration,e2e,live,tools,services,pilots}/**/*.{ts,tsx}}';
/** Tests, which only the rules on waiting are for. */
const TESTS = /^(unit|integration|e2e|live)\//;
/** Browser tests: no rules on maths there, as much of it runs inside the page (see IN_PAGE). */
const BROWSER_TESTS = /^(e2e|live)\//;
/** Where the helpers are, which have to write the maths out. */
const HELPERS = [
  'src/maths/angles.ts',
  'src/sim/space/motion.ts',
  'src/maths/curves.ts',
  'src/maths/trig.ts',
  'src/maths/util.ts',
];
/** Playwright's calls whose function runs inside the page, where it can't use what this file imports. */
const IN_PAGE = ['$eval', '$$eval', 'evaluate', 'evaluateHandle', 'evaluateAll', 'waitForFunction', 'addInitScript'];
/** A migration that has shipped is never edited. */
const LEFT_ALONE = ['src/config/migrations.ts'];

/** How many lines a file may have. */
const MOST_LINES = 1500;
/** Files that were longer before there was a limit. They are to be split: take one off once it is, and add none. */
export const TOO_LONG = ['src/campaign/campaign.ts', 'src/match/match-flow.ts', 'src/online/online.ts'];

/** The directories of src/, from the bottom up: a file imports from its own and from those before it. CLAUDE.md says what each holds. */
export const LAYERS = [
  'maths',
  'browser',
  'config',
  'settings',
  'telemetry',
  'sim/space',
  'sim/world',
  'sim/asteroid',
  'sim/ship',
  'sim/projectile',
  'sim/drone',
  'sim/field',
  'sim/beam',
  'sim/hazards',
  'sim/claw',
  'sim/gates',
  'sim/missions',
  'sim/abilities',
  'sim/turn',
  'sim/encounters',
  'sim',
  'ai',
  'fight-setup',
  'replay',
  'render',
  'sound',
  'campaign',
  'gauntlet',
  'leaderboard',
  'melee',
  'match',
  'online',
  'editor',
  'app',
  'ui/kit',
  'melee/ui',
  'gauntlet/ui',
  'campaign/ui',
  'ui',
  'pages',
];

/** Each rule, and what to do instead. */
export const RULES = {
  'full-turn': 'write FULL_TURN (src/maths/angles.ts)',
  degrees: 'convert with fromDegrees, toRadians or toDegrees (src/maths/angles.ts)',
  'as-angle': 'label it with radians() or degrees() (src/maths/angles.ts)',
  speed: 'write speedOf or courseOf (src/sim/space/motion.ts)',
  ramp: 'write rampUp or rampDown (src/maths/curves.ts)',
  clamp: 'write clamp01 (src/maths/curves.ts) or clamp (src/maths/util.ts)',
  wave: 'write wave (src/maths/curves.ts), a cosine with QUARTER_TURN as its phase',
  sleep:
    'wait for what the test needs (expect, page.waitForFunction, tickUntil in e2e/support/fixtures.ts), not for time to pass',
  'step-in-poll': 'use tickUntil (e2e/support/fixtures.ts): expect.poll waits up to a second between its tries',
  layers:
    'import only from this directory of src/, or from those before it in LAYERS (tools/lint/lint.ts): be given it by whoever is above both, or move what both need down',
  'tools-last':
    'nothing depends on tools/, which is above all else: move what both need to where it belongs, such as src/ or pilots/ ("Where new code goes" in CLAUDE.md)',
  'test-layers':
    'import no other test, and nothing from higher up or from another area: a unit test only what the file it is about may (LAYERS in tools/lint/lint.ts), and no test a helper of a slower kind. More: "Where tests go" in CLAUDE.md',
  'test-name':
    'put a unit test at the path of the file it is about, with its subject after a dot if it has several: unit/src/sim/claw/claw.test.ts or claw.chain.test.ts for src/sim/claw/claw.ts',
  'long-file': `split it by subject: a file has at most ${MOST_LINES} lines`,
  'bare-flag': 'say what it means: a named option, or two functions',
  'bare-number': 'write the name of the side or the player (src/sim/world/sides.ts, src/config/players.ts)',
  'callers-first': 'put it below its only caller, so that the file reads from the top down',
  'retired-word': 'write the word that took its place (.claude/rules/words.md)',
  color:
    'name the colour in theme.css (or tools.css, if only the pages in src/pages/tools/ use it), and write that: text-gold, or var(--color-gold) inside brackets',
} as const;
export type Rule = keyof typeof RULES;

/** A helper and the file it comes from. */
type Import = [name: string, from: string];
interface Fix {
  start: number;
  end: number;
  text: string;
  imports: Import[];
}
/** Something written out by hand, from one character of the file to another. */
interface Finding {
  rule: Rule;
  start: number;
  end: number;
  fix?: Fix;
  /** What to do, if it isn't the same whenever this rule is broken. */
  message?: string;
}
export interface Fault {
  rule: Rule | 'lint-ok';
  line: number;
  column: number;
  message: string;
  fix?: Fix;
}

// ---- Reading the syntax tree ----

/** A node of the tree. What it holds depends on its type, which each check looks at first. */
type Node = any;

function walk(node: Node, visit: (node: Node) => void): void {
  visit(node);
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) if (isNode(child)) walk(child, visit);
  }
}

function nodesOf(program: Node): Node[] {
  const nodes: Node[] = [];
  walk(program, (n) => nodes.push(n));
  return nodes;
}

const isNode = (x: unknown): x is Node => typeof (x as Node)?.type === 'string';

/** What is inside any brackets around it. */
const bare = (n: Node): Node => (n.type === 'ParenthesizedExpression' ? bare(n.expression) : n);
/** Whether it is a function, also with a type written after it. */
const isFunction = (n: Node): boolean =>
  /^TS(As|Satisfies)Expression$/.test(bare(n).type)
    ? isFunction(bare(n).expression)
    : bare(n).type.endsWith('FunctionExpression');
const isNumber = (n: Node, value: number): boolean => bare(n).type === 'Literal' && bare(n).value === value;
const isPi = (n: Node): boolean => {
  const x = bare(n);
  return (
    (x.type === 'Identifier' && x.name === 'PI') ||
    (x.type === 'MemberExpression' && x.object.name === 'Math' && x.property.name === 'PI')
  );
};
const isBinary = (n: Node, ...operators: string[]): boolean =>
  n.type === 'BinaryExpression' && operators.includes(n.operator);
/** The function that is called, `Math.` left out: `hypot` for both `hypot(x, y)` and `Math.hypot(x, y)`. */
function called(n: Node): string | undefined {
  if (n.type !== 'CallExpression') return undefined;
  if (n.callee.type === 'Identifier') return n.callee.name;
  return n.callee.object?.name === 'Math' ? n.callee.property.name : undefined;
}
/** The `*`s and `/`s of one chain, from the outermost in, whatever brackets are in it: three for `a * (b / c) * d`. */
function chain(node: Node): Node[] {
  const n = bare(node);
  return isBinary(n, '*', '/') ? [n, ...chain(n.left), ...chain(n.right)] : [];
}

// ---- What the rules look for ----

type Report = (rule: Rule, at: { start: number; end: number }, fix?: string, ...imports: Import[]) => void;
/** What is written there, without the brackets around it. */
type Text = (n: Node) => string;

/** The function that labels an angle with each of its units. */
const LABELS = new Map([
  ['Radians', 'radians'],
  ['Degrees', 'degrees'],
]);

/** Names of what goes on as time passes. (Not `t`, which is as often a place along a line.) */
const TIMES = ['time', 'now', 'elapsed', 'clock'];

/** Whether it is some time, and not only the next turn of the event loop. */
const isWait = (ms?: Node): boolean => !!ms && !isNumber(ms, 0);

/** The names of the colours in the theme (src/pages/shared/theme.css), by their value. */
export function themeColors(css: string): Map<string, string> {
  return new Map([...css.matchAll(/^\s*--color-([\w-]+): (#[0-9a-f]+);/gim)].map(([, name, hex]) => [long(hex), name]));
}
/** `#ABC` as `#aabbcc`. */
const long = (hex: string): string => (hex.length === 4 ? hex.replace(/[^#]/g, '$&$&') : hex).toLowerCase();

/** Pages that have classes in .ts files too, and colours of their own. */
const TOOL_PAGES = 'src/pages/tools/';

/** A class name with something in brackets: `text-[#ff7a59]`, `[text-shadow:0_0_4px_#000]`. Not brackets that say when it counts, as in `[&_#fade]:hidden`. */
const BRACKETS = /(?:(?<=-)\[|(?<![^\s"'`:!])\[[\w-]+:)[^\]\s]*\](?!:)/g;
/** A colour, and not the id of something: `url(#fade)`, `[id=#add]`. */
const HEX = /(?<!url\(|=)#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![a-z\d-])/gi;

/** The place in LAYERS of a file's directory, the innermost that is there: -1 if none is. (Each directory of the simulation has to be there itself, or it would count as the top of it.) */
export const layerOf = (file: string): number => {
  if (/^src\/sim\/.+\//.test(file)) return LAYERS.indexOf(dirname(file).slice('src/'.length));
  const inside = LAYERS.filter((layer) => file.startsWith(`src/${layer}/`)).sort((a, b) => b.length - a.length);
  return inside.length ? LAYERS.indexOf(inside[0]) : -1;
};

/** Whether a file may import another. Only those of src/ have layers. */
function mayImport(file: string, other: string): boolean {
  if (!file.startsWith('src/') || !other.startsWith('src/') || dirname(other) === dirname(file)) return true;
  const here = layerOf(file),
    there = layerOf(other);
  return here >= 0 && there >= 0 && there <= here;
}

/** The tests that open the whole game, from the bottom up: each may use the helpers of those before it, and all may use those of unit/. */
const WHOLE_GAME = ['integration', 'e2e'];
/** Unit tests that are about more than one file: those of .github/workflows/. */
const ABOUT_MORE = ['unit/ci.test.ts'];

/** Whether a test, or a helper of tests, may import another file. */
function testMayImport(file: string, other: string): boolean {
  const [kind, area] = file.split('/'),
    [otherKind, otherArea] = other.split('/');
  if (/\.(test|spec)\.tsx?$/.test(other)) return false; // (its tests would run once more)
  if (WHOLE_GAME.includes(kind)) {
    if (otherKind === kind) return otherArea === area || otherArea === 'support';
    return !WHOLE_GAME.includes(otherKind) || WHOLE_GAME.indexOf(otherKind) < WHOLE_GAME.indexOf(kind);
  }
  if (kind !== 'unit') return true;
  if (WHOLE_GAME.includes(otherKind)) return area === otherKind; // (the helpers of those tests have unit tests too)
  if (area === 'support') return otherKind !== 'unit' || otherArea === 'support';
  // A helper of the unit tests is in the layer of the directory that it is at the path of.
  if (area !== 'src' || (otherKind === 'unit' && otherArea === 'support')) return true;
  return (
    (otherKind !== 'unit' || otherArea === 'src') &&
    mayImport(asTested(file.slice('unit/'.length)), asTested(other.replace(/^unit\//, '')))
  );
}

/** The directories of the simulation are one layer for its tests, which set up a whole Fight, whatever part of it they are about. */
const asTested = (file: string): string => file.replace(/^src\/sim\/.*\//, 'src/sim/');

/** Text that is written out in full: 'a', or `a` with nothing to fill in. */
const wholeText = (n?: Node): unknown =>
  n?.type === 'TemplateLiteral' && !n.expressions.length ? n.quasis[0].value.cooked : n?.value;

/** What this imports, in any way, also if only its types. */
const importedBy = (n: Node): unknown => (/^(Import|Export|TSImport)/.test(n.type) ? wholeText(n.source) : undefined);

export const linesOf = (source: string) => source.split('\n').length - 1;

// ---- A file as a whole ----

const importsOf = (program: Node): Node[] => program.body.filter((n: Node) => n.type === 'ImportDeclaration');
/** How a file names another in its imports. */
function moduleOf(file: string, from: string): string {
  const path = relative(dirname(file), from);
  return path.startsWith('.') ? path : `./${path}`;
}

/** A comment that allows what a rule finds, and the reason. */
const ALLOWED = /^\s*lint-ok\b\s*([\w-]*)\s*(?::\s*(\S.*))?/;

/** A file that isn't code, or not yet. */
class Unreadable extends Error {}

/** Where each line of a text starts, and the number of the line that a place in it is on. */
function linesIn(source: string) {
  const starts = [0, ...[...source.matchAll(/\n/g)].map((m) => m.index + 1)];
  const lineOf = (at: number): number => starts.findLastIndex((start) => start <= at) + 1;
  return { starts, lineOf };
}
type Lines = ReturnType<typeof linesIn>;
type Comments = { value: string; start: number; end: number }[];

/** A comment that lets a rule be broken on `line`, and in the comments from `from` down to it. `used`: whether something there does. */
interface Allowance {
  rule: string;
  reason: string | undefined;
  from: number;
  line: number;
  start: number;
  used: boolean;
}

/** What is written out by hand in a file, given its path from the repository's root, and the colours that have a name. */
export function lint(file: string, source: string, colors: Map<string, string>): Fault[] {
  const page = file.endsWith('.html'),
    { program, comments, errors } = page ? { comments: pageComments(source), errors: [] } : parseSync(file, source);
  if (errors.length) throw new Unreadable(errors[0].message);
  const lines = linesIn(source);
  const fault = (rule: Fault['rule'], at: number, message: string, fix?: Fix): Fault => ({
    rule,
    line: lines.lineOf(at),
    column: at - lines.starts[lines.lineOf(at) - 1] + 1,
    message,
    fix,
  });

  const allowed = allowancesIn(source, comments, lines);
  const found = [
      ...findings(file, source, colors, program),
      ...(program
        ? [
            ...earlyStepFindings(file, program),
            ...bareFlagFindings(file, program),
            ...bareNumberFindings(file, program),
            ...retiredWordFindings(file, program, comments),
          ]
        : []),
    ],
    excused = excusedBy(found, allowed, lines);
  const faults = found
    .filter((f) => !excused.has(f))
    .map(({ rule, start, fix, message }) => {
      const safe =
        fix &&
        !comments.some((c) => c.start < fix.end && c.end > fix.start) &&
        (!program || canImport(file, program, fix.imports));
      return fault(rule, start, message ?? RULES[rule], safe ? fix : undefined);
    });
  for (const a of allowed) {
    const wrong = wrongWith(a);
    if (wrong) faults.push(fault('lint-ok', a.start, wrong));
  }
  return faults.sort((a, b) => a.line - b.line || a.column - b.column);
}

const pageComments = (source: string) =>
  [...source.matchAll(/<!--([^]*?)-->/g)].map((m) => ({ value: m[1], start: m.index, end: m.index + m[0].length }));

function allowancesIn(source: string, comments: Comments, lines: Lines): Allowance[] {
  const alone = commentsAlone(source, comments, lines);
  return comments.flatMap(({ value, start }) => {
    const m = ALLOWED.exec(value);
    if (!m) return [];
    const from = lines.lineOf(start);
    let line = from;
    while (alone.has(line)) line = alone.get(line)! + 1; // on to the code below
    return [{ rule: m[1], reason: m[2]?.trim(), from, line, start, used: false }];
  });
}

/** The last line of each comment that has its lines to itself, by its first. (In JSX it stands in braces.) */
const commentsAlone = (source: string, comments: Comments, { starts, lineOf }: Lines): Map<number, number> =>
  new Map(
    comments.flatMap(({ start, end }): [number, number][] => {
      const before = source.slice(starts[lineOf(start) - 1], start),
        after = source.slice(end, starts[lineOf(end - 1)] ?? source.length);
      return [before, after].every((s) => /^[\s{}]*$/.test(s.replace(/\/\*.*?\*\//g, '')))
        ? [[lineOf(start), lineOf(end - 1)]]
        : [];
    }),
  );

// ---- The rules ----

function findings(file: string, source: string, colors: Map<string, string>, program?: Node): Finding[] {
  const found: Finding[] = [];
  const text: Text = (n) => source.slice(bare(n).start, bare(n).end);
  const report: Report = (rule, { start, end }, fix, ...imports) => {
    if (
      (TESTS.test(file) || layerOf(file) >= 0) &&
      !imports.every(([, from]) => (TESTS.test(file) ? testMayImport : mayImport)(file, from))
    )
      return; // the helper is in a higher layer, out of this file's reach
    const at = { rule, start, end };
    // One name needs no brackets around it: a / (2 * PI) is a / FULL_TURN.
    if (fix && /^\w+$/.test(fix) && source[end] === ')' && /[-+*/=,(:?]\s*\($/.test(source.slice(0, start))) {
      start--;
      end++;
    }
    found.push({ ...at, fix: fix ? { start, end, text: fix, imports } : undefined });
  };
  if (!program) {
    // a page
    for (const { 0: written, index } of source.matchAll(/\bclass="[^"]*"/g))
      checkClasses(written, index, colors, report);
    return found;
  }
  checkLength(file, source, report);
  if (TESTS.test(file)) checkTest(file, program, report);
  walk(program, (n) => checkToolsLast(file, n, report));
  if (BROWSER_TESTS.test(file)) return found;
  const plain = [...HELPERS, ...LEFT_ALONE].includes(file);
  const done = new Set<Node>(); // the inner parts of what has been looked at as a whole
  walk(program, (n) => {
    if (file.startsWith('src/')) checkLayers(file, n, report);
    if (
      (file.endsWith('.tsx') || file.startsWith(TOOL_PAGES)) &&
      ((n.type === 'Literal' && typeof n.value === 'string') || n.type === 'TemplateElement')
    )
      checkClasses(source.slice(n.start, n.end), n.start, colors, report);
    if (plain || done.has(n)) return;
    if (n.type === 'CallExpression' && IN_PAGE.includes(n.callee.property?.name)) {
      for (const run of n.arguments.filter(isFunction)) walk(run, (x) => done.add(x));
    }
    if (isBinary(n, '*', '/')) {
      for (const part of chain(n)) done.add(part);
      checkProduct(n, text, report);
    } else if (n.type === 'TSAsExpression') checkLabel(n, text, report);
    else if (n.type === 'CallExpression') {
      const before = found.length;
      for (const check of [checkSpeed, checkWave, checkLimits]) check(n, text, report);
      if (found.length > before && found.at(-1)!.rule === 'clamp') for (const x of n.arguments) done.add(bare(x));
    }
  });
  return found;
}

/** The colours in the class names of a piece of text that starts at `start`. */
function checkClasses(written: string, start: number, colors: Map<string, string>, report: Report): void {
  for (const { 0: brackets, index } of written.matchAll(BRACKETS)) {
    for (const { 0: hex, index: within } of brackets.matchAll(HEX)) {
      const name = colors.get(long(hex)),
        at = start + index + within;
      // The colour is all there is in the brackets: text-[#fff] is text-white.
      const alone = brackets === `[${hex}]`,
        whole = alone ? { start: at - 1, end: at + hex.length + 1 } : { start: at, end: at + hex.length };
      report('color', whole, name && (alone ? name : `var(--color-${name})`));
    }
  }
}

function checkLength(file: string, source: string, report: Report): void {
  if ([...TOO_LONG, ...LEFT_ALONE].includes(file)) return;
  if (linesOf(source) > MOST_LINES) report('long-file', { start: 0, end: 0 });
}

/** The rules that only tests and their helpers have. */
function checkTest(file: string, program: Node, report: Report): void {
  checkWaits(program, report);
  walk(program, (n) => checkTestLayers(file, n, report));
  if (/^unit\/.*\.test\.ts$/.test(file) && !ABOUT_MORE.includes(file) && !isNamedAfterAFile(file))
    report('test-name', program.body[0] ?? program);
}

/** A wait for time to pass, or a game played on inside expect.poll. A promise in a loop that looks at something waits between two looks, which is fine. */
function checkWaits(program: Node, report: Report): void {
  const inLoops = new Set<Node>();
  const sleeps = sleepsOf(program);
  walk(program, (n) => {
    if (isLooking(n))
      walk(n.body, (x) => {
        if (['NewExpression', 'CallExpression'].includes(x.type)) inLoops.add(x);
      });
    if (isPlaywrightsWait(n)) report('sleep', n);
    if (isSleep(n, sleeps) && !inLoops.has(n)) report('sleep', n);
    if (stepsInPoll(n)) report('step-in-poll', n);
    if (isNewPromise(n) && !inLoops.has(n)) checkTimedPromise(n, report);
  });
}

/** The names that Node's own setTimeout that gives a promise goes by in a file. */
const sleepsOf = (program: Node): string[] =>
  importsOf(program)
    .filter((n) => n.source.value === 'node:timers/promises')
    .flatMap((n) => n.specifiers.filter((s: Node) => s.imported?.name === 'setTimeout').map((s: Node) => s.local.name));

/** Whether it is a loop that looks at something each time round, and not one that only counts or goes through a list. */
function isLooking(n: Node): boolean {
  if (/^(While|DoWhile)Statement$/.test(n.type)) return true;
  if (!/^For(Of|In)?Statement$/.test(n.type)) return false;
  let leaves = false;
  walk(n.body, (x) => {
    leaves ||= ['BreakStatement', 'ReturnStatement'].includes(x.type);
  });
  return leaves || (n.type === 'ForStatement' && (!n.test || n.test.type !== 'BinaryExpression'));
}

const isPlaywrightsWait = (n: Node): boolean =>
  n.type === 'CallExpression' && n.callee.property?.name === 'waitForTimeout';

const isSleep = (n: Node, sleeps: string[]): boolean =>
  n.type === 'CallExpression' && sleeps.includes(n.callee.name) && isWait(n.arguments[0]);

const stepsInPoll = (n: Node): boolean =>
  n.type === 'CallExpression' &&
  n.callee.property?.name === 'poll' &&
  n.callee.object.name === 'expect' &&
  n.arguments[0] &&
  calls(n.arguments[0], 'tick');

/** Whether something is called there by this name, whatever it belongs to. */
function calls(n: Node, name: string): boolean {
  let found = false;
  walk(n, (x) => {
    found ||= x.type === 'CallExpression' && (x.callee.name ?? x.callee.property?.name) === name;
  });
  return found;
}

const isNewPromise = (n: Node): boolean =>
  n.type === 'NewExpression' && n.callee.name === 'Promise' && n.arguments[0] && isFunction(n.arguments[0]);

/** A promise that a setTimeout keeps once its time has passed. */
function checkTimedPromise(promise: Node, report: Report): void {
  const [done] = bare(promise.arguments[0]).params;
  walk(promise.arguments[0], (x) => {
    if (
      x.type === 'CallExpression' &&
      (x.callee.name ?? x.callee.property?.name) === 'setTimeout' &&
      ends(x.arguments[0], done) &&
      isWait(x.arguments[1])
    )
      report('sleep', promise);
  });
}

/** Whether `f` is `done`, or a function that does nothing but call it. */
function ends(f: Node, done: Node | undefined): boolean {
  if (!done || !f) return false;
  if (f.type === 'Identifier') return f.name === done.name;
  const does = onlyStep(f);
  return does?.type === 'CallExpression' && does.callee.name === done.name;
}

/** The one thing that a function does, if it does only one. */
function onlyStep(f: Node): Node | undefined {
  if (!isFunction(f)) return undefined;
  if (f.body.type !== 'BlockStatement') return f.body;
  return f.body.body.length === 1 ? f.body.body[0].expression : undefined;
}

/** A test that imports what it may not. (It may read any file.) */
function checkTestLayers(file: string, n: Node, report: Report): void {
  const from = importedBy(n);
  if (typeof from === 'string' && from.startsWith('.') && !testMayImport(file, join(dirname(file), from)))
    report('test-layers', n);
}

/** Whether there is a file that this unit test is named after, once the subjects at its end are taken off: claw.ts for claw.chain.test.ts. */
function isNamedAfterAFile(file: string): boolean {
  const names = basename(file, '.test.ts').split('.'),
    folder = dirname(file);
  // (A helper of the unit tests is in unit/ itself.)
  const there = [folder.replace(/^unit(\/|$)/, ''), folder]
    .map((at) => join(ROOT, at))
    .flatMap((at) => (existsSync(at) ? readdirSync(at, { withFileTypes: true }) : []))
    .filter((f) => f.isFile())
    .map((f) => parse(f.name).name);
  return names.some((_, i) => there.includes(names.slice(0, i + 1).join('.')));
}

/** A file of src/ that uses another from a layer above its own. */
function checkLayers(file: string, n: Node, report: Report): void {
  const other = usedBy(file, n);
  if (other && !mayImport(file, other)) report('layers', n);
}

/** Anything that uses a file of tools/, which only the tools do. (A test may read any file.) */
function checkToolsLast(file: string, n: Node, report: Report): void {
  if (TESTS.test(file) && isFileUrl(n)) return;
  const other = usedBy(file, n);
  if (other && !mayUseTools(file, other)) report('tools-last', n);
}

/** Whose code may use that of tools/: the tools themselves, and the tests about them and about CI. */
const ABOUT_TOOLS = /^(unit\/)?tools\/|^unit\/ci\.test\.ts$|^e2e\/support\/verify-kit\.spec\.ts$/;
const mayUseTools = (file: string, other: string): boolean => !other.startsWith('tools/') || ABOUT_TOOLS.test(file);

/** The file of ours that this uses, if it does: an import, or the address of a worker. */
function usedBy(file: string, n: Node): string | undefined {
  const from = isFileUrl(n) ? wholeText(n.arguments[0]) : importedBy(n);
  return typeof from === 'string' && (isFileUrl(n) || from.startsWith('.')) ? join(dirname(file), from) : undefined;
}

/** `new URL('./a.ts', import.meta.url)`: the address of a file next to this one, such as a worker. */
const isFileUrl = (n: Node): boolean =>
  n.type === 'NewExpression' &&
  n.callee.name === 'URL' &&
  n.arguments[1]?.object?.type === 'MetaProperty' &&
  n.arguments[1].property.name === 'url';

function checkProduct(n: Node, text: Text, report: Report): void {
  const { over, under } = factors(n),
    is = (value: number) => (x: Node) => isNumber(x, value),
    is180 = is(180);
  if ((over.some(isPi) && under.some(is180)) || (under.some(isPi) && over.some(is180))) {
    for (const part of chain(n)) {
      const degrees = converted(part, isPi, is180),
        radians = converted(part, is180, isPi);
      if (degrees)
        return report('degrees', part, `fromDegrees(${text(degrees)})`, ['fromDegrees', 'src/maths/angles.ts']);
      if (radians)
        return report(
          'degrees',
          part,
          `toDegrees(radians(${text(radians)}))`,
          ['toDegrees', 'src/maths/angles.ts'],
          ['radians', 'src/maths/angles.ts'],
        );
    }
    report('degrees', n);
  } else if ((over.some(isPi) && over.some(is(2))) || (under.some(isPi) && under.some(is(2)))) {
    const turn = chain(n)
      .map(turnIn)
      .find((t) => t);
    if (turn) report('full-turn', turn, 'FULL_TURN', ['FULL_TURN', 'src/maths/angles.ts']);
    else report('full-turn', n);
  }
}

/** What such a chain multiplies (`over`) and divides by (`under`). */
function factors(node: Node, over: Node[] = [], under: Node[] = []): { over: Node[]; under: Node[] } {
  const n = bare(node);
  if (!isBinary(n, '*', '/')) {
    over.push(n);
    return { over, under };
  }
  factors(n.left, over, under);
  if (n.operator === '*') factors(n.right, over, under);
  else factors(n.right, under, over);
  return { over, under };
}

/** What `x * over / under` or `x / under * over` converts, if that is what this is. */
function converted(n: Node, over: (n: Node) => boolean, under: (n: Node) => boolean): Node | undefined {
  const left = bare(n.left);
  if (n.operator === '/' && under(n.right) && isBinary(left, '*')) {
    if (over(left.right)) return left.left;
    return over(left.left) ? left.right : undefined;
  }
  return n.operator === '*' && over(n.right) && isBinary(left, '/') && under(left.right) ? left.left : undefined;
}

/** The turn in `x * PI * 2`, `2 * PI` and so on. Doubling is exact, so with FULL_TURN there instead, the result stays the same to the last bit. */
function turnIn(n: Node): { start: number; end: number } | undefined {
  if (n.operator !== '*') return undefined;
  const last = bare(n.right),
    left = n.left,
    before = isBinary(left, '*') ? left.right : left;
  return (isPi(last) && isNumber(before, 2)) || (isNumber(last, 2) && isPi(before))
    ? { start: before.start, end: n.end }
    : undefined;
}

/** `x as Radians`. */
function checkLabel(n: Node, text: Text, report: Report): void {
  const type = n.typeAnnotation.typeName?.name,
    label = LABELS.get(type);
  // (After `x as unknown` the helper wouldn't take it.)
  if (label)
    report(
      'as-angle',
      n,
      bare(n.expression).type === 'TSAsExpression' ? undefined : `${label}(${text(n.expression)})`,
      [label, 'src/maths/angles.ts'],
    );
}

/** The length or the direction of one body's velocity. */
function checkSpeed(n: Node, text: Text, report: Report): void {
  const write = (helper: string, body: Node) =>
    report('speed', n, isPlace(body) ? `${helper}(${text(body)})` : undefined, [helper, 'src/sim/space/motion.ts']);
  /** The body, `s` for `s.vx` and `s.vy`. */
  const mover = (x: Node, y: Node): Node | undefined =>
    x.type === 'MemberExpression' &&
    y.type === 'MemberExpression' &&
    !x.computed &&
    !y.computed &&
    x.property.name === 'vx' &&
    y.property.name === 'vy' &&
    text(x.object) === text(y.object)
      ? x.object
      : undefined;
  const name = called(n),
    [a, b] = n.arguments;
  if (n.arguments.length !== 2) return;
  const fast = name === 'hypot' ? (mover(a, b) ?? mover(b, a)) : undefined,
    course = (name === 'atan2' && mover(b, a)) || (name === 'angleOf' && mover(a, b));
  if (fast) write('speedOf', fast);
  if (course) write('courseOf', course);
}

/** Whether it is the same thing each time it is read: `w.ships[0]`, not `shots.pop()`. */
function isPlace(n: Node): boolean {
  if (n.type === 'TSNonNullExpression') return isPlace(n.expression);
  if (n.type === 'MemberExpression') return isPlace(n.object) && (!n.computed || isPlace(n.property));
  if (n.type === 'BinaryExpression') return isPlace(n.left) && isPlace(n.right);
  return ['Identifier', 'ThisExpression', 'Literal'].includes(n.type);
}

/** `sin(time * rate + phase)`. */
function checkWave(n: Node, _text: Text, report: Report): void {
  if (called(n) !== 'sin' && called(n) !== 'cos') return;
  const parts = (x: Node): Node[] =>
    isBinary(bare(x), '*', '/', '+', '-') ? [...parts(bare(x).left), ...parts(bare(x).right)] : [bare(x)];
  const isTime = (x: Node): boolean => TIMES.includes(x.type === 'MemberExpression' ? x.property.name : x.name);
  if (n.arguments.length === 1 && parts(n.arguments[0]).some(isTime)) report('wave', n);
}

/** A value kept between two numbers, or one that rises to 1 or falls to 0. */
function checkLimits(n: Node, text: Text, report: Report): void {
  const most = bound(n, 'min'),
    least = bound(n, 'max');
  const low = least ?? (most && bound(most.other, 'max')),
    high = most ?? (least && bound(least.other, 'min'));
  if (low && high && low.value < high.value) {
    const inner = text((most ? low : high).other);
    if (low.value === 0 && high.value === 1)
      report('clamp', n, `clamp01(${inner})`, ['clamp01', 'src/maths/curves.ts']);
    else report('clamp', n, `clamp(${inner}, ${low.value}, ${high.value})`, ['clamp', 'src/maths/util.ts']);
  } else if (most?.value === 1 && isBinary(most.other, '/') && called(bare(most.other.right)) !== 'max') {
    // (Not one that is divided by the largest of something, which scales that down to a limit.)
    report('ramp', n, `rampUp(${text(most.other.left)}, ${text(most.other.right)})`, ['rampUp', 'src/maths/curves.ts']);
  } else if (least?.value === 0 && isBinary(least.other, '-') && isNumber(least.other.left, 1)) {
    const share = bare(least.other.right);
    if (isBinary(share, '/'))
      report('ramp', n, `rampDown(${text(share.left)}, ${text(share.right)})`, ['rampDown', 'src/maths/curves.ts']);
  }
}

/** Of the two arguments of a `Math.min` or a `Math.max`, the number written there and the other one. */
function bound(n: Node, name: 'min' | 'max'): { value: number; other: Node } | undefined {
  if (called(n) !== name || n.arguments.length !== 2) return undefined;
  const [a, b] = n.arguments,
    first = literal(a),
    second = literal(b);
  if (first !== undefined && second === undefined) return { value: first, other: bare(b) };
  return second !== undefined && first === undefined ? { value: second, other: bare(a) } : undefined;
}

/** The number that is written there, with its sign. */
function literal(n: Node): number | undefined {
  const x = bare(n);
  if (x.type === 'UnaryExpression' && x.operator === '-') {
    const v = literal(x.argument);
    return v === undefined ? v : -v;
  }
  return x.type === 'Literal' && typeof x.value === 'number' ? x.value : undefined;
}

/** Not in tests, where a set-up comes before the tests that use it. */
function earlyStepFindings(file: string, program: Node): Finding[] {
  if (TESTS.test(file) || LEFT_ALONE.includes(file)) return [];
  return earlySteps(program).map(({ name, caller, start, end }) => {
    const message = `put ${name} below ${caller}, its only caller, so that the file reads from the top down`;
    return { rule: 'callers-first', start, end, message };
  });
}

/** Not in tests, where the name of the test says what it is about. */
function bareFlagFindings(file: string, program: Node): Finding[] {
  if (TESTS.test(file) || LEFT_ALONE.includes(file)) return [];
  return bareFlagsIn(nodesOf(program)).map((flag) => ({ rule: 'bare-flag', ...flag }));
}

/** In a browser test some of it runs inside the page, where the names aren't. */
function bareNumberFindings(file: string, program: Node): Finding[] {
  if (BROWSER_TESTS.test(file) || LEFT_ALONE.includes(file)) return [];
  return bareNumbersIn(file, nodesOf(program)).map((number) => ({ rule: 'bare-number', ...number }));
}

/** Comments that let something be aren't looked at, as their reason may have to say the word. */
function retiredWordFindings(file: string, program: Node, comments: Comments): Finding[] {
  const others = comments.filter(({ value }) => !ALLOWED.test(value));
  return retiredWordsIn(file, nodesOf(program), others).map((use) => ({ rule: 'retired-word', ...use }));
}

// ---- What is let be, and what is rewritten ----

/** What these comments let be, each marked as used if it was needed. */
function excusedBy(found: Finding[], allowed: Allowance[], { lineOf }: Lines): Set<Finding> {
  const excused = new Set<Finding>();
  for (const a of allowed) {
    // What starts on the line, or else the innermost that goes on over it.
    const same = found.filter((f) => f.rule === a.rule),
      here = same.filter((f) => lineOf(f.start) >= a.from && lineOf(f.start) <= a.line);
    const around = same
      .filter((f) => lineOf(f.start) < a.line && lineOf(f.end - 1) >= a.line)
      .sort((f, g) => f.end - f.start - (g.end - g.start));
    for (const f of here.length ? here : around.slice(0, 1)) {
      a.used ||= !excused.has(f);
      excused.add(f);
    }
  }
  return excused;
}

/** Whether a file can have these helpers, or has them. */
function canImport(file: string, program: Node, imports: Import[]): boolean {
  const own = ownNames(program),
    all = importsOf(program);
  return imports.every(
    ([name, from]) =>
      !own.has(name) &&
      all.length > 0 &&
      all.every((n) =>
        n.specifiers.every(
          (s: Node) =>
            s.local.name !== name ||
            (s.imported?.name === name &&
              n.source.value === moduleOf(file, from) &&
              n.importKind !== 'type' &&
              s.importKind !== 'type'),
        ),
      ),
  );
}

/** The names that a file gives to things of its own, for which a helper of that name can't be used there. */
function ownNames(program: Node): Set<string> {
  const names = new Set<string>();
  const add = (n?: Node) => {
    if (n)
      walk(n, (x) => {
        if (x.type === 'Identifier') names.add(x.name);
      });
  };
  walk(program, (n) => {
    if (n.type === 'VariableDeclarator') add(n.id);
    if (Array.isArray(n.params)) {
      add(n.id);
      n.params.forEach(add);
    }
  });
  return names;
}

/** What is wrong with such a comment, if anything. */
function wrongWith({ rule, reason, used }: Allowance): string | undefined {
  if (!Object.hasOwn(RULES, rule)) return `there is no rule "${rule}", only ${Object.keys(RULES).join(', ')}`;
  if (!used) return `nothing here breaks the rule "${rule}": take the comment out`;
  if (!reason) return `say why: // lint-ok ${rule}: <reason>`;
}

/** The file with all rewritten that can be. */
export const fixed = (file: string, before: string, colors: Map<string, string>): string =>
  withCallersFirst(file, withHelpers(file, before, colors), colors);

/** The file with each step below its only caller, but for those that may stay where they are. */
function withCallersFirst(file: string, before: string, colors: Map<string, string>): string {
  let source = before;
  for (;;) {
    const toMove = lint(file, source, colors)
      .filter((f) => f.rule === 'callers-first')
      .map((f) => linesIn(source).starts[f.line - 1] + f.column - 1);
    if (!toMove.length) return source;
    const { program, comments } = parseSync(file, source);
    const after = withStepsMoved({ source, program, comments }, (start) => toMove.includes(start));
    if (after === undefined) return source;
    source = after;
  }
}

/** The file with what is written out by hand as the helpers say it. */
function withHelpers(file: string, before: string, colors: Map<string, string>): string {
  let source = before;
  for (;;) {
    // From the end, so that places further up stay where they are. Of two that overlap, the inner one waits for the next round.
    const fixes = lint(file, source, colors)
      .flatMap((f) => f.fix ?? [])
      .sort((a, b) => a.start - b.start || b.end - a.end);
    const apart = fixes.filter((f, i) => !fixes.slice(0, i).some((g) => g.end > f.start));
    if (!apart.length) return source;
    for (const { start, end, text } of apart.toReversed()) source = source.slice(0, start) + text + source.slice(end);
    for (const [name, from] of apart.flatMap((f) => f.imports)) source = withImport(file, source, name, from);
  }
}

/** The file with a helper imported, if it wasn't yet. */
function withImport(file: string, source: string, name: string, from: string): string {
  const module = moduleOf(file, from),
    imports = importsOf(parseSync(file, source).program);
  const names = imports.flatMap((n) => n.specifiers);
  if (names.some((s) => s.local.name === name)) return source;
  const same = imports.find(
    (n) => n.source.value === module && n.importKind !== 'type' && n.specifiers.at(-1)?.type === 'ImportSpecifier',
  );
  if (same) {
    const { end } = same.specifiers.at(-1);
    return `${source.slice(0, end)}, ${name}${source.slice(end)}`;
  }
  const line = `import { ${name} } from '${module}';`,
    { end } = imports.at(-1),
    rest = /^[ \t]*(\/\/.*)?\r?(?=\n|$)/.exec(source.slice(end));
  const at = end + (rest?.[0].length ?? 0); // (after a comment on that line, if it ends there)
  return `${source.slice(0, at)}\n${line}${source.slice(at)}`;
}

// ---- The command ----

/** The files to read, from the repository's root: all, or only those that are named or in a folder that is. */
export function filesToLint(named: string[] = []): string[] {
  const within = (folder: string, files: string) =>
    globSync(files, { cwd: folder, exclude: (f) => f.includes('node_modules') });
  if (!named.length) return within(ROOT, FILES).sort();
  return named
    .flatMap((path) =>
      statSync(path).isDirectory() ? within(path, '**/*.{ts,tsx,html}').map((f) => join(path, f)) : [path],
    )
    .map((p) => relative(ROOT, resolve(p)))
    .sort();
}

const colorsIn = (sheet: string) => themeColors(readFileSync(join(ROOT, sheet), 'utf8'));
const SHARED = colorsIn('src/pages/shared/theme.css'),
  WITH_TOOLS = new Map([...SHARED, ...colorsIn(`${TOOL_PAGES}tools.css`)]);
/** The names of the colours that the classes in a file can use. */
export const colorsFor = (file: string) => (file.startsWith(TOOL_PAGES) ? WITH_TOOLS : SHARED);

function main(): void {
  const { values, positionals } = parseArgs({ options: { fix: { type: 'boolean' } }, allowPositionals: true });
  const wrong = positionals.filter((p) => !existsSync(p) || (statSync(p).isFile() && !/\.(tsx?|html)$/.test(p)));
  if (wrong.length) {
    console.log(`Not a folder, or a .ts, .tsx or .html file: ${wrong.join(', ')}`);
    process.exitCode = 1;
    return;
  }
  const files = filesToLint(positionals);
  let count = 0,
    fixable = 0,
    rewritten = 0;
  for (const file of files) {
    const colors = colorsFor(file);
    let source = readFileSync(join(ROOT, file), 'utf8'),
      faults: Fault[];
    try {
      const better = values.fix ? fixed(file, source, colors) : source;
      if (better !== source) {
        writeFileSync(join(ROOT, file), better);
        source = better;
        rewritten++;
        console.log(`${file}: rewritten`);
      }
      faults = lint(file, source, colors);
    } catch (e) {
      if (!(e instanceof Unreadable)) throw e;
      console.log(`${file} can't be read: ${e.message}`);
      process.exitCode = 1;
      continue;
    }
    for (const { rule, line, column, message, fix } of faults) {
      console.log(`${file}:${line}:${column} ${rule}: ${message}`);
      count++;
      if (fix) fixable++;
    }
  }
  for (const { file, line, column, rule, message } of biomeFaults(positionals)) {
    console.log(`${file}:${line}:${column} ${rule}: ${message}`);
    count++;
  }
  if (rewritten) console.log('Now type-check, and see that the new lines read well.');
  if (!count && !process.exitCode) return console.log(`Nothing to mend in ${files.length} files.`);
  if (count)
    console.log(
      `${count} to mend.${fixable ? ` \`mise run lint --fix\` rewrites ${fixable} of them.` : ''} Where one is right as it is: // lint-ok <rule>: <reason> (for what Biome found: // biome-ignore lint: <reason>)`,
    );
  process.exitCode = 1;
}

if (import.meta.main) main();
