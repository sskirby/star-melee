// The signature Round trip: a way back after a teleport.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability } from '../../../support/helpers.ts';
import { byId, duel, run, until, destroy, weightless, sendWorld } from '../arena.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { isPowered } from '../../../../src/sim/abilities/use.ts';
import { openWayBack } from '../../../../src/sim/field/tear.ts';
import { hashWorld } from '../../../../src/sim/netstate.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import { signed, both, teleported, withMineLayer } from './signatures.set-up.ts';

/** A Navigator that has teleported, and presses again with little energy, as it drifts. */
function pressedAgain(aCfg: ReturnType<typeof signed>) {
  const { w, s, from } = teleported(aCfg);
  s.energy = 3;
  Object.assign(s, { vx: 30, vy: 0 });
  run(w, 0.05, [{ secondary: true }]);
  run(w, 0.7);
  return { home: w.arena.distance(s, from) < 10, vx: Math.round(s.vx), zones: w.zones.length, energy: s.energy };
}

test('Round trip: pressing again within three seconds teleports back to where it came from', () => {
  assert.deepEqual(
    both('fold_navigator', (cfg) => {
      const { home, vx, zones } = pressedAgain(cfg);
      return [home, vx, zones];
    }),
    [
      [false, 30, 0],
      [true, 30, 0],
    ],
  );
});

test('Round trip: the teleport back costs no energy', () => {
  assert.deepEqual(
    both('fold_navigator', (cfg) => pressedAgain(cfg).energy > 3),
    [true, true],
  );
});

/** The way back is open, and the key that took the ship there is still down after a second. */
function keyHeld() {
  const held = teleported();
  held.s.prev = { secondary: true };
  run(held.w, 1, [{ secondary: true }]);
  return held;
}

test('Round trip: a key that is still down does not take the way back', () => {
  const { w, s } = keyHeld();
  assert.equal(s.spool, null);
  assert.ok(isPowered(w, s, 'secondary'));
});

test('Round trip: the way back needs no energy', () => {
  const { w, s } = keyHeld();
  s.energy = 0;
  assert.ok(isPowered(w, s, 'secondary'));
});

test('Round trip: the way back closes after three seconds', () => {
  const late = teleported();
  run(late.w, 3.1);
  assert.equal(late.w.zones.length, 0);
  late.s.energy = 30;
  run(late.w, 0.05, [{ secondary: true }]);
  assert.deepEqual([!!late.s.spool, late.s.spool?.back], [true, undefined], 'by then it is a teleport of its own');
});

/** A Navigator that has taken its way back just before that closed. */
function backInTheNickOfTime() {
  const last = teleported();
  last.w.zones[0].t = 0.05;
  run(last.w, 0.03, [{ secondary: true }]);
  run(last.w, 0.7);
  return last;
}

test('Round trip: a way back begun in time gets there', () => {
  const { w, s, from } = backInTheNickOfTime();
  assert.ok(w.arena.distance(s, from) < 10);
});

test('Round trip: there is no way back from the way back', () => {
  const { w, s } = backInTheNickOfTime();
  s.energy = 30;
  run(w, 0.05, [{ secondary: true }]);
  assert.equal(s.spool?.back, undefined);
});

/** From now on there is a singularity of radius 40 beside this place, to whatever asks the world for its solid bodies. */
function singularityBeside(w: Fight, { x, y }: Point) {
  const well = { kind: 'well', x: x + 5, y, r: 40 } as unknown as ReturnType<typeof w.solidBodies>[number];
  w.solidBodies = () => [w.centralBody, { ...well }];
  return well;
}

test('Round trip: with a singularity on the way back by now, it comes out beside that', () => {
  const { w, s, from } = teleported();
  run(w, 0.05, [{ secondary: true }]);
  const well = singularityBeside(w, from);
  run(w, 0.58);
  assert.ok(w.arena.distance(s, well) >= 40 + s.r && w.arena.distance(s, well) < 40 + s.r + 40);
});

test('Round trip: a shutdown stops the drive on the way back', () => {
  const { w, s, from } = teleported();
  run(w, 0.05, [{ secondary: true }]);
  s.spool = null; // as a shutdown does
  run(w, 1);
  assert.ok(w.arena.distance(s, from) > 500);
});

/** A Navigator that has just begun its way back. */
function onTheWayBack() {
  const at = teleported();
  run(at.w, 0.05, [{ secondary: true }]);
  return at;
}

test('the way back comes along in a snapshot', () => {
  const { w, s } = onTheWayBack();
  const other = duel('fold_navigator', 'dominion_wedge', { aCfg: signed('fold_navigator'), rules: weightless }).w;
  sendWorld(w, other);
  assert.deepEqual([other.zones[0].look, other.ships[0].spool?.back], ['wayBack', s.spool!.back]);
});

test('the way back counts in the fingerprint of the world', () => {
  const { w, s } = onTheWayBack();
  const hash = hashWorld(w);
  s.spool!.back = { x: 1, y: 2 };
  assert.notEqual(hashWorld(w), hash);
});

/** A Navigator with its enemy far ahead. */
function enemyAhead() {
  const at = duel('fold_navigator', 'dominion_wedge', { aCfg: signed('fold_navigator'), rules: weightless });
  at.t.x = 900;
  return at;
}

test('Round trip: a key held through the landing pays for no other teleport', () => {
  const { w, s } = enemyAhead();
  run(w, 2, [{ secondary: true }]);
  assert.deepEqual([w.zones.length, s.spool, s.energy > 18], [1, null, true]);
});

test('Round trip: a key held through the landing of the way back pays for no trip back to the enemy', () => {
  const { w, s } = enemyAhead();
  run(w, 2, [{ secondary: true }]);
  run(w, 0.02);
  run(w, 2, [{ secondary: true }]);
  assert.deepEqual(
    [w.zones.length, s.spool, Math.round(s.x), s.energy > 20],
    [0, null, 0, true],
    'home, and still there',
  );
});

/** A Navigator whose key goes down again in the very step that its teleport lands. */
function pressedAsItLands() {
  const { w, s } = enemyAhead();
  run(w, 0.02, [{ secondary: true }]);
  until(w, () => s.spool!.t <= w.dt);
  w.step([{ secondary: true }]);
  return { w, s };
}

test('Round trip: a press in the very step that it lands is no teleport of its own', () => {
  const { w, s } = pressedAsItLands();
  assert.deepEqual([w.zones.length, s.spool], [1, null]);
});

test('Round trip: there is one way back at most', () => {
  const { w, s } = pressedAsItLands();
  openWayBack(w, s, { x: 5, y: 5 }, ability(s.cfg, 'secondary', 'teleport'));
  assert.deepEqual(
    w.zones.filter((z) => z.alive).map((z) => z.x),
    [5],
  );
});

test('Round trip: the way back goes with the ship', () => {
  const { w, s } = teleported();
  destroy(w, s);
  run(w, 0.02);
  assert.equal(w.zones.length, 0);
});

/** A Navigator with the Mine layer that takes its way back in the middle of a salvo, and how many mines it had laid before. */
function backMidSalvo() {
  const { w, s } = teleported(withMineLayer(signed('fold_navigator')));
  const mines = () => w.projectiles.filter((p) => p.look === 'mine').length,
    laid = mines();
  s.salvo.primary = {
    ab: ability(byId('talon_interceptor'), 'primary', 'projectile'),
    left: 3,
    t: 9,
    mult: 1,
    size: 1,
    lifetime: 1,
  };
  w.zones[0].t = 0.05;
  run(w, 0.03, [{ secondary: true }]);
  return { w, s, newMines: () => mines() - laid };
}

test('Round trip: the way back ends a salvo', () => {
  assert.equal(backMidSalvo().s.salvo.primary, null);
});

test('Round trip: with the Mine layer the way back leaves a mine', () => {
  assert.equal(backMidSalvo().newMines(), 1);
});

test('Round trip: the way back is marked until the ship lands', () => {
  const { w } = backMidSalvo();
  run(w, 0.5);
  assert.equal(w.zones.length, 1);
});
