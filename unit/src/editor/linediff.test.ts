import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffHunks, revertHunk } from '../../../src/editor/linediff.ts';

const lines = (...l: string[]) => l.join('\n');

test('no changes, no marks', () => {
  assert.deepEqual(diffHunks(lines('a', 'b'), lines('a', 'b')), []);
});

test('a changed line remembers what it replaced', () => {
  assert.deepEqual(
    diffHunks(lines('{', '  "crew": 10,', '  "mass": 6', '}'), lines('{', '  "crew": 30,', '  "mass": 6', '}')),
    [{ start: 1, end: 2, old: ['  "crew": 10,'] }],
  );
});

test('added and removed lines', () => {
  assert.deepEqual(diffHunks(lines('a', 'b', 'c', 'd'), lines('a', 'c', 'd', 'e')), [
    { start: 1, end: 1, old: ['b'] },
    { start: 3, end: 4, old: [] },
  ]);
});

test('removing the last lines marks the end', () => {
  assert.deepEqual(diffHunks(lines('a', 'b', 'c'), lines('a')), [{ start: 1, end: 1, old: ['b', 'c'] }]);
});

test('everything is new when there was no default', () => {
  assert.deepEqual(diffHunks('', lines('{', '}')), [{ start: 0, end: 2, old: [''] }]);
});

{
  const before = lines('{', '  "a": 1,', '  "b": 2,', '  "c": 3,', '  "d": 4,', '  "e": 5', '}');
  const after = lines('{', '  "a": 10,', '  "b": 20,', '  "c": 3,', '  "e": 5,', '  "f": 6', '}');

  test('hunks group neighbouring changes', () => {
    assert.deepEqual(
      diffHunks(before, after).map((h) => [h.start, h.end, h.old.length]),
      [
        [1, 3, 2],
        [4, 6, 2],
      ],
    );
  });

  test('reverting a hunk leaves the others', () => {
    // Put a and b back, keep the rest.
    const once = revertHunk(after, diffHunks(before, after)[0]);
    assert.equal(once, lines('{', '  "a": 1,', '  "b": 2,', '  "c": 3,', '  "e": 5,', '  "f": 6', '}'));
    // Then the other change: back to the default exactly.
    assert.equal(revertHunk(once, diffHunks(before, once)[0]), before);
  });
}

test('a pure removal is a hunk of its own', () => {
  const before = lines('a', 'b', 'c'),
    after = lines('a', 'c'),
    [h] = diffHunks(before, after);
  assert.deepEqual(h, { start: 1, end: 1, old: ['b'] });
  assert.equal(revertHunk(after, h), before);
});

test('a deleted block of lines is one hunk, even where lines around it look like lines in it', () => {
  const before = lines(
    '{',
    '  "physics": {',
    '    "timestep": 1,',
    '    "gravity": 2',
    '  },',
    '  "arena": {',
    '    "width": 3,',
    '    "height": 4',
    '  },',
    '  "camera": 5',
    '}',
  );
  const after = lines('{', '  "physics": {', '  },', '  "camera": 5', '}');
  assert.equal(diffHunks(before, after).length, 1);
});

test('a change that is none is not listed', () => {
  // (CodeMirror finds an empty one between these.)
  const before = lines('b', 'b', 'a', 'a'),
    after = lines('a', 'a', 'd');
  for (const h of diffHunks(before, after)) assert.ok(h.start < h.end || h.old.length, JSON.stringify(h));
});
