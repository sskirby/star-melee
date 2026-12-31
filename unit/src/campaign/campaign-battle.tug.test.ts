// What the campaign makes of a tug of war (src/campaign/campaign-battle.ts): what the player reads, and what it brings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { battleResult, hexInfo, holdText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hexDistance } from '../../../src/maths/hex.ts';
import { questsOf, stepOf } from '../../../src/campaign/quests.ts';
import { World } from '../../../src/sim/sim.ts';
import { run } from '../sim/arena.ts';
import { flyBattle, worldOf } from './campaign-player.ts';
import { readJson } from '../../support/helpers.ts';
import { battle, beside, atGate, beat } from '../sim/tug.set-up.ts';
import { TOW_JOB } from './tug.set-up.ts';
import { atWreck, theyTowed } from './tug.set-up.ts';

const loaded = loadConfig(readJson), { ships, game } = loaded, campaign = campaignRules(loaded), spec = campaign.tugs, kind = campaign.places.find((p) => p.id === 'tug')!;
const end = (w: World) => run(w, w.game.match.endDelay + 0.1);

test('losing the ship that tows it lets it go for others to grab', () => {
  const w = battle(), [a, , c] = w.ships;
  beside(w, a);
  run(w, 0.1);
  w.arena.place(c, w.hulk.x + 100, w.hulk.y);
  run(w, 0.1);
  assert.equal(w.hulk.by, a.id, 'nobody takes it from a line');
  assert.equal(holdText(w), 'Tow it into your gate');
  beat(w, 0);
  run(w, 0.05);
  assert.equal(w.hulk.by, c.id);
  assert.equal(holdText(w), 'They have the wreck: stop them');
});

test('beating the others wins too, and once it is decided the wreck changes nothing', () => {
  const w = battle();
  beat(w, 2, 3);
  run(w, 0.1);
  assert.equal(holdText(w), '');
  atGate(w, 1);
  end(w);
  assert.deepEqual([w.over, w.winner, w.towedBy], [true, 0, null]);
});

// ---------------------------------------------------------------- the campaign

/** The shipped campaign with other guards at the wreck, or in the quest. */
const changed = (place: object, quest: object = {}) => ({
  ...campaign, places: campaign.places.map((p) => (p === kind ? { ...p, options: p.options.map((o) => ({ ...o, guards: { ...o.guards!, ...place } })) } : p)),
  quests: { ...campaign.quests, list: campaign.quests.list.map((q) => (q.id === 'tow-job' ? { ...q, steps: q.steps.map((s) => (s.fight ? { ...s, fight: { ...s.fight, guards: { ...s.fight.guards, ...quest } } } : s)) } : q)) },
});

/** The ark's ships have won the tug of war over the wreck. `metal` and `ships`: what the ark had before. */
function wonTug() {
  const { c, y } = atWreck();
  c.act(0);
  const metal = c.state.metal, count = c.state.fleet.length, came = c.settle([[8, 8, 8], [9, 9]], 3, true);
  return { c, y, metal, count, came };
}

test('going for a wreck on the map begins a tug of war', () => {
  const { c } = atWreck();
  assert.ok(c.act(0));
  assert.deepEqual(c.battle!.tug, { side: 0, spec });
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
  assert.equal(battleResult(c, 'won', true, false, false, false, 0).title, 'Towed away');
});

test('a wreck that the others tow away brings nothing', () => {
  const { c, metal, came } = theyTowed();
  assert.deepEqual([c.state.metal, came.blueprints], [metal, []]);
});

test('after the others have towed a wreck away, our ships are home and the ark stays', () => {
  const { c, ark } = theyTowed();
  assert.deepEqual([c.state.fleet.length, c.state.ark, c.state.battle], [3, ark, null]);
});

test('a wreck that the others tow away is gone from the map', () => {
  const { c, y } = theyTowed();
  assert.ok(!c.state.places.includes(y));
});

test('if they tow it away as our last ship is lost, the ark falls back', () => {
  const { c, y } = atWreck();
  c.act(0);
  c.settle([[0, 0, 0], [9, 9]], 3, false, 0, [], true);
  assert.ok(hexDistance(c.state.ark, y) > 0);
  assert.equal(c.state.fleet.length, 0);
});

test('the panel tells of the wreck only if it is sure that somebody is after it, and nothing else is the twist', () => {
  const told = (guards: object) => { const { c, y } = atWreck(changed(guards)); assert.ok(y.guards[0].length); return hexInfo(c, y, (id) => ships.find((s) => s.id === id)).facts.some(([what]) => what === 'Tug of war'); };
  assert.deepEqual([{}, { chance: 0.999 }, { holdOut: { seconds: 30, first: 0, every: 10 } }].map(told), [true, false, false]);
});

test('at a place no wreck falls, and what lies in wait in the terrain leaves it alone', () => {
  const { c } = atWreck(changed({ tug: { falls: true } })), waits = campaign.terrain.find((t) => t.battle?.ambush)!;
  c.state.terrain = [{ kind: waits.id, hexes: [{ ...c.state.ark }] }];
  c.act(0);
  assert.deepEqual([c.battle!.tug, c.battle!.ambush, c.battle!.seats.some((s) => s.arrives)], [{ side: 0, spec }, undefined, false]);
});

test('a tow job with a time to last, as a mod may have it, is about that, and is won by beating them too', () => {
  const c = Campaign.start(changed({}, { holdOut: { seconds: 60, first: 0, every: 10 } }), ships, 3);
  c.state.terrain = [];
  c.state.factions = []; // (so that no trust brings blueprints of its own)
  c.state.quests = [TOW_JOB(c)];
  c.fightFor(questsOf(c)[0]);
  assert.equal(c.battle!.tug, undefined);
  assert.deepEqual(c.settle([[8, 8, 8], [0]], 3, false).quests?.map((q) => q.how), ['done']);
});

test('the tow job: find the ship, tow it out, and it is yours, or it is gone', () => {
  for (const saved of [true, false]) {
    const c = Campaign.start(campaign, ships, 3);
    c.state.terrain = [];
    c.state.places = c.state.places.filter((p) => hexDistance(p, c.state.ark) > 0);
    c.state.quests = [TOW_JOB(c)];
    const [q] = questsOf(c);
    assert.ok(stepOf(c, q).fight!.guards.tug!.falls);
    assert.ok(c.fightFor(q));
    assert.deepEqual(c.battle!.tug, { side: 0, spec, falls: true });
    const n = c.state.fleet.length, came = c.settle([[8, 8, 8], saved ? [9] : [0]], 3, saved);
    assert.equal(c.state.fleet.length, n + (saved ? 1 : 0), 'beating the guard is not enough');
    assert.deepEqual(came.quests?.map((one) => one.how), [saved ? 'done' : 'failed']);
  }
});

test('computers fly the campaign\'s own battle for it to its end', () => {
  const { c } = atWreck();
  c.act(0);
  assert.ok(worldOf(game, c.battle!).hulks.length);
  const [[ours, theirs]] = flyBattle(game, c.battle!);
  assert.ok(ours.length && theirs.length);
});
