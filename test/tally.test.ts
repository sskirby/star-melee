// The running score over rematches (src/tally.ts).
import './chance.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { forSeats, matchesIn, NO_TALLY, packTally, unpackTally, withResult, type Tally } from '../src/tally.ts';

const played = (winners: number[], humans: [boolean, boolean], from: Tally = NO_TALLY) => winners.reduce(withResult, forSeats(from, humans));

test('each match counts for its winner, or as a draw', () => {
  const tally = played([0, 1, 0, -1], [true, false]);
  assert.deepEqual([tally.wins, tally.draws, matchesIn(tally)], [[2, 1], 1, 4]);
  assert.equal(matchesIn(NO_TALLY), 0);
});

test('the count starts again once a match begins with a human where the computer was, or the other way round', () => {
  const before = played([0, 0, -1], [true, false]);
  assert.equal(forSeats(before, [true, false]), before);
  for (const humans of [[true, true], [false, false], [false, true]] as [boolean, boolean][]) {
    assert.equal(matchesIn(forSeats(before, humans)), 0);
    assert.equal(matchesIn(forSeats(forSeats(before, humans), [true, false])), 0, 'for good, though nobody finished that match');
    assert.deepEqual(played([1, 1], humans, before).wins, [0, 2], 'and goes on from there');
  }
});

test('a tally sent online arrives as it was, and nonsense is not taken for one', () => {
  const tally = played([0, 1, 1, -1], [true, true]);
  assert.deepEqual(unpackTally(JSON.parse(JSON.stringify(packTally(tally)))), tally);
  for (const odd of [undefined, null, 'x', [], [1, 2], [1, 2, 3, 4], [1, -1, 0], [1, 0.5, 0], [1, '1', 0]]) assert.equal(unpackTally(odd), null);
});
