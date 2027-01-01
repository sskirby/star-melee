// What the player reads over the final fight (src/campaign/fight-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdText, overHeadline } from '../../../src/campaign/fight-words.ts';
import { lose, run } from '../sim/arena.ts';
import { damage } from '../../../src/sim/encounters/damage.ts';
import { facing } from '../sim/turn/flagship.set-up.ts';

test("the words over the fight don't speak of a shield once the escort is beaten", () => {
  const { w, e } = facing({ escort: true });
  damage(w, e, 1000);
  assert.equal(holdText(w), 'Shield down: shoot it apart', 'before the flagship takes notice');
});

test('once ours are lost, nothing more is said of the flagship', () => {
  const { w } = facing({ escort: true });
  lose(w, 0);
  run(w, 0.1);
  assert.ok(w.endTimer !== null);
  assert.equal(holdText(w), '');
});

test('the result of a campaign that is won says that the flagship is beaten', () => {
  assert.deepEqual(overHeadline('won'), { title: 'The galaxy is free!', sub: 'The flagship is beaten.' });
});
