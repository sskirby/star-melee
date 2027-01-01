// The program in an author's answer (pilots/authors/entries.ts).
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { program } from '../authors.ts';
import { codeIn } from '../../../pilots/authors/entries.ts';

const WHOLE = 'function think() { 1 }';
const block = (code: string, fence = '```') => `${fence}js\n${code}\n${fence}`;

for (const [what, answer, cut, code] of [
  [
    "the last block that makes a think, past ones that don't",
    `${block(WHOLE)}\nIn short:\n${block('// in think()\nturn = 1;')}\n${block('start -> think -> orders')}`,
    null,
    WHOLE,
  ],
  [
    'a block that is set in, as in a list',
    `1. Here:\n   ${block(`${WHOLE}\n  let a;`).replaceAll('\n', '\n   ')}`,
    null,
    `${WHOLE}\n  let a;`,
  ],
  ['a block fenced with tildes', block(WHOLE, '~~~'), null, WHOLE],
  [
    'a block with a fence inside a comment',
    block(`${WHOLE}\n\`\`\`js in a comment`),
    null,
    `${WHOLE}\n\`\`\`js in a comment`,
  ],
  ['a block that is never closed', `\`\`\`js\n${WHOLE}`, null, WHOLE],
  [
    'nothing, if the answer was cut off in its last block',
    `${block('const think = 1')}\n\`\`\`js\n${WHOLE}`,
    'length',
    null,
  ],
  ['the whole block before an answer was cut off', `${block(WHOLE)}\nAnd now`, 'length', WHOLE],
  ['nothing of an answer that was refused', block(WHOLE), 'refused', null],
  [
    'the second of two programs',
    `${program('function think() { 1 }')} or ${program('function think() { 2 }')}`,
    null,
    'function think() { 2 }',
  ],
  ['nothing, if there is no block', 'No.', null, null],
] as const)
  test(`the program of an answer is ${what}`, () => assert.equal(codeIn(answer, cut ?? undefined), code));
