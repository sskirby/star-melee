// What the campaign makes of ships that leave a battle (src/campaign/campaign-battle.ts): who got away, and what the player reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { crewLeft, flewIn } from '../../../src/campaign/campaign-battle.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { World } from '../../../src/sim/sim.ts';
import { callWayOut, stillHere, wayOutOf } from '../../../src/sim/way-out.ts';
import { holdText } from '../../../src/campaign/campaign-words.ts';
import { byId, run } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { battle, into, oneAway, bothAway, fightLeft, calledOff } from '../sim/way-out.set-up.ts';

const loaded = loadConfig(readJson), { ships } = loaded, campaign = campaignRules(loaded), { openSeconds } = campaign.retreat;
const A = byId('iron_swarm'), B = byId('chrome_raider');

/** Until the fight is over. */
const toTheEnd = (w: World) => run(w, w.game.match.endDelay + 0.1);

/** The first ship waits at the gate, a moment before it opens. */
function atClosedGate(): World {
  const w = battle();
  callWayOut(w, 0);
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
  assert.deepEqual([wayOutOf(w, 0)!.t, w.endTimer, stillHere(w)], [0, null, 2]);
  assert.equal(holdText(w), 'Into the gate: 2 to go');
});

test('a ship that reaches the gate has got away, and the fight goes on for the other', () => {
  const { w, a } = oneAway();
  assert.deepEqual([a.alive, a.left, w.endTimer, holdText(w)], [false, true, null, 'Into the gate: 1 to go']);
});

test('once all ships are away, the fight is ending', () => {
  const w = bothAway();
  assert.deepEqual([w.endTimer !== null, holdText(w)], [true, '']);
});

test('ships that get away keep the crew they had, and those in reserve stay at home', () => {
  const w = fightLeft();
  assert.deepEqual(crewLeft(w, 0), [3, B.crew, B.crew, A.crew], 'those in reserve stayed at home');
  assert.equal(flewIn(w, 0), 2);
});

test('who is shot down on the way is lost, and no enemy gets through it', () => {
  const w = battle(), [a, b, c] = w.ships;
  callWayOut(w, 0);
  run(w, openSeconds + 0.1);
  w.arena.place(c, wayOutOf(w, 0)!.x, wayOutOf(w, 0)!.y);
  run(w, 0.05);
  assert.ok(c.alive);
  w.arena.place(c, 0, -1000);
  into(w, a);
  b.invuln = 0;
  w.damageShip(b, 999);
  toTheEnd(w);
  assert.deepEqual([w.over, w.winner, crewLeft(w, 0).slice(0, 2)], [true, 1, [a.crew, 0]]);
});

test('the ships that never came in stay with the fleet', () => {
  assert.deepEqual(crewLeft(calledOff().w, 0), [A.crew, 0, B.crew, A.crew]);
});

test('what there was to do stays on the clock, as those that stay can still do it', () => {
  const w = battle({ holdOut: { side: 0, seconds: 20 } });
  run(w, 5);
  callWayOut(w, 0);
  assert.equal(holdText(w), 'Gate opens in 3 s\nHold out: 15 s');
  const v = battle({ convoy: { side: 1, count: 3, spec: campaign.convoys } });
  callWayOut(v, 0);
  assert.equal(holdText(v), 'Gate opens in 3 s\n3 transports to stop');
});

test('the ark falls back, the ships keep their crew, and who guards the place stays, but for those that were beaten', () => {
  const mine = campaign.places.find((p) => p.id === 'mine')!, c = Campaign.start({ ...structuredClone(campaign), terrain: [], places: [{ ...mine, count: 1 }] }, ships, 1), [p] = c.state.places, { from } = c.state;
  c.state.ark = { row: p.row, col: p.col };
  p.guards = [[A.id, B.id, B.id]];
  c.act(0);
  const crew = c.state.fleet.map((f) => f.crew), [first] = crew;
  const came = c.settle([[first - 2, ...crew.slice(1)], [0, 5, B.crew]]);
  assert.deepEqual([came.lost, c.state.fleet.map((f) => f.crew)], [[], [first - 2, ...crew.slice(1)]]);
  assert.deepEqual([p.guards, c.state.ark, p.held], [[[B.id, B.id]], from, false]);
});
