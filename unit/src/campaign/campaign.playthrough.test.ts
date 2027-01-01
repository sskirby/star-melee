// The shipped campaign (src/campaign/campaign.ts), played from start to end by a computer (campaign-player.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { flyBattle, playTurn } from './campaign-player.ts';
import { game, readUpgraded, shipped, ships, upgrades } from './campaign.set-up.ts';

/** Does this quest (id) of the shipped campaign give a ship, however it ends? */
const givesShip = (quest: string) =>
  shipped.quests.list.some(
    ({ id, gives, steps }) =>
      id === quest &&
      [gives, ...steps.flatMap((step) => step.choose?.map((end) => end.gives) ?? [])].some((g) => g?.ship),
  );
/** The computer plays a turn. Returns how many of the quests that ended in it give a ship, which needs no dock. */
function playTurnCountingGifts(c: Campaign): number {
  const jobs = c.state.quests?.map((q) => q.id) ?? [];
  playTurn(c, (battle) => flyBattle(game, battle));
  return jobs.filter((id) => givesShip(id) && !c.state.quests?.some((q) => q.id === id)).length;
}
/** Is everything on a hex of its own? */
const allApart = ({ state }: Campaign) =>
  new Set(state.places.map((p) => `${p.row} ${p.col}`)).size === state.places.length;

test('computers can play the shipped campaign to its end', () => {
  // (With an alarm that rises fast, as this player would dawdle for longer than the test has.)
  const quick = { ...shipped, alarm: { ...shipped.alarm, eachTurn: 1 } },
    c = Campaign.start(quick, ships, 1, upgrades);
  while (!c.state.over && c.state.turn < 60) {
    const had = c.state.fleet.length,
      got = playTurnCountingGifts(c);
    assert.ok(c.state.metal >= 0 && c.state.crew >= 0 && c.state.fleet.length <= Math.max(c.ark.docks, had) + got);
    assert.ok(readUpgraded(c), `turn ${c.state.turn} can be kept`);
    assert.ok(allApart(c), `turn ${c.state.turn}: everything on a hex of its own`);
  }
  assert.ok(c.state.over, 'it ends');
  assert.ok(c.state.battles >= 4, `${c.state.battles} battles`);
});
