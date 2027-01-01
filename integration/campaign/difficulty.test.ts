// How hard a campaign is: picking it on the menu, and what the menu says of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_RECORD } from '../../src/campaign/campaign-starts.ts';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { counted } from '../../unit/src/telemetry/fakes/reports.ts';
import { FIRST_START } from '../../src/config/campaign-rules.ts';

const RECORD = 'starMelee.campaignStarts';

// ---------------------------------------------------------------- on the menu

async function menu(record: object = {}): Promise<BareGame> {
  const p = await openGame({ saved: { [RECORD]: JSON.stringify({ ...NO_RECORD, ...record }) } });
  p.game.setMode('campaign');
  return p;
}
/** The difficulty whose button is pressed. */
const pressed = (p: BareGame): string | undefined =>
  /aria-pressed="true"[^>]*>([^<]*)</.exec(p.html('id="campaign-difficulty"'))?.[1];

test('a first campaign is on normal, unless the player picks another', async () => {
  const p = await menu();
  assert.equal(pressed(p), 'Normal');
  p.game.startMatch();
  assert.equal(p.game.campaign.run!.state.difficulty, undefined);
});

test('the campaign is as hard as the player picked', async () => {
  const p = await menu();
  p.game.campaign.pickDifficulty('easy');
  assert.equal(pressed(p), 'Easy');
  p.assertSays('campaign-start', 'Worse enemy pilots');
  p.game.startMatch();
  assert.equal(p.game.campaign.run!.state.difficulty, 'easy');
});

test('how hard campaigns are is counted', async () => {
  const p = await menu();
  p.game.campaign.pickDifficulty('hard');
  counted.length = 0;
  p.game.startMatch();
  assert.ok(counted.includes('campaign/on/hard'), counted.join(' '));
});

test('a campaign under way says on the menu that it is on easy', async () => {
  const p = await menu();
  p.game.campaign.pickDifficulty('easy');
  p.game.startMatch();
  p.game.showMenu();
  p.assertSays('campaign-panel', 'On Easy. Turn 1.');
});

test('the next campaign is as hard as the last, once that is given up', async () => {
  const p = await menu();
  p.game.campaign.pickDifficulty('hard');
  p.game.startMatch();
  p.game.showMenu();
  assert.ok(p.game.holdButton('newCampaign'));
  p.tick(120);
  assert.equal(pressed(p), 'Hard');
});

test('the card of a start says what it was won on, and no other does', async () => {
  const p = await menu({ wins: { [FIRST_START]: { easy: 20 } } });
  p.assertSays(`start-${FIRST_START}`, 'Won on Easy');
  assert.equal(p.html('id="campaign-panel"').split('Won on').length - 1, 1);
});

test('of the starts, only the card of the one that is picked is pressed', async () => {
  const p = await menu({ unlocked: ['deserters'] }),
    isPressed = (id: string) => p.html(`id="start-${id}"`).includes('aria-pressed="true"');
  p.game.campaign.pickStart('deserters');
  assert.deepEqual([isPressed(FIRST_START), isPressed('deserters')], [false, true]);
});

test('the start that is picked says in how few turns it was won with', async () => {
  (await menu({ wins: { [FIRST_START]: { normal: 20 } } })).assertSays('campaign-start', 'Won in 20 turns at best.');
});
