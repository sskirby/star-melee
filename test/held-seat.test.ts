// The seat kept for a lost guest (src/held-seat.ts) by itself. What becomes of the match: test/online-lost-guest.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HeldSeat } from '../src/held-seat.ts';

const SHUT = 'Ann lost the connection, and nobody can join with your room code any more.';

test('the last second is on screen until the guest is given up on, never none', () => {
  const seat = new HeldSeat({ goneFor: '', seconds: 0, shutOut: false, kept: true });
  assert.equal(seat.secondsLeft, 1);
});

for (const [what, kept, says] of [['a kept seat is open again', true, ''], ['a seat that could not be kept stays closed', false, SHUT]] as const) {
  test(`${what} once the room code works again`, () => {
    const seat = new HeldSeat({ goneFor: '', seconds: 60, shutOut: true, kept });
    seat.codeWorks(true);
    assert.equal(seat.noWayBack('Ann'), says);
  });
}
