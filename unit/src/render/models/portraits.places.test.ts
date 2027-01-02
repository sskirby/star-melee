// The pictures of the places on the campaign's map (src/render/models/portraits.ts), taken by a GPU that draws nothing but notes what it is given. When pictures are drawn, and kept: integration/render/portraits.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import '../../../support/chance.ts';
import { fakeCanvas } from '../../../support/fakes/canvas.ts';
import { Portraits } from '../../../../src/render/models/portraits.ts';
import { jobsInFlight } from '../../../../src/render/textures/texture-jobs.ts';
import { ROCKS } from '../../../../src/render/textures/rockgen.ts';
import { buildRock } from '../../../../src/render/models/rocks.ts';
import type { Renderer } from '../../../../src/render/render.ts';
import type { PlaceLook } from '../../../../src/config/campaign-types.ts';
import { near } from '../../../support/helpers.ts';

fakeCanvas();
const canvas = document.createElement;
document.createElement = (() =>
  Object.assign(canvas.call(document, 'canvas'), { toDataURL: () => '' })) as unknown as typeof document.createElement;

interface Shot {
  box: THREE.Box3;
  /** Half of what the camera sees from side to side. */
  reach: number;
  meshes: number;
  freed: number;
}

/** Portraits, and what was drawn for them. */
function studio(): { portraits: Portraits; shots: Shot[] } {
  const shots: Shot[] = [],
    shared = new Set(ROCKS.map((_, i) => buildRock(i, '#ffffff', 100).geometry));
  const gl = {
    getContext: () => ({ isContextLost: () => false }),
    getClearColor: (c: THREE.Color) => c,
    getClearAlpha: () => 1,
    getRenderTarget: () => null,
    setRenderTarget() {},
    setClearColor() {},
    clear() {},
    readRenderTargetPixels() {},
    render(scene: THREE.Scene, camera: THREE.OrthographicCamera) {
      const holder = scene.children.at(-1)!,
        shot: Shot = { box: new THREE.Box3().setFromObject(holder, true), reach: camera.right, meshes: 0, freed: 0 };
      holder.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || shared.has(o.geometry)) return;
        shot.meshes++;
        o.geometry.addEventListener('dispose', () => {
          shot.freed++;
        });
      });
      shots.push(shot);
    },
  };
  return {
    shots,
    portraits: new Portraits(
      () => ({ gl, scene: { environment: null }, prepare() {} }) as unknown as Renderer,
      () => {},
    ),
  };
}
/** Have the picture of a place taken, once its surfaces are painted. */
async function take(portraits: Portraits, look: PlaceLook): Promise<void> {
  while (!portraits.place(look, 0)) {
    portraits.work();
    if (jobsInFlight()) await new Promise(setImmediate);
  }
}
/** Take the picture of a place, and return what was drawn. */
async function shoot(look: PlaceLook): Promise<Shot> {
  const { portraits, shots } = studio();
  await take(portraits, look);
  return shots[0];
}

for (const look of ['mine', 'market', 'vault', 'gate'] as const) {
  test(`the picture of the ${look} is filled by it, right in the middle`, async () => {
    const { box, reach } = await shoot(look),
      middle = box.getCenter(new THREE.Vector3()),
      size = box.getSize(new THREE.Vector3());
    assert.ok(Math.hypot(middle.x, middle.y) < reach * 0.01, `off by ${middle.x}, ${middle.y}`);
    near(Math.max(size.x, size.y) / (reach * 2), 0.94, 0.01, 'the share of the picture it fills');
  });
}

test('the model of a place is freed once its picture is taken', async () => {
  const { meshes, freed } = await shoot('station');
  assert.ok(meshes > 0);
  assert.equal(freed, meshes);
});

test('a convoy keeps its picture wherever it goes', async () => {
  const { portraits } = studio();
  await take(portraits, 'convoy');
  for (const number of [1, 2, 3]) assert.equal(portraits.place('convoy', number), portraits.place('convoy', 0));
});
