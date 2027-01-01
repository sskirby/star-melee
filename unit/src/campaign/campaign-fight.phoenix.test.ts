// What the campaign makes of ships that come back once (src/campaign/campaign-fight.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crewLeft, flewIn } from '../../../src/campaign/campaign-fight.ts';
import { byId } from '../sim/arena.ts';
import { fight, lose, back } from '../sim/gates/phoenix.set-up.ts';

const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');
const HALF = Math.ceil(A.crew / 2);

test('a ship that was still on its way back when the fight ended is not lost', () => {
  const w = fight();
  lose(w);
  assert.deepEqual(crewLeft(w, 0), [HALF, C.crew, C.crew]);
});

test('while one is on its way back, the others count with the crew that they have', () => {
  const w = fight([A, C, B], 2),
    wing = w.ships.findIndex((s, i) => i && !s.side);
  w.ships[wing].crew = 1;
  lose(w);
  assert.deepEqual(crewLeft(w, 0), [HALF, 1, B.crew]);
});

test('a ship that came back counts once', () => {
  const w = back();
  assert.deepEqual([flewIn(w, 0), crewLeft(w, 0)], [1, [HALF, C.crew, C.crew]]);
});
