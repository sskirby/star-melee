// What the player is told of the alarm: what raises it, how far it is, and what comes of it (src/campaign-words.ts), on the map of the real game
// (test/campaign-game.ts). How it rises, and what the Dominion does: test/campaign-turns.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alarmNews, alarmSteps, alarmText, END_TURN, hexInfo } from '../src/campaign-words.ts';
import type { Campaign } from '../src/campaign.ts';
import { arkAt, campaign, lose } from './campaign-game.ts';

/** The alarm's line in the panel of the first place of a kind. Undefined if there is none. */
function alarmAt(c: Campaign, kind: string, visited: boolean): string | undefined {
  const place = c.state.places.find((p) => p.kind === kind)!;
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

test('a place that the ark hasn\'t been to doesn\'t say how much alarm it adds', async () => {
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
  p.game.campaign.onFleet((x) => x.fillAll());
  p.assertSays('map-news', 'The alarm rises by 1.');
});

test('the result of a battle says by how much the alarm rose', async () => {
  const { p, c } = await campaign(), { state } = c;
  arkAt(p, c, 'mine');
  state.alarm = 2;
  p.press('Space');
  lose(p, ...p.game.world!.ships.flatMap((s, i) => (s.side ? [i] : [])));
  while (p.game.state === 'playing') p.tick(60);
  assert.equal(state.alarm, 3);
  p.assertSays('battle-news', 'The alarm rises by 1.');
});

test('the end of a turn doesn\'t mention its little bit of alarm', async () => {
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

test('nothing is said of the alarm once a campaign is over', async () => {
  const { c } = await campaign();
  Object.assign(c.state, { alarm: 9, over: 'won' });
  assert.equal(alarmNews(c, { alarm: 7, turn: c.state.turn }), '');
});

// ---------------------------------------------------------------- the bar

for (const [alarm, text] of [[0, 'raiders at 6'], [6, 'patrols hunt you at 12'], [12, 'the flagship comes at 20'], [20, 'the flagship hunts you']] as const) {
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
  assert.equal(alarmText(c), 'the flagship hunts you');
});

test('the bar has a mark for when raiders and patrols come', async () => {
  const { p } = await campaign();
  assert.equal(p.html('id="map-alarm"').split('alarm-step').length - 1, 2);
});

test('what a tweak puts beyond a full alarm is not on the bar', async () => {
  const { c: { rules } } = await campaign();
  assert.deepEqual(alarmSteps({ ...rules, raids: { ...rules.raids, from: 30 } }).map((s) => s.at), [rules.patrols.huntFrom, rules.alarm.max]);
});
