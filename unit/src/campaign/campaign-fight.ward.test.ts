// What the campaign makes of a ship to protect (src/campaign/campaign-fight.ts): how the fight ends, its quest, and what the player reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { fightEndOf } from '../../../src/campaign/fight-end.ts';
import { fightResult, holdText } from '../../../src/campaign/campaign-words.ts';
import { hasFoes, questsOf } from '../../../src/campaign/quests.ts';
import { incoming, wardLost } from '../../../src/sim/missions/ward.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { byId, until } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { fight, rockAt } from '../sim/missions/ward.set-up.ts';
import { atIt } from './ward.set-up.ts';
import { endFight, WON } from './fight-end.set-up.ts';
import { reload } from './state.set-up.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded),
  spec = campaign.wards,
  A = byId('starwing_brawler');
const NO_ROCKS = { rocks: { ...spec.rocks, first: 999 } };

test('when its drive is ready it jumps away and the fight is won, also with nobody to fight', () => {
  const w = fight({ change: NO_ROCKS, seconds: 5 }),
    gone: string[] = [];
  w.onEvent = (ev) => gone.push(ev.type);
  assert.match(holdText(w), /^Jump drive ready in 5 s$/);
  until(w, () => w.held);
  w.step();
  assert.deepEqual([w.wards.length, wardLost(w), gone.includes('gate'), holdText(w)], [0, false, true, '']);
  until(w, () => w.over);
  assert.equal(w.winner, 0);
  assert.deepEqual(fightEndOf(w), {
    crew: { ours: [A.crew], theirs: [] },
    flew: 1,
    rebels: [],
    winner: 'us',
    gotAway: false,
    task: { kind: 'ward', safe: true },
  });
});

test('if it is destroyed the fight is lost, though our ships are there and the time runs out during the end', () => {
  const w = fight({ change: { ...NO_ROCKS, hp: 10 }, seconds: 2.6 });
  rockAt(w, 500, 200);
  until(w, () => !w.wards.length);
  assert.ok(wardLost(w));
  assert.deepEqual(incoming(w), []);
  until(w, () => w.over);
  assert.deepEqual([w.winner, w.held], [-1, false]);
  const { winner, task } = fightEndOf(w);
  assert.deepEqual([winner, task], ['them', { kind: 'ward', safe: false }]);
});

/** The ark is at the quest, and its fight has begun. */
function coldStart() {
  const c = atIt(),
    [q] = questsOf(c),
    { metal } = c.state;
  assert.ok(hasFoes(c, q), 'there is something to fly for');
  assert.ok(c.fightFor(q));
  return { c, metal };
}

test('the quest is a fight with nobody but us, round a planet', () => {
  const { ward, holdOut, setting, seats } = coldStart().c.fight!;
  assert.deepEqual(
    [ward!.spec, ward!.look.id, holdOut, setting!.body, seats.every((s) => !s.side)],
    [spec, spec.ship, { side: 0, seconds: 60, toTheEnd: true }, 'planet', true],
  );
});

for (const [saved, how, title] of [
  [true, 'done', 'It got away safely'],
  [false, 'failed', 'The ship was destroyed'],
] as const) {
  test(`the quest is ${how} when the ship is ${saved ? 'saved' : 'destroyed'}`, () => {
    const { c, metal } = coldStart(),
      task = { kind: 'ward', safe: saved } as const,
      came = endFight(c, { ours: [8, 8, 8], theirs: [], flew: 3, task });
    assert.deepEqual(
      came.quests!.map((one) => one.how),
      [how],
    );
    assert.equal(c.state.metal > metal, saved);
    assert.equal(
      fightResult(c, { ...WON, winner: saved ? 'us' : 'them', task }, how === 'done' ? 'won' : 'failed').title,
      title,
    );
  });
}

test('a campaign that is left in the middle of this fight is taken up again', () => {
  assert.ok(reload(coldStart().c)?.fight?.ward);
});

/** The campaign's rules with the ship to protect at a place, in a fight that can be won before the time is up. */
function wardAtAPlace(): CampaignRules {
  const list = campaign.quests.list.map((q) =>
    q.id !== 'cold-start'
      ? q
      : {
          ...q,
          steps: q.steps.map((s) =>
            s.fight
              ? {
                  ...s,
                  fight: {
                    ...s.fight,
                    ship: true,
                    guards: { ...s.fight.guards!, holdOut: { ...s.fight.guards!.holdOut!, toTheEnd: false } },
                  },
                }
              : s,
          ),
        },
  );
  return { ...campaign, quests: { ...campaign.quests, list } };
}

test('at a place, or if it can be won before the time is up, `ward` does nothing at all', () => {
  const c = atIt(wardAtAPlace());
  c.state.quests![0].ship = ships[0].id;
  c.fightFor(questsOf(c)[0]);
  assert.deepEqual([c.fight!.ward, c.fight!.setting?.body], [undefined, undefined]);
});
