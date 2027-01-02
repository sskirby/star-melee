import test from 'node:test';
import assert from 'node:assert/strict';
import { PLAYER_1 } from '../../../src/config/players.ts';
import { OnlineMatch } from '../../../src/online/online-match.ts';
import type { StartInfo } from '../../../src/online/protocol.ts';
import '../../support/chance.ts';
import '../../support/no-network.ts';

/** A match between two that has just begun. */
const begun = (): OnlineMatch =>
  new OnlineMatch({ seed: 7 } as StartInfo, { flies: PLAYER_1, results: [], samePlayers: true });

test('there is nothing to send to spectators before the first tick is played', () => {
  assert.equal(begun().takeFeed(), null);
});

test('the inputs that spectators are sent start at the first tick they have yet to get', () => {
  const match = begun();
  match.addToFeed(4, [1, 2]);
  match.addToFeed(5, [3, 4]);
  assert.deepEqual(match.takeFeed(), { type: 'feed', t: 4, b: [1, 2, 3, 4] });
});

test('spectators are sent the same inputs only once', () => {
  const match = begun();
  match.addToFeed(4, [1, 2]);
  match.takeFeed();
  match.addToFeed(5, [3, 4]);
  assert.deepEqual(match.takeFeed(), { type: 'feed', t: 5, b: [3, 4] });
});

test('another fight of a match leaves out what was not sent of the one before', () => {
  const match = begun();
  match.addToFeed(4, [1, 2]);
  match.startFeed();
  assert.equal(match.takeFeed(), null);
});
