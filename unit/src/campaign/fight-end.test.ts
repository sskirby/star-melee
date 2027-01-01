// How a fight of the campaign ended, read off its world (src/campaign/fight-end.ts). The crew that is left: campaign.fights.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fightEndOf, isTaskDone, type TaskEnd } from '../../../src/campaign/fight-end.ts';
import type { Fight } from '../../../src/sim/fight.ts';
import { duel, lose, playOut, unhurt, until } from '../sim/arena.ts';
import * as convoy from '../sim/missions/convoy.set-up.ts';
import { heldOut } from '../sim/missions/hold-out.set-up.ts';
import * as tug from '../sim/missions/tug.set-up.ts';
import * as ward from '../sim/missions/ward.set-up.ts';
import { fight as withWayOut, fightLeft, oneAway } from '../sim/gates/way-out.set-up.ts';

/** A duel that is played out without the ships in these seats. */
function without(...seats: number[]): Fight {
  const { w } = duel('iron_swarm', 'chrome_raider');
  unhurt(w.ships);
  lose(w, ...seats);
  playOut(w);
  return w;
}

for (const [who, lost] of [
  ['us', [1]],
  ['them', [0]],
  ['nobody', [0, 1]],
] as const) {
  test(`with ships ${lost.join(' and ')} lost, the winner is ${who}`, () => {
    const { winner, task } = fightEndOf(without(...lost));
    assert.deepEqual([winner, task], [who, { kind: 'none' }]);
  });
}

test('ours lasted once the time is up', () => {
  assert.deepEqual(fightEndOf(heldOut()).task, { kind: 'lasted' });
});

test('a convoy is over once every transport is stopped', () => {
  const w = convoy.firstIn(1);
  convoy.stop(w);
  until(w, () => w.held);
  assert.deepEqual(fightEndOf(w).task, { kind: 'convoy', stopped: 1, over: true });
});

test('a convoy is not over while transports are still under way', () => {
  const w = convoy.firstIn(3);
  convoy.stop(w);
  assert.deepEqual(fightEndOf(w).task, { kind: 'convoy', stopped: 1, over: false });
});

for (const [towedBy, to] of [
  [0, 'us'],
  [1, 'them'],
  [-1, 'nobody'],
] as const) {
  test(`a wreck towed by ${towedBy} went to ${to}`, () => {
    const w = tug.fight();
    Object.assign(w, { towedBy, held: true });
    assert.deepEqual(fightEndOf(w).task, { kind: 'wreck', to });
  });
}

test('a tug of war that is decided by who is left says nothing of the wreck', () => {
  assert.deepEqual(fightEndOf(tug.fight()).task, { kind: 'none' });
});

test('a ship to protect that is still there when ours are lost is neither safe nor destroyed', () => {
  assert.deepEqual(fightEndOf(ward.fight()).task, { kind: 'none' });
});

test('ours got away once one of them flew out', () => {
  assert.equal(fightEndOf(oneAway().w).gotAway, true);
});

test('ours did not get away while all are still there', () => {
  assert.equal(fightEndOf(withWayOut()).gotAway, false);
});

test('ships that were sent off once the task was done have not got away', () => {
  const w = Object.assign(fightLeft(), { held: true });
  assert.equal(fightEndOf(w).gotAway, false);
});

const DONE: readonly (readonly [TaskEnd, boolean])[] = [
  [{ kind: 'none' }, false],
  [{ kind: 'lasted' }, true],
  [{ kind: 'convoy', stopped: 1, over: true }, true],
  [{ kind: 'convoy', stopped: 1, over: false }, false],
  [{ kind: 'convoy', stopped: 0, over: true }, false],
  [{ kind: 'wreck', to: 'us' }, true],
  [{ kind: 'wreck', to: 'them' }, false],
  [{ kind: 'wreck', to: 'nobody' }, false],
  [{ kind: 'ward', safe: true }, true],
  [{ kind: 'ward', safe: false }, false],
];
for (const [task, isDone] of DONE) {
  test(`${JSON.stringify(task)} ${isDone ? 'is' : 'is not'} what ours had to do`, () => {
    assert.equal(isTaskDone(task), isDone);
  });
}
