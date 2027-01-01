// A ship that the player has copied in the config editor is player 1's once it is saved (MatchFlow.pickNewShip in src/match/match-flow.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { browser, meet } from '../../unit/src/online/room.ts';
import { TweakStore } from '../../src/config/tweaks.ts';

const TALON = 'config/ships/talon_interceptor.json';

/** This browser's player copies the Talon as a ship called `mine`, and saves it. */
function saveCopy(p: BareGame): void {
  p.game.openEditor();
  const { edits } = p.game.editor!;
  edits.select(TALON);
  edits.copyShip('mine');
  edits.save();
}

/** The game once the page has loaded afresh, in the same browser. */
const loadedAfresh = (p: BareGame): Promise<BareGame> =>
  p.nextVisit({ tweaks: new TweakStore(p.page.localStorage).load() });

test('a copied ship is picked for player 1 once the page has loaded afresh', async () => {
  const p = await openGame();
  saveCopy(p);
  const { game } = await loadedAfresh(p);
  assert.equal(game.picks[0].ship, 'mine');
});

test("player 1's other choices, and player 2's ship, stay as they were", async () => {
  const p = await openGame();
  p.game.choose(1, 'dominion_wedge');
  p.game.picks[0].skill = 'hard';
  p.game.rememberChoices();
  saveCopy(p);
  const { game } = await loadedAfresh(p);
  assert.deepEqual([game.picks[0].skill, game.picks[1].ship], ['hard', 'dominion_wedge']);
});

test('the menu does not show the new ship before the page has loaded it', async () => {
  const p = await openGame(),
    before = p.game.picks[0].ship;
  saveCopy(p);
  assert.equal(p.game.picks[0].ship, before);
});

test('an online host flies a copied ship at once, and the guest sees it picked', async () => {
  const p = await openGame(),
    r = await meet(p.game, await browser());
  saveCopy(p);
  r.settle();
  assert.equal(p.game.picks[0].ship, 'mine');
  assert.equal(r.guest.picks[0].ship, 'mine');
});
