// The models of the places on the campaign's map (src/render/models/place-models.ts). How they look: /verify.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import '../../../support/chance.ts';
import { fakeCanvas } from '../../../support/fakes/canvas.ts';
import { freeTree } from '../../../../src/render/dispose.ts';
import { hasPlaceModel, placeModel, standsOnRock } from '../../../../src/render/models/place-models.ts';
import { buildRock } from '../../../../src/render/models/rocks.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { readJson } from '../../../support/helpers.ts';
import type { PlaceLook } from '../../../../src/config/campaign-types.ts';

fakeCanvas();

/** Places that are shown as planets or as ships, whole or broken, which have models of their own. */
const OTHERWISE: PlaceLook[] = ['planet', 'patrol', 'rival', 'derelict', 'wrecks', 'lastArk'];
/** The most draw calls that a model may cost, once its parts are joined by their material. */
const MOST_MESHES = 45;

const looks = [...new Set(loadConfig(readJson).campaign.places.map((p) => p.look))];

/** How many meshes of a model are as `wanted`. */
function meshesIn(model: THREE.Object3D, wanted: (m: THREE.Mesh) => boolean = () => true): number {
  let n = 0;
  model.traverse((o) => {
    if (o instanceof THREE.Mesh && wanted(o)) n++;
  });
  return n;
}

for (const look of looks.filter((l) => !OTHERWISE.includes(l))) {
  test(`the ${look} on the campaign's map has a model, of few meshes`, () => {
    assert.ok(hasPlaceModel(look));
    const model = placeModel(look, 0),
      size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3()),
      meshes = meshesIn(model);
    assert.ok(size.x > 1 && size.y > 1 && size.x < 4 && size.y < 4, `it measures ${size.x} by ${size.y}`);
    assert.ok(meshes > 1 && meshes <= MOST_MESHES, `${meshes} meshes`);
    freeTree(model);
  });
}

for (const look of OTHERWISE)
  test(`the ${look} on the campaign's map is drawn without a model of its own`, () =>
    assert.equal(hasPlaceModel(look), false));

// (So the rock gets its shape, though that may come after the model is built, and is lit as it is stretched.)
for (const look of looks.filter(hasPlaceModel)) {
  test(`the ${look} ${standsOnRock(look) ? 'stands on a rock that the arena has too' : 'has no rock of its own'}`, () => {
    const model = placeModel(look, 2),
      rock = buildRock(2, '#ffffff', 100);
    const rocks = meshesIn(model, (m) => m.geometry === rock.geometry);
    assert.equal(rocks, standsOnRock(look) ? 1 : 0);
    freeTree(model);
  });
}
