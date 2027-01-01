// The flagship's parts in the highlights of a fight (src/replay/highlights.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FightLog } from '../../../src/replay/highlights.ts';
import { byId, run } from '../sim/arena.ts';
import { quiet, facing } from '../sim/flagship.set-up.ts';

test('a part destroyed by a ram is the doing of the ship that rammed it', () => {
  const { w, s, b, part } = facing({ mine: byId('basilica_dreadnought'), change: { crewPerPart: 999 } }),
    nose = part('nose'),
    log = new FightLog(w);
  quiet(w);
  b.invuln = 0;
  nose.hp = 1;
  run(w, 0.1, [{ secondary: true }]);
  Object.assign(s, { x: nose.x + nose.r + s.r + 5, y: nose.y, vx: -600, vy: 0 });
  run(w, 0.1);
  log.look(1);
  assert.equal(log.losses.find((l) => l.id === b.id)?.killer?.id, s.id);
});
