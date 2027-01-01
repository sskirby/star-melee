// The config editor's helpers, as round trips: what one takes apart, putting back together gives again.
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { check } from '../../support/property.ts';
import { diffPatch, mergePatch } from '../../../src/config/merge-patch.ts';
import { applyTweak, tweakFor } from '../../../src/config/tweaks.ts';
import { diffHunks, revertHunk } from '../../../src/editor/linediff.ts';
import { jsonPathAt } from '../../../src/editor/jsonpath.ts';
import type { Json } from '../../../src/config/types.ts';

/** Any JSON but null, which the editor refuses (findNull). Few keys, so that two objects often share some. */
const objectOf = (value: fc.Arbitrary<Json>, maxKeys: number) =>
  fc.dictionary(fc.constantFrom('a', 'b', 'c', 'd', 'type'), value, { maxKeys, noNullPrototype: true });
const { json } = fc.letrec<{ json: Json }>((tie) => ({
  json: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    fc.integer(),
    fc.string(),
    fc.boolean(),
    fc.array(tie('json'), { maxLength: 3 }),
    objectOf(tie('json'), 4),
  ),
}));

test('tweaks: a file with its saved tweak applied is the file as edited, and only a change needs a tweak', () => {
  const file = objectOf(json, 5);
  // An edit of a field or so, or a different file altogether.
  const edits = fc.oneof(
    fc.tuple(file, objectOf(json, 1)).map(([base, edit]) => [base, { ...base, ...edit }]),
    fc.tuple(file, file),
  );
  return check(
    edits,
    ([base, edited]) => {
      const was = structuredClone(base);
      const patch = diffPatch(base, edited);
      assert.deepEqual(patch === undefined ? base : mergePatch(base, patch), edited);
      if (patch !== undefined)
        assert.notEqual(JSON.stringify(base), JSON.stringify(edited), 'a tweak that changes nothing');
      assert.deepEqual(base, was, 'the original was changed');
    },
    { runs: 1000 },
  );
});

test('ship list: with its saved tweak it is the list as edited, and ships the game gets later are in it', () => {
  const path = 'config/ships/index.json',
    list = fc.uniqueArray(fc.constantFrom(...'abcdefgh'), { maxLength: 8 });
  return check(
    fc.tuple(list, list, list),
    ([shipped, edited, later]) => {
      const tweak = tweakFor(path, { ships: shipped }, { ships: edited });
      if (!tweak) return assert.deepEqual(edited, shipped);
      assert.deepEqual(applyTweak(path, { ships: shipped }, tweak), { ships: edited });
      const { ships } = applyTweak(path, { ships: later }, tweak) as { ships: string[] };
      for (const id of later) assert.equal(ships.includes(id), edited.includes(id) || !shipped.includes(id), id);
    },
    { runs: 1000 },
  );
});

/**
 * As the editor's restore arrows do it: one change put back at a time, comparing again after each. (That can find
 * another change: CodeMirror's comparison is not always the shortest. Each time, more of the text from the top is as
 * it was.)
 */
function assertRestoredOneAtATime(before: string, after: string): void {
  let text = after;
  for (let left = before.split('\n').length + after.split('\n').length; text !== before; left--) {
    assert.ok(left > 0, `still ${JSON.stringify(text)} after that many`);
    text = revertHunk(text, diffHunks(before, text)[0]);
  }
}

test('change markers: putting back every change gives the original', () => {
  const text = fc.array(fc.constantFrom('a', 'b', 'c', '', '}'), { maxLength: 12 }).map((lines) => lines.join('\n'));
  return check(
    fc.tuple(text, text),
    ([before, after]) => {
      const hunks = diffHunks(before, after);
      assert.equal(hunks.reduceRight(revertHunk, after), before, 'all at once, from the last');
      assertRestoredOneAtATime(before, after);
    },
    { runs: 2000 },
  );
});

/** The file as text, and where each of its keys and plain values begins in it, with the path there. */
function printed(file: Json, space: string) {
  let out = '';
  const spots: { at: number; path: (string | number)[] }[] = [];
  const list = (open: string, close: string, items: (() => void)[]) => {
    out += open + space;
    items.forEach((item, i) => {
      if (i) out += ',' + space;
      item();
    });
    out += space + close;
  };
  const print = (v: Json, path: (string | number)[]): void => {
    if (Array.isArray(v))
      return list(
        '[',
        ']',
        v.map((x, i) => () => print(x, [...path, i])),
      );
    if (typeof v === 'object')
      return list(
        '{',
        '}',
        Object.entries(v as Record<string, Json>).map(([k, x]) => () => {
          spots.push({ at: out.length + 1, path: [...path, k] });
          out += JSON.stringify(k) + space + ':' + space;
          print(x, [...path, k]);
        }),
      );
    spots.push({ at: out.length + (typeof v === 'string' ? 1 : 0), path });
    out += JSON.stringify(v);
  };
  print(file, []);
  return { out, spots };
}

test('field under the cursor: at any key or value, the path is where that is in the file', () => {
  // Letters, and characters that JSON can only write as an escape.
  const letter = fc.oneof(
    fc.string({ minLength: 1, maxLength: 1 }),
    fc.constantFrom('"', '\\', '\n', '\t', '\u0001', '\ud800'),
  );
  const file = fc.dictionary(fc.string({ unit: letter, maxLength: 4 }), json, {
    minKeys: 1,
    maxKeys: 4,
    noNullPrototype: true,
  });
  return check(
    fc.tuple(file, fc.constantFrom('', ' ', '\n  ')),
    ([value, space]) => {
      const { out, spots } = printed(value, space);
      for (const { at, path } of spots) assert.deepEqual(jsonPathAt(out, at), path, `at ${at} of ${out}`);
    },
    { runs: 1000 },
  );
});

test('field under the cursor: half-typed text, however broken, still gets an answer', () => {
  const broken = fc.string({ unit: fc.constantFrom('{', '}', '[', ']', '"', ':', ',', '\\', 'a', ' ') });
  return check(fc.tuple(broken, fc.nat(20)), ([text, at]) => assert.ok(Array.isArray(jsonPathAt(text, at))), {
    runs: 2000,
  });
});
