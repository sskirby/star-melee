// What the campaign makes of the ark's help in a fight (src/campaign/campaign-fight.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextInReserve } from '../../../src/fight-setup/ark-help.ts';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { crewLeft, flewIn } from '../../../src/campaign/fight-result.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { byId } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { wellEquipped } from './equipped.ts';
import { reserveWaiting, reserveIn } from '../fight-setup/ark-help.set-up.ts';
import { OURS } from '../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded);
const A = byId('iron_swarm');

test('before it is called, the ship in reserve is named, and only three have flown in', () => {
  const { w } = reserveWaiting();
  assert.equal(nextInReserve(w)?.id, A.id);
  assert.equal(flewIn(w, OURS), 3);
});

test('the fleet counts a ship that was called early', () => {
  const w = reserveIn();
  assert.equal(flewIn(w, OURS), 4);
  assert.equal(crewLeft(w, OURS).length, 4);
});

/** A well equipped ark with five ships, whose quest has begun its duel. */
function inQuestDuel() {
  const c = wellEquipped(Campaign.start(campaign, ships, 3)),
    [first] = c.state.fleet;
  while (c.state.fleet.length < 5) c.state.fleet.push({ ...first });
  const card = campaign.quests.list.find((q) => q.id === 'last-duel')!,
    step = card.steps.findIndex((s) => s.fight);
  c.state.quests = [{ id: card.id, ship: 'kharr_raptor', step, at: { ...c.state.ark }, until: 99, guards: [] }];
  assert.ok(c.fightFor(c.state.quests[0]) !== false);
  return c;
}

test("there is no help in a quest's duel", () => {
  const { help: none, seats } = inQuestDuel().fight!;
  assert.deepEqual(
    [none, seats.map((s) => [s.side, s.empty])],
    [
      undefined,
      [
        [0, undefined],
        [1, undefined],
      ],
    ],
  );
});
