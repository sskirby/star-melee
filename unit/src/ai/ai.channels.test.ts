// When the computer pilot holds a held ability.
import { test } from 'node:test';
import { CHANNEL_ROWS } from './channels.set-up.ts';
import {
  both,
  checkRow,
  decide,
  enemyAt,
  enemyRising,
  facing,
  rowName,
  scene,
  think,
  type Setup,
} from './ai.set-up.ts';
import { byId, duel } from '../sim/arena.ts';
import assert from 'node:assert/strict';
import { fromDegrees } from '../../../src/maths/angles.ts';
import { AIPilot } from '../../../src/ai/ai.ts';

for (const row of CHANNEL_ROWS) test(rowName(row), () => checkRow(row));

test('with a web as the primary and a burning beam as the secondary, the computer lets go of the web to burn', () => {
  const web = byId('stasis_warden').secondary,
    burn = byId('zealot_lantern').secondary;
  const keys = (setup: Setup, primary = web, secondary = burn) => {
    const { primary: p, secondary: q } = decide(setup, { ...byId('zealot_lantern'), primary, secondary });
    return [p, q];
  };
  assert.deepEqual(keys(enemyAt(300)), [false, true]);
  assert.deepEqual(keys(enemyAt(300, 40)), [true, false], 'the web, with the enemy out of its sights');
  assert.deepEqual(keys(enemyAt(300), burn, web), [true, true], 'the other way round, the primary burns anyway');
});

test('a ship with a held burn and a storm aims the burn at an enemy in its reach', () => {
  const at = scene({ ...byId('zealot_lantern'), primary: byId('psion_arbiter').secondary });
  both(enemyAt(300), enemyRising(200), facing(12))(at);
  assert.equal(think(at).right, true);
});

test('the computer pilot webs or pulls in the enemy itself, wherever its decoy is', () => {
  const holds = (id: string, decoyAt: number, shipAt: number) => {
    const at = scene(byId(id), 'red_marlin');
    const { w, s, t } = at;
    t.energy = 24;
    w.useAbility(t, 'secondary');
    assert.equal(w.drones.length, 1);
    w.arena.placeFrom(w.drones[0], s, fromDegrees(90), decoyAt);
    enemyAt(shipAt)(at);
    return think(at).secondary;
  };
  assert.equal(holds('stasis_warden', 700, 550), true, 'in range, its decoy not');
  assert.equal(holds('stasis_warden', 300, 650), false, 'out of range, its decoy not');
  assert.equal(holds('dominion_wedge', 300, 600), true, 'far enough to pull in, its decoy not');
  assert.equal(holds('dominion_wedge', 500, 1200), false, 'out of range, its decoy not');
});

test('the AI reels an enemy in with a tractor only from beyond the range it likes to fight at', () => {
  const holds = (gap: number) => {
    const { w, s, t } = duel('dominion_wedge', 'iron_swarm');
    s.y = t.y = 1100; // too far from the planet to be falling
    t.x = s.x + gap;
    return new AIPilot(w, s).update().secondary;
  };
  const preferred = byId('dominion_wedge').ai!.preferredRange!;
  assert.equal(holds(preferred + 150), true, 'beyond it');
  assert.equal(holds(preferred - 100), false, 'inside it');
});
