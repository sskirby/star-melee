// Crew that is out in drones when a fight ends (src/fight-setup/teams.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resultOf } from '../../../src/fight-setup/teams.ts';
import { boardersOffAWreck } from '../sim/drone/drone.set-up.ts';

test('boarders on their way home already count as left', () => {
  const { w, s } = boardersOffAWreck();
  assert.equal(resultOf(w).crew[0], s.cfg.crew);
});
