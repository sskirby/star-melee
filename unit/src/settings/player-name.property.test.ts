// What is left of a name (src/settings/player-name.ts), whatever another browser sends as one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { cleanName, MAX_NAME } from '../../../src/settings/player-name.ts';
import { check } from '../../support/property.ts';

test('whatever is sent as a name, what is left fits, stays as it is when checked again, and has nothing unseen in it', () => {
  const odd = fc.constantFrom(
    '\u200b',
    '\u202e',
    '\u0301',
    '\u0308',
    ' ',
    '\u00a0',
    '\u2028',
    '\ufeff',
    '\u3164',
    '\ud83d',
    '\ude80',
    '🚀',
    'e',
    'ㅎ',
    '\u1100',
    '\u1161',
    '\u0e33',
    '\u0344',
    '\u200d',
    '\u200c',
    '\ufe0f',
    '👩',
    '🏽',
    '🇨',
    'ක',
    '\u0dca',
    '1',
    '\u20e3',
  );
  return check(
    fc.oneof(
      fc.string({ unit: 'binary', maxLength: 60 }),
      fc
        .array(fc.oneof(odd, fc.string({ unit: 'grapheme', maxLength: 2 })), { maxLength: 60 })
        .map((parts) => parts.join('')),
    ),
    (text) => {
      const name = cleanName(text);
      assert.equal(cleanName(name), name, 'again');
      assert.ok([...name].length <= MAX_NAME);
      assert.doesNotMatch(
        name,
        /^\s|\s$|\s\s|[^\S ]|\p{Cc}|[^\P{Cf}\u200c\u200d]|\p{Cs}|\p{Co}|\p{M}{5}|\u200c$|\u200d$/u,
      );
    },
    { runs: 2000 },
  );
});
