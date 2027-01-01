// Which sounds the search box of the sound board finds (src/pages/tools/sound-search.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isFound } from '../../../../src/pages/tools/sound-search.ts';

const ARK_MOVE = ['arkMove', "The ark moves on a campaign's map.", 'moved'];

const SEARCHES: [what: string, search: string, found: boolean][] = [
  ['nothing', '', true],
  ['only spaces', '  ', true],
  ['a part of its name', 'arkm', true],
  ['a word of when it plays', 'campaign', true],
  ['its event', 'moved', true],
  ['words of it in another order', 'map ark', true],
  ['capital letters', 'CAMPAIGN', true],
  ['a space after the word', 'map ', true],
  ['a word that it has and one that it has not', 'ark shield', false],
];

for (const [what, search, found] of SEARCHES)
  test(`a search for ${what} ${found ? 'finds' : 'does not find'} the sound`, () => {
    assert.equal(isFound(search, ARK_MOVE), found);
  });
