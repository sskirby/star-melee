// The signature Tears: tears in space that slow the other side.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { near } from '../../../support/helpers.ts';
import { duel, run, put, useAgain, decoyAt, weightless } from '../arena.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { useAbility } from '../../../../src/sim/abilities/use.ts';
import { TEAR_CLOSES } from '../../../../src/sim/field/tear.ts';
import { paceOf } from '../../../../src/sim/world/bodies.ts';
import { flyOn } from '../../../../src/sim/ship/engine.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import type { Ship } from '../../../../src/sim/world/entities.ts';
import { radians } from '../../../../src/maths/angles.ts';
import { signed, shot, torn } from './signatures.set-up.ts';

/** A tear of the ship's, here. */
const tornAt = (w: Fight, s: Ship, at: { x: number; y: number }) => {
  const { x, y } = s;
  Object.assign(s, { x: at.x, y: at.y });
  useAbility(w, s, 'secondary');
  Object.assign(s, { x, y });
  return w.zones.pop()!;
};

/** A shot of each side and the enemy ship, flown for 0.2 s from where a Brawler has left a tear, and gone from. */
function flownThroughATear() {
  const { w, s, t } = torn(),
    at = { x: s.x, y: s.y };
  s.y = -500;
  assert.equal(w.zones.length, 1);
  const theirs = shot(w, t, 'primary', { ...at, vx: 200, vy: 0 }),
    ours = shot(w, s, 'primary', { ...at, x: at.x + 1, vx: 0, vy: 200 });
  Object.assign(t, { ...at, x: at.x - 30, vx: 0, vy: 100 });
  run(w, 0.2);
  return { t, at, theirs, ours };
}

test("Tears: an enemy's shot moves at 0.35 of its speed in one", () => {
  const { at, theirs } = flownThroughATear();
  near(theirs.x - at.x, 200 * 0.2 * 0.35, 2, 'how far it flew');
  assert.equal(theirs.vx, 200, 'as fast as before once it is out');
});

test('Tears: an enemy ship moves at 0.35 of its speed in one', () => {
  const { at, t } = flownThroughATear();
  near(t.y - at.y, 100 * 0.2 * 0.35, 2, 'how far it flew');
  assert.equal(t.vy, 100, 'as fast as before once it is out');
});

test("Tears: its own side's shots move at full speed in one", () => {
  const { at, ours } = flownThroughATear();
  near(ours.y - at.y, 200 * 0.2, 2, 'how far it flew');
});

test("Tears: an enemy's drone is slowed only inside one, and its own side's drone not at all", () => {
  const { w, s, t } = torn();
  assert.deepEqual(
    [paceOf(w, decoyAt(w, t, s)), paceOf(w, decoyAt(w, s, s)), paceOf(w, decoyAt(w, t, { x: s.x + 111, y: s.y }))],
    [0.35, 1, 1],
  );
});

/** A Brawler that has opened three more tears, half a second apart, and the ids of those open now. */
function fourthTear() {
  const { w, s } = torn();
  const ids = () => w.zones.map((z) => z.id),
    first = ids()[0];
  for (let i = 0; i < 3; i++) {
    run(w, 0.5);
    useAgain(w, s, 'secondary', 18);
  }
  return { w, ids, first };
}

test('Tears: with three open, the oldest takes a moment to close as another opens', () => {
  const { w, ids, first } = fourthTear();
  assert.deepEqual([ids().length, ids().includes(first), w.zones[0].t], [4, true, TEAR_CLOSES]);
  run(w, 0.2);
  assert.equal(ids().includes(first), true);
});

test('Tears: with three open, the oldest closes as another opens', () => {
  const { w, ids, first } = fourthTear();
  run(w, 0.2);
  run(w, 0.3);
  assert.deepEqual([ids().length, ids().includes(first)], [3, false]);
});

test('Tears: each closes after 8 seconds', () => {
  const { w, ids } = fourthTear();
  run(w, 0.2);
  run(w, 0.3);
  run(w, 8);
  assert.deepEqual(ids(), []);
});

/** A tear of the ship's, torn here, that reaches over the whole arena. */
const tearEverywhere = (w: Fight, s: Ship, at: Point) => w.zones.push({ ...tornAt(w, s, at), radius: 5000 });

/** How far an enemy's claw gets in a moment on its way out, and on its way home. */
function clawMoves(tear: boolean): number[] {
  const { w, s, t } = duel('starwing_brawler', 'scrap_crusher', {
    aCfg: signed('starwing_brawler'),
    rules: weightless,
  });
  s.y = -900;
  t.x = -400;
  t.angle = radians(0);
  useAbility(w, t, 'secondary');
  const [claw] = w.projectiles;
  run(w, 0.1);
  if (tear) tearEverywhere(w, s, claw);
  return [false, true].map((returning) => {
    claw.returning = returning;
    const x = claw.x;
    run(w, 0.05);
    return Math.abs(claw.x - x);
  });
}

test('Tears: an enemy claw is slowed on its way out and home', () => {
  const free = clawMoves(false),
    slowed = clawMoves(true);
  slowed.forEach((d, i) => near(d / free[i], 0.35, 0.03, `${slowed}, ${free}`));
});

/** The speed that an enemy ship close to the planet gains in a moment of falling. */
function gainedFalling(tear: boolean): number {
  const { w, s, t } = duel('starwing_brawler', 'talon_interceptor', { aCfg: signed('starwing_brawler') }),
    { centralBody: body } = w;
  s.y = 1500;
  put(t, body.x + body.r + 60, body.y, { vx: -100 });
  if (tear) tearEverywhere(w, s, t);
  flyOn(w, t, { gravity: true, seconds: 0.01 });
  return -t.vx - 100;
}

test('Tears: a fall past the planet through one gains no more speed than gravity gives in that time', () => {
  near(gainedFalling(true) / gainedFalling(false), 0.35, 1e-6, 'the share of the speed gained');
});

test('Tears: a shot slowed in one meets only what lies on the way it came', () => {
  const { w, s, t } = torn();
  const theirs = shot(w, t, 'secondary', { x: s.x, y: s.y, vx: 900, vy: 0, r: 1, age: 1, damage: 0 }),
    behind = shot(w, s, 'primary', { x: s.x - 5.4, y: s.y, vx: 0, vy: 0, r: 1, age: 0.5 });
  s.y = -900;
  w.step();
  assert.deepEqual([theirs.alive, behind.alive], [true, true]);
});
