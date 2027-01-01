// A ship that came over in the highlights of a fight (src/replay/highlights.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FightLog } from '../../../src/replay/highlights.ts';
import { battle } from '../sim/gates/turncoat.set-up.ts';
import { turned } from '../fight-setup/turncoat.set-up.ts';

test('it is not told as a lost ship when the fight is shown again', () => {
  const w = battle(),
    log = new FightLog(w);
  turned(w);
  log.look(1);
  assert.deepEqual(log.losses, []);
});
