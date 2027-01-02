// The ark's phoenix core (src/sim/gates/phoenix.ts): the first ship of a side that is lost in a fight comes back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashWorld, loadWorld, saveWorld } from '../../../../src/sim/netstate.ts';
import { shipAfter } from '../../../../src/sim/gates/gates.ts';
import { shipsToCome } from '../../../../src/sim/world/fleets.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { byId, hold } from '../arena.ts';
import { fight, lose, back, untilNext } from './phoenix.set-up.ts';
import { THEIRS } from '../../../../src/sim/world/sides.ts';

const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');
const HALF = Math.ceil(A.crew / 2);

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
  const w = fight([A]);
  lose(w);
  assert.ok(!w.over && w.endTimer === null);
  untilNext(w);
  assert.ok(w.ships[0].alive);
});

test('it comes back only once', () => {
  const w = back([A]);
  lose(w);
  assert.deepEqual(w.sidesLeft(), [THEIRS]);
});

test('the rest of the fleet comes after it', () => {
  const w = back();
  assert.equal(shipsToCome(w, w.ships[0]), 2);
  lose(w);
  untilNext(w);
  assert.deepEqual([w.ships[0].cfg.id, w.ships[0].nth], [C.id, 1]);
});

test('a partner that is lost meanwhile gets the next ship of the fleet', () => {
  const w = fight([A, C, B], 2);
  lose(w);
  lose(w, 1);
  untilNext(w);
  assert.deepEqual(
    w.ships.slice(0, 2).map((s) => s.nth),
    [0, 2],
  );
});

test('while it is on its way, a partner that is lost has the rest of the fleet to come', () => {
  const w = fight([A, C, B], 2);
  lose(w);
  lose(w, 1);
  assert.deepEqual([shipAfter(w, w.ships[1])?.id, shipsToCome(w, w.ships[1])], [B.id, 1]);
});

for (const guest of ['joins', 'turncoat'] as const) {
  test(`a ship that is none of the fleet (${guest}) doesn't come back`, () => {
    const w = fight([A, C, C], 2);
    Object.assign(w.seats[0], { [guest]: true });
    lose(w);
    assert.ok(!w.ships[0].returns && !w.risen);
  });
}

test("a ship that got away doesn't come back", () => {
  const w = fight();
  w.ships[0].flewOff = true;
  lose(w);
  assert.ok(!w.ships[0].returns && !w.risen);
});

test("the enemy's ships don't come back", () => {
  const w = fight();
  lose(w, 1);
  assert.ok(!w.ships[1].returns && !w.risen);
});

test('a saved fight goes on the same, with a ship on its way back', () => {
  const w = fight(),
    other = fight(),
    play = (one: Fight) => {
      hold(one, 6, [{ thrust: true }, { left: true }], ...one.ships);
      return hashWorld(one);
    };
  lose(w);
  loadWorld(other, saveWorld(w));
  assert.equal(play(other), play(w));
  assert.ok(other.ships[0].alive);
});
