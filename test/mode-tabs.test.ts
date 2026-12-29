// The tabs of the menu: what the one that is on says is picked, and the options that it opens. (A press on them, and where they are: e2e/menu.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { NetLink } from '../src/net.ts';
import { openGame, words, type BareGame } from './bare-game.ts';

/** What the tab that is on says: its name, and under it what is picked. */
const tabOn = (p: BareGame) => words(p.all('data-mode').find((tab) => tab.includes('aria-pressed="true"'))!);

type Case = [what: string, says: string, set: (g: BareGame['game']) => void];
for (const [what, says, set] of [
  ['a duel', 'Duel▾Normal hazards', () => {}],
  ['a duel with a special rule', 'Duel▾Slippery space', (g) => g.setArena({ rule: 'slippery' })],
  ['a melee of everyone for themselves', 'Melee▾Free for all', (g) => g.setMode('melee')],
  ['a melee with more hazards', 'Melee▾Free for all · High', (g) => { g.setMode('melee'); g.setArena({ hazards: 'high' }); }],
  ['a melee with a goal and a special rule', 'Melee▾Convoy · Special', (g) => { g.setMode('melee'); g.seating.setSides('teams'); g.seating.setGoal({ kind: 'convoy' }); g.setArena({ rule: 'slippery' }); }],
  ['a melee whose centre changes', 'Melee▾Free for all · Changing', (g) => { g.setMode('melee'); g.setArena({ changing: true }); }],
  ['a melee against a mission', 'Melee▾PvE', (g) => { g.setMode('melee'); g.seating.setSides('pve'); }],
  ['a melee of two teams, with its goal', 'Melee▾Two teams · Convoy', (g) => { g.setMode('melee'); g.seating.setSides('teams'); g.seating.setGoal({ kind: 'convoy' }); }],
  ['a gauntlet for one', 'Gauntlet▾One player', (g) => g.setMode('gauntlet')],
  ['a gauntlet for two', 'Gauntlet▾Two players', (g) => { g.setMode('gauntlet'); g.coop.setTogether(true); }],
  ['a campaign, which has no options', 'Campaign', (g) => g.setMode('campaign')],
] satisfies Case[]) test(`the tab says what is picked for ${what}`, async () => {
  const p = await openGame();
  set(p.game);
  assert.equal(tabOn(p), says);
});

test('the tab of a gauntlet online has nothing to open, as that is always for two', async () => {
  const p = await openGame();
  p.game.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST');
  p.game.setMode('gauntlet');
  assert.equal(tabOn(p), 'Gauntlet');
});

/** A duel's options are open. */
async function open() {
  const p = await openGame();
  p.game.showOptions(true);
  assert.ok(p.shows('mode-options'));
  return p;
}

test('the options are closed at first', async () => { assert.ok(!(await openGame()).shows('mode-options')); });

/** Are the words about the mode on the menu itself hidden? */
const introHidden = (p: BareGame) => p.html('id="menu"').match(/<p class="intro[^"]*"/)![0].includes('invisible');

test('the words about the mode are on the menu while the options are closed', async () => {
  assert.equal(introHidden(await openGame()), false);
});

test('the open options, which lie over those words, take their place', async () => {
  assert.equal(introHidden(await open()), true);
});

test('the options of a melee say what a fight with the picked sides is about', async () => {
  const p = await open();
  p.game.setMode('melee');
  p.game.showOptions(true);
  p.assertSays('mode-options', 'Everyone for themselves, ');
  p.game.seating.setSides('pve');
  p.assertSays('mode-options', 'Everyone on one team against a mission.');
});

test('the options of a duel don\'t say what it is about, as they never change that', async () => {
  (await open()).assertNeverSays('mode-options', 'One ship each');
});

test('the hazards and the special rule are the same for a duel and a melee', async () => {
  const p = await openGame();
  p.game.setArena({ hazards: 'high', rule: 'slippery' });
  p.game.setMode('melee');
  assert.deepEqual([p.game.arena.hazards, p.game.arena.rule], ['high', 'slippery']);
  p.game.setArena({ hazards: 'low' });
  p.game.setMode('duel');
  assert.equal(p.game.arena.hazards, 'low');
});

test('a screen reader hears whose options are open', async () => {
  assert.match((await open()).all('id="mode-options"')[0], /role="dialog" aria-label="Duel options"/);
});

test('Esc closes the options', async () => {
  const p = await open();
  p.press('Escape');
  assert.ok(!p.shows('mode-options'));
});

test('another mode\'s tab comes up with its options closed', async () => {
  const p = await open();
  p.game.setMode('melee');
  assert.ok(!p.shows('mode-options'));
});

test('a pick among the options leaves them open', async () => {
  const p = await open();
  p.game.setMode('melee');
  p.game.showOptions(true);
  p.game.seating.setSides('teams');
  assert.ok(p.shows('goal'));
});

test('the options are still open after the panel with the special rules', async () => {
  const p = await open();
  p.game.openSidePage('arena');
  p.press('Escape');
  assert.ok(!p.shows('arena'));
  assert.ok(p.shows('mode-options'));
});

test('the settings close the options', async () => {
  const p = await open();
  p.game.openSidePage('settings');
  p.press('Escape');
  assert.ok(!p.shows('mode-options'));
});

test('after a fight the menu has its options closed', async () => {
  const p = await open();
  p.game.startMatch();
  p.game.showMenu();
  assert.ok(!p.shows('mode-options'));
});
