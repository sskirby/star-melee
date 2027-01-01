// Rules for the GLSL written in src/ that no compiler or screenshot would catch.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const SRC = new URL('../../../../src/', import.meta.url);

/** Where `source` squares with `pow(x, 2.0)`: the line numbers. */
function powSquares(source: string): number[] {
  const lines: number[] = [];
  for (const m of source.matchAll(/(?<![.\w])pow\(/g)) {
    // (not Math.pow)
    let depth = 1,
      comma = 0,
      i = m.index + m[0].length;
    for (; depth && i < source.length; i++) {
      if (source[i] === '(') depth++;
      else if (source[i] === ')') depth--;
      else if (source[i] === ',' && depth === 1) comma = i;
    }
    if (/^\s*2(\.0*)?\s*$/.test(source.slice(comma + 1, i - 1)))
      lines.push(source.slice(0, m.index).split('\n').length);
  }
  return lines;
}

test('no shader squares with pow, which GLSL leaves undefined below 0', () => {
  assert.deepEqual(powSquares('a = exp(-pow((r - f(x, y)) / w, 2.0));\nb = Math.pow(c, 2);\nd = pow(e, 2.5);'), [1]);
  const found = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f))
    .flatMap((f) => powSquares(readFileSync(new URL(f, SRC), 'utf8')).map((line) => `src/${f}:${line}`));
  assert.deepEqual(found, [], 'use sq (src/render/fx/glsl.ts)');
});

// `dot` of two unit vectors can round to just over 1, and the hull looks raise the fresnel term to a power.
test('no shader lets a fresnel term fall below 0', () => {
  const source = readFileSync(new URL('render/fx/shaders.ts', SRC), 'utf8');
  const terms = [...source.matchAll(/float f = (.*?);/g)].map((m) => m[1]).filter((term) => term.includes('dot('));
  assert.equal(terms.length, 2);
  for (const term of terms) assert.match(term, /^max\(0\.0, /);
});

// (`th` and `a` are what the shaders call an angle from atan.)
test('no shader takes smooth noise straight from an angle, which leaves a seam where the angle starts again', () => {
  const straight = /\bfbm\(vec2\((?:th|a|swirl)\b/;
  assert.match('fbm(vec2(th * 6.0, time))', straight);
  const found = readdirSync(new URL('render/fx/', SRC)).filter((f) =>
    straight.test(readFileSync(new URL(`render/fx/${f}`, SRC), 'utf8')),
  );
  assert.deepEqual(found, [], 'use fbmRound (src/render/fx/glsl.ts)');
});
