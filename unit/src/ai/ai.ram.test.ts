// How the computer pilot rams.
import {
  both,
  decide,
  drifting,
  enemyAt,
  enemyDrifting,
  enemyRising,
  enemyShield,
  energy,
  facing,
  rockInTheWay,
  scene,
  tearAt,
  think,
  type Scene,
  type Setup,
} from './ai.set-up.ts';
import { ability } from '../../support/helpers.ts';
import { byId } from '../sim/arena.ts';
import { fromDegrees } from '../../../src/maths/angles.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';

/** The Dreadnought's charge is on. */
function ramming({ s }: Scene): void {
  s.buff = { ab: ability(s.cfg, 'secondary', 'buff'), t: 2 };
}

/** An enemy, and why the charge of a Dreadnought that faces right wouldn't hurt it. */
const OUT_OF_REACH: [string, Setup][] = [
  ['flies off faster than it can charge', both(enemyAt(400), enemyDrifting(300))],
  ['would only be nudged, as it flies off nearly as fast', both(enemyAt(130), enemyDrifting(200))],
  ['is behind it, so that the charge runs out on the turn', enemyAt(400, 180)],
  ['has time to turn away', enemyAt(530)],
];

/** The Dreadnought faces a Red Marlin this far off, and its guns are for the decoy to its left. */
function besideDecoy(distance: number): Scene {
  const at = scene(byId('basilica_dreadnought'), 'red_marlin'),
    { w, s, t } = at;
  enemyAt(distance)(at);
  w.useAbility(t, 'secondary');
  w.arena.placeFrom(w.drones[0], s, fromDegrees(90), 250);
  assert.equal(w.aimTargetOf(s), w.drones[0]);
  return at;
}

test('the computer goes on steering a ram into a ship whose shield has come up', () => {
  const at = scene(byId('basilica_dreadnought'));
  both(enemyAt(400), enemyShield(5), ramming)(at);
  assert.equal(think(at).thrust, true);
});

for (const [what, enemy] of OUT_OF_REACH) {
  test(`the computer Basilica Dreadnought doesn't ram an enemy that ${what}`, () => {
    assert.equal(decide(enemy, byId('basilica_dreadnought')).secondary, false);
  });
}

test("the computer Basilica Dreadnought doesn't ram an enemy when the central body is in the way", () => {
  // It flies past the central body (of radius 90) without falling into it, its prow on an enemy beyond.
  const pastIt: Setup = ({ s, t }) => {
    Object.assign(s, { x: 0, y: 365, vx: 150, vy: 53, angle: fromDegrees(-128) });
    Object.assign(t, { x: 290, y: 33 });
  };
  const at = scene(byId('basilica_dreadnought'));
  pastIt(at);
  assert.equal(think(at).secondary, false);
  at.w.centralBody.r = 1;
  assert.equal(think(at).secondary, true, 'were it not so big');
});

test('the computer Basilica Dreadnought starts a ram at the enemy itself, not at its decoy', () => {
  const { left, right, thrust, secondary } = think(besideDecoy(400));
  assert.deepEqual([left, right, thrust, secondary], [false, false, true, true]);
});

test('the computer Basilica Dreadnought keeps its prow on the enemy through a ram, not on its decoy', () => {
  const at = besideDecoy(400);
  ramming(at);
  const { left, right, thrust } = think(at);
  assert.deepEqual([left, right, thrust], [false, false, true]);
});

test('the computer Basilica Dreadnought does not ram an enemy too far off, though its decoy is near', () => {
  assert.equal(think(besideDecoy(530)).secondary, false);
});

test('the computer Basilica Dreadnought rams an enemy that gets away too fast but for the tear that it is in', () => {
  const fleeing = both(enemyAt(400, 30), enemyRising(250));
  const torn: Setup = ({ w, s, t }) => tearAt(w, s, t);
  assert.equal(decide(fleeing, byId('basilica_dreadnought')).secondary, false);
  assert.equal(decide(both(fleeing, torn), byId('basilica_dreadnought')).secondary, true);
});

test('the computer Basilica Dreadnought starts no ram while it dodges a rock', () => {
  assert.equal(decide(both(enemyAt(400), rockInTheWay(100)), byId('basilica_dreadnought')).secondary, false);
});

test('the computer Basilica Dreadnought rams further round while a power-up makes it turn faster', () => {
  const quick: Setup = ({ s }) => {
    s.boost = { what: { name: 'Quick helm', color: '#ffffff', weight: 1, turnMultiplier: 4 }, t: 9, duration: 9 };
  };
  assert.equal(decide(enemyAt(300, 80), byId('basilica_dreadnought')).secondary, false);
  assert.equal(decide(both(enemyAt(300, 80), quick), byId('basilica_dreadnought')).secondary, true);
});

test('the computer Basilica Dreadnought leads by the speed of its charge from the thought that starts it', () => {
  // At the speed it has before, it would lead by 52 degrees, at that of the charge by 32.
  const { left, right, secondary } = decide(
    both(enemyAt(400), enemyRising(150), facing(42)),
    byId('basilica_dreadnought'),
  );
  assert.deepEqual([left, right, secondary], [false, true, true]);
});

test('the computer Basilica Dreadnought rams an enemy that it drifts back to, as its engine waits for the turn', () => {
  const back = decide(both(enemyAt(200, 160), drifting(-190)), byId('basilica_dreadnought'));
  assert.deepEqual([back.thrust, back.secondary], [false, true]);
});

test('the computer Basilica Dreadnought rams with the fall of its enemy in mind', () => {
  // Beside the central body, where it is below the ship and falls away from the charge.
  const low: Setup = ({ s }) => {
    s.y = 700;
  };
  assert.equal(decide(both(low, enemyAt(350, -50)), byId('basilica_dreadnought')).secondary, false);
  assert.equal(decide(enemyAt(350, -50), byId('basilica_dreadnought')).secondary, true, 'far from it');
  const floating: Setup = ({ s, t }) => {
    t.buff = { ab: { ...ability(s.cfg, 'secondary', 'buff'), ignoreGravity: true }, t: 2 };
  };
  const { secondary } = decide(both(low, enemyAt(350, -50), floating), byId('basilica_dreadnought'));
  assert.equal(secondary, true, 'an enemy that gravity does not pull');
});

test('the computer Basilica Dreadnought steers a ram ahead of an enemy that flies across', () => {
  const { left, thrust } = decide(both(enemyAt(400), enemyRising(150), ramming), byId('basilica_dreadnought'));
  assert.deepEqual([left, thrust], [true, true]);
});

test('the computer Basilica Dreadnought turns to an enemy beside it in the thought that starts the ram', () => {
  const { left, thrust, secondary } = decide(enemyAt(400, 45), byId('basilica_dreadnought'));
  assert.deepEqual([left, thrust, secondary], [true, true, true]);
});

test('the computer pilot points its prow, not its guns, at an enemy it is about to ram', () => {
  const ram = decide(enemyAt(400, 45), byId('basilica_dreadnought'));
  assert.deepEqual([ram.left, ram.right], [true, false], 'swings its prow round');
  // Without the energy to ram it brings the nearer gun deck to bear instead, the other way round.
  const broadside = decide(both(enemyAt(400, 45), energy(5)), byId('basilica_dreadnought'));
  assert.deepEqual([broadside.left, broadside.right], [false, true]);
});
