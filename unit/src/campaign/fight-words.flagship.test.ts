// What the player reads over the final fight (src/campaign/fight-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdText } from '../../../src/campaign/fight-words.ts';
import { damage } from '../../../src/sim/encounters/damage.ts';
import { facing } from '../sim/turn/flagship.set-up.ts';

test("the words over the fight don't speak of a shield once the escort is beaten", () => {
  const { w, e } = facing({ escort: true });
  damage(w, e, 1000);
  assert.equal(holdText(w), 'Shield down: shoot it apart', 'before the flagship takes notice');
});
