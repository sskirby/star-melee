// When computer pilots use their abilities (src/ai/). What each decides, one row per decision, is in the tables of the set-up
// files here, each run by the test file of its subject.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { ABILITY_TYPES } from '../../../src/config/abilities/index.ts';
import { duel, ships } from '../sim/arena.ts';
import { GUN_ROWS } from './guns.set-up.ts';
import { NOVA_ROWS } from './nova.set-up.ts';
import { HELD_SHOT_ROWS } from './held-shots.set-up.ts';
import { BEAM_ROWS } from './beams.set-up.ts';
import { CHANNEL_ROWS } from './channels.set-up.ts';
import { SHIELD_ROWS } from './shields.set-up.ts';
import { ESCAPE_ROWS } from './escapes.set-up.ts';
import { FOLD_ROWS } from './fold.set-up.ts';
import { LAUNCH_ROWS } from './launches.set-up.ts';
import { BOOST_ROWS } from './boosts.set-up.ts';
import { AREA_ROWS } from './areas.set-up.ts';
import { SHIELDED_ROWS } from './shielded.set-up.ts';
import { LIGHTNING_ROWS } from './lightning.set-up.ts';

/** Every decision that has a row. */
const ROWS = [
  ...GUN_ROWS,
  ...NOVA_ROWS,
  ...HELD_SHOT_ROWS,
  ...BEAM_ROWS,
  ...CHANNEL_ROWS,
  ...SHIELD_ROWS,
  ...ESCAPE_ROWS,
  ...FOLD_ROWS,
  ...LAUNCH_ROWS,
  ...BOOST_ROWS,
  ...AREA_ROWS,
  ...SHIELDED_ROWS,
  ...LIGHTNING_ROWS,
];

test('the computer pilot drives a ram on from the moment it starts, before another is ready', () => {
  const { w, s, t } = duel('basilica_dreadnought', 'iron_swarm');
  s.y = t.y = 1100; // too far from the planet to be burning away from that
  w.step([{ secondary: true }]);
  assert.ok(s.buff && s.cd.secondary > 0);
  assert.equal(new AIPilot(w, s).update().thrust, true);
});

test("every type of ability, and every ship's special one, has a row in a table of decisions", () => {
  assert.deepEqual(
    ABILITY_TYPES.filter((type) => !ROWS.some((r) => r.type === type)),
    [],
  );
  const tested = new Set(
    ROWS.filter((r) => r.slot === 'secondary').map((r) => (typeof r.ship === 'string' ? r.ship : r.ship.id)),
  );
  // These share every line of their decision with another in the tables: a plain or homing shot.
  const sameAsAnother = ['formic_breaker', 'torch_corvette'];
  assert.deepEqual(
    ships
      .map((s) => s.id)
      .filter((id) => !tested.has(id))
      .sort(),
    sameAsAnother,
  );
});
