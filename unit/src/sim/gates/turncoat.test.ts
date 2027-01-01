// An enemy ship that came over (src/sim/gates/turncoat.ts). How it goes over, and what it does then: unit/src/fight-setup/ark-help.turncoat.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fightColors } from '../../../../src/sim/world/sides.ts';
import { battle } from './turncoat.set-up.ts';
/** The seat that is kept for the one that comes over, after two of the ark's and two of the enemy's. */
const TURNED = 4;

test("it has the colour of those who are not of the ark's fleet", () => {
  const w = battle();
  assert.equal(fightColors(w)[TURNED], w.game.render.rebelColor);
});
