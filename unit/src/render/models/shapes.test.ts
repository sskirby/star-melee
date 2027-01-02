// Shapes that hulls are made of (src/render/models/shapes.ts).
import '../../../support/chance.ts';
import '../../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { bothHalves, slopedBlock } from '../../../../src/render/models/shapes.ts';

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

test('a sloped block is closed, and its faces point outwards', () => {
  assert.ok(Math.abs(volume(slopedBlock(SQUARE, SMALLER, 0, 1)) - HOLDS) < 1e-6);
});

test('a sloped block faces outwards as well if its outlines go round the other way', () => {
  const block = slopedBlock([...SQUARE].reverse(), [...SMALLER].reverse(), 0, 1);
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
