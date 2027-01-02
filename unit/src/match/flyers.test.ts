import test from 'node:test';
import assert from 'node:assert/strict';
import { PLAYER_1, playerNumber } from '../../../src/config/players.ts';
import type { PlayerPick } from '../../../src/melee/player-pick.ts';
import { flyerInWords, flyerLabel, flyerName, type Flyers, playerOf } from '../../../src/match/flyers.ts';
import { shipNumber } from '../../../src/sim/world/seats.ts';
import '../../support/chance.ts';
import '../../support/no-network.ts';

const [FIRST, SECOND, THIRD] = [0, 1, 2].map(shipNumber);

type Flow = Parameters<typeof flyerName>[0];

/** A fight between two that the first flies from this screen, with this otherwise. */
const fight = (names: string[], more: object = {}): Flow =>
  ({
    flyers: { controllers: [], names, crowd: null },
    you: shipNumber(0),
    online: null,
    practice: { on: false },
    playerAt: playerNumber,
    ...more,
  }) as unknown as Flow;

const practising = fight(['', ''], { practice: { on: true } });

test('this player is You by name, and a number over their panel', () => {
  const g = fight(['Ann', 'Bo']);
  assert.deepEqual([flyerName(g, FIRST, 'long'), flyerLabel(g, FIRST, 'long')], ['You', 'Player 1']);
});

test('somebody else goes by their name', () => {
  const g = fight(['Ann', 'Bo']);
  assert.deepEqual(
    [flyerName(g, SECOND, 'short'), flyerLabel(g, SECOND, 'short'), flyerInWords(g, SECOND)],
    ['Bo', 'Bo', 'Bo'],
  );
});

test('somebody else without a name has a number, as long as there is room for', () => {
  const g = fight(['', '']);
  assert.deepEqual([flyerName(g, SECOND, 'short'), flyerLabel(g, SECOND, 'long')], ['P2', 'Player 2']);
});

test('on the practice range there are you and the target', () => {
  assert.deepEqual([flyerLabel(practising, FIRST, 'short'), flyerName(practising, SECOND, 'long')], ['You', 'Target']);
});

test('in a sentence, the only other one is the computer, or online your opponent', () => {
  assert.equal(flyerInWords(fight(['', '']), SECOND), 'The computer');
  assert.equal(flyerInWords(fight(['', ''], { online: {} }), SECOND), 'Your opponent');
});

test('in a sentence about a crowd, or about two at one keyboard, those without a name have numbers', () => {
  const crowd: PlayerPick[] = [];
  assert.equal(flyerInWords(fight(['', ''], { flyers: { controllers: [], names: [], crowd } }), SECOND), 'Player 2');
  assert.equal(flyerInWords(fight(['', ''], { you: null }), FIRST), 'Player 1');
});

test('a player who took over another ship keeps their number there', () => {
  const flyers: Flyers = {
    controllers: [{ target: true }, { target: true }, { human: PLAYER_1 }],
    names: ['Wing 1', '', ''],
    crowd: [],
  };
  const g = fight([], { flyers, you: null, playerAt: (i: Parameters<typeof playerOf>[1]) => playerOf(flyers, i) });
  assert.deepEqual([flyerName(g, THIRD, 'long'), flyerLabel(g, THIRD, 'short')], ['Player 1', 'P1']);
});
