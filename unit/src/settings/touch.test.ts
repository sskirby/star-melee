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

/** Where a ship at `angle` heads after holding these keys for a frame, turning `step` in that time. */
const turned = (angle: number, keys: { left: boolean; right: boolean }, step: number) =>
  normAngle(angle + ((keys.left ? 1 : 0) - (keys.right ? 1 : 0)) * step);

test('steering takes the short way round', () => {
  assert.deepEqual(steer(0, 1, 0.05), { left: true, right: false });
  assert.deepEqual(steer(0, -1, 0.05), { left: false, right: true });
  assert.deepEqual(steer(3, -3, 0.05), { left: true, right: false }); // across ±π
});

test('steering turns neither way within half a step of the heading', () => {
  assert.deepEqual(steer(1, 1.02, 0.05), { left: false, right: false });
});

/**
 * Where ten seconds of steering from `from` to `to` leave a ship that turns `step` a frame, and in how many frames of
 * the last five it still turned.
 */
function steered(from: number, to: number, step: number) {
  let angle = from,
    turns = 0;
  for (let t = 0; t < 600; t++) {
    const keys = steer(angle, to, step);
    angle = turned(angle, keys, step);
    if (t > 300) turns += +(keys.left || keys.right);
  }
  return { angle, turns };
}

for (const [from, to, rate] of [
  [0, 2, 240],
  [1, -2.5, 55],
  [-3, 3, 120],
]) {
  test(`steering from ${from} to ${to} at ${rate}° a second settles on the heading without rocking`, () => {
    const step = fromDegrees(rate) / 60;
    const { angle, turns } = steered(from, to, step);
    assert.ok(Math.abs(normAngle(to - angle)) <= step / 2 + 1e-9, 'ends facing the heading');
    assert.equal(turns, 0, 'and stays there');
  });
}

/** How many frames steering takes from 0 to within half a step of `to`. */
function framesToReach(to: number, step: number): number {
  let angle = 0,
    frames = 0;
  while (Math.abs(normAngle(to - angle)) > step / 2) {
    angle = turned(angle, steer(angle, to, step), step);
    frames++;
  }
  return frames;
}

test('it turns no faster than holding the key would', () => {
  assert.equal(framesToReach(Math.PI / 2, fromDegrees(90) / 60), 60); // 90° at 90°/s: one second
});
