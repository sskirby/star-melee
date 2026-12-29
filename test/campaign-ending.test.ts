// What is said once a campaign is over (`recapFacts` in src/campaign-words.ts), on the result screen of the real game (test/campaign-game.ts).
// What unlocks for the next one: test/campaign-starts.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Campaign } from '../src/campaign.ts';
import { StartsStore } from '../src/campaign-starts.ts';
import { recapFacts } from '../src/campaign-words.ts';
import { campaign, inPlanetBattle, lose, planetWon } from './campaign-game.ts';

const say = (c: Campaign, what: string, fewest?: number): string | undefined => recapFacts(c, fewest).find(([is]) => is === what)?.[1];
/** A campaign that was won in 31 turns. */
async function over() {
  const { p, c } = await campaign();
  Object.assign(c.state, { over: 'won', turn: 31 });
  return { p, c };
}
/** The last battle, about to be won in this turn, with these wins before it. */
async function lastBattle(turn: number, wins = {}) {
  const { p, c } = await campaign();
  new StartsStore().save({ ...new StartsStore().load(), wins });
  c.state.ark = { ...c.state.flagship };
  c.state.turn = turn;
  c.state.escorts.length = 0;
  p.game.render();
  p.press('Space');
  return { p, c, win: () => p.destroy(...p.game.world!.ships.flatMap((_, i) => (p.game.world!.sides[i] ? [i] : []))) };
}

// ---------------------------------------------------------------- what it came to

test('it says how the ark set off, and how hard it was', async () => {
  const { c } = await over();
  c.state.start = 'deserters';
  c.state.difficulty = 'easy';
  assert.equal(say(c, 'Set off as'), 'Deserters, on Easy');
});

test('it counts the Dominion\'s worlds that are free, and no other places', async () => {
  const { c } = await over(), worlds = c.state.places.filter((p) => c.kindOf(p).weakens || c.kindOf(p).lastBattle);
  worlds[0].held = c.state.places.find((p) => c.kindOf(p).look === 'mine')!.held = true;
  assert.equal(say(c, 'Dominion worlds freed'), `1 of ${worlds.length}`);
});

test('it says how far each faction\'s trust went, but for those that have none', async () => {
  const { c } = await over(), [one, ...rest] = c.state.factions!;
  for (const f of rest) Object.assign(f, { step: 0, trust: 0, most: 0 });
  Object.assign(one, { step: 2, trust: 0 });
  assert.equal(say(c, 'Trust won'), `${c.rules.factions.list.find((f) => f.id === one.id)!.name} 2 of 3`);
});

test('it names the aces with their ships, those who wait for one, and those who were lost', async () => {
  const { c } = await over(), [ship] = c.state.fleet;
  ship.name = 'Ann';
  c.state.waiting = [{ name: 'Bob' }];
  c.state.acesLost = ['Cyd', 'Dee'];
  assert.equal(say(c, 'Aces'), `Ann (${c.ships.find((s) => s.id === ship.id)!.name}) and Bob`);
  assert.equal(say(c, 'Aces lost'), 'Cyd and Dee');
});

test('it leaves out what there was none of', async () => {
  const { c } = await over();
  for (const what of ['Aces', 'Aces lost', 'Quests finished']) assert.equal(say(c, what), undefined, what);
});

test('ships that were lost in battle are counted, also those that a quest gave back', async () => {
  const { c } = await planetWon();
  assert.equal(c.state.wrecked!.length, 1);
  c.state.wrecked = [];
  assert.equal(say(c, 'Ships'), `${c.state.fleet.length} left, 1 lost`);
});

test('an ace who is lost with their ship is remembered', async () => {
  const { p, c, foes } = await inPlanetBattle();
  c.state.fleet[1].name = 'Ann';
  lose(p, 1, ...Array.from({ length: foes }, (_, i) => 3 + i));
  assert.deepEqual(c.state.acesLost, ['Ann']);
});

test('a campaign from before lost ships were counted goes by the wrecks it knows of', async () => {
  const { c } = await over();
  c.state.wrecked = [c.ships[0].id, c.ships[1].id];
  assert.equal(say(c, 'Ships'), `${c.state.fleet.length} left, 2 lost`);
});

// ---------------------------------------------------------------- the turns

for (const [before, text] of [[undefined, '31'], [0, '31'], [40, '31, your fewest yet (40 before)'], [24, '31. Your fewest is 24'], [31, '31. Your fewest is 31']] as const) {
  test(`a win in 31 turns after one in ${before === undefined ? 'no campaign' : before || 'nobody knows how many'} says "${text}"`, async () => assert.equal(say((await over()).c, 'Turns', before), text));
}

test('a campaign that was lost has no fewest turns', async () => {
  const { c } = await over();
  c.state.over = 'lost';
  assert.equal(say(c, 'Turns', 40), '31');
});

// ---------------------------------------------------------------- the result screen

test('the result of the last battle shows the whole campaign in place of who fought in it', async () => {
  const { p, win } = await lastBattle(31);
  win();
  p.assertSays('over', 'The galaxy is free!', 'Set off as', 'Turns', '31', 'Battles', 'Dominion worlds freed');
  p.assertNeverSays('over', 'Your fleet');
  p.assertSays('announcer', 'Turns: 31.');
});

test('a win in fewer turns than ever is compared with the one before it', async () => {
  const { p, win } = await lastBattle(31, { first: { normal: 40 } });
  win();
  p.assertSays('campaign-recap', '31, your fewest yet (40 before)');
});

test('a win is not compared with one on another difficulty', async () => {
  const { p, win } = await lastBattle(31, { first: { hard: 40 } });
  win();
  p.assertNeverSays('campaign-recap', 'fewest');
});

test('any other battle still shows who fought in it', async () => {
  (await planetWon()).p.assertSays('over', 'Your fleet');
});
