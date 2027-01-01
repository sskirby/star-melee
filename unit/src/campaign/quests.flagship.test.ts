// The campaign's quests (src/campaign/quests.ts): what becomes of quests once the flagship hunts the ark.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, type Outcome } from '../../../src/campaign/campaign.ts';
import { lend } from '../../../src/campaign/quests.ts';
import { crews, endBattle, foesWith, noneLeft } from './battle-end.set-up.ts';
import { reload } from './state.set-up.ts';
import { entered, on, round } from './quests.set-up.ts';
import { told } from './words.set-up.ts';

test('quests go on while the flagship hunts the ark, and new ones can be taken on', () => {
  const { c, q } = on('trojan-freighter');
  c.state.alarm = c.rules.alarm.max;
  c.endTurn();
  assert.ok(c.hunted);
  assert.deepEqual([c.state.quests, lend(c, q, 'chrome_raider')], [[q], true]);
});

/** Put the flagship beside the ark, where it catches it at the end of the turn. */
function flagshipNear(c: Campaign): void {
  const { row, col } = c.state.ark;
  Object.assign(c.state, {
    places: [],
    noticed: [],
    terrain: [],
    alarm: c.rules.alarm.max,
    flagship: { row, col: col + 1 },
    hunt: { goal: { row, col } },
  });
}

/** The flagship has caught the ark while its only ship was away at the tournament. */
function caughtWithoutShips() {
  const at = entered(),
    { c } = at;
  c.state.fleet = [c.state.fleet[0]];
  round(at, 5);
  assert.deepEqual(c.state.fleet, []);
  flagshipNear(c);
  return { ...at, news: c.endTurn() as { caught: unknown; came?: Outcome } };
}

/** The flagship is about to catch an ark that has a ship away on the trojan freighter. */
function shipStillAway() {
  const { c, q } = on('trojan-freighter');
  lend(c, q, 'chrome_raider');
  flagshipNear(c);
  return c;
}

/** The flagship catches the ark, and every ship that is there is lost. */
const lostBattle = (c: Campaign) => {
  c.endTurn();
  return endBattle(c, { ours: noneLeft(c), theirs: foesWith(c, 9) });
};

test('the last ship is back from a quest when the flagship catches the ark', () => {
  const { c, news } = caughtWithoutShips();
  assert.deepEqual(
    [news.caught, news.came!.quests, crews(c)],
    ['flagship', [{ id: 'tournament', how: 'off', back: 'iron_swarm' }], [5]],
  );
});

test('the player reads that the flagship has called the quest off, and the ship is back', () => {
  const says = told(caughtWithoutShips().news.came);
  assert.ok(says.endsWith(': called off, as the flagship is here. The Iron Swarm is back.'), says);
});

test('a campaign can be kept after the flagship has called a quest off', () => {
  assert.ok(reload(caughtWithoutShips().c));
});

test("the campaign isn't lost while a ship is still away", () => {
  const c = shipStillAway();
  lostBattle(c);
  assert.deepEqual([c.state.over, c.state.fleet], [null, []]);
});

test('the campaign is lost once that ship is lost too', () => {
  const c = shipStillAway();
  lostBattle(c);
  flagshipNear(c);
  lostBattle(c);
  assert.equal(c.state.over, 'lost');
});
