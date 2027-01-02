// The hull of the Dominion's flagship (src/render/models/hulls/flagship.ts), which isn't one of the ships in config/ships/.
import '../../../../support/chance.ts';
import '../../../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { fakeCanvas } from '../../../../support/fakes/canvas.ts';
import { buildHull } from '../../../../../src/render/models/models.ts';
import { PARTS } from '../../../../../src/sim/world/parts.ts';
import { byId } from '../../../sim/arena.ts';
import { FULL_TURN } from '../../../../../src/maths/angles.ts';

fakeCanvas();

const { model, id } = byId('dominion_wedge');
const hull = buildHull({ id, model: { ...model, type: 'flagship' } }).group;
hull.updateMatrixWorld(true);

/** What a ray from `from` meets first of what shows of the hull. */
function seenFrom(from: [number, number, number], way: [number, number, number]): THREE.Vector3 | undefined {
  const ray = new THREE.Raycaster(new THREE.Vector3(...from), new THREE.Vector3(...way));
  const isShown = (o: THREE.Object3D | null): boolean => !o || (o.visible && isShown(o.parent));
  return ray.intersectObject(hull).find(({ object }) => isShown(object))?.point;
}
/** How high the hull is there, seen from above. */
const heightAt = (x: number, y: number) => seenFrom([x, y, 5], [0, 0, -1])?.z ?? -Infinity;

/** Places on the decks of each part, to port. */
const DECKS = {
  nose: [0.8, 0.12],
  hangar: [0.5, 0.18],
  middle: [0.05, 0.3],
  battery: [-0.66, 0.4],
  engines: [-0.54, 0.1],
};

for (const [part, [x, y]] of Object.entries(DECKS))
  for (const [half, side] of Object.entries({ port: 1, starboard: -1 }))
    test(`the ${part} has a deck to ${half}`, () => {
      assert.ok(heightAt(x, side * y) > 0.1, `${heightAt(x, side * y)}`);
    });

for (const x of [0.8, 0.4, 0.05, -0.4])
  for (const side of [1, -1])
    test(`the hull is closed between its keel and its decks ${x} ahead, seen from side ${side}`, () => {
      const edge = seenFrom([x, side * 5, -0.02], [0, -side, 0])!.y * side,
        deck = seenFrom([x, side * 5, 0.05], [0, -side, 0])!.y * side;
      assert.ok(edge > deck, `the lip at ${edge} is inside the slope at ${deck}`);
    });

for (const name of ['port', 'starboard'] as const)
  test(`nothing sticks out from under the ring of the ${name} guns`, () => {
    const { x, y } = PARTS[name];
    for (let a = 0; a < FULL_TURN; a += 0.1)
      assert.ok(heightAt(x + 0.112 * Math.cos(a), y + 0.112 * Math.sin(a)) < 0.116, `at ${a} round it`);
  });
