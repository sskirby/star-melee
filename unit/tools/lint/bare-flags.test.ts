// Where the linter finds a bare true, false or null among other arguments (tools/lint/bare-flags.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lint } from '../../../tools/lint/lint.ts';

/** What is said of the bare flags in a file, by default one of src/. */
const said = (source: string, file = 'src/x.ts') =>
  lint(file, source, new Map())
    .filter((f) => f.rule === 'bare-flag')
    .map((f) => f.message);

const FOUND: Record<string, string> = {
  'true among the arguments of a function': 'split(a, true);',
  'false first': 'split(false, a);',
  'null among them': 'split(a, null);',
  'one handed to a method of this': 'this.set(a, true);',
  'one handed to a method of something else': 'game.toast(text, true);',
  'one handed to a function of another file': "import { split } from './split.ts';\nsplit(a, true);",
  'one handed to a class of ours': 'new Planet(a, true);',
  'one handed to the class it extends': 'class Moon extends Planet { constructor() { super(a, true); } }',
};
for (const [what, source] of Object.entries(FOUND))
  test(`the linter finds ${what}`, () => assert.equal(said(source).length, 1));

const LET_BE: Record<string, string> = {
  'a flag that is the only argument': 'show(true);',
  'a flag with a name': 'split(a, { canSplit: true });',
  'a number or a text': "split(a, 1, 'true');",
  'a method of the browser': "addEventListener('blur', f); window.addEventListener('blur', f, true);",
  'a method of an element or a drawing': "el.classList.toggle('a', true); ctx.arc(x, y, r, a, b, true);",
  'a function called with another this': 'draw.call(null, a); draw.bind(null, a);',
  'a function of a library': "import { split } from 'splitter';\nsplit(a, true);",
  'a class of the browser': 'new Response(null, { status: 204 });',
  'a class of a library': "import * as THREE from 'three';\nnew THREE.TubeGeometry(curve, 8, 1, 8, false);",
  'a function without a name': '(() => 1)(a, true); steps[0](a, true);',
};
for (const [what, source] of Object.entries(LET_BE))
  test(`the linter lets be ${what}`, () => assert.deepEqual(said(source), []));

test('the linter says which function it is, and how to write it', () =>
  assert.equal(
    said('split(a, false);')[0],
    'say what this false means to split: give it an option with a name, { like: false }, or write two functions',
  ));

test('the linter finds each of several in one call', () => assert.equal(said('split(a, true, null);').length, 2));

test('the linter leaves a bare flag in a test alone', () =>
  assert.deepEqual(said('split(a, true);', 'unit/src/x.test.ts'), []));
