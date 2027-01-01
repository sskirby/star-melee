// The flagship's parts in the highlights of a fight (src/replay/highlights.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FightLog } from '../../../src/replay/highlights.ts';
import { byId, put, run } from '../sim/arena.ts';
import type { Part, Ship } from '../../../src/sim/world/entities.ts';
import { quiet, facing } from '../sim/turn/flagship.set-up.ts';

/** Right ahead of this part, and flying back into it. */
const aboutToRam = (s: Ship, part: Part) => put(s, part.x + part.r + s.r + 5, part.y, { vx: -600 });

test('a part destroyed by a ram is the doing of the ship that rammed it', () => {
  const { w, s, b, part } = facing({ mine: byId('basilica_dreadnought'), change: { crewPerPart: 999 } }),
    nose = part('nose'),
    log = new FightLog(w);
  quiet(w);
  b.invuln = 0;
  nose.hp = 1;
  run(w, 0.1, [{ secondary: true }]);
  aboutToRam(s, nose);
  run(w, 0.1);
  log.look(1);
  assert.equal(log.losses.find((l) => l.id === b.id)?.killer?.id, s.id);
});
