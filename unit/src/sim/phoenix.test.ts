// The ark's phoenix core (src/sim/phoenix.ts): the first ship of a side that is lost in a battle comes back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shipsDown } from '../../../src/fight-setup/ark-help.ts';
import { crewLeft, flewIn } from '../../../src/campaign/campaign-battle.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { teamSeats } from '../../../src/sim/seats.ts';
import { shipAfter, shipsToCome } from '../../../src/sim/gates.ts';
import { World } from '../../../src/sim/sim.ts';
import { byId, hold, run, weightless } from './arena.ts';

const A = byId('iron_swarm'), B = byId('chrome_raider'), C = byId('talon_interceptor');
const HALF = Math.ceil(A.crew / 2);

/** Ships of a side with a phoenix core, `wing` of them at once, against two that nothing hurts. */
function battle(ours = [A, C, C], wing = 1): World {
  const teamFleets = [ours, [B, B]], w = new World(weightless, teamSeats(teamFleets, [...Array<number>(wing).fill(0), 1]), { seed: 2, teamFleets, phoenix: { side: 0, crewShare: 0.5 } });
  w.asteroids.length = 0;
  for (const s of w.ships) s.invuln = s.side ? 999 : 0;
  return w;
}
const lose = (w: World, seat = 0) => { Object.assign(w.ships[seat], { alive: false, crew: 0, lostFor: 0 }); w.step(w.ships.map(() => ({}))); };
const untilNext = (w: World) => run(w, w.game.match.gate.waitSeconds + 0.1);
/** The first ship was lost, and is back. */
function back(ours?: typeof A[], wing?: number): World {
  const w = battle(ours, wing);
  lose(w);
  untilNext(w);
  return w;
}

test('the first ship that is lost comes back with half its crew', () => {
  const [s] = back().ships;
  assert.deepEqual([s.alive, s.cfg.id, s.nth, s.crew], [true, A.id, 0, HALF]);
});

test('a ship that has room for more than its crew comes back with half of that crew', () => {
  const leech = byId('mire_leech');
  assert.ok(leech.crewMax! > leech.crew);
  assert.equal(back([leech]).ships[0].crew, leech.crew / 2);
});

test('it comes back even if there is no other ship left', () => {
  const w = battle([A]);
  lose(w);
  assert.ok(!w.over && w.endTimer === null);
  untilNext(w);
  assert.ok(w.ships[0].alive);
});

test('it comes back only once', () => {
  const w = back([A]);
  lose(w);
  assert.deepEqual(w.sidesLeft(), [1]);
});

test('the rest of the fleet comes after it', () => {
  const w = back();
  assert.equal(shipsToCome(w, w.ships[0]), 2);
  lose(w);
  untilNext(w);
  assert.deepEqual([w.ships[0].cfg.id, w.ships[0].nth], [C.id, 1]);
});

test('a partner that is lost meanwhile gets the next ship of the fleet', () => {
  const w = battle([A, C, B], 2);
  lose(w);
  lose(w, 1);
  untilNext(w);
  assert.deepEqual(w.ships.slice(0, 2).map((s) => s.nth), [0, 2]);
});

test('while it is on its way, a partner that is lost has the rest of the fleet to come', () => {
  const w = battle([A, C, B], 2);
  lose(w);
  lose(w, 1);
  assert.deepEqual([shipAfter(w, w.ships[1])?.id, shipsToCome(w, w.ships[1])], [B.id, 1]);
});

for (const guest of ['joins', 'turncoat'] as const) {
  test(`a ship that is none of the fleet (${guest}) doesn't come back`, () => {
    const w = battle([A, C, C], 2);
    Object.assign(w.seats[0], { [guest]: true });
    lose(w);
    assert.ok(!w.ships[0].returns && !w.risen);
  });
}

test('a ship that got away doesn\'t come back', () => {
  const w = battle();
  w.ships[0].left = true;
  lose(w);
  assert.ok(!w.ships[0].returns && !w.risen);
});

test('the enemy\'s ships don\'t come back', () => {
  const w = battle();
  lose(w, 1);
  assert.ok(!w.ships[1].returns && !w.risen);
});

test('a ship that was still on its way back when the battle ended is not lost', () => {
  const w = battle();
  lose(w);
  assert.deepEqual(crewLeft(w, 0), [HALF, C.crew, C.crew]);
});

test('while one is on its way back, the others count with the crew that they have', () => {
  const w = battle([A, C, B], 2), wing = w.ships.findIndex((s, i) => i && !s.side);
  w.ships[wing].crew = 1;
  lose(w);
  assert.deepEqual(crewLeft(w, 0), [HALF, 1, B.crew]);
});

test('a ship that came back counts once', () => {
  const w = back();
  assert.deepEqual([flewIn(w, 0), crewLeft(w, 0)], [1, [HALF, C.crew, C.crew]]);
});

test('guns that avenge lost ships avenge it once, though it is back', () => {
  const w = battle();
  lose(w);
  assert.equal(shipsDown(w), 1);
  untilNext(w);
  assert.equal(shipsDown(w), 1);
});

test('they avenge it once, also with a partner in the battle', () => {
  const w = battle([A, C, B], 2);
  lose(w);
  assert.equal(shipsDown(w), 1);
});

test('a saved battle goes on the same, with a ship on its way back', () => {
  const w = battle(), other = battle(), play = (one: World) => { hold(one, 6, [{ thrust: true }, { left: true }], ...one.ships); return hashWorld(one); };
  lose(w);
  loadWorld(other, saveWorld(w));
  assert.equal(play(other), play(w));
  assert.ok(other.ships[0].alive);
});
