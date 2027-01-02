// What the campaign makes of ships that leave a fight (src/campaign/campaign-fight.ts): who got away, and what the player reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { crewLeft, flewIn } from '../../../src/campaign/fight-result.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { callWayOut, stillHere, wayOutOf } from '../../../src/sim/gates/way-out.ts';
import { holdText } from '../../../src/campaign/fight-words.ts';
import { byId, destroy, run, playOut } from '../sim/arena.ts';
import { arkAt } from './ark.set-up.ts';
import { crews, endFight } from './fight-result.set-up.ts';
import { readJson } from '../../support/helpers.ts';
import { fight, into, openWayOut, oneAway, bothAway, fightLeft, calledOff } from '../sim/gates/way-out.set-up.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded),
  { openSeconds } = campaign.retreat;
const A = byId('iron_swarm'),
  B = byId('chrome_raider');

/** The first ship waits at the gate, a moment before it opens. */
function atClosedGate(): Fight {
  const w = fight();
  callWayOut(w, OURS);
  into(w, w.ships[0]);
  run(w, openSeconds - 0.1);
  return w;
}

test('nobody gets away before the gate is open', () => {
  const w = atClosedGate();
  assert.ok(w.ships[0].alive);
  assert.equal(holdText(w), 'Gate opens in 1 s');
});

test('an open gate stands open until the ships fly into it', () => {
  const w = atClosedGate();
  Object.assign(w.ships[0], { x: 0, y: -1000 });
  run(w, 20);
  assert.deepEqual([wayOutOf(w, OURS)!.t, w.endTimer, stillHere(w)], [0, null, 2]);
  assert.equal(holdText(w), 'Into the gate: 2 to go');
});

test('a ship that reaches the gate has got away, and the fight goes on for the other', () => {
  const { w, a } = oneAway();
  assert.deepEqual([a.alive, a.flewOff, w.endTimer, holdText(w)], [false, true, null, 'Into the gate: 1 to go']);
});

test('once all ships are away, the fight is ending', () => {
  const w = bothAway();
  assert.deepEqual([w.endTimer !== null, holdText(w)], [true, '']);
});

test('ships that get away keep the crew they had, and those in reserve stay at home', () => {
  const w = fightLeft();
  assert.deepEqual(crewLeft(w, OURS), [3, B.crew, B.crew, A.crew], 'those in reserve stayed at home');
  assert.equal(flewIn(w, OURS), 2);
});

test('no enemy gets through the way out', () => {
  const w = openWayOut(fight()),
    c = w.ships[2];
  w.arena.place(c, wayOutOf(w, OURS)!.x, wayOutOf(w, OURS)!.y);
  run(w, 0.05);
  assert.ok(c.alive);
});

test('who is shot down on the way out is lost', () => {
  const w = openWayOut(fight()),
    [a, b] = w.ships;
  into(w, a);
  destroy(w, b);
  playOut(w);
  assert.deepEqual([w.over, w.winner, crewLeft(w, OURS).slice(0, 2)], [true, THEIRS, [a.crew, 0]]);
});

test('the ships that never came in stay with the fleet', () => {
  assert.deepEqual(crewLeft(calledOff().w, OURS), [A.crew, 0, B.crew, A.crew]);
});

/**
 * The ark's ships have left the fight at a mine: one had lost 2 crew, and they had beaten one of the three who guard it.
 * `from`: where the ark came from. `left`: the crew that each of its ships had then.
 */
function leftMine() {
  const mine = campaign.places.find((p) => p.id === 'mine')!,
    c = Campaign.start({ ...structuredClone(campaign), terrain: [], places: [{ ...mine, count: 1 }] }, ships, 1),
    [p] = c.state.places,
    { from } = c.state;
  arkAt(c, p);
  p.guards = [[A.id, B.id, B.id]];
  c.act(0);
  const [first, ...others] = crews(c),
    left = [first - 2, ...others];
  const came = endFight(c, { ours: left, theirs: [0, 5, B.crew] });
  return { c, p, from, came, left };
}

test('the ark falls back from a fight that was left', () => {
  const { c, p, from } = leftMine();
  assert.deepEqual([c.state.ark, p.ours], [from, false]);
});

test('ships that left a fight keep the crew they had', () => {
  const { c, came, left } = leftMine();
  assert.deepEqual([came.lost, crews(c)], [[], left]);
});

test('those who guard a place that was left stay, but for the ones that were beaten', () => {
  assert.deepEqual(leftMine().p.guards, [[B.id, B.id]]);
});
