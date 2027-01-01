// The running score over rematches (src/match/tally.ts).
import '../../support/chance.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkTally,
  forThese,
  matchesIn,
  NO_TALLY,
  packTally,
  unpackTally,
  withResult,
  type Tally,
} from '../../../src/match/tally.ts';

/** The score once matches between these were won by the `winners` (their places, or -1 for a draw), after the matches `from`. */
const played = (winners: number[], who: string[], from: Tally = NO_TALLY) =>
  winners.reduce(withResult, forThese(from, who));

test('each match counts for its winner, or as a draw', () => {
  const tally = played([0, 1, 0, -1], ['a', 'b']);
  assert.deepEqual([tally.wins, tally.draws, matchesIn(tally)], [[2, 1], 1, 4]);
});

test('there is a score for each of four players', () => {
  assert.deepEqual(played([3, 1, 3, 0], ['a', 'b', 'c', 'd']).wins, [1, 1, 0, 2]);
});

test('before any match nothing is counted', () => {
  assert.equal(matchesIn(NO_TALLY), 0);
});

test('the count goes on as long as the same ones play', () => {
  const before = played([0, 0, -1], ['a', 'b']);
  assert.deepEqual(forThese(before, ['a', 'b']), before);
});

test('those who play on in other places take their wins along', () => {
  const before = played([0, 0, 2, -1], ['a', 'b', 'c']);
  assert.deepEqual(forThese(before, ['c', 'a', 'b']), { wins: [1, 2, 0], draws: 1, who: ['c', 'a', 'b'] });
});

test('computers, who have one name, keep their wins in their order', () => {
  const before = played([1, 2, 2], ['a', 'computer', 'computer']);
  assert.deepEqual(forThese(before, ['computer', 'a', 'computer']).wins, [1, 0, 2]);
});

for (const [what, who] of [
  ['someone else is there', ['a', 'c']],
  ['a second one of the same name is there in place of another', ['a', 'a']],
  ['one more is there', ['a', 'b', 'c']],
  ['one is gone', ['a']],
] as [string, string[]][]) {
  test(`the count starts again once a match begins and ${what}`, () => {
    const before = played([0, 0, -1], ['a', 'b']);
    assert.deepEqual(forThese(before, who), { wins: who.map(() => 0), draws: 0, who });
    assert.equal(
      matchesIn(forThese(forThese(before, who), ['a', 'b'])),
      0,
      'for good, though nobody finished that match',
    );
  });
}

test('a tally sent online arrives as it was', () => {
  const who = ['a', 'b', 'c'],
    tally = played([0, 1, 1, -1, 2], who);
  assert.deepEqual(unpackTally(JSON.parse(JSON.stringify(packTally(tally))), who), tally);
});

test('nonsense sent online is not taken for a tally', () => {
  for (const odd of [undefined, null, 'x', [], [1, 2], [1, 2, 3, 4], [1, -1, 0], [1, 0.5, 0], [1, '1', 0]])
    assert.equal(unpackTally(odd, ['a', 'b']), null, JSON.stringify(odd));
});

test('a tally kept over a reload is read back as it was', () => {
  const tally = played([0, 1, -1], ['a', 'b']);
  assert.deepEqual(checkTally(JSON.parse(JSON.stringify(tally))), tally);
});

test('nonsense that was kept for a tally is none', () => {
  for (const odd of [
    undefined,
    null,
    'x',
    {},
    { wins: [1], draws: 0, who: [] },
    { wins: [1], draws: 0, who: [5] },
    { wins: [-1], draws: 0, who: ['a'] },
  ])
    assert.equal(checkTally(odd), NO_TALLY, JSON.stringify(odd));
});
