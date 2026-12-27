// The tool that finds changes no test would notice (tools/untested.ts): what it breaks, by which tests, and what it says.
// The breaking itself is StrykerJS's, which CI doesn't install.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedLines, inRounds, summary, testsAbout, together, unnoticedPlaces, type Report } from '../tools/untested.ts';

/** A diff of one file, with these headers of hunks. */
const diffOf = (file: string, ...hunks: string[]) => [`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`, ...hunks].join('\n');

test('the lines that a branch adds or changes are found in each file', () => {
  const diff = [diffOf('src/ai.ts', '@@ -3 +3 @@ function aim() {', '-old', '+new', '@@ -10,0 +11,3 @@', '+a', '+b', '+c'), diffOf('src/sim.ts', '@@ -1,2 +1 @@', '+x')].join('\n');
  assert.deepEqual([...changedLines(diff)], [['src/ai.ts', [[3, 3], [11, 13]]], ['src/sim.ts', [[1, 1]]]]);
});

test('lines that are only taken out leave nothing to break', () => {
  assert.deepEqual([...changedLines(diffOf('src/ai.ts', '@@ -5,2 +4,0 @@', '-a', '-b'))], [['src/ai.ts', []]]);
});

test('a line of code that looks like the name of a file is not taken for one', () => {
  assert.deepEqual([...changedLines(diffOf('src/ai.ts', '@@ -1 +1 @@', '+++ b/src/fake.ts')).keys()], ['src/ai.ts']);
});

const TESTS = new Map([
  ['test/claw.test.ts', 'import { clawsCatch } from \'../src/sim/claw.ts\';'],
  ['test/mines.test.ts', 'import { World } from \'../src/sim.ts\';'],
]);

test('the tests about a file are those that import it', () => {
  assert.deepEqual(testsAbout('src/sim.ts', TESTS), ['test/mines.test.ts']);
});

test('a test named after a file is about it, though it imports others', () => {
  assert.deepEqual(testsAbout('src/sim/mines.ts', TESTS), ['test/mines.test.ts']);
});

test('what many tests import makes none of them a test about it', () => {
  const many = new Map(Array.from({ length: 30 }, (_, i) => [`test/${i}.test.ts`, 'import { World } from \'../src/sim.ts\';']));
  assert.deepEqual(testsAbout('src/sim.ts', many), []);
});

test('quick tests come first, then those that take longer', () => {
  assert.deepEqual(inRounds(new Map([['slow', 8], ['quick', 1], ['quick too', 2]])).rounds, [['quick', 'quick too'], ['slow']]);
});

test('tests that take very long are left out, and said to be', () => {
  assert.deepEqual(inRounds(new Map([['quick', 1], ['for ever', 60]])), { rounds: [['quick']], tooSlow: ['for ever'] });
});

test('tests that were asked for are run however long they take', () => {
  assert.deepEqual(inRounds(new Map([['for ever', 60]]), Infinity), { rounds: [['for ever']], tooSlow: [] });
});

const SOURCE = 'const a = 1;\nif (a > 0 && b) go();\n';
/** A break of the condition in SOURCE that ended like this. */
const broken = (status: string, replacement = 'true') => ({ status, replacement, mutatorName: 'ConditionalExpression', location: { start: { line: 2, column: 5 }, end: { line: 2, column: 10 } } });
const said = (...mutants: Report['files'][string]['mutants']) => summary({ files: { 'src/a.ts': { source: SOURCE, mutants } } });

test('a break that no test noticed is shown with its line, and what became of the code', () => {
  assert.equal(said(broken('Survived')), 'src/a.ts:2  a > 0  ->  true\n1 breaks tried, 1 that no test noticed');
});

test('a break in code that no test runs says so', () => {
  assert.ok(said(broken('NoCoverage')).startsWith('src/a.ts:2  a > 0  ->  true  (these tests never run it)\n'));
});

test('a break that a test noticed, or that hung it, is only counted', () => {
  assert.equal(said(broken('Killed'), broken('Timeout')), '2 breaks tried, 0 that no test noticed');
});

test('a break that was left out is not counted as tried', () => {
  assert.equal(said(broken('Ignored')), '0 breaks tried, 0 that no test noticed');
});

test('code over several lines is shown on one', () => {
  const over = { ...broken('Survived', '{}'), location: { start: { line: 1, column: 7 }, end: { line: 2, column: 4 } } };
  assert.ok(said(over).startsWith('src/a.ts:1  a = 1; if  ->  {}\n'));
});

/** A report on SOURCE with these breaks. */
const reported = (...mutants: Report['files'][string]['mutants']): Report => ({ files: { 'src/a.ts': { source: SOURCE, mutants } } });

test('only the places that no test noticed are tried again', () => {
  const elsewhere = { ...broken('Survived'), location: { start: { line: 1, column: 11 }, end: { line: 1, column: 12 } } };
  assert.deepEqual(unnoticedPlaces(reported(broken('Killed'), broken('Ignored'), elsewhere)), ['src/a.ts:1:10-1:11']);
});

test('two breaks of one place are tried again as one', () => {
  assert.deepEqual(unnoticedPlaces(reported(broken('Survived', 'true'), broken('Survived', 'false'))), ['src/a.ts:2:4-2:9']);
});

test('a break that other tests notice after all is not listed', () => {
  assert.equal(summary(together(reported(broken('Survived')), reported(broken('Killed')))), '1 breaks tried, 0 that no test noticed');
});

test('a break stays noticed, whatever other tests make of its place', () => {
  assert.equal(summary(together(reported(broken('Killed')), reported(broken('Survived')))), '1 breaks tried, 0 that no test noticed');
});

test('a break is told from another of the same place', () => {
  assert.ok(summary(together(reported(broken('Survived', 'true')), reported(broken('Killed', 'false')))).endsWith('1 breaks tried, 1 that no test noticed'));
});

test('what the first tests never run, and others run without noticing, is not said to be never run', () => {
  assert.ok(!summary(together(reported(broken('NoCoverage')), reported(broken('Survived')))).includes('never run'));
});
