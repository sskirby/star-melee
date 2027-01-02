// What the menu of the real game is set to for somebody who has never changed it: the ship they fly, and who they meet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import { PLAYER_2 } from '../../src/config/players.ts';

const CONCORD = 'concord_explorer',
  TALON = 'talon_interceptor';
/** What a browser remembers of a menu with these two columns. */
const remembering = (...players: object[]) => ({ 'starMelee.picks': JSON.stringify({ mode: 'duel', players }) });

test('a new player flies the Concord Explorer', async () => {
  const { game } = await openGame();
  assert.equal(game.picks[0].ship, CONCORD);
});

test('a new player flies the Concord Explorer in the gauntlet too', async () => {
  const { game } = await openGame();
  game.setMode('gauntlet');
  assert.equal(game.picks[0].ship, CONCORD);
});

test("a new player's first opponent is an easy computer", async () => {
  const p = await openGame();
  p.press('Enter');
  const [, opponent] = p.game.flyers.controllers;
  assert.ok('ai' in opponent);
  assert.equal(opponent.ai.skill, 'easy');
});

test("a new player's first opponent has another ship than theirs", async () => {
  const { game } = await openGame();
  assert.notEqual(game.picks[1].ship, CONCORD);
});

test('the opponent stays as good as the player last picked', async () => {
  const p = await openGame();
  p.game.setSkill(PLAYER_2, 'normal');
  const { game } = await p.nextVisit();
  assert.equal(game.picks[1].skill, 'normal');
});

test('whoever has picked ships before finds them as they left them', async () => {
  const saved = remembering({ ship: TALON }, { ship: 'red_marlin', human: false, skill: 'normal' }),
    { game } = await openGame({ saved });
  assert.deepEqual(
    game.picks.map(({ ship, skill }) => [ship, skill]),
    [
      [TALON, 'normal'],
      ['red_marlin', 'normal'],
    ],
  );
});

test('without the Concord Explorer in the game, a new player flies the first ship of the list', async () => {
  const { game } = await openGame({
    tweaks: { 'config/ships/index.json': { ships: { entries: { [CONCORD]: null } } } },
  });
  assert.equal(game.picks[0].ship, game.config.ships[0].id);
});

test("the computers of a new player's melee are as good as ever", async () => {
  const { game } = await openGame();
  game.setMode('melee');
  assert.deepEqual(
    game.picks.slice(1).map((pick) => pick.skill),
    ['normal', 'normal'],
  );
});
