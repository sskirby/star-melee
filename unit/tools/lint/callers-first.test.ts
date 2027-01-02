// Where the linter finds a step above its only caller (tools/lint/callers-first.ts), and how --fix moves it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixed, lint } from '../../../tools/lint/lint.ts';

const NO_COLORS = new Map<string, string>();
/** What is said of a file's order, by default one of src/. */
const said = (source: string, file = 'src/x.ts') =>
  lint(file, source, NO_COLORS)
    .filter((f) => f.rule === 'callers-first')
    .map((f) => f.message.split(',')[0]);
const inOrder = (source: string) => fixed('src/x.ts', source, NO_COLORS);

const FOUND: Record<string, string> = {
  'a function above its only caller': 'function step() {}\nexport function all() { step(); }\n',
  'an arrow function above its only caller': 'const step = () => 1;\nexport const all = () => step();\n',
  'a function that is handed on': 'function step() {}\nexport function all() { run(step); }\n',
  'a function above the class that uses it': 'function step() {}\nexport class A { all() { step(); } }\n',
  'an arrow function above the class that uses it':
    'const step = () => 1;\nexport class A { all() { return step(); } }\n',
  'a private method': 'export class A {\n  private step() {}\n  all() { this.step(); }\n}\n',
  'a method with a private name': 'export class A {\n  #step() {}\n  all() { this.#step(); }\n}\n',
};
for (const [what, source] of Object.entries(FOUND))
  test(`the linter finds ${what}`, () => assert.equal(said(source).length, 1));

test('a type that names a step is no second caller of it', () =>
  assert.equal(
    said('function step() {}\nexport function all(x: ReturnType<typeof step>) { step(); }\ntype X = typeof step;\n')
      .length,
    1,
  ));

test('a field of something else with its name is no second use of a private method', () =>
  assert.equal(
    said('export class A {\n  private step() {}\n  all() { this.step(); }\n  more(o: O) { o.step(); }\n}\n').length,
    1,
  ));

test('the linter names the step and its caller', () =>
  assert.deepEqual(said(FOUND['a function above its only caller']), ['put step below all']));

test('a component is used where its tag is', () =>
  assert.deepEqual(said('const Row = () => <i />;\nexport const List = () => <Row />;\n', 'src/x.tsx'), [
    'put Row below List',
  ]));

const LEFT: Record<string, string> = {
  'a step below its caller': 'export function all() { step(); }\nfunction step() {}\n',
  'a function that two others use': 'function f() {}\nexport function a() { f(); }\nexport function b() { f(); }\n',
  'an exported function': 'export function step() {}\nexport function all() { step(); }\n',
  'a public method': 'export class A {\n  step() {}\n  all() { this.step(); }\n}\n',
  'a function that a table holds': 'function step() {}\nexport const TABLE = { step };\n',
  'functions that call each other': 'function a() { b(); }\nexport function b() { a(); }\n',
  'a field with the name of a function': 'function step() {}\nexport const all = (x: X) => x.step;\n',
  'a function that only a type names': 'export type T = ReturnType<typeof other>;\nfunction other() {}\n',
  'an attribute with the name of a function': 'const title = () => 1;\nexport const A = () => <b title="x" />;\n',
  'a function with overloads':
    'function step(a: string): void;\nfunction step(a: any) {}\nexport function all() { step(1); }\n',
  'a getter and its setter':
    'export class A {\n  private get at() { return 1; }\n  private set at(x) {}\n  all() { this.at = 2; }\n}\n',
};
for (const [what, source] of Object.entries(LEFT))
  test(`the linter leaves ${what}`, () => assert.deepEqual(said(source, 'src/x.tsx'), []));

test('a constant that is needed while the file loads stays above what needs it', () =>
  assert.deepEqual(said('const step = () => 1;\nconst ONE = all();\nexport function all() { return step(); }\n'), []));

const AT_ONCE: Record<string, string> = {
  'a static field': 'const step = () => 1;\nexport class A { static one = step(); }\n',
  'a static field that the class makes by itself':
    'const step = () => 1;\nexport class A { static one = this.make(); static make() { return step(); } }\n',
  'the name that it gives a method': 'const step = () => "k";\nexport class A { [step()]() {} }\n',
  'what the class extends': 'const step = () => B;\nexport class A extends step() {}\n',
};
for (const [what, source] of Object.entries(AT_ONCE))
  test(`an arrow function stays above ${what}`, () => assert.deepEqual(said(source), []));

test('an arrow function moves no further than below the class, above what makes one', () =>
  assert.equal(
    inOrder('const step = () => 1;\n\nclass A {\n  one = step();\n}\n\nexport const a = new A();\n'),
    'class A {\n  one = step();\n}\n\nconst step = () => 1;\n\nexport const a = new A();\n',
  ));

test('in tests, a set-up may come before what uses it', () =>
  assert.deepEqual(said(FOUND['a function above its only caller'], 'unit/src/x.test.ts'), []));

test('a step moves below its caller with the comment on it', () =>
  assert.equal(
    inOrder('/** One. */\nfunction step() {}\n\n/** All. */\nexport function all() {\n  step();\n}\n'),
    '/** All. */\nexport function all() {\n  step();\n}\n\n/** One. */\nfunction step() {}\n',
  ));

test('steps come in the order in which they are called', () =>
  assert.equal(
    inOrder('function b() {}\n\nfunction a() {}\n\nexport function all() {\n  a();\n  b();\n}\n'),
    'export function all() {\n  a();\n  b();\n}\n\nfunction a() {}\n\nfunction b() {}\n',
  ));

test('the steps of a step follow it', () =>
  assert.equal(
    inOrder('function inner() {}\n\nfunction step() {\n  inner();\n}\n\nexport function all() {\n  step();\n}\n'),
    'export function all() {\n  step();\n}\n\nfunction step() {\n  inner();\n}\n\nfunction inner() {}\n',
  ));

test('a private method moves within its class', () =>
  assert.equal(
    inOrder('class A {\n  private step() {}\n\n  all() {\n    this.step();\n  }\n}\n'),
    'class A {\n  all() {\n    this.step();\n  }\n\n  private step() {}\n}\n',
  ));

const ALL = 'export function all() {\n  step();\n}\n';

test('the constants and types that only the step uses move along with it', () =>
  assert.equal(
    inOrder(`/** How many. */\nconst MOST = 3;\ntype Many = number;\nfunction step(n: Many = MOST) {}\n\n${ALL}`),
    `${ALL}\n/** How many. */\nconst MOST = 3;\ntype Many = number;\nfunction step(n: Many = MOST) {}\n`,
  ));

test('a constant that others use too stays', () =>
  assert.equal(
    inOrder(`const MOST = 3;\n\nfunction step() {\n  f(MOST);\n}\n\n${ALL}\nexport const TWICE = 2 * MOST;\n`),
    `const MOST = 3;\n\n${ALL}\nfunction step() {\n  f(MOST);\n}\n\nexport const TWICE = 2 * MOST;\n`,
  ));

test('a constant stays for another that uses it, whatever its name', () => {
  const source = `const $most = 3;\nfunction step() {\n  f($most);\n}\n\nexport const TWICE = 2 * $most;\n\n${ALL}`;
  assert.ok(inOrder(source).startsWith('const $most = 3;'), inOrder(source));
});

test('a constant stays if the file calls its step while it loads', () => {
  const source = `const MOST = 3;\n\nfunction step() {\n  f(MOST);\n}\n\nall();\n\n${ALL}`;
  assert.equal(inOrder(source), `const MOST = 3;\n\nall();\n\n${ALL}\nfunction step() {\n  f(MOST);\n}\n`);
});

test('a comment moves as a whole, also with a blank line in it', () =>
  assert.equal(
    inOrder(`/*\n * About it.\n\n   More.\n */\nfunction step() {}\n\n${ALL}`),
    `${ALL}\n/*\n * About it.\n\n   More.\n */\nfunction step() {}\n`,
  ));

const SHARED_LINES: Record<string, string> = {
  'a step on the line of its caller': 'function step() {} export function all() { step(); }\n',
  'a step on the line of another': `function step() {} function other() {}\n${ALL}`,
  'a step before a comment of several lines': `function step() {} /* about\n it */\n${ALL}`,
  'a method before the brace of its class': 'class A {\n  private step() {}\n  all() { this.step(); } }\n',
};
for (const [what, source] of Object.entries(SHARED_LINES))
  test(`--fix leaves ${what} to you`, () => assert.equal(inOrder(source), source));

test('a heading stays where it is', () =>
  assert.equal(
    inOrder('// ---- Steps ----\nfunction step() {}\n\nexport function all() {\n  step();\n}\n'),
    '// ---- Steps ----\n\nexport function all() {\n  step();\n}\n\nfunction step() {}\n',
  ));

test('a step may stay above its caller for a reason', () => {
  const source =
    '// lint-ok callers-first: it says what the file is about\nfunction step() {}\n\nexport function all() {\n  step();\n}\n';
  assert.deepEqual([said(source), inOrder(source)], [[], source]);
});
