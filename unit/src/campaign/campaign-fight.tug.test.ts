// What the campaign makes of a tug of war (src/campaign/campaign-fight.ts): how the fight ends, and what it brings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import type { NamedMission } from '../../../src/config/campaign-types.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { fightHeadline, holdText } from '../../../src/campaign/fight-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hexDistance } from '../../../src/maths/hex.ts';
import { stepOf } from '../../../src/campaign/quests.ts';
import { run, playOut, lose } from '../sim/arena.ts';
import { endFight, WON } from './fight-result.set-up.ts';
import { flyFight, worldOf } from './campaign-player.ts';
import { readJson } from '../../support/helpers.ts';
import { fight, beside, atGate } from '../sim/tasks/wreck.set-up.ts';
import { TOW_JOB, atWreck, theyTowed, changed } from './tug.set-up.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';
import { questsOf } from '../../../src/campaign/quest-state.ts';

const loaded = loadConfig(readJson),
  { ships, game } = loaded,
  campaign = campaignRules(loaded),
  spec = campaign.tugs;
test('losing the ship that tows it lets it go for others to grab', () => {
  const w = fight(),
    [a, , c] = w.ships;
  beside(w, a);
  run(w, 0.1);
  w.arena.place(c, w.wreck.x + 100, w.wreck.y);
  run(w, 0.1);
  assert.equal(w.wreck.by, a.id, 'nobody takes it from a line');
  assert.equal(holdText(w), 'Tow it into your gate');
  lose(w, 0);
  run(w, 0.05);
  assert.equal(w.wreck.by, c.id);
  assert.equal(holdText(w), 'They have the wreck: stop them');
});

test('beating the others wins too, and once it is decided the wreck changes nothing', () => {
  const w = fight();
  lose(w, 2, 3);
  run(w, 0.1);
  assert.equal(holdText(w), '');
  atGate(w, THEIRS);
  playOut(w);
  assert.deepEqual([w.over, w.winner, w.towedBy], [true, OURS, null]);
});

/** The ark's ships have won the tug of war over the wreck. `metal` and `count` (of the fleet): what the ark had before. */
function wonTug() {
  const { c, y } = atWreck();
  c.act(0);
  const metal = c.state.metal,
    count = c.state.fleet.length,
    came = endFight(c, { ours: [8, 8, 8], theirs: [9, 9], flew: 3, task: { kind: 'wreck', to: 'us' } });
  return { c, y, metal, count, came };
}

test('going for a wreck on the map begins a tug of war', () => {
  const { c } = atWreck();
  assert.ok(c.act(0));
  assert.deepEqual(c.fight!.tug, { side: OURS, spec, wins: 1 });
});

test('whoever tows a wreck away has what it holds', () => {
  const { c, metal, count, came } = wonTug();
  assert.equal(c.state.metal - metal, 40);
  assert.equal(came.blueprints.length, 1);
  assert.equal(c.state.fleet.length, count);
});

test('a wreck that was towed away is gone from the map, and the result says so', () => {
  const { c, y } = wonTug();
  assert.ok(!c.state.places.includes(y));
  assert.equal(fightHeadline(c, { ...WON, task: { kind: 'wreck', to: 'us' } }).title, 'Towed away');
});

test('a wreck that the others tow away brings nothing', () => {
  const { c, metal, came } = theyTowed();
  assert.deepEqual([c.state.metal, came.blueprints], [metal, []]);
});

test('after the others have towed a wreck away, our ships are home and the ark stays', () => {
  const { c, ark } = theyTowed();
  assert.deepEqual([c.state.fleet.length, c.state.ark, c.state.fight], [3, ark, null]);
});

test('a wreck that the others tow away is gone from the map', () => {
  const { c, y } = theyTowed();
  assert.ok(!c.state.places.includes(y));
});

test('if they tow it away as our last ship is lost, the ark falls back', () => {
  const { c, y } = atWreck();
  c.act(0);
  endFight(c, { ours: [0, 0, 0], theirs: [9, 9], flew: 3, task: { kind: 'wreck', to: 'them' } });
  assert.ok(hexDistance(c.state.ark, y) > 0);
  assert.equal(c.state.fleet.length, 0);
});

/** The fight at a place whose guards have this mission, with terrain under the ark that hides an ambush. */
function wreckInAmbushTerrain(mission: NamedMission) {
  const { c } = atWreck(changed({ mission })),
    waits = campaign.terrain.find((t) => t.fight?.ambush)!;
  c.state.terrain = [{ kind: waits.id, hexes: [{ ...c.state.ark }] }];
  c.act(0);
  return c.fight!;
}

test('at a place no wreck falls', () => {
  assert.equal(wreckInAmbushTerrain({ id: 'tow' }).tug, undefined);
});

test('what lies in wait in the terrain leaves a tug of war alone', () => {
  const b = wreckInAmbushTerrain({ id: 'tug' });
  assert.deepEqual([b.ambush, b.seats.some((s) => s.arrives)], [undefined, false]);
});

test('a quest in which a mod has you hold out is won by beating them too', () => {
  const c = Campaign.start(
    changed({}, { mission: { id: 'hold-out', tasks: { holdOut: { toTheEnd: false } } } }),
    ships,
    3,
  );
  c.state.terrain = [];
  c.state.factions = []; // (so that no trust brings blueprints of its own)
  c.state.quests = [TOW_JOB(c)];
  c.fightFor(questsOf(c)[0]);
  assert.equal(c.fight!.tug, undefined);
  assert.deepEqual(
    endFight(c, { ours: [8, 8, 8], theirs: [0], flew: 3 }).quests?.map((q) => q.how),
    ['done'],
  );
});

/** The ark is where the tow job is, before its fight. */
function atTowJob() {
  const c = Campaign.start(campaign, ships, 3);
  c.state.terrain = [];
  c.state.places = c.state.places.filter((p) => hexDistance(p, c.state.ark) > 0);
  c.state.quests = [TOW_JOB(c)];
  const [q] = questsOf(c);
  return { c, q };
}

test('the fight of the tow job is a tug of war over a wreck that falls', () => {
  const { c, q } = atTowJob();
  assert.equal(stepOf(c, q).fight!.guards.mission!.id, 'tow');
  assert.ok(c.fightFor(q));
  assert.deepEqual(c.fight!.tug, { side: OURS, spec, falls: true, wins: 1 });
});

for (const [saved, task, what] of [
  [true, { kind: 'wreck', to: 'us' }, 'a ship that is towed out in the tow job is yours'],
  [false, { kind: 'none' }, 'beating the guard of the tow job is not enough: the ship is gone'],
] as const) {
  test(what, () => {
    const { c, q } = atTowJob();
    c.fightFor(q);
    const n = c.state.fleet.length,
      came = endFight(c, { ours: [8, 8, 8], theirs: saved ? [9] : [0], flew: 3, task });
    assert.equal(c.state.fleet.length, n + (saved ? 1 : 0));
    assert.deepEqual(
      came.quests?.map((one) => one.how),
      [saved ? 'done' : 'failed'],
    );
  });
}

test("computers fly the campaign's own fight for it to its end", () => {
  const { c } = atWreck();
  c.act(0);
  assert.ok(worldOf(game, c.fight!).wrecks.length);
  const { ours, theirs } = flyFight(game, c.fight!).crew;
  assert.ok(ours.length && theirs.length);
});
