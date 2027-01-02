// What the campaign makes of a ship to protect (src/campaign/campaign-fight.ts): how the fight ends, its quest, and what the player reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { fightResultOf } from '../../../src/campaign/fight-result.ts';
import { holdText } from '../../../src/campaign/fight-words.ts';
import { hasFoes } from '../../../src/campaign/quests.ts';
import { incoming, wardLost } from '../../../src/sim/tasks/ward.ts';
import { loadConfig } from '../../../src/config/config.ts';
import type { CampaignStep } from '../../../src/config/campaign-types.ts';
import { byId, until } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { fight, asteroidAt } from '../sim/tasks/ward.set-up.ts';
import { atIt } from './ward.set-up.ts';
import { endFight } from './fight-result.set-up.ts';
import { reload, withRules } from './state.set-up.ts';
import { NO_SIDE, OURS } from '../../../src/sim/world/sides.ts';
import { questsOf } from '../../../src/campaign/quest-state.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded),
  spec = campaign.wards,
  A = byId('starwing_brawler');
const NO_ASTEROIDS = { rocks: { ...spec.rocks, first: 999 } };

test('when its drive is ready it jumps away and the fight is won, also with nobody to fight', () => {
  const w = fight({ change: NO_ASTEROIDS, seconds: 5 }),
    gone: string[] = [];
  w.onEvent = (ev) => gone.push(ev.type);
  assert.match(holdText(w), /^Jump drive ready in 5 s$/);
  until(w, () => w.decided);
  w.step();
  assert.deepEqual([w.wards.length, wardLost(w), gone.includes('gate'), holdText(w)], [0, false, true, '']);
  until(w, () => w.over);
  assert.equal(w.winner, OURS);
  assert.deepEqual(fightResultOf(w), {
    crew: { ours: [A.crew], theirs: [] },
    flew: 1,
    rebels: [],
    winner: 'us',
    gotAway: false,
    task: { kind: 'ward', safe: true },
  });
});

test('if it is destroyed the fight is lost, though our ships are there and the time runs out during the end', () => {
  const w = fight({ change: { ...NO_ASTEROIDS, hp: 10 }, seconds: 2.6 });
  asteroidAt(w, 500, 200);
  until(w, () => !w.wards.length);
  assert.ok(wardLost(w));
  assert.deepEqual(incoming(w), []);
  until(w, () => w.over);
  assert.deepEqual([w.winner, w.decided], [NO_SIDE, false]);
  const { winner, task } = fightResultOf(w);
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
    [ward!.spec, ward!.look.id, holdOut, setting!.body, seats.every((s) => s.side === OURS)],
    [spec, spec.ship, { side: OURS, seconds: 60, toTheEnd: true }, 'planet', true],
  );
});

for (const [name, task, how, paid] of [
  ['the quest is done when the ship is saved', { kind: 'ward', safe: true }, 'done', true],
  ['the quest has failed when the ship is destroyed', { kind: 'ward', safe: false }, 'failed', false],
] as const) {
  test(name, () => {
    const { c, metal } = coldStart(),
      came = endFight(c, { ours: [8, 8, 8], theirs: [], flew: 3, task });
    assert.deepEqual(
      came.quests!.map((one) => one.how),
      [how],
    );
    assert.equal(c.state.metal > metal, paid);
  });
}

test('a campaign that is left in the middle of this fight is taken up again', () => {
  assert.ok(reload(coldStart().c)?.fight?.ward);
});

test('a campaign that is left in the middle of this fight loads also when a tweak has taken its mission away', () => {
  const { c } = coldStart();
  withRules(c, { missions: campaign.missions.filter((m) => m.id !== 'jump-ship') });
  assert.ok(reload(c)?.fight);
});

test('a tweak to the time of a melee leaves this fight its own', () => {
  const missions = structuredClone(campaign.missions);
  Object.assign(missions.find((m) => m.id === 'jump-ship')!.tasks.holdOut!, { seconds: 20, toTheEnd: false });
  const c = atIt({ ...campaign, missions });
  c.fightFor(questsOf(c)[0]);
  assert.deepEqual(c.fight!.holdOut, { side: OURS, seconds: 60, toTheEnd: true });
});

/** The campaign's rules with the ship to protect in a fight that can be won before the time is up. */
function wardThatCanBeWon(): CampaignRules {
  const beatable = (plan: NonNullable<CampaignStep['fight']>) => ({
    ...plan,
    ship: true,
    guards: { ...plan.guards!, mission: { id: 'jump-ship', tasks: { holdOut: { toTheEnd: false } } } },
  });
  const list = campaign.quests.list.map((q) =>
    q.id === 'cold-start' ? { ...q, steps: q.steps.map((s) => (s.fight ? { ...s, fight: beatable(s.fight) } : s)) } : q,
  );
  return { ...campaign, quests: { ...campaign.quests, list } };
}

test('there is no ship to protect in a fight that can be won before the time is up', () => {
  const c = atIt(wardThatCanBeWon());
  c.state.quests![0].ship = ships[0].id;
  c.fightFor(questsOf(c)[0]);
  assert.equal(c.fight!.ward, undefined);
});
