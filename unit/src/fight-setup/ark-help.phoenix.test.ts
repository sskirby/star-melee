// The ark's guns, and ships that come back once (src/fight-setup/ark-help.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shipsDown } from '../../../src/fight-setup/ark-help.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { byId, run } from '../sim/arena.ts';
import { battle, lose } from '../sim/gates/phoenix.set-up.ts';

const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');
const untilNext = (w: Fight) => run(w, w.game.match.gate.waitSeconds + 0.1);

test('guns that avenge lost ships avenge it once, though it is back', () => {
  const w = battle();
  lose(w);
  assert.equal(shipsDown(w), 1);
  untilNext(w);
  assert.equal(shipsDown(w), 1);
});

test('they avenge it once, also with a partner in the battle', () => {
  const w = battle([A, C, B], 2);
  lose(w);
  assert.equal(shipsDown(w), 1);
});
