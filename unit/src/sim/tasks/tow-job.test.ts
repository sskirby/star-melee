// Tow job (src/sim/tasks/tow-job.ts): a wreck that falls, which one side tows home before it burns up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import type { Fight } from '../../../../src/sim/fight.ts';
import { goalOf } from '../../../../src/sim/tasks/wreck.ts';
import { callWayOut } from '../../../../src/sim/gates/way-out.ts';
import type { Wreck, Well } from '../../../../src/sim/world/entities.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import { calm, eventsOf, lose, playOut, put, run } from '../arena.ts';
import { readJson } from '../../../support/helpers.ts';
import { atGate, beside, fight } from './wreck.set-up.ts';
import { into } from '../gates/way-out.set-up.ts';
import { NO_SIDE, OURS, THEIRS } from '../../../../src/sim/world/sides.ts';

const campaign = campaignRules(loadConfig(readJson)),
  spec = campaign.tugs;

const SIX_SEEDS = [1, 2, 3, 4, 5, 6];
/** A wreck that falls, left alone until it is gone, with every ship kept far out of its way. */
function fallen(seed: number) {
  const w = fight({ falls: true, rules: calm, seed });
  for (const s of w.ships) w.arena.place(s, 2200, 1200);
  while (w.wrecks.length && w.time < 120) {
    for (const s of w.ships) put(s, 2200, 1200);
    w.step();
  }
  return w;
}

test('only the side that tows it home has a gate for a wreck that falls', () => {
  for (const seed of SIX_SEEDS) {
    const w = fight({ falls: true, rules: calm, seed });
    assert.deepEqual([!!goalOf(w, OURS), !!goalOf(w, THEIRS)], [true, false]);
  }
});

test('one that falls spirals down in a while and burns up', () => {
  for (const w of SIX_SEEDS.map(fallen)) {
    assert.ok(w.time > 20 && w.time < 60, `down after ${w.time} s`);
    assert.equal(w.towedBy, NO_SIDE);
  }
});

test('once a wreck has burned up, the others have won', () => {
  for (const w of SIX_SEEDS.map(fallen)) {
    playOut(w);
    assert.deepEqual([w.over, w.winner], [true, THEIRS]);
  }
});

test('once a wreck has burned up, the ships of the others can still be lost', () => {
  const w = fallen(1);
  lose(w, 2);
  assert.equal(w.ships[2].crew, 0);
});

/** A wreck that falls, with both of the others beaten. */
function othersBeaten() {
  const w = fight({ falls: true });
  lose(w, 2, 3);
  run(w, 5);
  return w;
}

test("the others can't hook a wreck that falls", () => {
  const w = fight({ falls: true }),
    [, , c] = w.ships;
  beside(w, c);
  run(w, 0.1);
  assert.equal(w.wreck.by, null);
});

test("beating the others doesn't end a fight over a wreck that falls", () => {
  assert.equal(othersBeaten().endTimer, null);
});

test('a wreck that falls is saved by hooking it and towing it home, also with the others beaten', () => {
  const w = othersBeaten(),
    [a] = w.ships;
  beside(w, a);
  run(w, 0.1);
  assert.equal(w.wreck.by, a.id);
  atGate(w, OURS);
  w.arena.place(a, w.wreck.x, w.wreck.y + 60);
  run(w, 0.1);
  playOut(w);
  assert.deepEqual([w.towedBy, w.winner], [OURS, OURS]);
});

test('a wreck that falls is lost with nobody left to save it', () => {
  const w = fight({ falls: true });
  lose(w, 0, 1);
  playOut(w);
  assert.deepEqual([w.over, w.winner], [true, THEIRS]);
});

test('a wreck that falls is not saved by leaving the fight', () => {
  const w = fight({ falls: true, wayOut: campaign.retreat });
  callWayOut(w, OURS);
  run(w, campaign.retreat.openSeconds + 0.1);
  into(w, ...w.ships.slice(0, 2));
  lose(w, 2, 3);
  playOut(w);
  assert.notEqual(w.winner, OURS);
});

test('a wreck that burns once the fight is decided is no news', () => {
  const w = fight({ falls: true }),
    body = w.centralBody;
  lose(w, 0, 1);
  run(w, 0.1);
  assert.notEqual(w.endTimer, null);
  w.arena.place(w.wreck, body.x + body.r, body.y);
  run(w, 0.1);
  assert.deepEqual([w.wrecks.length, w.towedBy], [0, null]);
});

/** Sends the wreck to the left into something solid, from just to the right of it. */
function hurlAt(w: Fight & { wreck: Wreck }, thing: Point & { r: number }) {
  w.arena.place(w.wreck, thing.x + thing.r + w.wreck.r + 20, thing.y);
  Object.assign(w.wreck, { vx: -200, vy: 0 });
}

/** A singularity here that pulls at nothing. */
function singularityAt(w: Fight, { x, y }: Point): Well {
  const well: Well = {
    id: 9999,
    kind: 'well',
    r: 40,
    owner: w.ships[0],
    GM: 0,
    x,
    y,
    vx: 0,
    vy: 0,
    radius: 300,
    softening: 50,
    t: 9,
    duration: 9,
    color: '#ffffff',
    alive: true,
  };
  w.wells.push(well);
  return well;
}

test('a wreck that falls bounces off a singularity too', () => {
  const w = fight({ falls: true });
  hurlAt(w, singularityAt(w, { x: 900, y: 600 }));
  run(w, 0.5);
  assert.ok(w.wreck.alive && w.wreck.vx > 0, `${w.wreck.vx}`);
});

/** One of ours has just hooked a wreck that falls, and it comes down. Two have to burn up, so the fight goes on. */
function burnsOnTheLine() {
  const w = fight({ tug: { side: OURS, spec, falls: true, wins: 2, burns: 2 } }),
    [a] = w.ships,
    { centralBody: body } = w;
  beside(w, a);
  run(w, 0.05);
  assert.equal(w.wreck.by, a.id);
  w.drainEvents();
  w.arena.place(w.wreck, body.x + body.r, body.y);
  w.arena.place(a, body.x + body.r + spec.line, body.y); // (near enough that the line doesn't snap)
  w.step();
  return { w, a };
}

test('a ship turns freely again once the wreck on its line has burned up', () => {
  assert.equal(burnsOnTheLine().a.towing, undefined);
});

test('a wreck that burns up explodes', () => {
  assert.equal(eventsOf(burnsOnTheLine().w, 'explosion').length, 1);
});
