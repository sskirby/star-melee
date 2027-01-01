// What the model gallery shows (src/pages/tools/model-catalogue.ts).

import '../../../support/fakes/no-pictures.ts';
import '../../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { MINE_COLOR } from '../../../../src/sim/abilities/gear.ts';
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
  test(`${model.id} has something to show`, () => {
    const built = model.build();
    built.update?.(0.1, 0.1, true);
    assert.ok(!new THREE.Box3().setFromObject(built.root).isEmpty());
  });
}

/** The meshes of a model, a second after it was built. */
function meshesOf(id: string, { worn = false } = {}): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] {
  const { root, update } = named(id).build(),
    found: ReturnType<typeof meshesOf> = [];
  update?.(1, 1, worn);
  root.traverse((o) => o instanceof THREE.Mesh && found.push(o));
  return found;
}
/** Which colour this is, however bright. */
const hue = (color: THREE.ColorRepresentation) => new THREE.Color(color).getHSL({ h: 0, s: 0, l: 0 }).h.toFixed(3);
/** The colours that a model is painted in. */
const huesOf = (id: string) => meshesOf(id).flatMap((m) => (m.material.color ? [hue(m.material.color)] : []));

for (const id of ['mire_leech', 'body.ice.1', 'body.star.1', 'hazard.wreck', 'power-up.1', 'place.gate']) {
  test(`${id} gives back what the GPU keeps of it`, () => {
    const built = named(id).build();
    let freed = 0;
    built.root.traverse((o) => o instanceof THREE.Mesh && o.geometry.addEventListener('dispose', () => freed++));
    built.free();
    assert.ok(freed > 0);
  });
}

test('an asteroid that is shot to pieces glows in its cracks', () => {
  const [whole] = meshesOf('asteroid.1'),
    [worn] = meshesOf('asteroid.1', { worn: true });
  assert.deepEqual([whole.material.emissiveIntensity, worn.material.emissiveIntensity], [0, 1]);
});

test('a projectile has the colour of the first ship that fires it', () => {
  const [primary] = named('projectile.spit').ties,
    { primary: gun } = CONFIG.ships.find((s) => s.id === primary.to[0])!;
  assert.ok(huesOf('projectile.spit').includes(hue(gun!.color!)));
});

test('the mine of the gauntlet has the colour that it has in a fight', () => {
  assert.ok(huesOf('projectile.mine').includes(hue(MINE_COLOR)));
});

test('the mine of the gauntlet says where it comes from', () => {
  assert.equal(named('projectile.mine').sub, 'Mine layer (gauntlet)');
});

test('every model has an address of its own', () => {
  assert.equal(new Set(ALL.map((m) => m.id)).size, ALL.length);
});

for (const { name, models } of KINDS) {
  test(`no two of the ${name.toLowerCase()} are called the same`, () => {
    assert.equal(new Set(models.map((m) => `${m.name}, ${m.sub}`)).size, models.length);
  });
}

test("no other model's address is one that a player's own ship could have", () => {
  const others = KINDS.filter((k) => k.id !== 'ships').flatMap((k) => k.models);
  assert.deepEqual(
    others.filter((m) => !m.id.includes('.')),
    [],
  );
});

test('every ship of the game is there, and the flagship, which nobody picks', () => {
  assert.deepEqual(
    ofKind('ships').map((m) => m.id),
    [...CONFIG.ships.map((s) => s.id), 'hull.flagship'],
  );
});

test('a ship names its abilities, and leads to the drone that its special launches', () => {
  assert.deepEqual(
    named('mire_leech').ties.map((t) => [t.label, t.text, t.to]),
    [
      ['Primary', 'Siphon Tendril', []],
      ['Special', 'Limpets', ['drone.limpet']],
    ],
  );
});

test('a ship leads to the shards that its shots burst into, too', () => {
  const [primary] = named('shard_lattice').ties;
  assert.deepEqual(primary.to, ['projectile.crystal', 'projectile.shard']);
});

test('a drone leads to the ship that launches it', () => {
  assert.deepEqual(named('drone.limpet').ties, [{ label: 'Launched by', to: ['mire_leech'] }]);
});

for (const model of ALL.filter((m) => m.ties.length)) {
  test(`what ${model.id} leads to leads back`, () => {
    const back = model.ties.flatMap((t) => t.to).map((to) => named(to).ties.flatMap((t) => t.to));
    assert.ok(back.every((ids) => ids.includes(model.id)));
  });
}

test('planets of a type are told apart as variations', () => {
  const [first, second] = ofKind('planets');
  assert.deepEqual([first.name, first.sub, second.sub], [second.name, 'variation 1', 'variation 2']);
});

test('two planet types of one name count their variations on', () => {
  const { game } = CONFIG,
    ice = { type: 'ice', palettes: [['#ffffff']] },
    variety = { ...game.variety, centralBodyTypes: [ice, { ...ice }] },
    planets = catalogue({ ...CONFIG, game: { ...game, variety } }).find((k) => k.id === 'planets')!;
  assert.deepEqual(
    planets.models.map((m) => m.id),
    ['body.ice.1', 'body.ice.2'],
  );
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
