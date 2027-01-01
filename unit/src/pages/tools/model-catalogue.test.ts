// What the model gallery shows (src/pages/tools/model-catalogue.ts).

import '../../../support/fakes/no-pictures.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { loadConfig } from '../../../../src/config/config.ts';
import { catalogue, findModel, type Model } from '../../../../src/pages/tools/model-catalogue.ts';
import { fakeCanvas } from '../../../support/fakes/canvas.ts';
import { readJson } from '../../../support/read-json.ts';

fakeCanvas();
const CONFIG = loadConfig(readJson),
  KINDS = catalogue(CONFIG),
  ALL = KINDS.flatMap((k) => k.models);

const named = (id: string): Model => findModel(KINDS, id)?.model ?? assert.fail(`no model ${id}`);
const ofKind = (id: string): Model[] => KINDS.find((k) => k.id === id)!.models;

for (const model of ALL) {
  test(`${model.id} can be built, moved and freed`, () => {
    const built = model.build();
    built.update?.(0.1, 0.1, true);
    assert.ok(!new THREE.Box3().setFromObject(built.root).isEmpty());
    built.free();
  });
}

test('every model has an address of its own', () => {
  assert.equal(new Set(ALL.map((m) => m.id)).size, ALL.length);
});

test('no two models of a kind are called the same', () => {
  for (const { models } of KINDS) assert.equal(new Set(models.map((m) => `${m.name}, ${m.sub}`)).size, models.length);
});

test('every ship of the game is there, and the flagship, which nobody picks', () => {
  assert.deepEqual(
    ofKind('ships').map((m) => m.id),
    [...CONFIG.ships.map((s) => s.id), 'hull-flagship'],
  );
});

test('a ship names its abilities, and leads to the drone that its special launches', () => {
  assert.deepEqual(
    named('mire_leech').ties.map((t) => [t.label, t.text, t.to]),
    [
      ['Primary', 'Siphon Tendril', []],
      ['Special', 'Limpets', ['drone-limpet']],
    ],
  );
});

test('a ship leads to the shards that its shots burst into, too', () => {
  const [primary] = named('shard_lattice').ties;
  assert.deepEqual(primary.to, ['projectile-crystal', 'projectile-shard']);
});

test('a drone leads to the ship that launches it', () => {
  assert.deepEqual(named('drone-limpet').ties, [{ label: 'Launched by', to: ['mire_leech'] }]);
});

test('every link leads to a model, which leads back', () => {
  for (const model of ALL)
    for (const to of model.ties.flatMap((t) => t.to))
      assert.ok(
        named(to).ties.some((t) => t.to.includes(model.id)),
        `${model.id} leads to ${to}`,
      );
});

test('planets of a type are told apart as variations', () => {
  const [first, second] = ofKind('planets');
  assert.deepEqual([first.name, first.sub, second.sub], [second.name, 'variation 1', 'variation 2']);
});

test('a planet type that a tweak adds without any colours is there once, by its name', () => {
  const { game } = CONFIG,
    variety = { ...game.variety, centralBodyTypes: [{ type: 'mine_own' }] },
    planets = catalogue({ ...CONFIG, game: { ...game, variety } }).find((k) => k.id === 'planets')!;
  assert.deepEqual(
    planets.models.map((m) => [m.name, m.sub]),
    [['Mine own', undefined]],
  );
});

test('a kind without any models has no tab', () => {
  const { game } = CONFIG,
    variety = { ...game.variety, centralBodyTypes: [{ type: 'mine_own' }] },
    kinds = catalogue({ ...CONFIG, game: { ...game, variety } }).map((k) => k.id);
  assert.ok(!kinds.includes('stars'));
});
