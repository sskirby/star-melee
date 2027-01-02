// Shapes that hulls are made of (src/render/models/shapes.ts).
import '../../../support/chance.ts';
import '../../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { bothHalves, drawnIn, leanOut, slopedBlock } from '../../../../src/render/models/shapes.ts';

/** How much is inside a closed shape: below zero if its faces point inwards. */
function volume(geo: THREE.BufferGeometry): number {
  const at = geo.attributes.position,
    corner = (i: number) => new THREE.Vector3().fromBufferAttribute(at, i);
  let sum = 0;
  for (let i = 0; i < at.count; i += 3) sum += corner(i).dot(corner(i + 1).cross(corner(i + 2))) / 6;
  return sum;
}

const SQUARE: [number, number][] = [
  [1, 1],
  [-1, 1],
  [-1, -1],
  [1, -1],
];
const SMALLER = SQUARE.map(([x, y]): [number, number] => [x / 2, y / 2]);
/** What a block from one of these to the other holds: a pyramid without its tip. */
const HOLDS = (4 + 1 + 2) / 3;

// (Neither end is at height 0, where a face adds nothing to the volume: it could be missing.)
test('every face of a sloped block is there and points outwards', () => {
  assert.ok(Math.abs(volume(slopedBlock(SQUARE, SMALLER, 1, 2)) - HOLDS) < 1e-6);
});

test('every face of a sloped block is lit from the side that it faces', () => {
  const { position, normal } = slopedBlock(SQUARE, SMALLER, -0.5, 0.5).attributes;
  for (let i = 0; i < position.count; i++) {
    const fromMiddle = new THREE.Vector3().fromBufferAttribute(position, i);
    assert.ok(fromMiddle.dot(new THREE.Vector3().fromBufferAttribute(normal, i)) > 0.1);
  }
});

test('a sloped block faces outwards as well if its outlines go round the other way', () => {
  const block = slopedBlock([...SQUARE].reverse(), [...SMALLER].reverse(), 1, 2);
  assert.ok(Math.abs(volume(block) - HOLDS) < 1e-6);
});

test('the other half of an outline is its mirror image, and points on the middle line are there once', () => {
  assert.deepEqual(
    bothHalves([
      [2, 0],
      [1, 1],
      [-1, 0],
    ]),
    [
      [2, 0],
      [1, 1],
      [-1, 0],
      [1, -1],
    ],
  );
});

/** Corners rounded off, as sums of fractions are never quite round. */
const rounded = (line: [number, number][]) => line.map((p) => p.map((v) => Math.round(v * 1e6) / 1e6 + 0));

test('each side of an outline is drawn in by its own distance', () => {
  assert.deepEqual(rounded(drawnIn(SQUARE, [0, 0.5, 0, 0.25])), [
    [0.75, 1],
    [-0.5, 1],
    [-0.5, -1],
    [0.75, -1],
  ]);
});

test('an outline is drawn in, not out, if it goes round the other way', () => {
  assert.deepEqual(rounded(drawnIn([...SQUARE].reverse(), [0.5, 0.5, 0.5, 0.5])), [
    [0.5, -0.5],
    [-0.5, -0.5],
    [-0.5, 0.5],
    [0.5, 0.5],
  ]);
});

test('a side with no length left ends in a point', () => {
  const bluntNose: [number, number][] = [
    [3, 0.5],
    [0, 2],
    [0, -2],
    [3, -0.5],
  ];
  const [port, , , starboard] = rounded(drawnIn(bluntNose, [1, 0, 1, 0]));
  assert.deepEqual(port, starboard);
  assert.equal(port[1], 0);
});

test('what leans out on a slope faces away from it', () => {
  const lid = new THREE.Object3D();
  leanOut(lid, [0, -1], 1, 1);
  const up = new THREE.Vector3(0, 0, 1).applyEuler(lid.rotation);
  assert.ok(up.distanceTo(new THREE.Vector3(0, -Math.SQRT1_2, Math.SQRT1_2)) < 1e-6);
});
