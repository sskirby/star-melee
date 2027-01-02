// What a received message may say, by what this page knows of the run (src/online/received-checks.ts). Junk of every kind: received-checks.property.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CoopRun } from '../../../src/gauntlet/coop.ts';
import { limitsOf } from '../../../src/online/received-checks.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';
import { byId } from '../sim/arena.ts';

const SMALL = byId('iron_swarm'),
  LARGE = byId('bastion_carrier');

test('an enemy may have as much crew left as the largest ship that its seat can still get', () => {
  const start = {
    seats: [
      { ship: SMALL, side: OURS },
      { ship: SMALL, side: THEIRS },
    ],
    teamFleets: [[SMALL], [SMALL, LARGE]],
  };
  const [ours, theirs] = limitsOf({ start } as unknown as CoopRun);
  assert.deepEqual([ours.crewMax, theirs.crewMax], [SMALL.crew, LARGE.crew]);
});
