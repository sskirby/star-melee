// What the player does on a campaign's map has sounds of its own. Which recipe each plays: unit/src/sound/audio.events.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BareGame } from '../support/bare-game.ts';
import type { ActionCue } from '../../src/sound/audio.ts';
import { arkBeside } from '../../unit/src/campaign/ark.set-up.ts';
import { levelOf, modsAboard } from '../../src/campaign/ark-mods.ts';
import { buy, marketOf } from '../../src/campaign/market.ts';
import {
  arkAt,
  dealtGame,
  campaign,
  haveMoved,
  lose,
  planetWon,
  pressWhenReady,
  theirSeats,
} from '../support/campaign-game.ts';
import { honourAll, newAce } from '../../src/campaign/aces.ts';
import { moveArk } from '../../src/campaign/ark-moves.ts';

/** The sounds of what is done from now on. */
function sounds(p: BareGame): ActionCue[] {
  const cues: ActionCue[] = [];
  p.game.sound.acted = (cue) => void cues.push(cue);
  return cues;
}
/** On the map, with nothing done yet. */
async function onMap() {
  const { p, c } = await campaign();
  return { p, c, cues: sounds(p) };
}
/** Where the smuggler's run ends, with the cargo aboard. */
async function atTheBuyer() {
  const { p, c } = await campaign();
  arkAt(p, c, 'call').quest = { id: 'smugglers-run' };
  p.game.render();
  p.press('Space');
  const [q] = c.state.quests!;
  p.game.campaign.pointAt(q.at);
  arkBeside(c, q.at).state.acted = false;
  p.game.render();
  return { p, c };
}
/** At a market, with this much metal. `ware`: something that is for sale. */
async function atMarket(metal: number) {
  const p = await dealtGame(undefined, 99), // (with every rare place, so that there is a market)
    c = p.game.campaign.run!,
    { row, col } = c.state.places.find((x) => x.kind === 'market')!;
  arkBeside(c, { row, col });
  c.state.metal = metal;
  p.game.campaign.onMap((x) => moveArk(x, { row, col }));
  return { p, cues: sounds(p), ware: marketOf(c)!.stalls.shop[0] };
}

test('the ark is heard as it moves', async () => {
  const { p, cues } = await onMap();
  p.press('ArrowRight');
  p.press('Space');
  assert.deepEqual(cues, ['moved']);
});

test('the cursor moves without a sound', async () => {
  const { p, cues } = await onMap();
  p.press('ArrowRight');
  assert.deepEqual(cues, []);
});

test('the end of a turn is heard', async () => {
  const { p, c, cues } = await onMap();
  haveMoved(p, c);
  p.press('Enter');
  assert.equal(c.state.turn, 2);
  assert.deepEqual(cues, ['turnEnded']);
});

test('a purchase at a market is heard', async () => {
  const { p, cues, ware } = await atMarket(500);
  p.game.campaign.trade((c) => buy(c, ware));
  assert.deepEqual(cues, ['bought']);
});

test('what the ark cannot pay for makes no sound', async () => {
  const { p, cues, ware } = await atMarket(0);
  p.game.campaign.trade((c) => buy(c, ware));
  assert.deepEqual(cues, []);
});

test('the end of a quest is heard, in place of the move that led to it', async () => {
  const { p, c } = await atTheBuyer(),
    cues = sounds(p);
  p.press('Space');
  assert.equal(c.state.questsDone, undefined);
  p.press('Space');
  assert.equal(c.state.questsDone, 1);
  assert.deepEqual(cues, ['moved', 'questDone']);
});

/** The Mire Leech has been saved in the fight that was all of its quest, and the result is up. */
async function leechSaved() {
  const { p, c } = await campaign();
  arkAt(p, c, 'call').quest = { id: 'borrowed-wings', ship: 'mire_leech' };
  p.game.render();
  p.press('Space');
  p.press('Space');
  p.game.startsIn = 0;
  lose(p, ...theirSeats(p));
  assert.equal(c.state.questsDone, 1);
  return p;
}

test('a quest that a fight finished is heard once the map is back', async () => {
  const p = await leechSaved(),
    cues = sounds(p);
  pressWhenReady(p);
  assert.deepEqual(cues, ['questDone']);
});

test('a fight without a quest brings no sound to the map', async () => {
  const { p } = await planetWon(),
    cues = sounds(p);
  pressWhenReady(p);
  assert.ok(p.game.choosing);
  assert.deepEqual(cues, []);
});

test('a quest of the last campaign is not heard on the map of a new one', async () => {
  const p = await leechSaved(),
    cues = sounds(p);
  p.game.campaign.startNew(8);
  assert.deepEqual(cues, []);
});

test('a quest is not heard when the fight that finished it is taken back', async () => {
  const p = await leechSaved(),
    c = p.game.campaign.run!,
    cues = sounds(p);
  c.takeBack = () => true;
  p.game.campaign.takeBack();
  assert.deepEqual(cues, []);
});

test('a campaign that ends on the map is not heard as a move', async () => {
  const { p, cues } = await onMap();
  p.game.campaign.onMap((c) => {
    c.state.ark = { row: 0, col: 0 };
    c.state.over = 'lost';
  });
  assert.deepEqual(cues, []);
});

test('an improvement that is given is heard', async () => {
  const { p, c, cues } = await onMap();
  c.state.offers = [['bunks', 'armor', 'mass']];
  p.game.campaign.showImprovements('bunks');
  p.game.campaign.improve(c.state.fleet[0].id);
  assert.deepEqual(cues, ['upgraded']);
});

test('a mod that is picked for the ark is heard', async () => {
  const { p, c, cues } = await onMap();
  c.state.modOffers = [['guns', 'crates', 'drive']];
  p.game.campaign.pickMod('guns');
  assert.deepEqual(cues, ['upgraded']);
});

test('a mod that is taken out of the ark makes no sound of an improvement', async () => {
  const { p, c, cues } = await onMap();
  const [{ mod }] = modsAboard(c);
  p.game.campaign.held(`take out ${mod.id}`);
  assert.equal(levelOf(c, mod.id), 0);
  assert.deepEqual(cues, []);
});

test('the perk of an ace is heard', async () => {
  const { p, c, cues } = await onMap();
  c.state.fleet[0].wins = Math.max(...c.rules.aces.ranks);
  honourAll(c);
  p.game.campaign.choosePerk(newAce(c)!.perks[0].id);
  assert.deepEqual(cues, ['upgraded']);
});
