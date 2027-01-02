// What the player is told of the alarm: what raises it, how far it is, and what comes of it (src/campaign/campaign-words.ts), on the map of the real game
// (integration/support/campaign-game.ts). How it rises, and what the Dominion does: integration/campaign/turns.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alarmNews, alarmSteps, alarmText, hexInfo } from '../../src/campaign/campaign-words.ts';
import type { Campaign } from '../../src/campaign/campaign.ts';
import type { BareGame } from '../support/bare-game.ts';
import { arkAt, campaign, lose, pressWhenReady, setOut, storeCampaign, theirSeats } from '../support/campaign-game.ts';
import { placeOf } from '../../unit/src/campaign/state.set-up.ts';
import { fillAllCrews } from '../../src/campaign/fleet.ts';
import { END_TURN } from '../../src/campaign/map-actions.ts';

/** The alarm's line in the panel of the first place of a kind. Undefined if there is none. */
function alarmAt(c: Campaign, kind: string, visited: boolean): string | undefined {
  const place = placeOf(c, kind);
  c.uncover(place);
  place.visited = visited;
  return hexInfo(c, place, (id) => c.ships.find((s) => s.id === id)).facts.find(([what]) => what === 'Alarm')?.[1];
}
/** The ark has just searched some wrecks, which brings one alarm, with so much of it before. */
async function wrecksSearched(alarm: number) {
  const { p, c } = await campaign();
  arkAt(p, c, 'wrecks');
  c.state.alarm = alarm;
  p.press('Space');
  return { p, c };
}

// ---------------------------------------------------------------- what a place adds

test('a place that the ark has been to says how much alarm it adds', async () => {
  const { c } = await campaign();
  assert.equal(alarmAt(c, 'mine', true), '+1');
  assert.equal(alarmAt(c, 'colony', true), '+2');
});

test("a place that the ark hasn't been to doesn't say how much alarm it adds", async () => {
  assert.equal(alarmAt((await campaign()).c, 'colony', false), undefined);
});

test('a place that adds no alarm says nothing of it', async () => {
  assert.equal(alarmAt((await campaign()).c, 'patrol', true), undefined);
});

// ---------------------------------------------------------------- the news

test('the map says by how much the alarm rose for what was done', async () => {
  const { p } = await wrecksSearched(2);
  p.assertSays('map-news', 'You got', 'The alarm rises by 1.');
});

test('sending crew to a ship leaves the news of the alarm on the map', async () => {
  const { p, c } = await wrecksSearched(2);
  c.state.fleet[0].crew = 1;
  p.game.campaign.onFleet((x) => fillAllCrews(x));
  p.assertSays('map-news', 'The alarm rises by 1.');
});

test('the result of a fight says by how much the alarm rose', async () => {
  const { p, c } = await campaign(),
    { state } = c;
  arkAt(p, c, 'mine');
  state.alarm = 2;
  p.press('Space');
  lose(p, ...theirSeats(p));
  assert.equal(state.alarm, 3);
  p.assertSays('fight-news', 'The alarm rises by 1.');
});

test("the end of a turn doesn't mention its little bit of alarm", async () => {
  const { p, c } = await campaign();
  p.game.campaign.onMap(END_TURN.run);
  assert.ok(c.state.alarm > 0);
  assert.ok(!p.html('id="campaign"').includes('The alarm'));
});

test('the news says that raiders come from now on', async () => {
  const { p } = await wrecksSearched(5);
  p.assertSays('map-news', 'The alarm rises by 1. From now on the Dominion sends raiders');
});

test('the news says so at the end of a turn too', async () => {
  const { p, c } = await campaign();
  c.state.alarm = c.rules.patrols.huntFrom - 0.1;
  p.game.campaign.onMap(END_TURN.run);
  p.assertSays('map-news', 'The alarm is at 12. From now on patrols go where the ark was last seen.');
});

test('the news says that the flagship is about to leave home', async () => {
  const { p } = await wrecksSearched(19.5);
  p.assertSays('map-news', 'The alarm rises by 0.5. It is full: the flagship leaves home');
});

test('the end of a turn says only once that the flagship has left home', async () => {
  const { p, c } = await campaign();
  c.state.alarm = c.rules.alarm.max - 0.1;
  p.game.campaign.onMap(END_TURN.run);
  p.assertSays('map-news', 'the flagship has left home to hunt you down!');
  p.assertNeverSays('map-news', 'It is full');
});

test('the news says once that raiders come, and not at every rise after that', async () => {
  const { p } = await wrecksSearched(6);
  p.assertSays('map-news', 'The alarm rises by 1.');
  p.assertNeverSays('map-news', 'raiders');
});

test('the news says how much the alarm rose to a tenth', async () => {
  const { p } = await wrecksSearched(1.2); // (2.2 - 1.2 is a little more than 1)
  p.assertSays('map-news', 'The alarm rises by 1.');
});

/** What the news says of the alarm, which was this high earlier in the turn. */
const newsSince = (c: Campaign, alarm: number) => alarmNews(c, { alarm, turn: c.state.turn });

test('an alarm that falls is no rise', async () => {
  const { c } = await campaign();
  c.state.alarm = 6;
  assert.equal(newsSince(c, 9), '');
});

test('a rise too small to show is no news', async () => {
  const { c } = await campaign();
  c.state.alarm = 1.02;
  assert.equal(newsSince(c, 1), '');
});

test('a step that is reached by a rise too small to show is still news', async () => {
  const { c } = await campaign();
  c.state.alarm = 6;
  assert.equal(newsSince(c, 5.98), 'From now on the Dominion sends raiders to take back places you hold.');
});

/** What the news says as the alarm passes a step from just under it, with the flagship away from home. */
async function newsWhileHunted(at: number): Promise<string> {
  const { c } = await campaign();
  Object.assign(c.state, { alarm: at, hunt: { goal: c.state.ark } });
  return newsSince(c, at - 1);
}

test('patrols that hunt the ark with the flagship are not announced again', async () => {
  assert.equal(await newsWhileHunted(12), 'The alarm rises by 1.');
});

test('raiders are announced again while the flagship hunts the ark', async () => {
  assert.equal(
    await newsWhileHunted(6),
    'The alarm rises by 1. From now on the Dominion sends raiders to take back places you hold.',
  );
});

test("a new campaign doesn't begin with the news of the alarm in the one before", async () => {
  const { p } = await wrecksSearched(0);
  setOut(p.game, 8);
  assert.equal(p.game.campaign.alarmedNow, '');
});

test('what another tab did to the alarm is not said to come from what was done here', async () => {
  const { p, c } = await wrecksSearched(2);
  p.game.showMenu();
  storeCampaign({ ...c.state, alarm: 13 });
  pressWhenReady(p);
  assert.equal(p.game.campaign.run!.state.alarm, 13);
  p.assertSays('map-news', 'The alarm rises by 1.');
  p.assertNeverSays('map-news', 'From now on');
});

test('nothing is said of the alarm once a campaign is over', async () => {
  const { c } = await campaign();
  Object.assign(c.state, { alarm: 9, over: 'won' });
  assert.equal(newsSince(c, 7), '');
});

// ---------------------------------------------------------------- the bar

for (const [alarm, text] of [
  [0, 'raiders at 6'],
  [6, 'patrols at 12'],
  [12, 'flagship at 20'],
  [20, 'flagship sets out'],
] as const) {
  test(`with an alarm of ${alarm} the bar says "${text}"`, async () => {
    const { p, c } = await campaign();
    c.state.alarm = alarm;
    p.game.render();
    p.assertSays('map-alarm', `${alarm} of 20`, text);
  });
}

test('a flagship that has left home still hunts the ark after the alarm has fallen', async () => {
  const { c } = await campaign();
  Object.assign(c.state, { alarm: 3, hunt: { goal: c.state.ark } });
  assert.equal(alarmText(c), 'flagship hunts you');
});

/** How far along the bar of the alarm each of its marks is, in percent. */
const marksOnBar = (p: BareGame) =>
  p
    .html('id="map-alarm"')
    .split('alarm-step')
    .slice(1)
    .map((mark) => mark.match(/left:(\d+)%/)![1]);

test('the bar has a mark for when raiders and patrols come', async () => {
  const { p } = await campaign();
  assert.deepEqual(marksOnBar(p), ['30', '60']);
});

/** The rules with raiders and patrols from these alarms on, as a tweak may have them. */
async function tweaked(from: number, huntFrom: number) {
  const { c } = await campaign();
  c.rules.raids.from = from;
  c.rules.patrols.huntFrom = huntFrom;
  return c;
}

test('the bar names both raiders and patrols if they come at the same alarm', async () => {
  assert.equal(alarmText(await tweaked(10, 10)), 'raiders and patrols at 10');
});

test('the bar names patrols first if a tweak has them come before raiders', async () => {
  assert.equal(alarmText(await tweaked(14, 9)), 'patrols at 9');
});

test('what a tweak puts beyond a full alarm is not on the bar', async () => {
  const { rules } = await tweaked(30, 12);
  assert.deepEqual(
    alarmSteps(rules).map((s) => s.at),
    [12, rules.alarm.max],
  );
});
