// What the campaign makes of a fight that is won by lasting (src/campaign/campaign-fight.ts): what the player reads, and what it brings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamSeats } from '../../../src/sim/world/seats.ts';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { crewLeft, flewIn } from '../../../src/campaign/fight-result.ts';
import { holdText } from '../../../src/campaign/fight-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { byId, calm, run, lose, playOut } from '../sim/arena.ts';
import { worldOf } from './campaign-player.ts';
import { readJson } from '../../support/helpers.ts';
import { fight, heldOut } from '../sim/tasks/hold-out.set-up.ts';
import { crews, endFight, noneLeft } from './fight-result.set-up.ts';
import { there, ourStation } from './hold-out.set-up.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';
import { improvementChoices } from '../../../src/campaign/blueprints.ts';

const loaded = loadConfig(readJson),
  { ships, game } = loaded,
  campaign = campaignRules(loaded);
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');

const SIDES = [OURS, OURS, THEIRS, THEIRS];

test("enemies who flew off don't come back, and don't count as beaten", () => {
  const w = heldOut();
  assert.equal(w.ships.filter((s) => s.alive).length, 2, 'and nobody comes back');
  assert.ok(
    crewLeft(w, THEIRS).every((n) => n > 0),
    "they weren't beaten",
  );
});

test('a fight that is decided just before the time is up is not one that was held', () => {
  const w = fight({ arrivals: [0, 0, 0, 0] });
  run(w, 9.5);
  lose(w, 2, 3);
  run(w, 0.1);
  assert.equal(holdText(w), '', 'and the clock is gone');
  playOut(w);
  assert.deepEqual([w.over, w.decided, w.winner], [true, false, OURS]);
});

test('a fight that nobody has to last ends as ever, whoever comes in late', () => {
  const teamFleets = [
      [A, B],
      [B, C],
    ],
    w = new Fight(calm, teamSeats(teamFleets, SIDES), { seed: 2, teamFleets });
  assert.deepEqual([w.decided, w.late, holdText(w)], [false, [false, false, false, false], '']);
});

// ---------------------------------------------------------------- in the campaign

const station = campaign.places.find((p) => p.id === 'station')!,
  { first, every } = station.options[0].guards!.mission!,
  SECONDS = loaded.missions.list.find((m) => m.id === 'hold-out')!.tasks.holdOut!.seconds;

/** The fight at a station that three ships are after has begun. */
function stationAttacked() {
  const c = there([A.id, B.id, C.id]);
  c.act(0);
  return c.fight!;
}

test('at a station the ships come one after the other', () => {
  const { seats } = stationAttacked();
  assert.deepEqual(
    seats.filter((s) => s.side === THEIRS).map((s) => s.arrives),
    [0, 1, 2].map((k) => first! + k * every!),
  );
  assert.ok(seats.every((s) => s.side === THEIRS || !s.arrives));
});

test("at a station the clock is for the ark's side", () => {
  const b = stationAttacked();
  assert.deepEqual(b.holdOut, { side: OURS, seconds: SECONDS });
  assert.equal(holdText(worldOf(game, b)), `Hold out: ${SECONDS} s`);
});

test('after holding out, only the enemy ships that were beaten give a scan', () => {
  assert.deepEqual(
    ourStation().came.scanned?.map((s) => s.id),
    [C.id],
  );
});

test('holding out wins what the station has, and empties it', () => {
  const { c } = ourStation();
  assert.ok(improvementChoices(c).length > 0, 'the scientists are aboard');
  assert.equal(c.state.places.length, 0);
});

test('a fight that was held counts towards an ace for those who flew', () => {
  const { c } = ourStation();
  assert.ok(c.state.fleet.every((s, i) => (s.wins ?? 0) === (i < 2 ? 1 : 0)));
});

test("the ship of the ark's that flew keeps the crew it has at the end", () => {
  const w = fight();
  run(w, 1);
  w.ships[0].crew = 3;
  run(w, 12);
  assert.deepEqual([crewLeft(w, OURS), flewIn(w, OURS)], [[3, B.crew], 2]);
});

const shower = campaign.quests.list.find((q) => q.id === 'shower-season')!;

/** The fight of the quest Shower season has begun, against these. */
function showerSeason(guards = [A.id]) {
  const c = Campaign.start({ ...structuredClone(campaign), terrain: [], enemyWing: { two: 0, three: 0 } }, ships, 3),
    step = shower.steps.findIndex((s) => s.fight);
  c.state.quests = [{ id: shower.id, step, at: { ...c.state.ark }, until: 99, guards }];
  c.fightFor(c.state.quests[0]);
  return c;
}

test('Shower season is held to the end, in a storm that is at its worst before the time is up', () => {
  const { setting, holdOut: rule } = showerSeason().fight!;
  assert.deepEqual([setting?.shower, rule?.toTheEnd, !!setting?.storm], [true, true, true]);
  assert.ok(setting!.storm!.seconds < rule!.seconds, 'at its worst before the time is up');
});

test("Shower season has the campaign's own times for its guards to come", () => {
  const { first = 0, every = 0 } = shower.steps.find((s) => s.fight)!.fight!.guards!.mission!,
    theirs = showerSeason([A.id, B.id]).fight!.seats.filter((s) => s.side === THEIRS);
  assert.deepEqual(
    theirs.map((s) => s.arrives),
    [first, first + every],
  );
});

test('what the campaign says of the arena goes over what the mission says', () => {
  const missions = structuredClone(campaign.missions);
  missions.find((m) => m.id === 'hold-out')!.arena = { shower: true, body: 'star' };
  const c = there([A.id], { setting: { shower: false } }, { missions });
  c.act(0);
  assert.deepEqual([c.fight!.setting!.shower, c.fight!.setting!.body], [false, 'star']);
});

test('the campaign opens no gate at the end of the time, also if the mission of a melee does', () => {
  const missions = structuredClone(campaign.missions);
  Object.assign(missions.find((m) => m.id === 'hold-out')!.tasks.holdOut!, { exit: true });
  const c = there([A.id], {}, { missions });
  c.act(0);
  assert.equal(c.fight!.holdOut!.exit, undefined);
});

for (const [held, left, what] of [
  [true, A.crew, 'is won by a ship that is still there when the time is up'],
  [false, A.crew, 'is lost with our ships, while the other side is still there'],
  [false, 0, 'is lost with our ships, even if the other side is beaten'],
] as const) {
  test(`Shower season ${what}`, () => {
    const c = showerSeason(),
      { crew } = c.state,
      came = endFight(c, {
        ours: held ? crews(c) : noneLeft(c),
        theirs: [left],
        task: { kind: held ? 'lasted' : 'none' },
      });
    assert.deepEqual([came.won ?? false, c.state.crew - crew >= shower.gives!.crew!], [held, held]);
    assert.equal(c.state.quests!.length, 0);
  });
}
