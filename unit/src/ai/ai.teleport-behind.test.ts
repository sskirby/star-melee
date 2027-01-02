// How the computer pilot teleports in behind an enemy.
import {
  both,
  checkRow,
  decide,
  enemyAt,
  enemyDrifting,
  enemyFacing,
  energy,
  rowName,
  scene,
  think,
  type Scene,
} from './ai.set-up.ts';
import { byId, withAbility } from '../sim/arena.ts';
import { ability } from '../../support/helpers.ts';
import { test } from 'node:test';
import { BEHIND_ROWS, enemyTurning } from './teleport-behind.set-up.ts';
import assert from 'node:assert/strict';

/** A Fold Navigator starting to teleport toward an enemy at rest dead ahead, which has turned its nose to our left. */
function teleporting() {
  const at = scene(byId('fold_navigator'));
  both(enemyAt(800), enemyFacing(60), energy(5))(at); // too little energy to teleport again
  at.s.spool = { ab: ability(at.s.cfg, 'secondary', 'teleport'), t: 0.5 };
  return at;
}

/** The same with the enemy flying off the way it faces. */
function teleportingAfterAFlyer() {
  const at = teleporting();
  Object.assign(at.t, { vx: 60, vy: 100 });
  return at;
}

/** The same, already flying faster that way than the enemy. */
function teleportingFasterThanAFlyer() {
  const at = teleportingAfterAFlyer();
  Object.assign(at.s, { vx: 90, vy: 150 });
  return at;
}

const turnsAndBurns = (at: Scene) => [think(at).left, think(at).thrust];

for (const row of BEHIND_ROWS) test(rowName(row), () => checkRow(row));

const navigator = byId('fold_navigator'),
  landsFarBack = withAbility('fold_navigator', 'secondary', { behindDistance: 500 });

test('the pilot teleports in with a teleport that lands far back', () => {
  assert.equal(decide(enemyAt(1000), landsFarBack).secondary, true);
});

test('the pilot does not teleport in with a teleport that lands far back where it would be left behind', () => {
  assert.equal(decide(both(enemyAt(1000), enemyDrifting(400)), landsFarBack).secondary, false);
});

test('the pilot does not teleport in from about as far as it would land, as it would teleport again at once', () => {
  assert.equal(decide(enemyAt(600), landsFarBack).secondary, false);
});

for (const preferredRange of [0, 100]) {
  test(`the pilot teleports in with a ship that fights from ${preferredRange} away`, () => {
    const closeIn = { ...navigator, ai: { ...navigator.ai, preferredRange } };
    assert.equal(decide(enemyAt(1000), closeIn).secondary, true);
  });
}

test('before its teleport spools up, the pilot flies straight at the enemy', () => {
  const at = teleporting();
  at.s.spool = null;
  assert.deepEqual(turnsAndBurns(at), [false, true]);
});

// Flying toward it would end in its back.
test('while its teleport spools up, the pilot turns the way an enemy at rest faces, without burning', () => {
  assert.deepEqual(turnsAndBurns(teleporting()), [true, false]);
});

test('while its teleport spools up, the pilot catches up with an enemy the way that one flies', () => {
  assert.deepEqual(turnsAndBurns(teleportingAfterAFlyer()), [true, true]);
});

test('while its teleport spools up, the pilot stops burning once faster than the enemy', () => {
  const at = teleportingFasterThanAFlyer();
  assert.equal(think(at).thrust, false);
});

test('while its teleport spools up, the pilot turns right after an enemy that faces that way', () => {
  const at = teleportingFasterThanAFlyer();
  enemyFacing(-60)(at);
  assert.equal(think(at).right, true);
});

test('while its teleport spools up, the pilot turns the way the enemy is turning', () => {
  const at = teleportingFasterThanAFlyer();
  both(enemyFacing(0), enemyTurning('left'))(at);
  assert.equal(think(at).left, true);
});

test('the pilot starts to line up in the same thought as it teleports', () => {
  const at = scene(byId('fold_navigator'));
  both(enemyAt(800, 20), enemyFacing(-50))(at); // the enemy itself is to our left
  const { secondary, left, right } = think(at);
  assert.deepEqual({ secondary, left, right }, { secondary: true, left: false, right: true });
});
