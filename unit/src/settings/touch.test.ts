// The touch aiming stick: where a thumb points, and how that becomes the keyboard's turn keys.
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dragStick, pressStick, readStick, steerToward } from '../../../src/settings/touch.ts';
import { fromDegrees, normAngle } from '../../../src/maths/angles.ts';

/** Steer a ship at `angle` toward `target`, measuring how far off it is as Game.touchAim does. */
const steer = (angle: number, target: number, step: number) => steerToward(normAngle(target - angle), step);

const size = { ringRadius: 80, thrustRadius: 40, deadzone: 10 };
const thumbAt = (dx: number, dy: number) =>
  readStick({ centre: { x: 100, y: 100 }, thumb: { x: 100 + dx, y: 100 + dy } }, size);

test('a thumb that rests near the centre neither aims nor thrusts', () => {
  assert.deepEqual(thumbAt(3, 4), { aim: null, thrust: false });
});

test('the stick points where the thumb is (screen y down, arena y up)', () => {
  assert.ok(Math.abs(thumbAt(30, 0).aim!) < 1e-9);
  assert.ok(Math.abs(thumbAt(0, -60).aim! - Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(thumbAt(-50, 50).aim! - (-3 * Math.PI) / 4) < 1e-9);
});

test('the stick thrusts once the thumb is past the inner ring', () => {
  assert.equal(thumbAt(30, 0).thrust, false);
  assert.equal(thumbAt(0, -60).thrust, true);
});

const pressed = () => pressStick({ x: 50, y: 60 });
/** A thumb that was dragged 60 up, within the ring, and then 160 up: the ring is pulled along to 80 behind it. */
const draggedPast = () => dragStick(dragStick(pressed(), { x: 50, y: 0 }, 80), { x: 50, y: -100 }, 80);

test('the stick centres where the thumb lands', () => {
  assert.deepEqual(pressed(), { centre: { x: 50, y: 60 }, thumb: { x: 50, y: 60 } });
  assert.deepEqual(readStick(pressed(), size), { aim: null, thrust: false });
});

test('the ring stays put while the thumb is within it', () => {
  assert.deepEqual(dragStick(pressed(), { x: 50, y: 0 }, 80).centre, { x: 50, y: 60 });
});

test('the ring follows a thumb dragged past it', () => {
  assert.deepEqual(draggedPast(), { centre: { x: 50, y: -20 }, thumb: { x: 50, y: -100 } });
  assert.deepEqual(readStick(draggedPast(), size), { aim: Math.PI / 2, thrust: true });
});

test("a thumb back at the ring's new centre coasts", () => {
  const back = dragStick(draggedPast(), { x: 50, y: -20 }, 80);
  assert.deepEqual(readStick(back, size), { aim: null, thrust: false });
});

test('steering takes the short way round', () => {
  assert.deepEqual(steer(0, 1, 0.05), { left: true, right: false });
  assert.deepEqual(steer(0, -1, 0.05), { left: false, right: true });
  assert.deepEqual(steer(3, -3, 0.05), { left: true, right: false }); // across ±π
});

test('steering turns neither way within half a step of the heading', () => {
  assert.deepEqual(steer(1, 1.02, 0.05), { left: false, right: false });
});

test('steering settles on the heading without rocking', () => {
  for (const [from, to, rate] of [
    [0, 2, 240],
    [1, -2.5, 55],
    [-3, 3, 120],
  ]) {
    const step = fromDegrees(rate) / 60;
    let a = from,
      turns = 0;
    for (let t = 0; t < 600; t++) {
      const k = steer(a, to, step);
      a = normAngle(a + ((k.left ? 1 : 0) - (k.right ? 1 : 0)) * step);
      if (t > 300) turns += +(k.left || k.right);
    }
    assert.ok(Math.abs(normAngle(to - a)) <= step / 2 + 1e-9, 'ends facing the heading');
    assert.equal(turns, 0, 'and stays there');
  }
});

test('it turns no faster than holding the key would', () => {
  const step = fromDegrees(90) / 60;
  let a = 0,
    ticks = 0;
  while (Math.abs(normAngle(Math.PI / 2 - a)) > step / 2) {
    const k = steer(a, Math.PI / 2, step);
    a += ((k.left ? 1 : 0) - (k.right ? 1 : 0)) * step;
    ticks++;
  }
  assert.equal(ticks, 60); // 90° at 90°/s: one second
});
