// Who is ready for the fight to begin, by what they pressed in its countdown (src/match/ready-keys.ts).
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReadyKeys } from '../../../src/match/ready-keys.ts';
import { packInput } from '../../../src/replay/packed-input.ts';
import type { Input } from '../../../src/config/types.ts';
import { shipNumber } from '../../../src/sim/world/seats.ts';

const none: Input = { thrust: false, left: false, right: false, primary: false, secondary: false };
/** In a countdown that began with no key held. */
function countingDown(...ships: number[]): ReadyKeys {
  const keys = new ReadyKeys();
  for (const ship of ships) keys.note(shipNumber(ship), 0);
  return keys;
}
const key = (name: keyof Input) => packInput({ ...none, [name]: true });

for (const fly of ['thrust', 'left', 'right'] as const)
  for (const fire of ['primary', 'secondary'] as const)
    test(`${fly} and ${fire} make a player ready`, () => {
      const keys = countingDown(0);
      keys.note(shipNumber(0), key(fly));
      assert.equal(keys.isReady(shipNumber(0)), false);
      keys.note(shipNumber(0), key(fire));
      assert.equal(keys.isReady(shipNumber(0)), true);
    });

test('it says which keys a player has pressed, also once they have let go', () => {
  const keys = countingDown(1);
  keys.note(shipNumber(1), key('left'));
  keys.note(shipNumber(1), 0);
  assert.deepEqual([keys.pressedFor(shipNumber(0)), keys.pressedFor(shipNumber(1))], [none, { ...none, left: true }]);
});

test('keys held since before the countdown count only once they are pressed again', () => {
  const keys = new ReadyKeys(),
    both = key('thrust') | key('primary');
  keys.note(shipNumber(0), both);
  keys.note(shipNumber(0), both);
  assert.equal(keys.isReady(shipNumber(0)), false);
  keys.note(shipNumber(0), 0);
  keys.note(shipNumber(0), both);
  assert.equal(keys.isReady(shipNumber(0)), true);
});

test('all are ready only once each of them is', () => {
  const keys = countingDown(0, 1);
  keys.note(shipNumber(0), key('thrust') | key('primary'));
  assert.deepEqual([keys.areReady([shipNumber(0)]), keys.areReady([shipNumber(0), shipNumber(1)])], [true, false]);
});

test('where nobody flies, nobody is ready', () => {
  assert.equal(new ReadyKeys().areReady([]), false);
});

test('nobody is ready as the next countdown starts', () => {
  const keys = countingDown(0);
  keys.note(shipNumber(0), key('thrust') | key('primary'));
  keys.startAfresh();
  assert.equal(keys.isReady(shipNumber(0)), false);
});
