// When the computer pilot uses a field around its ship.
import { Fight } from '../../../src/sim/fight.ts';
import { type Ship } from '../../../src/sim/world/world.ts';
import { checkRow, exact, rowName } from './ai.set-up.ts';
import { byId } from '../sim/arena.ts';
import { fromDegrees } from '../../../src/maths/angles.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { test } from 'node:test';
import { AREA_ROWS } from './areas.set-up.ts';
import assert from 'node:assert/strict';

/** Whether a computer Hex Bloom uses its field with two enemies inside it, the first nearer. */
function shutsDown(nearer: (enemy: Ship) => void, further: (enemy: Ship) => void = () => {}): boolean {
  const w = new Fight(exact, [byId('hex_bloom'), byId('dominion_wedge'), byId('dominion_wedge')], { seed: 2 }),
    [s, near, far] = w.ships;
  w.arena.placeFrom(near, s, fromDegrees(0), 200);
  w.arena.placeFrom(far, s, fromDegrees(90), 300);
  nearer(near);
  further(far);
  return new AIPilot(w, s).think().secondary;
}

const shutDown = (enemy: Ship) => {
  enemy.status.shutdown = 1;
};

const shielded = (enemy: Ship) => {
  enemy.shield = 9;
};

for (const row of AREA_ROWS) test(rowName(row), () => checkRow(row));

test('a computer Hex Bloom shuts down a free enemy in its field, though a nearer one is shut down already', () => {
  assert.deepEqual([shutsDown(shutDown), shutsDown(shutDown, shutDown)], [true, false]);
});

test('a computer Hex Bloom shuts down a free enemy in its field, though a nearer one has its shield up', () => {
  assert.equal(shutsDown(shielded), true);
});

test('a computer Hex Bloom keeps its field when the only enemy in it that is not shut down has its shield up', () => {
  assert.equal(shutsDown(shutDown, shielded), false);
});
