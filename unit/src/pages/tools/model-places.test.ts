// The addresses in the model gallery (src/pages/tools/model-places.ts).

import '../../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Model, ModelKind } from '../../../../src/pages/tools/model-catalogue.ts';
import { addressOf, neighbour, opensTab, placeAt } from '../../../../src/pages/tools/model-places.ts';

const model = (id: string): Model => ({
  id,
  name: id,
  stands: 'lying',
  ties: [],
  build: () => assert.fail('no model is built for its address'),
});
const [RAPTOR, TALON, WEDGE, ICE] = ['raptor', 'talon', 'wedge', 'ice'].map(model);
const SHIPS: ModelKind = { id: 'ships', name: 'Ships', models: [RAPTOR, TALON, WEDGE] };
const PLANETS: ModelKind = { id: 'planets', name: 'Planets', models: [ICE] };
const KINDS = [SHIPS, PLANETS];

test('the gallery opens on all of the first kind', () => {
  assert.deepEqual(placeAt(KINDS, ''), { kind: SHIPS, fromAbove: false, worn: false });
});

test('an address can ask for a kind', () => {
  const { kind, model } = placeAt(KINDS, '?kind=planets');
  assert.deepEqual([kind, model], [PLANETS, undefined]);
});

test('an address can ask for one model, whose kind it need not say', () => {
  const { kind, model } = placeAt(KINDS, '?only=ice');
  assert.deepEqual([kind, model], [PLANETS, ICE]);
});

test('an address from before a ship was renamed still asks for that ship', () => {
  const crusher = model('scrap_crusher');
  assert.equal(placeAt([{ ...SHIPS, models: [TALON, crusher] }], '?only=scrap_krusha').model, crusher);
});

test('a model that is gone leaves all of the first kind', () => {
  const { kind, model } = placeAt(KINDS, '?only=gone');
  assert.deepEqual([kind, model], [SHIPS, undefined]);
});

for (const [name, search] of [
  ['a kind', '?kind=planets'],
  ['a model', '?only=talon'],
  ['a model from above', '?only=talon&view=top'],
  ['what is shot to pieces', '?kind=ships&worn='],
]) {
  test(`the address of ${name} leads back to it`, () => {
    assert.equal(addressOf(placeAt(KINDS, search), ''), search);
  });
}

test('an address keeps what else the one before it asked for', () => {
  const place = placeAt(KINDS, '?kind=planets');
  assert.equal(addressOf(place, '?spin=0&only=talon&view=top'), '?spin=0&kind=planets');
});

test('the next model of the last one is the first', () => {
  assert.equal(neighbour(SHIPS, WEDGE, 1), RAPTOR);
});

test('the model before the first one is the last', () => {
  assert.equal(neighbour(SHIPS, RAPTOR, -1), WEDGE);
});

const PLAIN = { ctrlKey: false, metaKey: false, shiftKey: false };
for (const key of ['ctrlKey', 'metaKey', 'shiftKey'] as const) {
  test(`a click with ${key} is for the browser, which opens a tab or a window`, () => {
    assert.equal(opensTab({ ...PLAIN, [key]: true }), true);
  });
}

test('a plain click stays on the page', () => {
  assert.equal(opensTab(PLAIN), false);
});
