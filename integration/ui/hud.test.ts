// What the HUD calls the ships that are out of view, in the real game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import { shipNumber } from '../../src/sim/world/seats.ts';

test("a ship out of view is called by its player's name, or You, or its number", async () => {
  const { game: k } = await openGame(),
    { ships } = k.config;
  k.startMatch({ ships: [ships[0].id, ships[1].id], humans: [true, false], seed: 2 });
  k.fightNames = ['Ann', 'Bo'];
  assert.deepEqual(
    [0, 1, 2].map((i) => k.hud.pointerName(shipNumber(i))),
    ['You', 'Bo', 'P3'],
  );
});

test('on the practice range a target out of view is called what its box says', async () => {
  const { game } = await openGame();
  game.setTarget();
  game.startMatch({ seed: 2 });
  assert.deepEqual(
    [0, 1].map((i) => game.hud.pointerName(shipNumber(i))),
    ['You', 'Target'],
  );
});
