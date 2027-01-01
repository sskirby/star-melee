// How the computer pilot folds in behind an enemy.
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
import { FOLD_ROWS, enemyTurning } from './fold.set-up.ts';
import assert from 'node:assert/strict';

/** A Fold Navigator starting to fold toward an enemy at rest dead ahead, which has turned its nose to our left. */
function folding() {
  const at = scene(byId('fold_navigator'));
  both(enemyAt(800), enemyFacing(60), energy(5))(at); // too little energy to fold again
  at.s.spool = { ab: ability(at.s.cfg, 'secondary', 'teleport'), t: 0.5 };
  return at;
}

/** The same with the enemy flying off the way it faces. */
function foldingAfterAFlyer() {
  const at = folding();
  Object.assign(at.t, { vx: 60, vy: 100 });
  return at;
}

/** The same, already flying faster that way than the enemy. */
function foldingFasterThanAFlyer() {
  const at = foldingAfterAFlyer();
  Object.assign(at.s, { vx: 90, vy: 150 });
  return at;
}

const turnsAndBurns = (at: Scene) => [think(at).left, think(at).thrust];

for (const row of FOLD_ROWS) test(rowName(row), () => checkRow(row));

const navigator = byId('fold_navigator'),
  landsFarBack = withAbility('fold_navigator', 'secondary', { behindDistance: 500 });

test('the pilot folds in with a jump that lands far back', () => {
  assert.equal(decide(enemyAt(1000), landsFarBack).secondary, true);
});

test('the pilot does not fold in with a jump that lands far back where it would be left behind', () => {
  assert.equal(decide(both(enemyAt(1000), enemyDrifting(400)), landsFarBack).secondary, false);
});

test('the pilot does not fold in from about as far as it would land, as it would fold again at once', () => {
  assert.equal(decide(enemyAt(600), landsFarBack).secondary, false);
});

for (const preferredRange of [0, 100]) {
  test(`the pilot folds in with a ship that fights from ${preferredRange} away`, () => {
    const closeIn = { ...navigator, ai: { ...navigator.ai, preferredRange } };
    assert.equal(decide(enemyAt(1000), closeIn).secondary, true);
  });
}

test('before its fold spools up, the pilot flies straight at the enemy', () => {
  const at = folding();
  at.s.spool = null;
  assert.deepEqual(turnsAndBurns(at), [false, true]);
});

// Flying toward it would end in its back.
test('while its fold spools up, the pilot turns the way an enemy at rest faces, without burning', () => {
  assert.deepEqual(turnsAndBurns(folding()), [true, false]);
});

test('while its fold spools up, the pilot catches up with an enemy the way that one flies', () => {
  assert.deepEqual(turnsAndBurns(foldingAfterAFlyer()), [true, true]);
});

test('while its fold spools up, the pilot stops burning once faster than the enemy', () => {
  const at = foldingFasterThanAFlyer();
  assert.equal(think(at).thrust, false);
});

test('while its fold spools up, the pilot turns right after an enemy that faces that way', () => {
  const at = foldingFasterThanAFlyer();
  enemyFacing(-60)(at);
  assert.equal(think(at).right, true);
});

test('while its fold spools up, the pilot turns the way the enemy is turning', () => {
  const at = foldingFasterThanAFlyer();
  both(enemyFacing(0), enemyTurning('left'))(at);
  assert.equal(think(at).left, true);
});

test('the pilot starts to line up in the same thought as it folds', () => {
  const at = scene(byId('fold_navigator'));
  both(enemyAt(800, 20), enemyFacing(-50))(at); // the enemy itself is to our left
  const { secondary, left, right } = think(at);
  assert.deepEqual({ secondary, left, right }, { secondary: true, left: false, right: true });
});
