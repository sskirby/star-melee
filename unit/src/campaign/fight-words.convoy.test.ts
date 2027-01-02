// What the player reads of the fight against a convoy (src/campaign/fight-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fightHeadline, holdText } from '../../../src/campaign/fight-words.ts';
import { outOfShips, until } from '../sim/arena.ts';
import { fight, stop } from '../sim/missions/convoy.set-up.ts';
import { convoyOver, LOST, WON } from './fight-result.set-up.ts';
import { there } from './convoy.set-up.ts';
import { OURS } from '../../../src/sim/world/sides.ts';

test('the text over the fight counts the transports, until it is over', () => {
  const w = fight();
  assert.equal(holdText(w), '3 transports to stop');
  until(w, () => w.transports.length > 0);
  stop(w);
  assert.equal(holdText(w), '2 to stop, 1 stopped');
  until(w, () => w.convoys[0].away === 1, 120);
  assert.equal(holdText(w), '1 to stop, 1 stopped, 1 got away');
  until(w, () => w.decided, 120);
  assert.equal(holdText(w), '');
});

test('once none of ours is left, nothing is said of the transports any more', () => {
  const w = fight();
  outOfShips(w, ...w.ships.filter((s) => s.side === OURS));
  until(w, () => w.endTimer !== null);
  assert.equal(holdText(w), '');
});

test('the result of a convoy that was stopped says how many ships are left', () => {
  const c = there();
  assert.deepEqual(fightHeadline(c, { ...WON, task: convoyOver(3) }), {
    title: 'Convoy stopped',
    sub: `${c.state.fleet.length} ships left.`,
  });
});

test('the result of a convoy that got away says how many ships are left', () => {
  const c = there();
  assert.deepEqual(fightHeadline(c, { ...LOST, task: convoyOver(0) }), {
    title: 'The convoy got away',
    sub: `${c.state.fleet.length} ships left.`,
  });
});
