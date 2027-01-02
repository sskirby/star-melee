// What is said once a campaign is over (`recapFacts` in src/campaign/campaign-words.ts), on the result screen of the real game (integration/support/campaign-game.ts).
// What unlocks for the next one: unit/src/campaign/campaign-starts.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Campaign } from '../../src/campaign/campaign.ts';
import { StartsStore } from '../../src/campaign/campaign-starts.ts';
import { recapFacts } from '../../src/campaign/campaign-words.ts';
import type { BareGame } from '../support/bare-game.ts';
import { campaign, inPlanetFight, lose, planetWon, theirSeats } from '../support/campaign-game.ts';
import { arkAt } from '../../unit/src/campaign/ark.set-up.ts';
import { honourAll, winsForAce } from '../../src/campaign/aces.ts';

const say = (c: Campaign, what: string, fewest?: number): string | undefined =>
  recapFacts(c, fewest).find(([is]) => is === what)?.[1];
/** A campaign that was won in 31 turns. */
async function over() {
  const { p, c } = await campaign();
  Object.assign(c.state, { over: 'won', turn: 31 });
  return { p, c };
}
/** The final fight, about to be won in this turn, with these wins before it. */
async function finalFight(turn: number, wins = {}) {
  const { p, c } = await campaign();
  new StartsStore().save({ ...new StartsStore().load(), wins });
  arkAt(c, c.state.flagship);
  c.state.turn = turn;
  c.state.escorts.length = 0;
  p.game.render();
  p.press('Space');
  return { p, c, win: () => p.destroy(...theirSeats(p)) };
}
/** The second ship of the fleet is lost, and the fight is won. */
const winWithoutTheSecond = (p: BareGame) => lose(p, 1, ...theirSeats(p));

// ---------------------------------------------------------------- what it came to

test('it says how the ark set off, and how hard it was', async () => {
  const { c } = await over();
  c.state.start = 'deserters';
  c.state.difficulty = 'easy';
  assert.equal(say(c, 'Set off as'), 'Deserters, on Easy');
});

test("it counts the Dominion's worlds that are free, and no other places", async () => {
  const { c } = await over(),
    worlds = c.state.places.filter((p) => c.kindOf(p).weakens || c.kindOf(p).finalFight);
  worlds[0].ours = c.state.places.find((p) => c.kindOf(p).look === 'mine')!.ours = true;
  assert.equal(say(c, 'Dominion worlds freed'), `1 of ${worlds.length}`);
});

test("it says how far each faction's trust went, but for those that have none", async () => {
  const { c } = await over(),
    [one, ...rest] = c.state.factions!;
  for (const f of rest) Object.assign(f, { step: 0, trust: 0, most: 0 });
  Object.assign(one, { step: 2, trust: 0 });
  assert.equal(say(c, 'Trust won'), `${c.rules.factions.list.find((f) => f.id === one.id)!.name} 2 of 3`);
});

test('it names the aces with the ships that they fly', async () => {
  const { c } = await over();
  c.state.fleet = [{ id: 'talon_interceptor', crew: 1, name: 'Ann' }];
  assert.equal(say(c, 'Aces'), 'Ann (Talon Interceptor)');
});

test('it names the aces who wait for a ship', async () => {
  const { c } = await over();
  c.state.waiting = [{ name: 'Bob' }];
  assert.equal(say(c, 'Aces'), 'Bob');
});

test('it names the aces who were lost', async () => {
  const { c } = await over();
  c.state.acesLost = ['Cyd', 'Dee'];
  assert.equal(say(c, 'Aces lost'), 'Cyd and Dee');
});

test('of many aces it names the first five', async () => {
  const { c } = await over();
  c.state.acesLost = ['Ann', 'Bob', 'Cyd', 'Dee', 'Eve', 'Fay', 'Gus'];
  assert.equal(say(c, 'Aces lost'), 'Ann, Bob, Cyd, Dee, Eve and 2 more');
});

test('five aces are all named', async () => {
  const { c } = await over();
  c.state.acesLost = ['Ann', 'Bob', 'Cyd', 'Dee', 'Eve'];
  assert.equal(say(c, 'Aces lost'), 'Ann, Bob, Cyd, Dee and Eve');
});

test('it says how many quests were finished', async () => {
  const { c } = await over();
  c.state.questsDone = 3;
  assert.equal(say(c, 'Quests finished'), '3');
});

test('a ship that is lent for a quest is among those left', async () => {
  const { c } = await over(),
    all = c.state.fleet.length,
    lent = c.state.fleet.pop()!;
  c.state.quests = [
    { id: 'trojan-freighter', step: 0, at: { ...c.state.ark }, until: 99, lent: { ...lent, back: 99 } },
  ];
  assert.equal(say(c, 'Ships'), `${all} left, 0 lost`);
});

test('it leaves out what there was none of', async () => {
  const { c } = await over();
  for (const what of ['Aces', 'Aces lost', 'Quests finished']) assert.equal(say(c, what), undefined, what);
});

test('ships that were lost in a fight are counted, also those that a quest gave back', async () => {
  const { c } = await planetWon();
  assert.equal(c.state.wrecked!.length, 1);
  c.state.wrecked = [];
  assert.equal(say(c, 'Ships'), `${c.state.fleet.length} left, 1 lost`);
});

test('an ace who is lost with their ship is remembered', async () => {
  const { p, c } = await inPlanetFight();
  c.state.fleet[1].name = 'Ann';
  winWithoutTheSecond(p);
  assert.deepEqual(c.state.acesLost, ['Ann']);
});

test('ships and aces lost in one fight come on top of those lost before', async () => {
  const { p, c } = await inPlanetFight();
  Object.assign(c.state, { shipsLost: 4, acesLost: ['Bob'] });
  c.state.fleet[1].name = 'Ann';
  winWithoutTheSecond(p);
  assert.deepEqual([c.state.shipsLost, c.state.acesLost], [5, ['Bob', 'Ann']]);
});

test("a new ace doesn't get the name of one who was lost", async () => {
  const { c } = await campaign(),
    [free, ...others] = c.rules.aces.names;
  c.state.acesLost = others;
  c.state.fleet[0].wins = winsForAce(c);
  honourAll(c);
  assert.equal(c.state.fleet[0].name, free);
});

test('with every name taken, a new ace gets that of one who was lost, and not of one who lives', async () => {
  const { c } = await campaign(),
    [one, ...others] = c.rules.aces.names;
  c.state.fleet = others.map((name) => ({ id: 'iron_swarm', crew: 1, name }));
  c.state.fleet.push({ id: 'iron_swarm', crew: 1, wins: winsForAce(c) });
  c.state.acesLost = [one];
  honourAll(c);
  assert.equal(c.state.fleet.at(-1)!.name, one);
});

test("a new ace doesn't get the name of one who was lost in the same fight", async () => {
  const { p, c } = await inPlanetFight(),
    [last, free, ...others] = c.rules.aces.names;
  c.state.acesLost = others;
  c.state.fleet[1].name = last;
  c.state.fleet[0].wins = winsForAce(c);
  winWithoutTheSecond(p);
  assert.equal(c.state.fleet[0].name, free);
});

test('the next ship lost comes on top of the wrecks of a campaign from before they were counted', async () => {
  const { p, c } = await inPlanetFight();
  c.state.wrecked = [c.ships[0].id, c.ships[1].id];
  winWithoutTheSecond(p);
  assert.equal(say(c, 'Ships'), `${c.state.fleet.length} left, 3 lost`);
});

test('a campaign from before lost ships were counted goes by the wrecks it knows of', async () => {
  const { c } = await over();
  c.state.wrecked = [c.ships[0].id, c.ships[1].id];
  assert.equal(say(c, 'Ships'), `${c.state.fleet.length} left, 2 lost`);
});

// ---------------------------------------------------------------- the turns

for (const [before, text] of [
  [undefined, '31'],
  [0, '31'],
  [40, '31, your fewest yet (40 before)'],
  [24, '31. Your fewest is 24'],
  [31, '31. Your fewest is 31'],
] as const) {
  test(`a win in 31 turns after one in ${before === undefined ? 'no campaign' : before || 'nobody knows how many'} says "${text}"`, async () =>
    assert.equal(say((await over()).c, 'Turns', before), text));
}

test('a campaign that was lost has no fewest turns', async () => {
  const { c } = await over();
  c.state.over = 'lost';
  assert.equal(say(c, 'Turns', 40), '31');
});

// ---------------------------------------------------------------- the result screen

test('the result of the final fight shows the whole campaign in place of who fought in it', async () => {
  const { p, win } = await finalFight(31);
  win();
  p.assertSays('over', 'The galaxy is free!', 'Set off as', 'Turns', '31', 'Fights', 'Dominion worlds freed');
  p.assertNeverSays('over', 'Your fleet');
});

test('what a campaign came to is read out', async () => {
  const { p, win } = await finalFight(31);
  win();
  p.assertSays('announcer', 'Turns: 31.');
});

test('the result of the final fight says nothing of what that brought', async () => {
  const { p, c, win } = await finalFight(31);
  c.state.fleet[0].wins = winsForAce(c) - 1; // (so that it is an ace by winning)
  win();
  assert.ok(c.state.fleet[0].name);
  p.assertNeverSays('fight-news', c.state.fleet[0].name!);
});

test('the alarm is no news once the campaign is over', async () => {
  const { p, win } = await finalFight(31);
  win();
  p.game.campaign.alarmedNow = 'Alarm +1.';
  p.game.render();
  p.assertNeverSays('over', 'Alarm');
});

test('a win on hard is compared with the fewest turns on hard', async () => {
  const { p, c, win } = await finalFight(31, { first: { normal: 20, hard: 40 } });
  c.state.difficulty = 'hard';
  win();
  p.assertSays('campaign-recap', '31, your fewest yet (40 before)');
});

test("a win with tweaks, which isn't kept, is compared with none", async () => {
  const { p, c, win } = await finalFight(8, { first: { normal: 40 } });
  c.state.tweaked = true;
  win();
  p.assertNeverSays('campaign-recap', 'fewest');
});

test('a win in fewer turns than ever is compared with the one before it', async () => {
  const { p, win } = await finalFight(31, { first: { normal: 40 } });
  win();
  p.assertSays('campaign-recap', '31, your fewest yet (40 before)');
});

test('a win is not compared with one on another difficulty', async () => {
  const { p, win } = await finalFight(31, { first: { hard: 40 } });
  win();
  p.assertNeverSays('campaign-recap', 'fewest');
});

test('any other fight still shows who fought in it', async () => {
  (await planetWon()).p.assertSays('over', 'Your fleet');
});
