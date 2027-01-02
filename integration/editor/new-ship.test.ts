// A ship that the player has copied in the config editor is player 1's once it is saved (MatchFlow.pickNewShip in src/match/match-flow.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { parseLocalChoices } from '../../src/match/choices.ts';
import { TweakStore } from '../../src/config/tweaks.ts';
import { PLAYER_2 } from '../../src/config/players.ts';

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

/** What the browser keeps of the menu. */
const PICKS = 'starMelee.picks';
const keptChoices = (p: BareGame) => parseLocalChoices(p.page.localStorage.getItem(PICKS));

test('a copied ship is picked for player 1 once the page has loaded afresh', async () => {
  const p = await openGame();
  saveCopy(p);
  const { game } = await loadedAfresh(p);
  assert.equal(game.picks[0].ship, 'mine');
});

test('the rest of the menu stays as it was', async () => {
  const p = await openGame();
  p.game.picks[0].skill = 'hard';
  p.game.choose(PLAYER_2, 'dominion_wedge');
  const { players, ...rest } = keptChoices(p);
  saveCopy(p);
  const after = keptChoices(p);
  assert.deepEqual(after, { ...rest, players: [{ ...players[0], ship: 'mine' }, players[1]] });
});

test('what another tab picked since the page loaded stays', async () => {
  const p = await openGame();
  p.page.localStorage.setItem(PICKS, JSON.stringify({ players: [{}, { ship: 'dominion_wedge' }] }));
  saveCopy(p);
  const { game } = await loadedAfresh(p);
  assert.deepEqual([game.picks[0].ship, game.picks[1].ship], ['mine', 'dominion_wedge']);
});

test('the menu does not show the new ship before the page has loaded it', async () => {
  const p = await openGame(),
    before = p.game.picks[0].ship;
  saveCopy(p);
  assert.equal(p.game.picks[0].ship, before);
});
